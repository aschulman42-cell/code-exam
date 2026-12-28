// Copyright (c) 2026 Andrew Schulman. All rights reserved.
// test_imports_swift_scala.js — Swift and Scala import statements, read for --census-imports and --bom, and how each is classed
//
// exports-catalog-swift-scala (2026-12-28). Until this change neither language
// had an import reader, so both reports left their files out. The source files
// here are written by hand for the test.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractSwiftImports, extractScalaImports, extractImports, classifyImports, isSwiftFile, isScalaFile } from '../src/core/imports.js';

function fakeIndex(files, indexPath = '.fake') {
  const fileLines = new Map();
  for (const [fp, text] of Object.entries(files)) fileLines.set(fp, text.split('\n'));
  return { fileLines, indexPath, files: fileLines, functionIndex: {} };
}
const by = (rows) => Object.fromEntries(rows.map((r) => [r.target, r]));

describe('Swift import statements', () => {
  const rows = extractSwiftImports([
    'import Foundation',
    '@testable import OpenClawKit',
    '@preconcurrency import Network',
    '@_exported import AppCore',
    'import struct Charts.BarMark',
    'import UIKit.UIGestureRecognizerSubclass',
    '// import Commented',
    'let s = "import NotAnImport"',
    '    import Indented',
  ], 'Sources/App/main.swift');

  it('reads the module of each form, with the name when the statement gives one', () => {
    const t = by(rows);
    assert.deepEqual(rows.map((r) => r.target), ['Foundation', 'OpenClawKit', 'Network', 'AppCore', 'Charts.BarMark', 'UIKit.UIGestureRecognizerSubclass', 'Indented']);
    assert.equal(t['Charts.BarMark'].module, 'Charts');
    assert.equal(t['Charts.BarMark'].name, 'BarMark');
    assert.equal(t['UIKit.UIGestureRecognizerSubclass'].module, 'UIKit');
    assert.equal(t.OpenClawKit.testable, true);
    assert.ok(rows.every((r) => r.lang === 'swift' && r.file === 'Sources/App/main.swift'));
    assert.equal(t.Foundation.line, 1);
  });

  it('a .swift file is routed to it', () => {
    assert.ok(isSwiftFile('a/B.swift') && !isSwiftFile('a/B.scala'));
    const { rows: all, filesByLang } = extractImports(fakeIndex({ 'a/B.swift': 'import Foundation\n' }));
    assert.equal(all.length, 1);
    assert.equal(filesByLang.swift, 1);
  });
});

describe('Swift imports classed for the bill of materials', () => {
  const idx = fakeIndex({
    'pkg/Package.swift': [
      '// swift-tools-version:5.9',
      'import PackageDescription',
      'let package = Package(',
      '  name: "App",',
      '  dependencies: [',
      '    .package(url: "https://github.com/apple/swift-argument-parser", from: "1.3.0"),',
      '    .package(url: "https://github.com/steipete/Commander.git", from: "0.2.0"),',
      '  ],',
      '  targets: [',
      '    .target(name: "AppCore", dependencies: [.product(name: "ArgumentParser", package: "swift-argument-parser"), "Commander"]),',
      '    .executableTarget(name: "App", dependencies: ["AppCore"]),',
      '    .testTarget(name: "AppTests", dependencies: ["App"]),',
      '  ]',
      ')',
    ].join('\n'),
    'pkg/Sources/App/main.swift': 'import Foundation\nimport SwiftUI\nimport AppCore\nimport ArgumentParser\nimport Commander\nimport Mystery\nimport Testing\n',
  });
  const { rows, summary } = classifyImports(idx);
  const cls = (m) => rows.find((r) => r.module === m && r.file.endsWith('main.swift')).cls;
  const why = (m) => rows.find((r) => r.module === m && r.file.endsWith('main.swift')).clsSource;

  it('a module that is a target of an indexed Package.swift is internal', () => {
    assert.equal(cls('AppCore'), 'internal');
    assert.match(why('AppCore'), /target of an indexed Package\.swift/);
  });
  it('Apple frameworks and the Swift toolchain\'s own modules are stdlib', () => {
    assert.equal(cls('Foundation'), 'stdlib');
    assert.equal(cls('SwiftUI'), 'stdlib');
    assert.equal(cls('Testing'), 'stdlib');
    assert.equal(rows.find((r) => r.module === 'PackageDescription').cls, 'stdlib');
  });
  it('a product or package the Package.swift depends on is third-party; anything else is external', () => {
    assert.equal(cls('ArgumentParser'), 'third-party');
    assert.match(why('ArgumentParser'), /declared in an indexed Package\.swift/);
    assert.equal(cls('Commander'), 'third-party');
    assert.equal(cls('Mystery'), 'external');
    assert.match(why('Mystery'), /not declared in any indexed Package\.swift/);
    assert.equal(summary.external, 1);
  });
  it('with no Package.swift indexed the reason does not claim one was read', () => {
    const { rows: r2 } = classifyImports(fakeIndex({ 'a/x.swift': 'import Mystery\n' }));
    assert.equal(r2[0].cls, 'external');
    assert.doesNotMatch(r2[0].clsSource, /not declared/);
  });
});

