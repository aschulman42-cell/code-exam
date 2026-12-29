// Copyright (c) 2026 Andrew Schulman. All rights reserved.
// test_exports_objc.js — Objective-C in the export catalog: frameworks from podspecs, Xcode targets and module maps, what their public headers declare, and the join by #import
//
// exports-catalog-objective-c (2026-12-29). The sources and build files here
// are written by hand for the test; no library is named after a real one.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { objcClean, objcDeclarations, podGlob, podspecFacts, pbxprojTargets, modulemapModules, objcHeaderPaths, headerLinkStubs,
  extractObjcExports, objcImportRows, linkObjc, resolveObjcImport } from '../src/core/exports-objc.js';
import { NAMED, namedById, namedCatalogEntries, librariesFromCatalog, joinNamed, namedRecords } from '../src/core/exports-named.js';
import { extractCExports } from '../src/core/exports-c.js';
import { catalogPlatformClassifier } from '../src/core/import-join.js';

function fakeIndex(files, indexPath = '.fake') {
  const fileLines = new Map();
  for (const [fp, text] of Object.entries(files)) fileLines.set(fp, text.split('\n'));
  return { fileLines, indexPath, files: fileLines, functionIndex: {} };
}

const SHAPE_H = [
  '// Shape.h',
  '#import <Foundation/Foundation.h>',
  '@class Renderer;',
  '@protocol ShapeDelegate;',
  'typedef NS_ENUM(NSInteger, ShapeKind) {',
  '  ShapeKindRound,',
  '};',
  'typedef void (^ShapeBlock)(id shape);',
  'typedef NSString * ShapeName NS_STRING_ENUM;',
  'FOUNDATION_EXPORT NSString * const ShapeDidChangeNotification;',
  'extern double ShapeArea(id shape);',
  'double NotMarked(id shape);',
  '/* @interface Commented : NSObject */',
  'NS_ASSUME_NONNULL_BEGIN',
  '@interface Shape<__covariant T> : NSObject <NSCopying>',
  '@property (nonatomic) double width;',
  '- (void)draw;',
  '@end',
  '@protocol ShapeDelegate <NSObject>',
  '- (void)shapeDidChange:(Shape *)shape;',
  '@end',
  '@interface NSString (ShapeNames)',
  '- (NSString *)shapeName;',
  '@end',
  '@interface Shape ()',
  '@property (nonatomic) int hiddenState;',
  '@end',
].join('\n');

describe('an Objective-C file: declarations, imports, words', () => {
  it('comments go, strings stay (an import path is one)', () => {
    assert.deepEqual(objcClean(['a /* x', 'y */ b // c', '#import "u//v.h"']), ['a ', ' b ', '#import "u//v.h"']);
  });

  it('classes, protocols, categories, enums, typedefs, extern constants and functions; nothing else', () => {
    const d = objcDeclarations(SHAPE_H.split('\n'));
    assert.deepEqual(d.names.map((x) => `${x.kind} ${x.name}`), [
      'enum ShapeKind', 'typedef ShapeBlock', 'typedef ShapeName', 'constant ShapeDidChangeNotification', 'function ShapeArea',
      'class Shape', 'protocol ShapeDelegate', 'category NSString (ShapeNames)',
    ]);
    const names = d.names.map((x) => x.name);
    assert.ok(!names.includes('Renderer'), '@class only says the name exists');
    assert.ok(!names.includes('NotMarked'), 'a prototype with no extern or export macro is not read');
    assert.ok(!names.includes('Commented'), 'a declaration inside a comment is not one');
    assert.ok(!names.some((n) => /hiddenState|draw|width/.test(n)), 'methods and properties are not rows');
    assert.equal(d.names.find((x) => x.name === 'Shape').line, 15);
    assert.deepEqual(d.imports, [{ form: 'angle', spec: 'Foundation/Foundation.h', line: 2 }]);
    assert.ok(d.idents.has('NSCopying') && !d.idents.has('Commented'));
  });

  it('@import, quoted imports and #include are imports; a forward @protocol list is not a protocol', () => {
    const d = objcDeclarations(['@import ShapeKit.Core;', '#import "Shape.h"', '#include <ShapeKit/Shape.h>', '@protocol A, B;', '@protocol C', '@end']);
    assert.deepEqual(d.imports.map((i) => `${i.form} ${i.spec}`), ['module ShapeKit.Core', 'quoted Shape.h', 'angle ShapeKit/Shape.h']);
    assert.deepEqual(d.names.map((x) => x.name), ['C']);
  });
});

