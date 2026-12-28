// Copyright (c) 2026 Andrew Schulman. All rights reserved.
// test_catalog_merge.js — several catalog files as one: --merge-catalogs writes one, a.json+b.json and @list read several without writing, and a file of catalogs joined end to end is recognised
//
// catalog-merge-files (2026-12-28). The catalogs below are written by hand for
// the test, except in the last block, which builds real ones from small
// hand-written source files.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { splitJsonDocuments, mergeCatalogFiles, mergeCatalog, buildCatalogEntry, exportNames, CATALOG_VERSION } from '../src/core/import-join.js';
import { catalogSpecFiles, readCatalogSpec, mergedCatalogNotes } from '../src/commands/exports.js';

const CE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** A Python library entry with the given names, as an emit of `index` writes it. */
const lib = (index, names, usedBy = null) => ({
  language: 'python', index, importsReader: 3, exportCount: names.length,
  packages: { '(root)': Object.fromEntries(names.map((n) => [n, { tier: 'A', defSite: `${n}.py:1`, dottedPath: n, idiom: null }])) },
  ...(usedBy ? { usedBy } : {}),
});
const cat = (libraries, users = {}) => ({ version: CATALOG_VERSION, libraries, users });
const at = (day) => ({ recordedAt: `2026-12-${day}T00:00:00.000Z`, files: 1, importsReader: 3 });

describe('telling one JSON document from several joined end to end', () => {
  it('one document is one; two joined are two, with or without a line between', () => {
    assert.equal(splitJsonDocuments('{"a":1}').length, 1);
    assert.deepEqual(splitJsonDocuments('{"a":1}{"b":2}'), ['{"a":1}', '{"b":2}']);
    assert.deepEqual(splitJsonDocuments('{"a":1}\r\n{"b":[1,{"c":2}]}\n'), ['{"a":1}', '{"b":[1,{"c":2}]}']);
  });
  it('braces and quotes inside strings do not end a document', () => {
    assert.deepEqual(splitJsonDocuments('{"a":"} { \\" }"}{"b":"{"}'), ['{"a":"} { \\" }"}', '{"b":"{"}']);
  });
});

