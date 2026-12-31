// Copyright (c) 2026 Andrew Schulman. All rights reserved.
// test_exports_csharp.js — C# exports: projects from .csproj, namespaces, public top-level types, and the join by using directive
//
// exports-catalog-go-rust-csharp (2026-12-27). The files below are written by
// hand for the test. What the reader does on real code is recorded in
// docs/CODEEXAM_KNOWN_LIMITATIONS.md.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { csClean, csDeclarations, extractCSharpExports, csImportRows } from '../src/core/exports-csharp.js';
import { namedById, joinNamed, namedCatalogEntries, librariesFromCatalog, countNames, namedFallbackNote, annotateUsedByNamed, describeNamedVerdict } from '../src/core/exports-named.js';
import { buildCatalogEntry, mergeCatalog, CATALOG_VERSION } from '../src/core/import-join.js';

const CE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CS = namedById('cs');

function fakeIndex(files, indexPath = '.fake') {
  const fileLines = new Map();
  for (const [fp, text] of Object.entries(files)) fileLines.set(fp, text.split('\n'));
  return { fileLines, indexPath, files: fileLines, functionIndex: {} };
}

/** Two library projects that share a namespace, in both namespace styles. */
function sdk() {
  return {
    'src/Acme.Shapes/Acme.Shapes.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup>\n</Project>\n',
    'src/Acme.Shapes/Circle.cs': [
      'using System;',                                         // 1
      'namespace Acme.Shapes',                                 // 2
      '{',                                                     // 3
      '    /// <summary>A circle. public class NotThis {}</summary>',   // 4
      '    public class Circle',                               // 5
      '    {',                                                 // 6
      '        public class Nested { }',                       // 7
      '        public double Radius { get; set; }',            // 8
      '        string s = "class InAString { }";',             // 9
      '    }',                                                 // 10
      '    internal class Helper { }',                         // 11
      '    class NoModifier { }',                              // 12
      '    public interface IShape { }',                       // 13
      '    public enum Kind { Round, Square }',                // 14
      '    public delegate void Drawn(object sender);',        // 15
      '    public readonly record struct Point(int X, int Y);',   // 16
      '    [System.ComponentModel.EditorBrowsable(System.ComponentModel.EditorBrowsableState.Never)]',   // 17
      '    public static class Plumbing { }',                  // 18
      '    public partial class Split { }',                    // 19
      '    namespace Deep',                                    // 20
      '    {',                                                 // 21
      '        public struct Vec { }',                         // 22
      '    }',                                                 // 23
      '}',                                                     // 24
    ].join('\n'),
    'src/Acme.Shapes/Split.cs': 'namespace Acme.Shapes;\n\npartial class Split { }\npublic sealed class Square { }\n',
    'src/Acme.Extras/Extras.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <AssemblyName>Acme.Extras</AssemblyName>\n  </PropertyGroup>\n</Project>\n',
    'src/Acme.Extras/Triangle.cs': 'namespace Acme.Shapes;\n\npublic class Triangle { }\n',
    'src/Acme.Extras/Ext.cs': 'namespace Acme.Extensions;\n\npublic static class ShapeExtensions { }\n',
  };
}

/** Another codebase that uses it. */
function app() {
  return {
    'App/App.csproj': '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType></PropertyGroup></Project>\n',
    'App/Program.cs': [
      'using System;',                                   // 1
      'using Acme.Shapes;',                              // 2
      'using Acme.Extensions;',                          // 3
      'using Acme.Missing;',                             // 4
      'using static Acme.Shapes.Plumbing;',              // 5
      'using H = Acme.Shapes.Helper;',                   // 6
      'using G = Acme.Shapes.Gone;',                     // 7
      'namespace App;',                                  // 8
      'public class Program',                            // 9
      '{',                                               // 10
      '    static void Main()',                          // 11
      '    {',                                           // 12
      '        var c = new Circle(); IShape s = c; var t = new Triangle();',   // 13
      '        var v = new Acme.Shapes.Deep.Vec();',     // 14
      '        Console.WriteLine("Square and Kind are only in this string");',   // 15
      '        // Point is only in this comment',        // 16
      '    }',                                           // 17
      '}',                                               // 18
    ].join('\n'),
    'App/Inside.cs': 'namespace Acme.Shapes.Local;\n\npublic class Uses { Square q; }\n',
  };
}

const lib = fakeIndex(sdk(), '.sdk');
const user = fakeIndex(app(), '.app');