describe('the build files', () => {
  it('a CocoaPods glob', () => {
    assert.ok(podGlob('Kit/Core/*.{h,m}').test('Kit/Core/A.h'));
    assert.ok(!podGlob('Kit/Core/*.{h,m}').test('Kit/Core/Sub/A.h'));
    assert.ok(podGlob('Kit/**/*.h').test('Kit/A.h') && podGlob('Kit/**/*.h').test('Kit/x/y/A.h'));
    assert.ok(podGlob('Pod/Classes/**/*').test('Pod/Classes/A.m'));
    assert.ok(!podGlob('Kit/*.h').test('Kit/Axh'));
  });

  it('a podspec: its name, the globs of every subspec, a list that runs over lines', () => {
    const f = podspecFacts([
      'Pod::Spec.new do |s|',
      "  s.name = 'ShapeKit'",
      "  s.subspec 'Core' do |core|",
      "    core.source_files = 'ShapeKit/Core/*.{h,m}', 'ShapeKit/ShapeKit.h',",
      "                        'ShapeKit/Private/*.{h,m}'",
      "    core.private_header_files = 'ShapeKit/Private/*.h'   # not for users",
      '  end',
      "  s.subspec 'Maps' do |mk|",
      '    mk.ios.source_files = ["ShapeKitMaps/*.{h,m}"]',
      "    mk.dependency 'ShapeKit/Core'",
      '  end',
      'end',
    ].join('\n'));
    assert.equal(f.name, 'ShapeKit');
    assert.deepEqual(f.source, ['ShapeKit/Core/*.{h,m}', 'ShapeKit/ShapeKit.h', 'ShapeKit/Private/*.{h,m}', 'ShapeKitMaps/*.{h,m}']);
    assert.deepEqual(f.priv, ['ShapeKit/Private/*.h']);
    assert.equal(f.subspecs, 2);
    assert.equal(podspecFacts("s.name = 'a-pod'\ns.module_name = 'APod'\ns.source_files = 'x/*.h'").moduleName, 'APod');
  });

  it('an Xcode project: framework targets, each header Public, Private or neither, named by PRODUCT_NAME', () => {
    const t = pbxprojTargets(PBX);
    assert.deepEqual(t.map((x) => x.name), ['DrawKit']);
    assert.deepEqual(t[0].headers, [
      { path: 'DrawKit/Canvas.h', vis: 'public' }, { path: 'DrawKit/CanvasPrivate.h', vis: 'private' }, { path: 'DrawKit/Scratch.h', vis: 'project' },
    ]);
  });

  it('a module map: the module, its umbrella header, its header lines; a submodule is not a library', () => {
    const m = modulemapModules('framework module ShapeKit {\n  umbrella header "ShapeKit.h"\n  export *\n  module * { export * }\n}\nmodule Loose [system] {\n  header "a.h"\n  private header "b.h"\n  explicit module Inner { header "c.h" }\n}\n');
    assert.deepEqual(m, [
      { name: 'ShapeKit', umbrella: 'ShapeKit.h', headers: [], privateHeaders: [] },
      { name: 'Loose', umbrella: null, headers: ['a.h', 'c.h'], privateHeaders: ['b.h'] },
    ]);
  });
});