describe('merging catalogs', () => {
  it('libraries only one file holds are all taken, and the parts are left as they were', () => {
    const a = cat({ alpha: lib('.a', ['one']) }, { '.a': at('01') });
    const b = cat({ beta: lib('.b', ['two']) }, { '.b': at('02') });
    const before = JSON.stringify([a, b]);
    const { catalog, report } = mergeCatalogFiles([{ file: 'a.json', catalog: a }, { file: 'b.json', catalog: b }]);
    assert.deepEqual(Object.keys(catalog.libraries).sort(), ['alpha', 'beta']);
    assert.deepEqual(Object.keys(catalog.users).sort(), ['.a', '.b']);
    assert.deepEqual(report.map((r) => [r.file, r.libraries, r.added, r.merged.length]), [['a.json', 1, 1, 0], ['b.json', 1, 1, 0]]);
    assert.equal(JSON.stringify([a, b]), before);
  });

  it('the same library from the same index twice: the later emit wins, whichever file is named first', () => {
    const older = cat({ alpha: lib('.a', ['one']) }, { '.a': at('01') });
    const newer = cat({ alpha: lib('.a', ['one', 'two']) }, { '.a': at('09') });
    for (const order of [[older, newer], [newer, older]]) {
      const parts = order.map((c) => ({ file: c === older ? 'old.json' : 'new.json', catalog: c }));
      const { catalog, report } = mergeCatalogFiles(parts);
      assert.equal(catalog.libraries.alpha.exportCount, 2);
      const m = report[1].merged[0];
      assert.equal(m.kept, 'new.json');
      assert.match(m.why, /the later emit of \.a \(2026-12-09 against 2026-12-01\)/);
      assert.equal(m.same, false);
    }
  });

  it('with no emit date to go by, the file named later wins and the report says why', () => {
    const a = cat({ alpha: lib('.a', ['one']) });
    const b = cat({ alpha: lib('.a', ['one', 'two']) });
    const r = mergeCatalogFiles([{ file: 'a.json', catalog: b }, { file: 'b.json', catalog: a }]);
    assert.equal(r.catalog.libraries.alpha.exportCount, 1);
    assert.match(r.report[1].merged[0].why, /no emit date for \.a in either file, so the file named later/);
  });

  it('the same contents in two files is said to be the same', () => {
    const a = cat({ alpha: lib('.a', ['one']) }, { '.a': at('01') });
    const r = mergeCatalogFiles([{ file: 'a.json', catalog: a }, { file: 'copy.json', catalog: JSON.parse(JSON.stringify(a)) }]);
    assert.equal(r.report[1].merged[0].same, true);
    assert.equal(mergedCatalogNotes({ catalog: r.catalog, report: r.report }).length, 1, 'nothing to report beyond the one line');
  });

  it('the same library from two indexes: the richer entry is kept and the other index noted', () => {
    const a = cat({ alpha: lib('.small', ['one']) });
    const b = cat({ alpha: lib('.big', ['one', 'two', 'three']) });
    for (const parts of [[['a.json', a], ['b.json', b]], [['b.json', b], ['a.json', a]]]) {
      const r = mergeCatalogFiles(parts.map(([file, catalog]) => ({ file, catalog })));
      assert.equal(r.catalog.libraries.alpha.index, '.big');
      assert.deepEqual(r.catalog.libraries.alpha.alsoProvidedBy, ['.small']);
      assert.equal(r.report[1].merged[0].kept, 'b.json');
    }
  });

  it('who uses a library: taken from the latest emit of the user among the files that hold the library', () => {
    // .user was emitted into a.json on the 1st (using alpha.one) and into b.json on the 9th
    // (by then it used alpha.two, and beta). a.json alone holds gamma.
    const a = cat({
      alpha: lib('.a', ['one', 'two'], { one: { '.user': 3 } }),
      gamma: lib('.g', ['gee'], { gee: { '.user': 1 } }),
    }, { '.user': at('01') });
    const b = cat({
      alpha: lib('.a', ['one', 'two'], { two: { '.user': 5 } }),
      beta: lib('.b', ['bee'], { bee: { '.user': 2 } }),
    }, { '.user': at('09') });
    for (const parts of [[['a.json', a], ['b.json', b]], [['b.json', b], ['a.json', a]]]) {
      const { catalog } = mergeCatalogFiles(parts.map(([file, c]) => ({ file, catalog: c })));
      assert.deepEqual(catalog.libraries.alpha.usedBy, { two: { '.user': 5 } }, 'the later emit replaces the earlier one for a library both hold');
      assert.deepEqual(catalog.libraries.beta.usedBy, { bee: { '.user': 2 } });
      assert.deepEqual(catalog.libraries.gamma.usedBy, { gee: { '.user': 1 } }, 'b.json does not hold gamma and says nothing about it');
      assert.equal(catalog.users['.user'].recordedAt.slice(0, 10), '2026-12-01', 'the oldest emit that credits were taken from');
    }
  });

  it('a credit to a name the kept entry does not have is dropped, and a library is not its own user', () => {
    const a = cat({ alpha: lib('.a', ['one', 'gone'], { gone: { '.user': 1 }, one: { '.a': 4, '.user': 2 } }) }, { '.a': at('01'), '.user': at('01') });
    const b = cat({ alpha: lib('.a', ['one']) }, { '.a': at('09') });
    const { catalog } = mergeCatalogFiles([{ file: 'a.json', catalog: a }, { file: 'b.json', catalog: b }]);
    assert.deepEqual(catalog.libraries.alpha.usedBy, { one: { '.user': 2 } });
  });
});

describe('a second emit of a C/C++, Go, Rust or C# library into the same catalog', () => {
  it('does not throw: the merge makes its own set of the export names, which come back as a list for these languages', () => {
    const go = { fileLines: new Map([['m/go.mod', ['module example.com/m']], ['m/a.go', ['package m', 'func Hello() {}']]]), indexPath: '.m' };
    go.files = go.fileLines; go.functionIndex = {};
    const entries = buildCatalogEntry(go, { indexName: '.m' });
    const key = Object.keys(entries).find((k) => k.startsWith('go:'));
    assert.ok(key, 'a Go library was catalogued');
    assert.ok(Array.isArray(exportNames(entries[key])), 'the shape other tests rely on is unchanged');
    // This threw "before.has is not a function" until 2026-12-28.
    const c = { version: CATALOG_VERSION, libraries: {} };
    mergeCatalog(c, buildCatalogEntry(go, { indexName: '.m' }));
    const report = [];
    assert.doesNotThrow(() => mergeCatalog(c, buildCatalogEntry(go, { indexName: '.m' }), report));
    assert.equal(report.find((r) => r.library === key).added, false);
  });
});