describe('Scala import statements', () => {
  const src = [
    'package org.acme.app',
    'package sub',
    '',
    'import java.util.concurrent.TimeUnit',
    'import scala.collection.mutable',
    'import org.acme.core.{Shape, Circle => Round, _}',
    'import org.acme.core.util._',
    'import org.lib.*',
    'import org.lib.Thing as T',
    'import a.b.C, d.e.F',
    'import org.acme.core.{',
    '  Alpha,',
    '  Beta',
    '}',
    'import org.lib.given',
    'class K(spark: Session) {',
    '  import spark.implicits._',
    '  import testImplicits._',
    '  import K.helper',
    '}',
    'object K { def helper = 1 }',
    '// import not.this',
    'val py = """',
    'import numpy as np',
    '"""',
    'import _root_.io.netty.Channel',
    'import sparkSession.implicits._',
  ];
  const all = extractScalaImports(src, 'm/src/main/scala/K.scala', { includeRelative: true });
  const rows = extractScalaImports(src, 'm/src/main/scala/K.scala');

  it('reads single, braces with rename and wildcard, comma lists, several lines, and the Scala 3 forms', () => {
    const t = all.map((r) => r.target);
    for (const want of ['java.util.concurrent.TimeUnit', 'scala.collection.mutable', 'org.acme.core.Shape', 'org.acme.core.Circle', 'org.acme.core.*',
      'org.acme.core.util.*', 'org.lib.*', 'org.lib.Thing', 'a.b.C', 'd.e.F', 'org.acme.core.Alpha', 'org.acme.core.Beta']) {
      assert.ok(t.includes(want), `${want} in ${t.join(', ')}`);
    }
    const round = all.find((r) => r.target === 'org.acme.core.Circle');
    assert.equal(round.module, 'org.acme.core'); assert.equal(round.name, 'Circle'); assert.equal(round.alias, 'Round');
    assert.equal(all.find((r) => r.target === 'org.lib.Thing').alias, 'T');
    assert.equal(all.find((r) => r.target === 'org.acme.core.util.*').star, true);
    assert.equal(all.find((r) => r.target === 'org.acme.core.Alpha').line, 11, 'the line the statement starts on');
    assert.ok(all.every((r) => r.lang === 'scala'));
  });

  it('each row carries the packages the file is in, for imports written relative to them', () => {
    // Only a package named by a package line is opened: org.acme.app.sub and org.acme.app, not org.acme.
    assert.deepEqual(all[0].scope, ['org.acme.app.sub', 'org.acme.app']);
  });

  it('an import from a value in scope is not an import of a library, and is held back like a relative import', () => {
    const t = rows.map((r) => r.target);
    assert.ok(!t.some((x) => x.startsWith('spark.implicits')), 'spark is a parameter of the class');
    assert.ok(!t.some((x) => x.startsWith('testImplicits')), 'a wildcard import of a single name is a value');
    assert.ok(!t.includes('K.helper'), 'K is an object this file declares');
    assert.ok(all.some((r) => r.target === 'spark.implicits.*' && r.relative));
    assert.ok(t.includes('org.lib.*'));
    assert.ok(!all.some((r) => /numpy/.test(r.target)), 'text inside a """ string is not read');
    assert.ok(!t.some((x) => x.startsWith('sparkSession')), 'a lowerCamel segment is a value, not a package');
    const netty = all.find((r) => r.target === 'io.netty.Channel');
    assert.ok(netty && netty.scope.length === 0, '_root_ is dropped and the import is not read relative to the file');
  });

  it('a .scala file is routed to it', () => {
    assert.ok(isScalaFile('a/B.scala') && isScalaFile('a/build.sc') && !isScalaFile('a/B.java'));
    const { filesByLang } = extractImports(fakeIndex({ 'a/B.scala': 'import a.b.C\n' }));
    assert.equal(filesByLang.scala, 1);
  });
});

