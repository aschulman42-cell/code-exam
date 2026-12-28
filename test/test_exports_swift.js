// Copyright (c) 2026 Andrew Schulman. All rights reserved.
// test_exports_swift.js — Swift in the export catalog: targets of a Package.swift as libraries, public top-level names, and the join by import
//
// exports-catalog-swift-scala (2026-12-28). The Swift sources here are written
// by hand for the test.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { swiftClean, swiftDeclarations, swiftPackageTargets, extractSwiftExports, swiftImportRows, linkSwift, resolveSwiftImport } from '../src/core/exports-swift.js';
import { NAMED, namedById, namedCatalogEntries, librariesFromCatalog, joinNamed, namedRecords } from '../src/core/exports-named.js';
import { catalogPlatformClassifier } from '../src/core/import-join.js';

function fakeIndex(files, indexPath = '.fake') {
  const fileLines = new Map();
  for (const [fp, text] of Object.entries(files)) fileLines.set(fp, text.split('\n'));
  return { fileLines, indexPath, files: fileLines, functionIndex: {} };
}

const PACKAGE = [
  '// swift-tools-version:5.9',
  'import PackageDescription',
  'let package = Package(',
  '  name: "Shapes",',
  '  products: [.library(name: "ShapesKit", targets: ["ShapeCore"])],',
  '  targets: [',
  '    .target(name: "ShapeCore"),',
  '    .target(',
  '      name: "ShapeIO",',
  '      dependencies: [.target(name: "ShapeCore"), .product(name: "Logging", package: "swift-log")],',
  '      path: "Custom/IO"),',
  '    .executableTarget(name: "shapes", dependencies: ["ShapeCore"]),',
  '    .testTarget(name: "ShapeCoreTests", dependencies: ["ShapeCore"]),',
  '    // .target(name: "Removed"),',
  '  ]',
  ')',
].join('\n');

const CORE = [
  'import Foundation',
  '',
  '/* a block comment with public struct Hidden { } */',
  'public struct Circle {',
  '    public var radius: Double',
  '    public struct Nested { }',
  '    func area() -> Double { 0 }',
  '}',
  'open class Shape { }',
  'struct Internal { }',
  'package struct PackageOnly { }',
  'private struct Secret { }',
  'public protocol Drawable { }',
  'public typealias Radius = Double',
  'public func draw(_ s: Shape) { }',
  'public let defaultRadius = 1.0',
  '@_spi(Testing) public struct Probe { }',
  '@available(macOS 13, *)',
  'public actor Painter { }',
  'public extension String { var shape: String { self } }',
  'let text = "public struct InString { }"',
  'let multi = """',
  'public struct InTriple { }',
  '"""',
  'public final class Canvas { }',
].join('\n');

const files = {
  'pkg/Package.swift': PACKAGE,
  'pkg/Sources/ShapeCore/Core.swift': CORE,
  'pkg/Custom/IO/Reader.swift': 'import ShapeCore\npublic struct Reader { let c: Circle; let s: Shape }\n',
  'pkg/Sources/shapes/main.swift': 'import ShapeCore\nimport ShapeIO\nlet r = Reader()\ndraw(Shape())\n',
  'pkg/Tests/ShapeCoreTests/CoreTests.swift': '@testable import ShapeCore\nimport struct ShapeCore.Circle\nimport struct ShapeCore.Missing\nfinal class CoreTests { let i = Internal(); let c = Circle(radius: 1) }\n',
  'app/Sources/View.swift': 'import ShapeCore\nimport ShapeIO\npublic struct View { }\nlet x = 1\n',
  'app/Sources/Sub/More.swift': 'public struct More { }\n',
};

