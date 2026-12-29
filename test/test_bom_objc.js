// test_bom_objc.js — --bom and the imports join on Objective-C: source files read, Pods/Carthage, Apple frameworks, CocoaPods manifests
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
// Fixtures are hand-written; the library names (SomeImageKit, OtherKit, ...)
// are invented. Only Apple framework names are real.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { classifyImports, corpusFacts, manifestDeps } from '../src/core/imports.js';
import { doBom, doImports } from '../src/commands/imports.js';
import { CATALOG_VERSION } from '../src/core/import-join.js';
import { DEFAULT_EXTENSIONS } from '../src/utils.js';

const mk = (files) => ({
  indexPath: '.fixture',
  fileLines: new Map(Object.entries(files).map(([f, t]) => [f, t.split('\n')])),
});
const classify = (files) => classifyImports(mk(files)).rows;
const row = (rows, file, module) => {
  const r = rows.find((x) => x.file === file && x.module === module);
  assert.ok(r, `no import row for ${module} in ${file}`);
  return r;
};
const capture = (fn) => {
  const out = [];
  const orig = console.log, origErr = console.error;
  console.log = (s = '') => out.push(String(s));
  console.error = () => {};
  try { fn(); } finally { console.log = orig; console.error = origErr; }
  return out.join('\n');
};

describe('Objective-C source files are read for imports', () => {
  it('reads #import and @import in .m, .mm and .pch files', () => {
    const rows = classify({
      'App/A.m': '#import <UIKit/UIKit.h>',
      'App/B.mm': '#include <vector>',
      'App/App-Prefix.pch': '#import <Foundation/Foundation.h>\n@import UIKit;',
    });
    assert.equal(rows.length, 4);
    assert.ok(rows.every((r) => r.lang === 'c'));
  });

  it('does not count a .m file with no import lines (MATLAB uses .m too)', () => {
    const { filesByLang } = classifyImports(mk({ 'a/plot.m': 'function y = plot(x)\n  y = x;\nend' }));
    assert.deepEqual(filesByLang, {});
  });

  it('.pch is in the default extensions', () => {
    assert.ok(DEFAULT_EXTENSIONS.has('.pch'));
  });
});