// An Xcode project with one framework target (three headers) and one application target.
const PBX = [
  '// !$*UTF8*$!',
  '{',
  '\tobjects = {',
  '/* Begin PBXBuildFile section */',
  '\t\tAAAAAAAAAAAAAAAAAAAA0001 /* Canvas.h in Headers */ = {isa = PBXBuildFile; fileRef = BBBBBBBBBBBBBBBBBBBB0001 /* Canvas.h */; settings = {ATTRIBUTES = (Public, ); }; };',
  '\t\tAAAAAAAAAAAAAAAAAAAA0002 /* CanvasPrivate.h in Headers */ = {isa = PBXBuildFile; fileRef = BBBBBBBBBBBBBBBBBBBB0002 /* CanvasPrivate.h */; settings = {ATTRIBUTES = (Private, ); }; };',
  '\t\tAAAAAAAAAAAAAAAAAAAA0003 /* Scratch.h in Headers */ = {isa = PBXBuildFile; fileRef = BBBBBBBBBBBBBBBBBBBB0003 /* Scratch.h */; };',
  '\t\tAAAAAAAAAAAAAAAAAAAA0004 /* Canvas.m in Sources */ = {isa = PBXBuildFile; fileRef = BBBBBBBBBBBBBBBBBBBB0004 /* Canvas.m */; };',
  '/* Begin PBXFileReference section */',
  '\t\tBBBBBBBBBBBBBBBBBBBB0001 /* Canvas.h */ = {isa = PBXFileReference; lastKnownFileType = sourcecode.c.h; name = Canvas.h; path = DrawKit/Canvas.h; sourceTree = SOURCE_ROOT; };',
  '\t\tBBBBBBBBBBBBBBBBBBBB0002 /* CanvasPrivate.h */ = {isa = PBXFileReference; lastKnownFileType = sourcecode.c.h; path = DrawKit/CanvasPrivate.h; sourceTree = SOURCE_ROOT; };',
  '\t\tBBBBBBBBBBBBBBBBBBBB0003 /* Scratch.h */ = {isa = PBXFileReference; lastKnownFileType = sourcecode.c.h; path = DrawKit/Scratch.h; sourceTree = SOURCE_ROOT; };',
  '\t\tBBBBBBBBBBBBBBBBBBBB0004 /* Canvas.m */ = {isa = PBXFileReference; lastKnownFileType = sourcecode.c.objc; path = DrawKit/Canvas.m; sourceTree = SOURCE_ROOT; };',
  '/* Begin PBXHeadersBuildPhase section */',
  '\t\tCCCCCCCCCCCCCCCCCCCC0001 /* Headers */ = {',
  '\t\t\tisa = PBXHeadersBuildPhase;',
  '\t\t\tbuildActionMask = 2147483647;',
  '\t\t\tfiles = (',
  '\t\t\t\tAAAAAAAAAAAAAAAAAAAA0001 /* Canvas.h in Headers */,',
  '\t\t\t\tAAAAAAAAAAAAAAAAAAAA0002 /* CanvasPrivate.h in Headers */,',
  '\t\t\t\tAAAAAAAAAAAAAAAAAAAA0003 /* Scratch.h in Headers */,',
  '\t\t\t);',
  '\t\t};',
  '/* Begin PBXNativeTarget section */',
  '\t\tDDDDDDDDDDDDDDDDDDDD0001 /* DrawKit-iOS */ = {',
  '\t\t\tisa = PBXNativeTarget;',
  '\t\t\tbuildConfigurationList = EEEEEEEEEEEEEEEEEEEE0001 /* Build configuration list for PBXNativeTarget "DrawKit-iOS" */;',
  '\t\t\tbuildPhases = (',
  '\t\t\t\tCCCCCCCCCCCCCCCCCCCC0001 /* Headers */,',
  '\t\t\t);',
  '\t\t\tname = "DrawKit-iOS";',
  '\t\t\tproductName = "DrawKit-iOS";',
  '\t\t\tproductType = "com.apple.product-type.framework";',
  '\t\t};',
  '\t\tDDDDDDDDDDDDDDDDDDDD0002 /* Demo */ = {',
  '\t\t\tisa = PBXNativeTarget;',
  '\t\t\tbuildPhases = (',
  '\t\t\t);',
  '\t\t\tname = Demo;',
  '\t\t\tproductType = "com.apple.product-type.application";',
  '\t\t};',
  '/* Begin XCBuildConfiguration section */',
  '\t\tFFFFFFFFFFFFFFFFFFFF0001 /* Release */ = {',
  '\t\t\tisa = XCBuildConfiguration;',
  '\t\t\tbuildSettings = {',
  '\t\t\t\tPRODUCT_NAME = DrawKit;',
  '\t\t\t};',
  '\t\t\tname = Release;',
  '\t\t};',
  '/* Begin XCConfigurationList section */',
  '\t\tEEEEEEEEEEEEEEEEEEEE0001 /* Build configuration list for PBXNativeTarget "DrawKit-iOS" */ = {',
  '\t\t\tisa = XCConfigurationList;',
  '\t\t\tbuildConfigurations = (',
  '\t\t\t\tFFFFFFFFFFFFFFFFFFFF0001 /* Release */,',
  '\t\t\t);',
  '\t\t};',
  '\t};',
  '}',
].join('\n');