describe('Swift: what a file declares', () => {
  it('comments and strings are emptied, over several lines', () => {
    const c = swiftClean(['let a = "x // y" // tail', '/* a', 'b */ let z = 1', 'let r = #"raw "quoted" text"# + "s"']);
    assert.equal(c[0].trim(), 'let a = ""');
    assert.equal(c[1], '');
    assert.equal(c[2].trim(), 'let z = 1');
    assert.doesNotMatch(c[3], /quoted|raw/);
  });
  const d = swiftDeclarations(CORE.split('\n'));
  const by = Object.fromEntries(d.names.map((n) => [n.name, n]));
  it('top-level names with their access; members, nested types, extensions, strings and comments are not names', () => {
    for (const n of ['Circle', 'Shape', 'Drawable', 'Radius', 'draw', 'defaultRadius', 'Painter', 'Canvas', 'Probe']) assert.equal(by[n] && by[n].vis, 'public', n);
    assert.equal(by.Internal.vis, 'internal');
    assert.equal(by.PackageOnly.vis, 'package');
    for (const n of ['Secret', 'Nested', 'Hidden', 'InString', 'InTriple', 'String', 'radius', 'area', 'text']) assert.ok(!by[n] || (n === 'text' && by[n].vis === 'internal'), n);
    assert.equal(by.Probe.spi, '@_spi(Testing)');
    assert.equal(by.Circle.kind, 'struct'); assert.equal(by.Painter.kind, 'actor'); assert.equal(by.draw.kind, 'func');
    assert.equal(by.Painter.line, 19);
  });
  it('a Package.swift\'s targets, with a path where one is given; a commented-out target is not one', () => {
    const t = swiftPackageTargets(PACKAGE.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n'));
    assert.deepEqual(t.map((x) => [x.name, x.kind, x.path]), [['ShapeCore', 'target', null], ['ShapeIO', 'target', 'Custom/IO'], ['shapes', 'executableTarget', null], ['ShapeCoreTests', 'testTarget', null]]);
  });
});

describe('Swift: libraries', () => {
  const x = extractSwiftExports(fakeIndex(files));
  it('a target is a library holding the files under its directory; its one unit is the module', () => {
    assert.deepEqual([...x.libraries.keys()].filter((k) => x.libraries.get(k).manifest).sort(), ['ShapeCore', 'ShapeCoreTests', 'ShapeIO', 'shapes']);
    assert.equal(x.fileLibrary.get('pkg/Custom/IO/Reader.swift'), 'ShapeIO');
    assert.equal(x.libraries.get('ShapeIO').dir, 'pkg/Custom/IO');
    const U = x.libraries.get('ShapeCore').units.get('ShapeCore');
    assert.ok(U && U.names.has('Circle') && !U.names.get('Circle').private);
    assert.equal(U.names.get('Internal').private, 'internal');
    assert.equal(U.names.get('Probe').restricted, '@_spi(Testing)');
    assert.equal(x.libraries.get('shapes').units.get('shapes').main, true);
    assert.equal(x.manifests, 1);
  });
  it('files no Package.swift covers are a library per topmost directory holding Swift files, named by it', () => {
    const L = x.libraries.get('app/Sources');
    assert.ok(L && !L.manifest);
    assert.equal(x.fileLibrary.get('app/Sources/Sub/More.swift'), 'app/Sources', 'a subfolder is the same module, not another');
    assert.ok(L.units.get('Sources').names.has('More'));
    assert.equal(x.fallback, 1);
  });
  it('listed for the GUI and the catalog as exported names; internal names are not rows', () => {
    const recs = namedRecords(fakeIndex(files)).filter((r) => r.named === 'swift');
    const names = recs.filter((r) => r.library === 'ShapeCore').map((r) => r.name).sort();
    assert.deepEqual(names, ['Canvas', 'Circle', 'Drawable', 'Painter', 'Probe', 'Radius', 'Shape', 'defaultRadius', 'draw']);
    assert.equal(recs.find((r) => r.name === 'Probe').tier, 'restricted');
  });
});

describe('Swift: the join', () => {
  const idx = fakeIndex(files);
  const d = namedById('swift');
  const x = extractSwiftExports(idx);
  const rows = swiftImportRows(idx);
  const ctx = linkSwift(x.libraries);
  const of = (file, module, kind = 'import') => resolveSwiftImport(ctx, rows.find((r) => r.file === file && r.module === module && r.kind === kind));

  it('Swift is one of the languages read this way', () => { assert.ok(NAMED.some((n) => n.id === 'swift')); });
  it('an import is joined to the names of the module the file writes', () => {
    const v = of('pkg/Sources/shapes/main.swift', 'ShapeCore');
    assert.deepEqual(v.map((y) => `${y.name}:${y.verdict}`).sort(), ['Shape:resolved', 'draw:resolved']);
    assert.match(v[0].def, /Core\.swift:\d+$/);
  });
  it('with no name of the module written, it is joined to the module alone', () => {
    const v = of('app/Sources/View.swift', 'ShapeIO');
    assert.equal(v.length, 1); assert.equal(v[0].verdict, 'bound'); assert.equal(v[0].name, null);
  });
  it('an internal name is reported only under @testable import, and says so', () => {
    const v = of('pkg/Tests/ShapeCoreTests/CoreTests.swift', 'ShapeCore');
    const i = v.find((y) => y.name === 'Internal');
    assert.equal(i.verdict, 'private'); assert.match(i.why, /@testable import/);
    assert.ok(!of('pkg/Custom/IO/Reader.swift', 'ShapeCore').some((y) => y.verdict === 'private'));
  });
  it('import struct M.Name names it outright; a name that is not there is not found', () => {
    const rs = rows.filter((r) => r.kind === 'named');
    assert.equal(resolveSwiftImport(ctx, rs.find((r) => r.name === 'Circle'))[0].verdict, 'resolved');
    assert.equal(resolveSwiftImport(ctx, rs.find((r) => r.name === 'Missing'))[0].verdict, 'notfound');
  });
  it('a module no library here is gives nothing', () => { assert.deepEqual(of('pkg/Sources/ShapeCore/Core.swift', 'Foundation'), []); });
  it('a catalog entry per target, keyed by its name, joins the same way with no index', () => {
    const entries = namedCatalogEntries(idx, { indexName: '.shapes' });
    assert.ok(entries['swift:ShapeCore'] && entries['swift:ShapeCore'].exportCount === 9);
    assert.ok(entries['swift:.shapes/app/Sources'], 'a library named by directory carries the index in its key');
    const libs = librariesFromCatalog(d, { libraries: JSON.parse(JSON.stringify(entries)) });
    const r = joinNamed(d, libs, rows.filter((y) => y.file === 'pkg/Sources/shapes/main.swift'));
    assert.equal(r.verdicts.resolved.length, 3, 'Shape, draw, Reader');
  });
  it('--bom with a catalog classes an import of a catalogued module', () => {
    const entries = namedCatalogEntries(idx, { indexName: '.shapes' });
    const classify = catalogPlatformClassifier({ libraries: entries });
    const hit = classify({ lang: 'swift', module: 'ShapeCore', target: 'ShapeCore' });
    assert.ok(hit && hit.cls === 'catalogued' && hit.library === 'ShapeCore');
    assert.equal(classify({ lang: 'swift', module: 'Nope', target: 'Nope' }), null);
  });
});
