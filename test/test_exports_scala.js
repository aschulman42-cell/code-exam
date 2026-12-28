// Copyright (c) 2026 Andrew Schulman. All rights reserved.
// test_exports_scala.js — Scala in the export catalog: Maven modules as libraries, top-level types, the join by import, and the crossing with Java
//
// exports-catalog-swift-scala (2026-12-28). The Scala, Java and pom.xml sources
// here are written by hand for the test.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { scalaDeclarations, pomArtifact, extractScalaExports, scalaImportRows, linkScala, resolveScalaImport } from '../src/core/exports-scala.js';
import { NAMED, namedById, namedCatalogEntries, librariesFromCatalog, joinNamed, namedRecords } from '../src/core/exports-named.js';
import { buildJavaJoinContext, classifyJavaImport } from '../src/core/exports-java.js';
import { extractImports } from '../src/core/imports.js';
import { catalogPlatformClassifier } from '../src/core/import-join.js';

function fakeIndex(files, indexPath = '.fake') {
  const fileLines = new Map();
  for (const [fp, text] of Object.entries(files)) fileLines.set(fp, text.split('\n'));
  return { fileLines, indexPath, files: fileLines, functionIndex: {} };
}
const pom = (artifact, parent = 'acme-parent') => `<project>\n  <parent>\n    <artifactId>${parent}</artifactId>\n  </parent>\n  <artifactId>${artifact}</artifactId>\n  <dependencies>\n    <dependency><artifactId>other</artifactId></dependency>\n  </dependencies>\n</project>`;

const SHAPES = [
  'package org.acme.core',
  '',
  '/** A shape. class InComment */',
  '@DeveloperApi',
  'class Shape(val sides: Int) {',
  '  class Inner',
  '  private class Hidden',
  '  def area: Double = 0',
  '}',
  'object Shape { val unit = "class InString" }',
  'private[acme] class Guts',
  'private class Secret',
  'private[this] object Mine',
  'sealed abstract class Base',
  'final case class Circle(r: Double) extends Base',
  'case object Empty extends Base',
  'trait Drawable',
  '@Private',
  'class Plumbing',
  '@Experimental @Since("1.0")',
  'object Lab',
  'val text = """',
  'class InTriple',
  '"""',
].join('\n');

describe('Scala: what a file declares', () => {
  const d = scalaDeclarations(SHAPES.split('\n'));
  const t = Object.fromEntries(d.packages.get('org.acme.core').map((x) => [x.name, x]));
  it('top-level types, public unless marked; members, nested types, comments and strings are not types', () => {
    for (const n of ['Shape', 'Base', 'Circle', 'Empty', 'Drawable', 'Lab']) assert.equal(t[n] && t[n].vis, 'public', n);
    for (const n of ['Inner', 'Hidden', 'InComment', 'InString', 'InTriple']) assert.ok(!t[n], n);
    assert.equal(t.Circle.kind, 'class'); assert.equal(t.Empty.kind, 'object'); assert.equal(t.Drawable.kind, 'trait');
    assert.equal(t.Shape.line, 5, 'a class and its companion object are one name, at the first');
  });
  it('private[pkg] is restricted with its mark; private and private[this] are private; @Private is restricted', () => {
    assert.equal(t.Guts.vis, 'restricted'); assert.equal(t.Guts.marker, 'private[acme]');
    assert.equal(t.Secret.vis, 'private'); assert.equal(t.Mine.vis, 'private');
    assert.equal(t.Plumbing.vis, 'restricted'); assert.equal(t.Plumbing.marker, '@Private');
  });
  it('API annotations are kept as notes and decide nothing', () => {
    assert.deepEqual(t.Shape.notes, ['DeveloperApi']);
    assert.deepEqual(t.Lab.notes, ['Experimental']);
    assert.equal(t.Lab.vis, 'public');
  });
  it('chained package lines, package blocks, and a package object', () => {
    const e = scalaDeclarations(['package org.acme', 'package app', 'class Main', 'package object util {', '  type Id = Long', '  class Helper', '  val x = 1', '}', 'package inner {', '  class Deep { class Deeper }', '}']);
    assert.deepEqual(e.scope, ['org.acme.app', 'org.acme']);
    assert.deepEqual(e.packages.get('org.acme.app').map((x) => x.name), ['Main']);
    assert.deepEqual(e.packages.get('org.acme.app.util').map((x) => x.name), ['Id', 'Helper']);
    assert.deepEqual(e.packages.get('org.acme.app.inner').map((x) => x.name), ['Deep']);
  });
  it('Scala 3: enum, an indented body with no braces is not top-level', () => {
    const e = scalaDeclarations(['package p', 'enum Color:', '  case Red, Green', 'class Outer:', '  class Nested', '  def f = 1', 'object Tools:', '  type T = Int', 'opaque type Meters = Double']);
    assert.deepEqual(e.packages.get('p').map((x) => `${x.kind} ${x.name}`), ['enum Color', 'class Outer', 'object Tools', 'type Meters']);
  });
  it('a pom.xml is named by its own artifactId, without the Scala version suffix', () => {
    assert.equal(pomArtifact(pom('acme-core_2.13')), 'acme-core');
    assert.equal(pomArtifact(pom('acme-core_${scala.binary.version}')), 'acme-core');
    assert.equal(pomArtifact(pom('plain')), 'plain');
    assert.equal(pomArtifact('<project><dependencies><dependency><artifactId>x</artifactId></dependency></dependencies></project>'), null);
  });
});