describe('C# text', () => {
  it('comments and the insides of strings are removed, verbatim and raw strings included', () => {
    const c = csClean(['var a = "x { y"; // note {', 'var b = @"C:\\dir\\ ""q"" {', 'still { in it"; var c2 = \'{\';', 'var r = """', ' raw { " text', '"""; /* { */ int z;']);
    assert.equal(c[0].trim(), 'var a = "";');
    assert.equal(c[1].trim(), 'var b = @"');
    assert.equal(c[2].trim(), "\"; var c2 = '';");
    assert.equal(c[4].trim(), '');
    assert.equal(c[5].trim().replace(/\s+/g, ' '), '"; int z;');
  });

  it('a file\'s namespaces, top-level types with their visibility, usings and the words that could be types', () => {
    const d = csDeclarations(sdk()['src/Acme.Shapes/Circle.cs'].split('\n'));
    assert.deepEqual([...d.namespaces.keys()], ['Acme.Shapes', 'Acme.Shapes.Deep']);
    const t = Object.fromEntries(d.namespaces.get('Acme.Shapes').map((x) => [x.name, x]));
    assert.deepEqual(Object.keys(t), ['Circle', 'Helper', 'NoModifier', 'IShape', 'Kind', 'Drawn', 'Point', 'Plumbing', 'Split']);
    assert.deepEqual([t.Circle.kind, t.Circle.line, t.Circle.vis], ['class', 5, 'public']);
    assert.deepEqual([t.Helper.vis, t.NoModifier.vis], ['internal', 'internal'], 'no modifier is internal');
    assert.deepEqual([t.Drawn.kind, t.Point.kind, t.Kind.kind], ['delegate', 'record', 'enum']);
    assert.equal(t.Plumbing.never, true);
    assert.deepEqual(d.usings, [{ ns: 'System', line: 1, static: false, alias: null, global: false }]);
    assert.ok(!d.idents.has('NotThis') && !d.idents.has('InAString'));
  });
});

describe('C# libraries', () => {
  const x = extractCSharpExports(lib);
  const pub = (L, ns) => [...x.libraries.get(L).units.get(ns).names.entries()].filter(([, r]) => !r.private).map(([n]) => n).sort();

  it('a library is a project, named by AssemblyName or else by the project file', () => {
    assert.deepEqual([...x.libraries.keys()].sort(), ['Acme.Extras', 'Acme.Shapes']);
    assert.equal(x.fallback, 0);
    assert.equal(x.fileLibrary.get('src/Acme.Extras/Ext.cs'), 'Acme.Extras');
  });

  it('a unit is a namespace as each project declares it; one namespace can be in two projects', () => {
    assert.deepEqual([...x.libraries.get('Acme.Shapes').units.keys()], ['Acme.Shapes', 'Acme.Shapes.Deep']);
    assert.deepEqual([...x.libraries.get('Acme.Extras').units.keys()].sort(), ['Acme.Extensions', 'Acme.Shapes']);
    assert.deepEqual(pub('Acme.Extras', 'Acme.Shapes'), ['Triangle']);
  });

  it('public top-level types are exported; nested types, members and text in strings and comments are not', () => {
    assert.deepEqual(pub('Acme.Shapes', 'Acme.Shapes'), ['Circle', 'Drawn', 'IShape', 'Kind', 'Plumbing', 'Point', 'Split', 'Square']);
    assert.deepEqual(pub('Acme.Shapes', 'Acme.Shapes.Deep'), ['Vec']);
    assert.equal(countNames(x.libraries.get('Acme.Shapes')), 9);
  });

  it('internal types are kept as such and not counted; a partial type is public if any part says so', () => {
    const r = x.libraries.get('Acme.Shapes').units.get('Acme.Shapes').names;
    assert.equal(r.get('Helper').private, 'internal'); assert.equal(r.get('NoModifier').private, 'internal');
    assert.ok(!r.get('Split').private);
    assert.equal(r.get('Plumbing').restricted, '[EditorBrowsable(Never)]');
  });
});