const PROVIDER = {
  // A pod: a podspec with a private-header glob, an umbrella header, a category on somebody else's class.
  'kit/ShapeKit.podspec': "Pod::Spec.new do |s|\n  s.name = 'ShapeKit'\n  s.source_files = 'ShapeKit/**/*.{h,m}'\n  s.private_header_files = 'ShapeKit/Private/*.h'\nend\n",
  'kit/ShapeKit/ShapeKit.h': '#import "Shape.h"\n#import "UIView+Shape.h"\n',
  'kit/ShapeKit/Shape.h': SHAPE_H,
  'kit/ShapeKit/UIView+Shape.h': '#import <UIKit/UIKit.h>\n@interface UIView (Shape)\n- (void)sk_draw;\n@end\n',
  'kit/ShapeKit/Private/ShapeCache.h': '#import "Shape.h"\n@interface ShapeCache : NSObject\n@end\n',
  'kit/ShapeKit/Shape.m': '#import "Shape.h"\n#import "ShapeCache.h"\n@implementation Shape\n- (void)draw { [ShapeCache new]; }\n@end\n',
  'kit/ShapeKit/fast_math.h': '#ifndef FAST_MATH_H\n#define FAST_MATH_H\n#include <math.h>\ndouble fast_sqrt(double x);\n#endif\n',
  'kit/Example/AppDelegate.h': '#import <UIKit/UIKit.h>\n@interface AppDelegate : NSObject\n@end\n',
  // An Xcode framework with no podspec.
  'draw/DrawKit.xcodeproj/project.pbxproj': PBX,
  'draw/DrawKit/Canvas.h': '#import <Foundation/Foundation.h>\n@interface Canvas : NSObject\n@end\n',
  'draw/DrawKit/CanvasPrivate.h': '#import "Canvas.h"\n@interface CanvasState : NSObject\n@end\n',
  'draw/DrawKit/Scratch.h': '#import "Canvas.h"\n@interface Scratch : NSObject\n@end\n',
  // Headers no build file covers.
  'Frameworks/PlainKit/Widget.h': '@interface Widget : NSObject\n@end\n',
  'Frameworks/PlainKit/Widget-Internal.h': '@interface WidgetGuts : NSObject\n@end\n',
  // Not Objective-C.
  'tools/plot.m': 'function plot(x)\n  disp(x)\nend\n',
};