const files = {
  'core/pom.xml': pom('acme-core_2.13'),
  'core/src/main/scala/org/acme/core/Shapes.scala': SHAPES,
  'core/src/main/scala/org/acme/core/conf/package.scala': 'package org.acme.core\n\npackage object conf {\n  val MAX_SIDES = 9\n  val limit = 3\n  class Settings\n}\n',
  'core/src/main/java/org/acme/core/JavaHelper.java': 'package org.acme.core;\npublic class JavaHelper { }\n',
  'core/src/main/java/org/acme/jv/Tool.java': 'package org.acme.jv;\npublic class Tool { }\n',
  'core/src/test/scala/org/acme/core/ShapeSuite.scala': 'package org.acme.core\n\nclass ShapeSuite\n',
  'app/pom.xml': pom('acme-app_2.13'),
  'app/src/main/scala/org/acme/app/Main.scala': [
    'package org.acme',
    'package app',
    'import org.acme.core.{Shape, Guts => G, Secret, Missing, JavaHelper}',
    'import org.acme.core.Shape.unit',
    'import org.acme.core.conf._',
    'import org.acme.core.conf.MAX_SIDES',
    'import org.acme.core.conf.limit',
    'import org.acme.core.conf.Nope',
    'import core.Circle',
    'import org.acme.core.ShapeSuite',
    'import org.acme.jv.Tool',
    'import org.acme.jv.Absent',
    'import java.util.List',
    'object Main { val s = new Settings; val d: Drawable = null }',
  ].join('\n'),
  'app/src/main/scala/org/acme/core/Extra.scala': 'package org.acme.core\n\nobject Extra { val b: Base = null }\n',
  'app/src/main/java/org/acme/app/Caller.java': 'package org.acme.app;\nimport org.acme.core.Shape;\nimport org.acme.core.Guts;\nimport org.acme.core.NotScala;\nimport org.acme.core.conf.*;\npublic class Caller { Settings s; }\n',
  'loose/src/main/scala/q/Thing.scala': 'package q\nclass Thing\n',
};

describe('Scala: libraries', () => {
  const x = extractScalaExports(fakeIndex(files));
  it('a pom.xml is a library holding the Scala files under it; a unit is a package', () => {
    const L = x.libraries.get('acme-core');
    assert.ok(L && L.manifest && L.dir === 'core');
    assert.deepEqual([...L.units.keys()].sort(), ['org.acme.core', 'org.acme.core.conf']);
    assert.equal(x.fileLibrary.get('app/src/main/scala/org/acme/app/Main.scala'), 'acme-app');
    assert.equal(x.fileLibrary.get('app/src/main/java/org/acme/app/Caller.java'), 'acme-app', 'a Java file is of its module too');
    assert.equal(x.manifests, 2); assert.equal(x.scalaFiles, 6);
  });
  it('names carry what makes them not exported or restricted; a test source set exports nothing', () => {
    const U = x.libraries.get('acme-core').units.get('org.acme.core');
    assert.equal(U.names.get('Guts').restricted, 'private[acme]');
    assert.equal(U.names.get('Secret').private, 'private');
    assert.equal(U.names.get('ShapeSuite').private, 'test source set');
    assert.equal(U.names.get('Shape').kind, 'class @DeveloperApi');
    assert.equal(U.mixed, true, 'Java files declare this package as well');
    assert.ok(!x.libraries.get('acme-core').units.get('org.acme.core.conf').mixed);
  });
  it('where no pom.xml covers a file, the library is the directory above src/, named by it', () => {
    const L = x.libraries.get('loose');
    assert.ok(L && !L.manifest); assert.equal(x.fallback, 1);
  });
  it('listed as exported names: private ones are not rows, restricted ones say why', () => {
    const recs = namedRecords(fakeIndex(files)).filter((r) => r.named === 'scala' && r.package === 'org.acme.core' && r.library === 'acme-core');
    assert.deepEqual(recs.map((r) => r.name).sort(), ['Base', 'Circle', 'Drawable', 'Empty', 'Guts', 'Lab', 'Plumbing', 'Shape']);
    assert.equal(recs.find((r) => r.name === 'Guts').tier, 'restricted');
    assert.equal(recs.find((r) => r.name === 'Guts').marker, 'private[acme]');
  });
});