describe('C# imports', () => {
  const r = joinNamed(CS, extractCSharpExports(lib).libraries, csImportRows(user));
  const by = (name, lib2) => [...r.joined.values()].find((j) => j.name === name && (!lib2 || j.library === lib2));

  it('a using is joined to the types of its namespace that the file names, in each library that declares it', () => {
    assert.equal(by('Circle').verdict, 'resolved');
    assert.equal(by('Circle').def, 'src/Acme.Shapes/Circle.cs:5');
    assert.equal(by('IShape').verdict, 'resolved');
    assert.equal(by('Triangle').library, 'Acme.Extras', 'the same namespace, another project');
    assert.equal(CS.show('Acme.Shapes', by('Circle')), 'Acme.Shapes.Circle');
  });

  it('a type named only in a string or a comment is not taken as used', () => {
    assert.ok(!by('Kind') && !by('Point'));
  });

  it('a using from which no type is named is package level; one of a namespace no library declares is nobody\'s', () => {
    const bound = r.verdicts.bound.map((j) => j.unit);
    assert.deepEqual(bound, ['Acme.Extensions']);
    assert.ok(![...r.joined.values()].some((j) => /Missing/.test(j.unit)));
  });

  it('a type named outright: using static, an alias, a dotted name', () => {
    assert.equal(by('Plumbing').verdict, 'restricted');
    assert.match(describeNamedVerdict(by('Plumbing')), /\[\[EditorBrowsable\(Never\)\]\]/);
    assert.equal(by('Helper').verdict, 'private');
    assert.match(describeNamedVerdict(by('Helper')), /internal: not visible outside its assembly/);
    assert.equal(by('Gone').verdict, 'notfound');
    assert.deepEqual([by('Vec').verdict, by('Vec').unit], ['resolved', 'Acme.Shapes.Deep']);
  });

  it('a file sees the namespaces it is nested in without a using', () => {
    assert.equal(by('Square').verdict, 'resolved', 'Acme.Shapes.Local sees Acme.Shapes');
    assert.equal(by('Square').sites[0], 'App/Inside.cs:1');
  });

  it('an internal type whose name merely appears in a file that imports the namespace is not reported', () => {
    const u2 = fakeIndex({ 'B/B.csproj': '<Project/>', 'B/X.cs': 'using Acme.Shapes;\nclass X { Helper h; Circle c; }\n' }, '.b');
    const r2 = joinNamed(CS, extractCSharpExports(lib).libraries, csImportRows(u2));
    assert.deepEqual([...r2.joined.values()].map((j) => [j.name, j.verdict]), [['Circle', 'resolved']]);
  });
});

describe('C# with no .csproj in the index', () => {
  const loose = fakeIndex({
    'a/Models/Order.cs': 'namespace Shop.Models\n{\n    public class Order { }\n}\n',
    'a/Web/Home.cs': 'using Shop.Models;\nnamespace Shop.Web\n{\n    public class Home { Order o; }\n}\n',
  }, '.loose');
  const x = extractCSharpExports(loose);

  it('each namespace is a library named by the namespace, and the listing can say so', () => {
    assert.deepEqual([...x.libraries.keys()].sort(), ['Shop.Models', 'Shop.Web']);
    assert.equal(x.fallback, 2);
    assert.match(namedFallbackNote(CS, x), /No \.csproj in this index covers 2 namespaces, so each is listed as a library of its own, named by the namespace\./);
    assert.deepEqual(Object.keys(namedCatalogEntries(loose, { indexName: '.loose' })).sort(), ['cs:.loose/Shop.Models', 'cs:.loose/Shop.Web']);
  });

  it('the join is by namespace all the same, and is not marked as a guess', () => {
    const r = joinNamed(CS, x.libraries, csImportRows(loose), { ownLibrary: (row, v) => row.from === v.library });
    const j = [...r.joined.values()];
    assert.deepEqual(j.map((y) => [y.unit, y.name, y.verdict, y.guessed]), [['Shop.Models', 'Order', 'resolved', false]]);
  });
});

describe('C# in the catalog', () => {
  it('a project is keyed cs:<name>; read back, it answers as the index did', () => {
    const cat = { version: CATALOG_VERSION, libraries: {} };
    mergeCatalog(cat, buildCatalogEntry(lib, { indexName: '.sdk' }));
    assert.ok(cat.libraries['cs:Acme.Shapes'] && cat.libraries['cs:Acme.Extras']);
    assert.equal(cat.libraries['cs:Acme.Shapes'].exportCount, 9);
    const rows = csImportRows(user);
    const shape = (r) => [...r.joined.values()].map((j) => [j.library, j.unit, j.name, j.verdict, j.def || null]).sort();
    assert.deepEqual(shape(joinNamed(CS, librariesFromCatalog(CS, JSON.parse(JSON.stringify(cat))), rows)), shape(joinNamed(CS, extractCSharpExports(lib).libraries, rows)));
  });

  it('who uses a type: credited to the library that declares it, under <namespace>.<Type>', () => {
    const cat = { version: CATALOG_VERSION, libraries: {} };
    mergeCatalog(cat, buildCatalogEntry(lib, { indexName: '.sdk' }));
    annotateUsedByNamed(cat, '.app', user);
    assert.deepEqual(cat.libraries['cs:Acme.Shapes'].usedBy['Acme.Shapes.Circle'], { '.app': 1 });
    assert.deepEqual(cat.libraries['cs:Acme.Extras'].usedBy['Acme.Shapes.Triangle'], { '.app': 1 });
    assert.ok(!cat.libraries['cs:Acme.Shapes'].usedBy['Acme.Shapes.Helper'], 'an internal type is not credited');
  });
});