describe('a catalog argument that names several files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-catspec-'));
  const w = (name, obj) => { const p = path.join(dir, name); fs.writeFileSync(p, typeof obj === 'string' ? obj : JSON.stringify(obj)); return p; };
  const a = w('a.json', cat({ alpha: lib('.a', ['one']) }, { '.a': at('01') }));
  const b = w('b.json', cat({ beta: lib('.b', ['two']) }, { '.b': at('02') }));

  it('a+b, @list, and a file whose own name holds a plus sign', () => {
    assert.deepEqual(catalogSpecFiles(`${a}+${b}`), [a, b]);
    const list = w('list.txt', `# two catalogs\n${a}\n\n${b}\n`);
    assert.deepEqual(catalogSpecFiles('@' + list), [a, b]);
    const plus = w('c++.json', cat({ gamma: lib('.g', ['gee']) }));
    assert.deepEqual(catalogSpecFiles(plus), [plus]);
    assert.deepEqual(catalogSpecFiles(a), [a]);
  });

  it('one file is read as it is; several are merged and reported', () => {
    assert.equal(readCatalogSpec(a).report, null);
    const r = readCatalogSpec(`${a}+${b}`);
    assert.deepEqual(Object.keys(r.catalog.libraries).sort(), ['alpha', 'beta']);
    assert.match(mergedCatalogNotes(r)[0], /^2 catalog files read as one: 2 libraries \(.*a\.json 1, .*b\.json 1\)\. Nothing was written\.$/);
  });

  it('files joined end to end are named for what they are, with the two ways out', () => {
    const joined = w('joined.json', fs.readFileSync(a, 'utf8') + '\r\n' + fs.readFileSync(b, 'utf8'));
    assert.throws(() => readCatalogSpec(joined), /holds 2 catalogs joined end to end .*--merge-catalogs .*joined\.json --emit-catalog <new file>.*--imports a\.json\+b\.json/s);
    const r = readCatalogSpec(joined, { joined: true });
    assert.deepEqual(Object.keys(r.catalog.libraries).sort(), ['alpha', 'beta']);
  });

  it('a missing file, a file that is not JSON, and a catalog of an older version each say so', () => {
    assert.throws(() => readCatalogSpec(path.join(dir, 'nosuch.json')), /No catalog at: .*nosuch\.json/);
    assert.throws(() => readCatalogSpec(w('bad.json', '{"version": 2, "libraries": {')), /is not valid catalog JSON/);
    const old = w('old.json', { version: 1, libraries: { keras: { index: '.site' } } });
    assert.throws(() => readCatalogSpec(`${a}+${old}`), /old\.json is catalog version 1; this build reads version 2 \(it holds 1 library, e\.g\. keras; from \.site\)\. .*or leave it out\. Nothing was written\./);
    assert.throws(() => readCatalogSpec('@' + path.join(dir, 'nolist.txt')), /No catalog list at/);
  });
});