describe('Scala: the join', () => {
  const idx = fakeIndex(files);
  const d = namedById('scala');
  const x = extractScalaExports(idx);
  const rows = scalaImportRows(idx);
  const ctx = linkScala(x.libraries);
  const MAIN = 'app/src/main/scala/org/acme/app/Main.scala';
  const of = (file, module) => resolveScalaImport(ctx, rows.find((r) => r.file === file && r.module === module));

  it('Scala is one of the languages read this way', () => { assert.ok(NAMED.some((n) => n.id === 'scala')); });
  it('a path to a type gives its verdict: resolved, restricted with the mark, private', () => {
    assert.equal(of(MAIN, 'org.acme.core.Shape')[0].verdict, 'resolved');
    const g = of(MAIN, 'org.acme.core.Guts')[0];
    assert.equal(g.verdict, 'restricted'); assert.equal(g.marker, 'private[acme]');
    assert.equal(of(MAIN, 'org.acme.core.Secret')[0].verdict, 'private');
    const s = of(MAIN, 'org.acme.core.ShapeSuite')[0];
    assert.equal(s.verdict, 'private'); assert.match(s.why, /test source set/);
  });
  it('a path through a type to a member credits the type', () => {
    const v = of(MAIN, 'org.acme.core.Shape.unit')[0];
    assert.equal(v.name, 'Shape'); assert.equal(v.member, 'unit'); assert.equal(v.verdict, 'resolved');
  });
  it('a path written relative to a package the file is in is found there', () => {
    const v = of(MAIN, 'core.Circle');
    assert.equal(v.length, 1); assert.equal(v[0].unit, 'org.acme.core'); assert.equal(v[0].verdict, 'resolved');
  });
  it('a wildcard import of a package is joined by the type names the file writes', () => {
    const v = of(MAIN, 'org.acme.core.conf');
    assert.deepEqual(v.map((y) => `${y.name}:${y.verdict}`), ['Settings:resolved']);
  });
  it('a constant or lower-case member of a package object is package level, not a missing type; a capitalised name that is not there is not found', () => {
    assert.equal(of(MAIN, 'org.acme.core.conf.MAX_SIDES')[0].verdict, 'bound');
    assert.equal(of(MAIN, 'org.acme.core.conf.limit')[0].verdict, 'bound');
    assert.equal(of(MAIN, 'org.acme.core.conf.Nope')[0].verdict, 'notfound');
  });
  it('in a package Java files also declare, a name that is not a Scala type is not reported as missing', () => {
    assert.deepEqual(of(MAIN, 'org.acme.core.Missing'), []);
    assert.deepEqual(of(MAIN, 'org.acme.core.JavaHelper'), []);
  });
  it('a file is joined to the other libraries\' types of its own package, with no import', () => {
    const own = rows.find((r) => r.file === 'app/src/main/scala/org/acme/core/Extra.scala' && r.kind === 'own');
    // (The file's own module's types of the package match as well; the join leaves a module's use of itself out.)
    assert.deepEqual(resolveScalaImport(ctx, own).filter((y) => y.library !== own.from).map((y) => y.name), ['Base']);
  });
  it('a Java file\'s import of a Scala type is a use of it; what it does not find is left to the Java join', () => {
    const J = 'app/src/main/java/org/acme/app/Caller.java';
    assert.equal(of(J, 'org.acme.core.Shape')[0].verdict, 'resolved');
    assert.equal(of(J, 'org.acme.core.Guts')[0].verdict, 'restricted', 'private[acme] is public to Java');
    assert.deepEqual(of(J, 'org.acme.core.NotScala'), []);
    assert.deepEqual(of(J, 'org.acme.core.conf').map((y) => y.name), ['Settings']);
    assert.equal(rows.find((r) => r.file === J).jvm, 'java');
  });
  it('the whole join leaves out a module\'s use of itself and counts by importing module', () => {
    const r = joinNamed(d, x.libraries, rows, { ownLibrary: (row, v) => row.from === v.library });
    assert.ok(r.byUser.has('acme-app'));
    assert.ok(!r.byUser.has('acme-core'), 'acme-core imports nothing of another module');
    assert.ok(r.verdicts.restricted.some((j) => j.name === 'Guts' && j.siteCount === 2), 'the Scala import and the Java import');
  });
  it('a catalog entry per module joins the same way with no index, and keeps which packages Java shares', () => {
    const entries = JSON.parse(JSON.stringify(namedCatalogEntries(idx, { indexName: '.acme' })));
    assert.ok(entries['scala:acme-core'] && entries['scala:.acme/loose']);
    assert.equal(entries['scala:acme-core'].units['org.acme.core'].mixed, true);
    const libs = librariesFromCatalog(d, { libraries: entries });
    const c2 = linkScala(libs);
    assert.deepEqual(resolveScalaImport(c2, rows.find((r) => r.file === MAIN && r.module === 'org.acme.core.Missing')), []);
    assert.equal(resolveScalaImport(c2, rows.find((r) => r.file === MAIN && r.module === 'org.acme.core.conf.Nope'))[0].verdict, 'notfound');
  });
});