describe('C# exports, end to end on the command line', () => {
  it('--exports at three depths, --emit-catalog, --used-by, --imports and --imports-from', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-cs-'));
    try {
      const w = (rel, text) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
      for (const [fp, text] of Object.entries(sdk())) w('sdksrc/' + fp, text);
      for (const [fp, text] of Object.entries(app())) w('appsrc/' + fp, text);
      w('all.txt', '.sdksrc\n.appsrc\n');
      const ce = (...a) => spawnSync(process.execPath, [path.join(CE_ROOT, 'src', 'index.js'), ...a], { cwd: dir, encoding: 'utf8', timeout: 180000 });
      for (const n of ['sdksrc', 'appsrc']) assert.equal(ce('--build-index', n, '--index-path', '.' + n).status, 0);

      const bare = ce('--index-path', '.sdksrc', '--exports').stdout;
      assert.match(bare, /2 libraries \(projects\), 4 namespaces, 11 exported name\(s\) \(C#\)/);
      assert.match(bare, /Acme\.Shapes\s+2 namespaces\s+9 names/);
      assert.doesNotMatch(bare, /Exports are not read in/);

      const byProject = ce('--index-path', '.sdksrc', '--exports', 'Acme.Extras').stdout;
      assert.match(byProject, /library Acme\.Extras\s+\(\.csproj in/);
      assert.match(byProject, /Acme\.Extensions\s+1 name\(s\)/);

      const byNs = ce('--index-path', '.sdksrc', '--exports', 'Acme.Shapes.Deep').stdout;
      assert.match(byNs, /Vec\s+struct\s+->\s+.*Circle\.cs:22/);
      const byName = ce('--index-path', '.sdksrc', '--exports', '--filter', 'Circle').stdout;
      assert.match(byName, /Circle\s+class\s+->\s+.*Circle\.cs:5/);
      assert.doesNotMatch(byName, /Helper|Nested/);
      assert.match(ce('--index-path', '.sdksrc', '--exports', 'nosuch').stdout, /No project or namespace is named 'nosuch'/);

      const emit = ce('--multi-index', '@all.txt', '--exports', '--emit-catalog', 'cat.json', '--catalog-replace');
      assert.equal(emit.status, 0, (emit.stderr || '').slice(0, 600));
      const cat = JSON.parse(fs.readFileSync(path.join(dir, 'cat.json'), 'utf8'));
      assert.equal(cat.libraries['cs:Acme.Shapes'].usedBy['Acme.Shapes.Circle']['.appsrc'], 1);

      const usedBy = ce('--index-path', '.sdksrc', '--exports', '--filter', 'Circle', '--used-by', 'cat.json').stdout;
      assert.match(usedBy, /Circle[\s\S]*used by .*\.appsrc\(1\)/);

      const im = ce('--index-path', '.appsrc', '--imports', 'cat.json').stdout;
      assert.match(im, /C# import sites/);
      assert.match(im, /Acme\.Shapes \[C#\]/);
      assert.match(im, /Acme\.Shapes\.Circle\s+->\s+.*Circle\.cs:5 \(class\)/);
      assert.match(im, /!\s+Acme\.Shapes\.Helper\s.*internal/);
      assert.match(im, /\?\s+Acme\.Shapes\.Gone/);
      assert.match(im, /R\s+Acme\.Shapes\.Plumbing/);
      assert.match(im, /P\s+Acme\.Extensions\s/);
      // The paragraph on how C# is joined moved to the guide (2026-12-31); the report names the marks and the section.
      assert.match(im, /Marks: .*P package level.*\n.*\n.*"Reading the marks of --imports and --imports-from"/);
      assert.doesNotMatch(im, /C#: a using directive names a namespace/);

      const from = ce('--index-path', '.appsrc', '--imports-from', '.sdksrc').stdout;
      assert.match(from, /\(C#; B declares 4 namespaces in 2 projects\)/);
      assert.match(from, /verdicts: 5 resolved, 1 package level, 1 restricted, 1 private-or-internal, 1 not found/);
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best-effort cleanup */ }
    }
  });
});