describe('an index as libraries', () => {
  const idx = fakeIndex(PROVIDER, '.provider');
  const x = extractObjcExports(idx);

  it('a library per podspec and per Xcode framework target; what is left, by directory', () => {
    assert.deepEqual([...x.libraries.keys()].sort(), ['DrawKit', 'Frameworks/PlainKit', 'ShapeKit', 'kit/Example']);
    assert.deepEqual(x.libraries.get('ShapeKit').by, ['podspec']);
    assert.deepEqual(x.libraries.get('DrawKit').by, ['xcode']);
    assert.equal(x.libraries.get('Frameworks/PlainKit').manifest, false);
    assert.equal(x.fallback, 2);
    assert.equal(x.manifests, 2);
  });

  it('a unit is a header; a private header is restricted, with the build file that says so', () => {
    const L = x.libraries.get('ShapeKit');
    assert.deepEqual([...L.units.keys()].sort(), ['Shape.h', 'ShapeCache.h', 'ShapeKit.h', 'UIView+Shape.h']);
    assert.equal(L.units.get('ShapeCache.h').restricted, 'private header (podspec private_header_files)');
    assert.equal(L.units.get('Shape.h').restricted, null);
    assert.equal(L.units.get('ShapeKit.h').alias, 'umbrella', 'declares nothing of its own and imports the library\'s headers');
    assert.equal(L.units.get('Shape.h').alias, null);
    assert.equal(L.units.get('UIView+Shape.h').names.get('UIView (Shape)').kind, 'category');
    const D = x.libraries.get('DrawKit');
    assert.equal(D.units.get('CanvasPrivate.h').restricted, 'private header (Xcode project)');
    assert.match(D.units.get('Scratch.h').names.get('Scratch').private, /project header/);
    assert.equal(D.units.get('Canvas.h').names.get('Canvas').private, undefined);
    assert.equal(x.libraries.get('Frameworks/PlainKit').units.get('Widget-Internal.h').restricted, 'named as private');
  });

  it('a header that is plain C stays with the C/C++ reader, and an Objective-C one leaves it', () => {
    const own = objcHeaderPaths(idx);
    assert.ok(own.has('kit/ShapeKit/Shape.h') && !own.has('kit/ShapeKit/fast_math.h'));
    const c = extractCExports(idx);
    assert.ok(c.headers.has('kit/ShapeKit/fast_math.h'));
    assert.ok(!c.headers.has('kit/ShapeKit/Shape.h'), 'not listed twice');
  });

  it('a link to a header, stored by an archive as a one-line file, is a header to neither reader', () => {
    const linked = fakeIndex({ 'kit/include/ShapeKit/Shape.h': '../../ShapeKit/Shape.h\n', 'kit/ShapeKit/Shape.h': SHAPE_H, 'kit/plain/one.h': 'int one(void);\n' });
    assert.deepEqual([...headerLinkStubs(linked)], ['kit/include/ShapeKit/Shape.h']);
    assert.ok(!extractCExports(linked).headers.has('kit/include/ShapeKit/Shape.h'));
    assert.ok(extractCExports(linked).headers.has('kit/plain/one.h'));
    assert.deepEqual([...extractObjcExports(linked).libraries.keys()], ['kit/ShapeKit']);
  });

  it('a MATLAB .m is not Objective-C; an implementation file belongs to the library of the headers beside it', () => {
    assert.ok(!x.parsed.has('tools/plot.m'));
    assert.equal(x.fileLibrary.get('kit/ShapeKit/Shape.m'), 'ShapeKit');
  });

  it('the shared layer lists it: rows for the GUI, with a private header as restricted and a project header left out', () => {
    assert.ok(NAMED.some((d) => d.id === 'objc'));
    const recs = namedRecords(idx).filter((r) => r.named === 'objc');
    const by = (n) => recs.find((r) => r.name === n);
    assert.equal(by('Shape').tier, 'declared');
    assert.equal(by('ShapeCache').tier, 'restricted');
    assert.equal(by('UIView (Shape)').kind, 'category');
    assert.equal(by('Scratch'), undefined);
  });
});