describe('Scala and Java: the crossing through the Java join', () => {
  const idx = fakeIndex(files);
  const jctx = buildJavaJoinContext(idx);
  const rows = extractImports(idx).rows.filter((r) => r.lang === 'scala');
  const row = (t) => rows.find((r) => r.target === t);
  it('a Scala import of a Java class is judged by the Java join', () => {
    const v = classifyJavaImport(jctx, row('org.acme.jv.Tool'));
    assert.ok(v && v.verdict === 'resolved' && v.fq === 'org.acme.jv.Tool');
    assert.equal(classifyJavaImport(jctx, row('org.acme.core.JavaHelper')).verdict, 'resolved');
  });
  it('a Scala import that names no Java class of the package is not reported missing there', () => {
    assert.equal(classifyJavaImport(jctx, row('org.acme.core.Shape')), null, 'a Scala type of a shared package');
    assert.equal(classifyJavaImport(jctx, row('org.acme.jv.Absent')), null);
  });
  it('a Java import that names a Scala type is not a missing Java type', () => {
    const jrows = extractImports(idx).rows.filter((r) => r.lang === 'java');
    const shape = jrows.find((r) => r.target === 'org.acme.core.Shape');
    assert.equal(classifyJavaImport(jctx, shape), null, 'org.acme.core holds a Java class too; Shape is Scala');
    const gone = jrows.find((r) => r.target === 'org.acme.core.NotScala');
    assert.equal(classifyJavaImport(jctx, gone).verdict, 'notfound', 'a name in neither language is still the Java join\'s to report, for a Java import');
  });
  it('a Scala file of a module is that Java library\'s own file', () => {
    const lib = jctx.fileLibrary.get('core/src/main/java/org/acme/jv/Tool.java');
    assert.ok(lib);
    assert.equal(jctx.fileLibrary.get('core/src/main/scala/org/acme/core/Shapes.scala'), lib);
  });
  it('--bom with a catalog asks a Scala package of Scala and Java imports alike', () => {
    const classify = catalogPlatformClassifier({ libraries: namedCatalogEntries(idx, { indexName: '.acme' }) });
    const a = classify({ lang: 'scala', module: 'org.acme.core', target: 'org.acme.core.Shape' });
    const b = classify({ lang: 'java', module: 'org.acme.core.conf', target: 'org.acme.core.conf.Settings' });
    assert.ok(a && a.cls === 'catalogued' && a.library === 'acme-core');
    assert.ok(b && b.library === 'acme-core');
    assert.equal(classify({ lang: 'scala', module: 'org.other', target: 'org.other.X' }), null);
  });
});