describe('Pods and Carthage directories are not the project\'s own code', () => {
  const files = {
    'App/A.m': '#import <SomeImageKit/SKManager.h>\n#import "SKCache.h"',
    'Pods/SomeImageKit/SomeImageKit/SKManager.h': '#import "SKCache.h"',
    'Pods/SomeImageKit/SomeImageKit/SKCache.h': '',
    'Pods/OtherKit/OKView.m': '#import <SomeImageKit/SKManager.h>',
    'App/B.m': '#import <CartKit/CKThing.h>',
    'Carthage/Checkouts/CartKit/CartKit/CKThing.h': '',
  };
  const rows = classify(files);

  it('classes an import of a Pods file from outside that pod as vendored, naming the library', () => {
    for (const mod of ['SomeImageKit/SKManager.h', 'SKCache.h']) {
      const r = row(rows, 'App/A.m', mod);
      assert.equal(r.cls, 'vendored', mod);
      assert.match(r.clsSource, /SomeImageKit/);
      assert.match(r.clsSource, /Pods\/SomeImageKit/);
    }
  });

  it('keeps imports inside one pod internal, and another pod\'s import of it vendored', () => {
    assert.equal(row(rows, 'Pods/SomeImageKit/SomeImageKit/SKManager.h', 'SKCache.h').cls, 'internal');
    assert.equal(row(rows, 'Pods/OtherKit/OKView.m', 'SomeImageKit/SKManager.h').cls, 'vendored');
  });

  it('does the same for Carthage', () => {
    const r = row(rows, 'App/B.m', 'CartKit/CKThing.h');
    assert.equal(r.cls, 'vendored');
    assert.match(r.clsSource, /CartKit/);
  });

  it('lists each install directory once as a vendored subtree', () => {
    const subtrees = [...corpusFacts(mk(files)).vendorSubtrees.keys()].sort();
    assert.deepEqual(subtrees, ['Carthage', 'Pods']);
  });

  it('names the library\'s own directory, not a header link under Pods/Headers', () => {
    const r = row(classify({
      'Pods/Headers/Private/SomeImageKit/SKManager.h': '',
      'Pods/SomeImageKit/Classes/SKManager.h': '',
      'App/A.m': '#import <SomeImageKit/SKManager.h>',
    }), 'App/A.m', 'SomeImageKit/SKManager.h');
    assert.match(r.clsSource, /Pods\/SomeImageKit\//);
  });

  it('names the podspec or Podfile before a lockfile as where a pod is declared', () => {
    const r = classify({ 'Podfile.lock': 'PODS:\n  - SomeImageKit (1.0)', 'x.podspec': "s.dependency 'SomeImageKit'", 'a.m': '@import SomeImageKit;' });
    assert.match(r[0].clsSource, /x\.podspec/);
  });

  it('prefers the project\'s own header over an installed one of the same name', () => {
    const r = row(classify({
      'Pods/SomeImageKit/Util.h': '',
      'App/Util.h': '',
      'App/A.m': '#import "Util.h"',
    }), 'App/A.m', 'Util.h');
    assert.equal(r.cls, 'internal');
  });

  it('classes an @import of an installed, undeclared pod as vendored', () => {
    const r = row(classify({
      'Pods/SomeImageKit/SKManager.h': '',
      'App/A.m': '@import SomeImageKit;',
    }), 'App/A.m', 'SomeImageKit');
    assert.equal(r.cls, 'vendored');
  });
});

describe('Apple frameworks written as angle includes are platform', () => {
  const frameworks = ['Foundation', 'UIKit', 'XCTest', 'AppKit', 'AssetsLibrary', 'CoreGraphics', 'MediaPlayer',
    'Photos', 'QuartzCore', 'ImageIO', 'MobileCoreServices', 'CoreServices', 'WatchKit', 'MapKit', 'WebKit', 'CommonCrypto'];

  it('classes <Framework/Header.h> of a listed framework as stdlib', () => {
    const rows = classify({ 'App/A.m': frameworks.map((f) => `#import <${f}/${f}.h>`).join('\n') });
    for (const r of rows) {
      assert.equal(r.cls, 'stdlib', r.module);
      assert.equal(r.clsSource, 'apple platform framework (angle include)');
    }
  });

  it('classes the SDK system headers as stdlib', () => {
    const rows = classify({ 'App/A.m': ['TargetConditionals.h', 'Availability.h', 'AvailabilityMacros.h', 'objc/runtime.h',
      'libkern/OSAtomic.h', 'mach/mach_time.h', 'dispatch/dispatch.h', 'os/log.h'].map((h) => `#include <${h}>`).join('\n') });
    for (const r of rows) assert.equal(r.cls, 'stdlib', r.module);
  });

  it('does not take an unlisted first segment for Apple\'s, nor a C++ header path, nor a quoted include', () => {
    const rows = classify({ 'src/a.cpp': '#include <ATen/Tensor.h>\n#include <Metal/thing.hpp>' });
    assert.ok(rows.every((r) => r.cls === 'external'));
    const q = classify({ 'src/a.m': '#import "Photos/Mine.h"' });
    assert.equal(q[0].cls, 'internal');
  });

  it('is not captured by an unrelated indexed file of the same basename', () => {
    const rows = classify({ 'shim/UIKit.h': '', 'App/A.m': '#import <UIKit/UIKit.h>' });
    assert.equal(rows[0].cls, 'stdlib');
  });

  it('classes a submodule @import by its framework', () => {
    assert.equal(classify({ 'App/A.m': '@import UIKit.UIGestureRecognizerSubclass;' })[0].cls, 'stdlib');
  });
});

describe('CocoaPods and Carthage manifests are manifests', () => {
  const deps = (name, text) => [...manifestDeps(name, text.split('\n'))].sort();

  it('reads a podspec, whatever the receiver is called', () => {
    assert.deepEqual(deps('MyLib.podspec', [
      "Pod::Spec.new do |spec|", "  spec.name = 'MyLib'", "  spec.dependency 'SomeImageKit', '~> 1.0'",
      '  ss.dependency "OtherKit/Core"', "  # s.dependency 'Commented'", 'end'].join('\n')), ['OtherKit', 'SomeImageKit']);
  });

  it('reads Podfile, Podfile.lock, Cartfile and Cartfile.resolved', () => {
    assert.deepEqual(deps('Podfile', "  pod 'SomeImageKit'\n  pod \"OtherKit/Sub\", '~> 2'\n  # pod 'No'"), ['OtherKit', 'SomeImageKit']);
    assert.deepEqual(deps('Podfile.lock', ['PODS:', '  - SomeImageKit (3.7.5):', '    - SomeImageKit/Core (= 3.7.5)',
      '  - "OtherKit+Extra (1.0)"', '', 'DEPENDENCIES:', '  - ThirdKit (from `https://example.invalid/x.git`)', '',
      'SPEC CHECKSUMS:', '  NotAPod: 123'].join('\n')), ['OtherKit+Extra', 'SomeImageKit', 'ThirdKit']);
    assert.deepEqual(deps('Cartfile', 'github "someone/CartKit" ~> 1.0\ngit "https://example.invalid/group/GitKit.git"'), ['CartKit', 'GitKit']);
    assert.deepEqual(deps('Cartfile.resolved', 'github "someone/CartKit" "1.0.0"'), ['CartKit']);
  });

  const files = {
    'Podfile': "pod 'MyApp', :path => '../'\npod 'SomeImageKit'",
    'MyApp.podspec': "s.name = 'MyApp'\ns.dependency 'OtherKit'",
    'Pods/SomeImageKit/SKManager.h': '',
    'Pods/Transitive/TRThing.h': '',
    'MyApp/Mine.h': '',
    'App/A.m': ['#import <SomeImageKit/SKManager.h>', '#import "SKManager.h"', '@import OtherKit;',
      '#import <OtherKit/OKView.h>', '#import <Transitive/TRThing.h>', '#import <MyApp/Mine.h>'].join('\n'),
  };
  const rows = classify(files);

  it('classes an import of a declared pod third-party, ahead of the Pods copy (as package.json is ahead of node_modules)', () => {
    for (const mod of ['SomeImageKit/SKManager.h', 'SKManager.h', 'OtherKit', 'OtherKit/OKView.h']) {
      assert.equal(row(rows, 'App/A.m', mod).cls, 'third-party', mod);
    }
    assert.match(row(rows, 'App/A.m', 'SomeImageKit/SKManager.h').clsSource, /declared in an indexed Podfile.*SomeImageKit/);
    assert.equal(row(rows, 'App/A.m', 'Transitive/TRThing.h').cls, 'vendored');
  });

  it('does not count the project\'s own pod as a third party', () => {
    assert.equal(row(rows, 'App/A.m', 'MyApp/Mine.h').cls, 'internal');
    assert.ok(![...corpusFacts(mk(files)).podKeys.keys()].includes('myapp'));
  });

  it('keeps pod names out of the other languages: a JavaScript import of the same name is not declared by a Podfile', () => {
    const js = classify({ Podfile: "pod 'React'", 'web/a.js': "import React from 'react';" });
    assert.equal(js[0].cls, 'external');
  });

  it('classes a Swift import of a declared pod third-party', () => {
    assert.equal(classify({ Podfile: "pod 'SomeImageKit'", 'App/a.swift': 'import SomeImageKit' })[0].cls, 'third-party');
  });

  it('--bom does not say no manifest was indexed when a podspec or Podfile is', () => {
    const out = capture(() => doBom(mk(files), { _explicit: new Set() }));
    assert.doesNotMatch(out, /No package manifest indexed/);
    assert.match(out, /Podfile — \d+ declared/);
  });

  it('the no-manifest note names what is read and asks for no --add-extensions', () => {
    const out = capture(() => doBom(mk({ 'a.m': '#import <Foo/Foo.h>' }), { _explicit: new Set() }));
    assert.match(out, /No package manifest indexed/);
    assert.match(out, /podspec, Podfile/);
    assert.doesNotMatch(out, /need --add-extensions \.toml/);
  });
});

describe('an imports join that finds nothing says how big the catalog was', () => {
  const join = (names, extra = {}) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-bomobjc-'));
    const file = path.join(dir, 'cat.json');
    const libraries = Object.fromEntries(names.map((n) => [n, { index: '.lib', exports: {} }]));
    fs.writeFileSync(file, JSON.stringify({ version: CATALOG_VERSION, libraries }));
    try { return { file, out: capture(() => doImports(mk({ 'a.py': 'import os' }), { imports: file, _explicit: new Set(), ...extra })) }; }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
  };

  it('names the catalog and the number of libraries in it', () => {
    const { file, out } = join(['aa', 'bb']);
    assert.ok(out.includes(`None of the 2 libraries in ${file} is imported by A.`), out);
    assert.match(out, /0 distinct \(library, name\) from the 2 libraries in the catalog/);
    assert.doesNotMatch(out, /any catalogued library|across 0/);
  });

  it('reads for a one-library catalog', () => {
    const { file, out } = join(['aa']);
    assert.ok(out.includes(`The 1 library in ${file} is not imported by A.`), out);
  });
});