describe('--merge-catalogs, a.json+b.json and @list, end to end on the command line', () => {
  it('merges real catalogs, gives the same join from one file, several, and the merged one, and repairs a joined file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-catmerge-'));
    try {
      const w = (rel, text) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
      w('liba/go.mod', 'module example.com/liba\n');
      w('liba/a.go', 'package liba\n\nfunc Alpha() int { return 1 }\n');
      w('libb/go.mod', 'module example.com/libb\n');
      w('libb/b.go', 'package libb\n\nfunc Beta() int { return 2 }\n');
      w('app/go.mod', 'module example.com/app\n');
      w('app/main.go', 'package main\n\nimport (\n\t"example.com/liba"\n\t"example.com/libb"\n)\n\nfunc main() { _ = liba.Alpha() + libb.Beta() }\n');
      const ce = (...a) => spawnSync(process.execPath, [path.join(CE_ROOT, 'src', 'index.js'), ...a], { cwd: dir, encoding: 'utf8', timeout: 180000 });
      for (const n of ['liba', 'libb', 'app']) assert.equal(ce('--build-index', n, '--index-path', '.' + n).status, 0);
      assert.equal(ce('--index-path', '.liba', '--exports', '--emit-catalog', 'a.json').status, 0);
      assert.equal(ce('--index-path', '.libb', '--exports', '--emit-catalog', 'b.json').status, 0);
      // The crash this item found: a second emit of a Go library into the same file.
      const again = ce('--index-path', '.liba', '--exports', '--emit-catalog', 'a.json');
      assert.equal(again.status, 0, (again.stderr || '').slice(0, 400));

      const verdicts = (out) => (/verdicts: [^\n]+/.exec(out) || [''])[0];
      const one = ce('--index-path', '.app', '--imports', 'a.json').stdout;
      assert.match(verdicts(one), /^verdicts: 1 resolved/);

      const plus = ce('--index-path', '.app', '--imports', 'a.json+b.json');
      assert.match(verdicts(plus.stdout), /^verdicts: 2 resolved/);
      assert.match(plus.stderr + plus.stdout, /2 catalog files read as one: 2 libraries \(a\.json 1, b\.json 1\)\. Nothing was written\./);

      w('cats.txt', 'a.json\nb.json\n');
      assert.equal(verdicts(ce('--index-path', '.app', '--imports', '@cats.txt').stdout), verdicts(plus.stdout));

      const merge = ce('--merge-catalogs', 'a.json+b.json', '--emit-catalog', 'both.json');
      assert.equal(merge.status, 0, (merge.stderr || '').slice(0, 400));
      assert.match(merge.stdout, /Merged 2 catalogs into both\.json: 2 libraries\./);
      assert.match(merge.stdout, /\s1\s+1\s+0\s+a\.json/);
      assert.match(merge.stdout, /A merge cannot find uses that no file recorded/);
      assert.equal(verdicts(ce('--index-path', '.app', '--imports', 'both.json').stdout), verdicts(plus.stdout));

      // Growing the merged file: a later merge adds to what the file holds.
      w('libc/go.mod', 'module example.com/libc\n'); w('libc/c.go', 'package libc\n\nfunc Gamma() {}\n');
      assert.equal(ce('--build-index', 'libc', '--index-path', '.libc').status, 0);
      assert.equal(ce('--index-path', '.libc', '--exports', '--emit-catalog', 'c.json').status, 0);
      const grow = ce('--merge-catalogs', 'c.json', '--emit-catalog', 'both.json');
      assert.match(grow.stdout, /Merged 2 catalogs into both\.json: 3 libraries\./);
      assert.equal(Object.keys(JSON.parse(fs.readFileSync(path.join(dir, 'both.json'), 'utf8')).libraries).length, 3);

      // --used-by reads several the same way.
      assert.equal(ce('--index-path', '.app', '--exports', '--emit-catalog', 'a.json').status, 0);   // credits .app's use of liba into a.json
      const usedBy = ce('--index-path', '.liba', '--exports', 'liba', '--used-by', 'a.json+b.json');
      assert.match(usedBy.stdout, /Alpha[\s\S]*used by .*\.app\(1\)/);

      // The mistake that prompted the item: two files joined end to end.
      fs.writeFileSync(path.join(dir, 'joined.json'), fs.readFileSync(path.join(dir, 'a.json'), 'utf8') + fs.readFileSync(path.join(dir, 'b.json'), 'utf8'));
      const bad = ce('--index-path', '.app', '--imports', 'joined.json').stdout;
      assert.match(bad, /Error: joined\.json holds 2 catalogs joined end to end/);
      assert.match(bad, /--merge-catalogs joined\.json --emit-catalog <new file>/);
      const fix = ce('--merge-catalogs', 'joined.json', '--emit-catalog', 'fixed.json');
      assert.equal(fix.status, 0, (fix.stderr || '').slice(0, 400));
      assert.match(fix.stdout, /joined\.json#1[\s\S]*joined\.json#2/);
      assert.match(verdicts(ce('--index-path', '.app', '--imports', 'fixed.json').stdout), /^verdicts: 2 resolved/);

      // Options that need each other.
      const alone = ce('--merge-catalogs', 'a.json+b.json');
      assert.equal(alone.status, 2);
      assert.match(alone.stderr, /--merge-catalogs <files> goes with --emit-catalog <out>/);
      const missing = ce('--merge-catalogs', 'a.json+nosuch.json', '--emit-catalog', 'x.json');
      assert.equal(missing.status, 1);
      assert.match(missing.stderr, /No catalog at: nosuch\.json/);
      assert.equal(fs.existsSync(path.join(dir, 'x.json')), false, 'nothing is written when a file cannot be read');
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best-effort cleanup */ }
    }
  });
});