describe('the join', () => {
  const B = fakeIndex(PROVIDER, '.provider');
  const A = fakeIndex({
    'app/Main.m': [
      '#import <ShapeKit/Shape.h>',                 // 1: names of the header that the file writes
      '#import <ShapeKit/ShapeKit.h>',              // 2: the umbrella: the whole library
      '#import "UIView+Shape.h"',                   // 3: a category header, quoted, matched by file name
      '#import <ShapeKit/ShapeCache.h>',            // 4: a private header
      '#import <ShapeKit/Gone.h>',                  // 5: not in the library as indexed
      '#import <DrawKit/Scratch.h>',                // 6: a project header
      '#import <PlainKit/Widget.h>',                // 7: a library named by directory
      '#import <Foundation/Foundation.h>',          // 8: no library here
      '#import "Local.h"',                          // 9: nobody's
      '@import DrawKit;',                           // 10
      'void f(void) { Shape *s; ShapeKind k; id<ShapeDelegate> d; ShapeCache *c; Scratch *x; Widget *w; Canvas *v; }',
    ].join('\n'),
    'app/Quiet.m': '#import <ShapeKit/Shape.h>\nvoid g(void) { }\n',
  }, '.app');
  const d = namedById('objc');
  const libs = d.read(B).libraries;
  const ctx = linkObjc(libs);
  const rows = objcImportRows(A);
  const at = (line, file = 'app/Main.m') => resolveObjcImport(ctx, rows.find((r) => r.file === file && r.line === line));
  const brief = (vs) => vs.map((v) => `${v.verdict} ${v.library} ${v.unit} ${v.name || '-'}`).sort();

  it('<Lib/Header.h>: the names of that header the file writes', () => {
    assert.deepEqual(brief(at(1)), ['resolved ShapeKit Shape.h NSString (ShapeNames)', 'resolved ShapeKit Shape.h Shape', 'resolved ShapeKit Shape.h ShapeDelegate', 'resolved ShapeKit Shape.h ShapeKind']);
  });

  it('an umbrella header stands for the public headers of the library, and brings no category or private header with it', () => {
    assert.deepEqual(brief(at(2)), ['resolved ShapeKit Shape.h Shape', 'resolved ShapeKit Shape.h ShapeDelegate', 'resolved ShapeKit Shape.h ShapeKind']);
  });

  it('a quoted import is matched by file name; a category is counted where its header is imported', () => {
    assert.deepEqual(brief(at(3)), ['resolved ShapeKit UIView+Shape.h UIView (Shape)']);
  });

  it('a private header is restricted, a project header private, a missing header not found', () => {
    const r = at(4); assert.deepEqual(brief(r), ['restricted ShapeKit ShapeCache.h ShapeCache']); assert.match(r[0].marker, /podspec/);
    assert.deepEqual(brief(at(5)), ['notfound ShapeKit Gone.h -']);
    assert.deepEqual(brief(at(6)), ['private DrawKit Scratch.h Scratch']);
  });

  it('a library named by its directory is matched by the directory name, and says so', () => {
    const r = at(7); assert.deepEqual(brief(r), ['resolved Frameworks/PlainKit Widget.h Widget']); assert.equal(r[0].guessed, true);
  });

  it('an import of nothing indexed gives no verdict; @import is the whole library, public names only', () => {
    assert.deepEqual(at(8), []); assert.deepEqual(at(9), []);
    assert.deepEqual(brief(at(10)), ['resolved DrawKit Canvas.h Canvas']);
  });

  it('a header from which no name is written is package level, and a category alone does not hide that', () => {
    assert.deepEqual(brief(at(1, 'app/Quiet.m')), ['resolved ShapeKit Shape.h NSString (ShapeNames)']);
    const only = resolveObjcImport(ctx, { form: 'angle', lib: 'DrawKit', header: 'Canvas.h', ids: [], file: 'z.m', line: 1 });
    assert.deepEqual(brief(only), ['bound DrawKit Canvas.h -']);
  });

  it('a header of macros only is not an umbrella: importing it brings nothing else of the library', () => {
    const m = fakeIndex({ 'k/Kit.podspec': "s.name = 'Kit'\ns.source_files = 'Kit/*.h'", 'k/Kit/Thing.h': '@interface Thing : NSObject\n@end\n',
      'k/Kit/KitMacros.h': '#import <Foundation/Foundation.h>\n#define KIT_LOG(x) NSLog(x)\n' });
    const c3 = linkObjc(extractObjcExports(m).libraries);
    const r = resolveObjcImport(c3, { form: 'angle', lib: 'Kit', header: 'KitMacros.h', ids: ['Thing', 'KIT_LOG'], file: 'z.m', line: 1 });
    assert.deepEqual(brief(r), ['bound Kit KitMacros.h -']);
    assert.match(r[0].why, /macros/);
  });

  it('the imports of a file under Pods/ or Carthage/ are the dependency\'s own, not rows of the project', () => {
    const app = fakeIndex({ 'App/Main.m': '#import <ShapeKit/Shape.h>\nShape *s;\n', 'Example/Pods/ShapeKit/ShapeKit/Shape.m': '#import "Shape.h"\n@implementation Shape\n@end\n',
      'Carthage/Checkouts/Other/Other.m': '#import <ShapeKit/Shape.h>\n@implementation Other\n@end\n' });
    assert.deepEqual(objcImportRows(app).map((r) => r.file), ['App/Main.m']);
  });

  it('two directories of one name: the one holding the header is taken, and with no header to tell them apart, neither', () => {
    const two = fakeIndex({ 'Frameworks/Kit/Thing.h': '@interface Thing : NSObject\n@end\n', 'PrivateFrameworks/Kit/Other.h': '@interface Other : NSObject\n@end\n' });
    const c4 = linkObjc(extractObjcExports(two).libraries);
    const r = resolveObjcImport(c4, { form: 'angle', lib: 'Kit', header: 'Thing.h', ids: ['Thing', 'Other'], file: 'z.m', line: 1 });
    assert.deepEqual(brief(r), ['resolved Frameworks/Kit Thing.h Thing']);
    assert.deepEqual(resolveObjcImport(c4, { form: 'module', lib: 'Kit', header: null, ids: ['Thing', 'Other'], file: 'z.m', line: 2 }), []);
  });

  it('a file name two libraries share is not judged', () => {
    const two = fakeIndex({ 'a/One.podspec': "s.name = 'One'\ns.source_files = 'src/*.h'", 'a/src/Common.h': '@interface C1 : NSObject\n@end\n',
      'b/Two.podspec': "s.name = 'Two'\ns.source_files = 'src/*.h'", 'b/src/Common.h': '@interface C2 : NSObject\n@end\n' });
    const c2 = linkObjc(extractObjcExports(two).libraries);
    assert.deepEqual(resolveObjcImport(c2, { form: 'quoted', lib: null, header: 'Common.h', ids: ['C1'], file: 'z.m', line: 1 }), []);
  });

  it('through a catalog and back, the join says the same', () => {
    const cat = { libraries: namedCatalogEntries(B, { indexName: '.provider' }) };
    assert.ok(cat.libraries['objc:ShapeKit'] && cat.libraries['objc:DrawKit'] && cat.libraries['objc:.provider/Frameworks/PlainKit']);
    assert.equal(cat.libraries['objc:ShapeKit'].units['ShapeCache.h'].restricted, 'private header (podspec private_header_files)');
    const live = joinNamed(d, libs, rows);
    const baked = joinNamed(d, librariesFromCatalog(d, cat), rows);
    const flat = (r) => [...r.joined.values()].map((j) => `${j.verdict} ${j.unit} ${j.name || '-'} ${j.siteCount}`).sort();
    assert.deepEqual(flat(baked), flat(live));
    assert.equal(live.verdicts.resolved.find((j) => j.name === 'Shape').siteCount, 2, 'line 1 and the umbrella on line 2');
  });

  it('--bom with a catalog: an import of a catalogued framework is answered at library level', () => {
    const ask = catalogPlatformClassifier({ libraries: namedCatalogEntries(B, { indexName: '.provider' }) });
    assert.equal(ask({ lang: 'c', module: 'ShapeKit/Shape.h', relative: false }).library, 'ShapeKit');
    assert.equal(ask({ lang: 'c', module: 'DrawKit', objcModule: true, relative: false }).cls, 'catalogued');
    assert.equal(ask({ lang: 'c', module: 'PlainKit/Widget.h', relative: false }).library, 'Frameworks/PlainKit');
    assert.equal(ask({ lang: 'c', module: 'PlainKit/Nope.h', relative: false }), null, 'a directory is taken only with the header in it');
    assert.equal(ask({ lang: 'c', module: 'Foundation/Foundation.h', relative: false }), null);
    assert.equal(ask({ lang: 'c', module: 'Shape.h', relative: true }), null);
  });

  it('a library is not its own user: its implementation file imports its own headers', () => {
    const own = objcImportRows(B).find((r) => r.file === 'kit/ShapeKit/Shape.m' && r.header === 'Shape.h');
    assert.equal(own.from, 'ShapeKit');
    assert.ok(resolveObjcImport(ctx, own).every((v) => v.library === 'ShapeKit'));
  });
});