describe('Scala imports classed for the bill of materials', () => {
  const idx = fakeIndex({
    'core/pom.xml': '<project><artifactId>acme-core</artifactId><dependencies><dependency><groupId>org.json4s</groupId><artifactId>json4s-core</artifactId></dependency></dependencies></project>',
    'core/src/main/scala/org/acme/core/Shape.scala': 'package org.acme.core\n\nclass Shape\n',
    'core/src/main/java/org/acme/jv/Helper.java': 'package org.acme.jv;\npublic class Helper { }\n',
    'app/src/main/scala/org/acme/app/Main.scala': [
      'package org.acme',
      'package app',
      'import org.acme.core.Shape',
      'import org.acme.jv.Helper',
      'import core.Shape',
      'import java.util.List',
      'import scala.collection.mutable',
      'import org.json4s.JsonAST',
      'import org.mystery.Thing',
      'object Main',
    ].join('\n'),
  });
  const { rows } = classifyImports(idx);
  const r = (t) => rows.find((x) => x.target === t);

  it('a package this index declares, in Scala or in Java, is internal; so is one written relative to the file\'s own package', () => {
    assert.equal(r('org.acme.core.Shape').cls, 'internal');
    assert.equal(r('org.acme.jv.Helper').cls, 'internal');
    assert.equal(r('core.Shape').cls, 'internal');
    assert.match(r('core.Shape').clsSource, /relative to the file's package `org\.acme`/);
  });
  it('java.* and scala.* are the standard libraries; a Maven dependency is third-party; the rest is external', () => {
    assert.equal(r('java.util.List').cls, 'stdlib');
    assert.equal(r('scala.collection.mutable').cls, 'stdlib');
    assert.match(r('scala.collection.mutable').clsSource, /scala standard library/);
    assert.equal(r('org.json4s.JsonAST').cls, 'third-party');
    assert.equal(r('org.mystery.Thing').cls, 'external');
  });
});

describe('a Package.swift answers for Swift imports only', () => {
  it('a JavaScript import of a local folder is not third-party because a Swift package has that name', () => {
    const idx = fakeIndex({
      'Package.swift': 'let package = Package(name: "A", dependencies: [.package(url: "https://example.com/swift-testing", from: "1.0.0")],\n  targets: [.target(name: "A", dependencies: [.product(name: "Testing", package: "swift-testing")])])',
      'Sources/A/a.swift': 'import Testing\n',
      'package.json': '{"name":"web","dependencies":{"left-pad":"1.0.0"}}',
      'web/a.js': 'import x from "testing/fixtures";\nimport y from "left-pad";\n',
    });
    const { rows } = classifyImports(idx);
    assert.equal(rows.find((r) => r.lang === 'swift').cls, 'third-party');
    assert.equal(rows.find((r) => r.module === 'testing/fixtures').cls, 'external');
    assert.equal(rows.find((r) => r.module === 'left-pad').cls, 'third-party');
  });
});
