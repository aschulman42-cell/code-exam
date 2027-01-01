// test_whousedby.js — catalog v2 annotateUsedBy: named imports credited per library, self-imports excluded
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * test_whousedby.js — #162b catalog-v2 who-uses provenance: annotateUsedBy
 * credits a codebase's NAMED imports of a catalogued export to that library's
 * usedBy, keyed by bare name, excluding self-imports.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { annotateUsedBy, whoUsesSnapshot, mergeCatalog, forgetUser, carriedUsers, CATALOG_VERSION } from '../src/core/import-join.js';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function cat() {
  return {
    version: CATALOG_VERSION,
    libraries: {
      sklearn: {
        index: '.scikit-learn', insidePackage: true,
        packages: { decomposition: { PCA: { tier: 'declared', defSite: 'decomposition/_pca.py:113' } } },
      },
    },
  };
}
const imp = (module, name) => ({ module, name, star: false, relative: false });

describe('annotateUsedBy', () => {
  it('credits a resolved named import to the export, keyed by importing index', () => {
    const c = cat();
    annotateUsedBy(c, '.as_ml_code', [imp('sklearn.decomposition', 'PCA')]);
    annotateUsedBy(c, '.as_ml_code', [imp('sklearn.decomposition', 'PCA')]);
    annotateUsedBy(c, '.Manning_books', [imp('sklearn.decomposition', 'PCA')]);
    assert.deepEqual(c.libraries.sklearn.usedBy.PCA, { '.as_ml_code': 2, '.Manning_books': 1 });
  });

  it('excludes the providing index (self-import is not external use)', () => {
    const c = cat();
    annotateUsedBy(c, '.scikit-learn', [imp('sklearn.decomposition', 'PCA')]);
    assert.equal(c.libraries.sklearn.usedBy, undefined);
  });

  it('excludes alsoProvidedBy indexes (a de-dupe-losing COPY is still self-use)', () => {
    // .Py314_site_pkg won sklearn de-dupe; .scikit-learn is a losing copy.
    // Its own `from sklearn... import PCA` must NOT count as external use.
    const c = cat();
    c.libraries.sklearn.index = '.Py314_site_pkg';
    c.libraries.sklearn.alsoProvidedBy = ['.scikit-learn'];
    annotateUsedBy(c, '.scikit-learn', [imp('sklearn.decomposition', 'PCA')]);
    annotateUsedBy(c, '.as_ml_code', [imp('sklearn.decomposition', 'PCA')]);
    assert.deepEqual(c.libraries.sklearn.usedBy.PCA, { '.as_ml_code': 1 });
  });

  it('does not credit a name that is not a catalogued export', () => {
    const c = cat();
    annotateUsedBy(c, '.user', [imp('sklearn.decomposition', 'NotAnExport')]);
    assert.equal(c.libraries.sklearn.usedBy, undefined);
  });

  it('ignores module-only and star imports (no named export to credit)', () => {
    const c = cat();
    annotateUsedBy(c, '.user', [{ module: 'sklearn', name: null, star: false }]);
    annotateUsedBy(c, '.user', [{ module: 'sklearn.decomposition', name: '*', star: true }]);
    assert.equal(c.libraries.sklearn.usedBy, undefined);
  });

  it('ignores imports of uncatalogued libraries', () => {
    const c = cat();
    annotateUsedBy(c, '.user', [imp('numpy', 'array')]);
    assert.equal(c.libraries.sklearn.usedBy, undefined);
  });
});

// Who-uses data carries across emits (catalog-who-uses-carries-across-emits, 2026-12-26).
// Before, a --multi-index emit recomputed it from that run's indexes alone and a
// single-index emit rewrote its library's entry without it. Now an emit replaces the
// credits of the indexes in that run and keeps the rest, each with the date it was
// recorded and the state of its index, so a kept credit that has gone stale is named.
describe('who-uses data as it stands', () => {
  it('whoUsesSnapshot lists, per library, the indexes credited', () => {
    const c = cat();
    assert.deepEqual(whoUsesSnapshot(c), {});
    annotateUsedBy(c, '.user2', [imp('sklearn.decomposition', 'PCA')]);
    annotateUsedBy(c, '.user1', [imp('sklearn.decomposition', 'PCA')]);
    assert.deepEqual(whoUsesSnapshot(c), { sklearn: ['.user1', '.user2'] });
  });
});

describe('credits survive a library entry being rewritten', () => {
  const entry = (index, names, extra = {}) => ({ index, insidePackage: true, exportCount: names.length,
    packages: { '(root)': Object.fromEntries(names.map((n) => [n, { tier: 'declared', defSite: 'x.py:1' }])) }, ...extra });

  it('the same index emitted again keeps credits to names it still exports, and reports the names that are gone', () => {
    const c = { version: CATALOG_VERSION, libraries: { lib: entry('.lib', ['A', 'B']) } };
    c.libraries.lib.usedBy = { A: { '.app': 2 }, B: { '.app': 1, '.other': 4 } };
    const report = [];
    mergeCatalog(c, { lib: entry('.lib', ['A', 'C']) }, report);
    assert.deepEqual(c.libraries.lib.usedBy, { A: { '.app': 2 } });
    assert.deepEqual(report, [{ library: 'lib', added: false, newNames: ['C'], droppedNames: ['B'] }]);
  });

  it('a library seen for the first time is reported as added, with nothing dropped', () => {
    const c = { version: CATALOG_VERSION, libraries: {} };
    const report = [];
    mergeCatalog(c, { lib: entry('.lib', ['A']) }, report);
    assert.deepEqual(report, [{ library: 'lib', added: true, newNames: ['A'], droppedNames: [] }]);
  });

  it('when a richer copy from another index takes the library over, credits follow, minus what is now self-use', () => {
    const c = { version: CATALOG_VERSION, libraries: { lib: entry('.small', ['A']) } };
    c.libraries.lib.usedBy = { A: { '.app': 2, '.big': 9 } };
    mergeCatalog(c, { lib: entry('.big', ['A', 'B']) });
    assert.equal(c.libraries.lib.index, '.big');
    assert.deepEqual(c.libraries.lib.usedBy, { A: { '.app': 2 } }, 'the new provider is not a user of itself');
  });

  it('forgetUser takes one index out of every library and out of the users map, and counts what it took', () => {
    const c = { version: CATALOG_VERSION, libraries: { lib: entry('.lib', ['A', 'B']), two: entry('.two', ['Z']) },
      users: { '.app': { recordedAt: '2026-12-01T00:00:00.000Z' }, '.other': { recordedAt: '2026-12-02T00:00:00.000Z' } } };
    c.libraries.lib.usedBy = { A: { '.app': 2 }, B: { '.app': 1, '.other': 4 } };
    c.libraries.two.usedBy = { Z: { '.app': 5 } };
    assert.equal(forgetUser(c, '.app'), 3);
    assert.deepEqual(c.libraries.lib.usedBy, { B: { '.other': 4 } });
    assert.equal(c.libraries.two.usedBy, undefined);
    assert.deepEqual(Object.keys(c.users), ['.other']);
    assert.equal(forgetUser(c, '.nobody'), 0);
  });

  it('carriedUsers lists the crediting indexes not in a run, oldest first, with the date when one was recorded', () => {
    const c = { version: CATALOG_VERSION, libraries: { lib: entry('.lib', ['A']) },
      users: { '.b': { recordedAt: '2026-12-05T10:00:00.000Z' }, '.a': { recordedAt: '2026-11-02T10:00:00.000Z' }, '.ran': { recordedAt: '2026-12-26T10:00:00.000Z' } } };
    c.libraries.lib.usedBy = { A: { '.a': 1, '.b': 1, '.ran': 1, '.undated': 1 } };
    assert.deepEqual(carriedUsers(c, new Set(['.ran'])).map((u) => [u.index, u.recordedAt && u.recordedAt.slice(0, 10)]),
      [['.undated', null], ['.a', '2026-11-02'], ['.b', '2026-12-05']]);
  });
});

describe('who-uses data across emits, end to end', () => {
  it('a later emit over fewer indexes keeps the others; a changed index is named; one index can be forgotten', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-whouses-carry-'));
    const w = (rel, text) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
    const ce = (...a) => spawnSync(process.execPath, [path.join(CE_ROOT, 'src', 'index.js'), ...a], { cwd: dir, encoding: 'utf8', timeout: 120000 });
    const ok = (r) => { assert.equal(r.status, 0, (r.stderr + r.stdout).slice(0, 600)); return r; };
    const build = (n) => ok(ce('--build-index', n, '--index-path', '.' + n));
    const cat = () => JSON.parse(fs.readFileSync(path.join(dir, 'cat.json'), 'utf8'));
    const users = (name = 'Thing') => Object.keys(((cat().libraries.mypkg.usedBy || {})[name]) || {}).sort();
    try {
      w('mypkg/__init__.py', 'from .core import Thing\n__all__ = ["Thing"]\n');
      w('mypkg/core.py', 'from mypkg.helpers import h\nclass Thing:\n    pass\n');
      w('mypkg/helpers.py', 'def h():\n    pass\n');
      w('mypkg/sub/__init__.py', 'from mypkg.sub.impl import S\n__all__ = ["S"]\n');
      w('mypkg/sub/impl.py', 'from mypkg.helpers import h\nclass S:\n    pass\n');
      w('app1/main.py', 'from mypkg import Thing\ndef run():\n    return Thing()\n');
      w('app2/main.py', 'from mypkg import Thing\ndef go():\n    return Thing()\n');
      for (const n of ['mypkg', 'app1', 'app2']) build(n);
      w('all.lst', '.mypkg\n.app1\n.app2\n');
      w('two.lst', '.mypkg\n.app1\n');
      const emitMulti = (list) => ok(ce('--multi-index', '@' + list, '--exports', '--emit-catalog', 'cat.json')).stderr;
      const emitOne = (n) => ok(ce('--index-path', '.' + n, '--exports', '--emit-catalog', 'cat.json')).stderr;

      // 1. Built over all three: nothing carried, and every index is stamped.
      assert.doesNotMatch(emitMulti('all.lst'), /carried/);
      assert.deepEqual(users(), ['.app1', '.app2']);
      const u = cat().users;
      assert.deepEqual(Object.keys(u).sort(), ['.app1', '.app2', '.mypkg']);
      assert.match(u['.app2'].recordedAt, /^\d{4}-\d{2}-\d{2}T/);
      assert.ok(u['.app2'].files >= 1 && u['.app2'].indexFile.size > 0);

      // 2. Emitted again over two of them: the third's credits are kept, and the run says so.
      const two = emitMulti('two.lst');
      assert.deepEqual(users(), ['.app1', '.app2'], 'the index not in this run keeps its credits');
      assert.match(two, /carried who-uses data from 1 index not in this run \(recorded \d{4}-\d{2}-\d{2}\): \.app2/);
      assert.doesNotMatch(two, /has changed on disk/);

      // 3. A single-index emit of the library keeps the credits too (it used to drop them).
      assert.match(emitOne('mypkg'), /carried who-uses data from 2 indexes not in this run/);
      assert.deepEqual(users(), ['.app1', '.app2']);

      // 4. A single-index emit of a USER replaces that index's credits and no one else's.
      w('app1/main.py', 'def run():\n    return 1\n');
      build('app1');
      emitOne('app1');
      assert.deepEqual(users(), ['.app2'], 'app1 no longer imports Thing; app2 is untouched');

      // 5. An index rebuilt since its credits were taken is named, with the command that refreshes it.
      w('app2/main.py', 'from mypkg import Thing\n\n\ndef go():\n    return Thing()\n\n\ndef more():\n    return 2\n');
      build('app2');
      const stale = emitMulti('two.lst');
      assert.match(stale, /\.app2 has changed on disk since its who-uses data was recorded \(\d{4}-\d{2}-\d{2}\)/);
      assert.match(stale, /--index-path \.app2 --exports --emit-catalog cat\.json/);
      assert.deepEqual(users(), ['.app2'], 'named, not dropped');
      const listing = ok(ce('--index-path', '.mypkg', '--exports', '--used-by', 'cat.json'));
      assert.match(listing.stdout + listing.stderr, /\.app2 has changed on disk since its who-uses data was recorded/);
      emitOne('app2');
      assert.doesNotMatch(emitMulti('two.lst'), /has changed on disk/, 'refreshed, so no longer named');

      // 6. An index whose folder is gone is said to be unchecked, and is not dropped.
      fs.renameSync(path.join(dir, '.app2'), path.join(dir, '.app2_moved'));
      assert.match(emitMulti('two.lst'), /1 carried index could not be found from here and was not checked: \.app2/);
      assert.deepEqual(users(), ['.app2']);

      // 7. --catalog-forget takes one index out; it needs --emit-catalog and no index.
      const forget = ok(ce('--emit-catalog', 'cat.json', '--catalog-forget', '.app2'));
      assert.match(forget.stderr, /forgot \.app2: 1 who-uses credit removed/);
      assert.deepEqual(users(), []);
      assert.equal(cat().users['.app2'], undefined);
      assert.match(ok(ce('--emit-catalog', 'cat.json', '--catalog-forget', '.app2')).stderr, /\.app2 has no who-uses data in cat\.json/);
      const bare = ce('--catalog-forget', '.app2');
      assert.equal(bare.status, 2);
      assert.match(bare.stderr, /--catalog-forget <index> goes with --emit-catalog <file>/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('a catalog built one index at a time', () => {
  it('an index recorded before a library was added is credited when it arrives; one with no record is named', () => {
    // Since 2026-12-31 an emit keeps what the index imports beside the catalog, and the next emit credits it to
    // the libraries it brings (before, app1 stayed uncredited until emitted a second time, and a note said so).
    // The note is now for an index with no such record: a catalog written before, or its uses file deleted.
    // Found on seven real indexes (2026-12-26): built by single emits, 24 of 57
    // credits were missing until each index was emitted a second time, and the
    // note named only indexes that already had credits, not the ones affected.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-whouses-order-'));
    const w = (rel, text) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
    const ce = (...a) => { const r = spawnSync(process.execPath, [path.join(CE_ROOT, 'src', 'index.js'), ...a], { cwd: dir, encoding: 'utf8', timeout: 120000 }); assert.equal(r.status, 0, r.stderr.slice(0, 400)); return r.stderr; };
    const thing = () => Object.keys(((JSON.parse(fs.readFileSync(path.join(dir, 'cat.json'), 'utf8')).libraries.mypkg || {}).usedBy || {}).Thing || {});
    try {
      w('mypkg/__init__.py', 'from .core import Thing\n__all__ = ["Thing"]\n');
      w('mypkg/core.py', 'from mypkg.helpers import h\nclass Thing:\n    pass\n');
      w('mypkg/helpers.py', 'def h():\n    pass\n');
      w('mypkg/sub/__init__.py', 'from mypkg.sub.impl import S\n__all__ = ["S"]\n');
      w('mypkg/sub/impl.py', 'from mypkg.helpers import h\nclass S:\n    pass\n');
      w('app1/main.py', 'from mypkg import Thing\ndef run():\n    return Thing()\n');
      for (const n of ['mypkg', 'app1']) ce('--build-index', n, '--index-path', '.' + n);
      const emit = (n) => ce('--index-path', '.' + n, '--exports', '--emit-catalog', 'cat.json');
      emit('app1');                       // the user first: the library is not in the file yet
      const arrived = emit('mypkg');      // the library arrives
      assert.deepEqual(thing(), ['.app1'], 'app1 is credited though it was emitted first');
      assert.match(arrived, /earlier: 1 index emitted before is now recorded as using \.mypkg's libraries: \.app1/);
      assert.doesNotMatch(arrived, /exports new since/);
      // The same with no record of app1: as before.
      fs.rmSync(path.join(dir, 'cat.json')); fs.rmSync(path.join(dir, 'cat.json.uses.jsonl'));
      emit('app1');
      fs.rmSync(path.join(dir, 'cat.json.uses.jsonl'));
      const second = emit('mypkg');
      assert.deepEqual(thing(), [], 'app1 has no record to be credited from');
      assert.match(second, /note: mypkg has exports new since 1 other index was recorded \(\.app1\); its use of those is not counted until it is emitted again/);
      assert.doesNotMatch(emit('app1'), /exports new since/);
      assert.deepEqual(thing(), ['.app1']);
      assert.doesNotMatch(emit('mypkg'), /exports new since/, 'nothing new the second time');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

// long-import-lists-cut-at-50-lines (2026-12-26). numpy/__init__.py re-exports
// its public names in one 323-line list; only the first 50 lines were read, so
// a catalog held numpy's names starting with "a" and few others.
describe('a library whose API is one long re-export list', () => {
  const N = 80;
  const names = Array.from({ length: N }, (_, i) => 'fn' + String(i).padStart(2, '0'));
  const setup = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-longlist-'));
    const w = (rel, text) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
    const run = (...a) => spawnSync(process.execPath, [path.join(CE_ROOT, 'src', 'index.js'), ...a], { cwd: dir, encoding: 'utf8', timeout: 120000 });
    // 70 names defined in Python, the last 10 "compiled": exported, no definition to find.
    w('biglib/__init__.py', 'from biglib._core import (\n' + names.map((n) => '    ' + n + ',\n').join('') + ')\n');
    w('biglib/_core.py', names.slice(0, 70).map((n) => 'def ' + n + '():\n    pass\n').join('\n'));
    w('biglib/helpers.py', 'from biglib._core import fn00\ndef h():\n    return fn00()\n');
    w('biglib/sub/__init__.py', 'from biglib.sub.impl import S\n__all__ = ["S"]\n');
    w('biglib/sub/impl.py', 'from biglib.helpers import h\nclass S:\n    pass\n');
    w('app/main.py', 'from biglib import fn05, fn60, fn75\ndef run():\n    return fn05() + fn60() + fn75()\n');
    for (const n of ['biglib', 'app']) { const r = run('--build-index', n, '--index-path', '.' + n); assert.equal(r.status, 0, r.stderr.slice(0, 300)); }
    return { dir, run };
  };

  it('every name is catalogued, a name past line 50 resolves, and one with no definition says so plainly', () => {
    const { dir, run } = setup();
    try {
      const emit = run('--index-path', '.biglib', '--exports', '--all-results', '--emit-catalog', 'cat.json');
      assert.equal(emit.status, 0, emit.stderr.slice(0, 300));
      const cat = JSON.parse(fs.readFileSync(path.join(dir, 'cat.json'), 'utf8'));
      const lib = cat.libraries.biglib;
      assert.ok(lib, 'biglib is a library: ' + Object.keys(cat.libraries).join(','));
      const all = new Set(); for (const p of Object.values(lib.packages)) for (const n of Object.keys(p)) all.add(n);
      assert.deepEqual(names.filter((n) => !all.has(n)), [], 'no name of the 80 is missing');
      assert.equal(lib.importsReader, 3);
      assert.doesNotMatch(emit.stderr, /recorded before long import lists/);

      const imp = run('--index-path', '.app', '--imports', 'cat.json');
      assert.equal(imp.status, 0, imp.stderr.slice(0, 300));
      assert.match(imp.stdout, /fn60\s+->\s+\S*_core\.py:\d+ \(tier B\)/, 'a name from line 62 of the list resolves to its definition');
      assert.match(imp.stdout, /fn75\s+->\s+no definition in this index \(tier B\)/);
      assert.doesNotMatch(imp.stdout, /unresolved/);
      assert.doesNotMatch(imp.stdout, /not found in biglib/);
      assert.match(imp.stdout, /"no definition in this index" is a resolved name/);
      assert.doesNotMatch(imp.stdout, /recorded before long import lists/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('a catalog written before the fix is named as such by --imports, --used-by and the next emit, until its indexes are emitted again', () => {
    const { dir, run } = setup();
    try {
      const file = path.join(dir, 'cat.json');
      fs.writeFileSync(path.join(dir, 'both.txt'), '.biglib\n.app\n');
      const multi = run('--multi-index', '@both.txt', '--exports', '--emit-catalog', 'cat.json');
      assert.equal(multi.status, 0, multi.stderr.slice(0, 300));
      const cat = JSON.parse(fs.readFileSync(file, 'utf8'));
      assert.equal(cat.users['.app'].importsReader, 3);
      // As an older build wrote it: no mark on the library or on either index.
      delete cat.libraries.biglib.importsReader;
      for (const u of Object.values(cat.users)) delete u.importsReader;
      fs.writeFileSync(file, JSON.stringify(cat));

      const NOTE = /1 of \d librar(?:y|ies) and the who-uses data of 2 indexes in cat\.json were recorded before long import lists were read in full.*Emit again to correct it: \.app, \.biglib/;
      assert.match(run('--index-path', '.app', '--imports', 'cat.json').stdout, NOTE);
      assert.match(run('--index-path', '.biglib', '--exports', '--used-by', 'cat.json').stdout, NOTE);

      // Emitting one index corrects that index only, and says what is left.
      const one = run('--index-path', '.app', '--exports', '--emit-catalog', 'cat.json');
      assert.match(one.stderr, /1 of \d librar(?:y|ies) and the who-uses data of 1 index in cat\.json were recorded before.*Emit again to correct it: \.biglib/);
      const two = run('--index-path', '.biglib', '--exports', '--emit-catalog', 'cat.json');
      assert.doesNotMatch(two.stderr, /recorded before long import lists/);
      assert.doesNotMatch(run('--index-path', '.app', '--imports', 'cat.json').stdout, /recorded before long import lists/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

// export-definition-follows-reexport-chain (2026-12-26). numpy/__init__.py
// imports sum from ._core, whose __init__ star-imports it from .fromnumeric.
// The lookup stopped at the first file, so 10 of 18 numpy names written in
// Python read "no definition in this index" beside the 7 that are compiled.
describe('a re-exported name is followed to its definition', async () => {
  const { findDefFollowing } = await import('../src/core/exports.js');
  const fake = (files) => {
    const fileLines = new Map(Object.entries(files).map(([k, v]) => [k, v.split('\n')]));
    const fileMap = new Map([...fileLines.keys()].map((k) => [k.toLowerCase(), k]));
    return { index: { fileLines }, fileMap };
  };
  const at = (files, file, name) => { const { index, fileMap } = fake(files); return findDefFollowing(index, fileMap, file, name); };

  it('a definition in the file itself is found with no steps', () => {
    assert.deepEqual(at({ 'p/core.py': 'def f():\n    pass\n' }, 'p/core.py', 'f'), { file: 'p/core.py', line: 1, via: 0 });
  });
  it('one star-import away, one named import away, and two steps away', () => {
    const files = {
      'p/_core/__init__.py': 'from .numeric import *\nfrom .shape import atleast\nfrom . import deep\nfrom .deep import *\n',
      'p/_core/numeric.py': 'import os\n\ndef total():\n    pass\n',
      'p/_core/shape.py': 'def atleast():\n    pass\n',
      'p/_core/deep.py': 'from .deeper import *\n',
      'p/_core/deeper.py': 'class Far:\n    pass\n',
    };
    assert.deepEqual(at(files, 'p/_core/__init__.py', 'total'), { file: 'p/_core/numeric.py', line: 3, via: 1 });
    assert.deepEqual(at(files, 'p/_core/__init__.py', 'atleast'), { file: 'p/_core/shape.py', line: 1, via: 1 });
    assert.deepEqual(at(files, 'p/_core/__init__.py', 'Far'), { file: 'p/_core/deeper.py', line: 1, via: 2 });
  });
  it('an alias is followed under the original name', () => {
    const files = { 'p/a.py': 'from .b import _impl as public\n', 'p/b.py': 'x = 1\ndef _impl():\n    pass\n' };
    assert.deepEqual(at(files, 'p/a.py', 'public'), { file: 'p/b.py', line: 2, via: 1 });
  });
  it('a def or class further on beats an assignment in the first file; an assignment is the fallback', () => {
    const files = { 'p/a.py': 'from .b import *\nsum = _wrap(sum)\nPI = 3.14\n', 'p/b.py': 'def sum():\n    pass\n' };
    assert.deepEqual(at(files, 'p/a.py', 'sum'), { file: 'p/b.py', line: 1, via: 1 });
    assert.deepEqual(at(files, 'p/a.py', 'PI'), { file: 'p/a.py', line: 3, via: 0 });
  });
  it('a constant assigned one step away is found when no def or class exists anywhere', () => {
    const files = { 'p/a.py': 'from .b import *\n', 'p/b.py': 'newaxis = None\n' };
    assert.deepEqual(at(files, 'p/a.py', 'newaxis'), { file: 'p/b.py', line: 1, via: 1 });
  });
  // Sampling the names still without a site (2026-12-26) showed about half
  // were assignments in a form the lookup did not read: sympy's units are
  // chained (339 names), numpy's and torch's type aliases annotated (231).
  it('a chained assignment gives every name on the line a site', () => {
    const files = { 'p/a.py': 'from .units import *\n', 'p/units.py': 'x = 1\nps = picosecond = picoseconds = Quantity("picosecond")\n' };
    for (const n of ['ps', 'picosecond', 'picoseconds']) assert.deepEqual(at(files, 'p/a.py', n), { file: 'p/units.py', line: 2, via: 1 }, n);
  });
  it('an annotated assignment, and a bare annotation, are sites; a keyword line is not', () => {
    const files = { 'p/a.py': 'from .t import *\n', 'p/t.py': 'ArrayLike: TypeAlias = Buffer | Seq\nelse_value = 0\ntry:\n    pass\nexcept Exception: flag = 1\nDeclared: int\n' };
    assert.deepEqual(at(files, 'p/a.py', 'ArrayLike'), { file: 'p/t.py', line: 1, via: 1 });
    assert.deepEqual(at(files, 'p/a.py', 'Declared'), { file: 'p/t.py', line: 6, via: 1 });
    assert.equal(at(files, 'p/a.py', 'except'), null);
    assert.equal(at(files, 'p/a.py', 'Exception'), null);
  });
  it('a tuple assignment gives each name a site, and a comparison is not an assignment', () => {
    const files = { 'p/a.py': 'from .c import *\n', 'p/c.py': 'load, loads = pickle.load, pickle.loads\nassert left == right\nother == 3\n' };
    assert.deepEqual(at(files, 'p/a.py', 'loads'), { file: 'p/c.py', line: 1, via: 1 });
    assert.deepEqual(at(files, 'p/a.py', 'load'), { file: 'p/c.py', line: 1, via: 1 });
    assert.equal(at(files, 'p/a.py', 'other'), null);
  });
  it('an indented assignment is still not taken from a file further on: a class attribute is not a module name', () => {
    const files = { 'p/a.py': 'from .k import *\n', 'p/k.py': 'class K:\n    limit = 3\n' };
    assert.equal(at(files, 'p/a.py', 'limit'), null);
  });
  it('a line of a docstring that looks like an annotation is not a site', async () => {
    // numpy/_core/numerictypes.py opens with: """ numerictypes: Define the numeric type objects
    const doc = '"""\nnumerictypes: Define the numeric type objects\nalso = not_code\n"""\nimport os\nreal: int = 1\n';
    const files = { 'p/a.py': 'from .n import *\n', 'p/n.py': doc };
    assert.equal(at(files, 'p/a.py', 'numerictypes'), null);
    assert.deepEqual(at(files, 'p/a.py', 'real'), { file: 'p/n.py', line: 6, via: 1 });
    const { findDefLine } = await import('../src/core/exports.js');
    assert.equal(findDefLine(doc.split('\n'), 'numerictypes'), null);
    assert.equal(findDefLine(['x = """', 'y: int = 2', '"""', 'y: int = 3'], 'y'), 4, 'a string opened by an assignment is skipped too');
    assert.equal(findDefLine(['"""one line"""', 'z: int = 1'], 'z'), 2, 'a docstring closed on its own line does not hide what follows');
  });
  it('findDefLine reads the same three forms, after def, class and a plain assignment', async () => {
    const { findDefLine } = await import('../src/core/exports.js');
    assert.equal(findDefLine(['a = b = c = 1'], 'b'), 1);
    assert.equal(findDefLine(['a = b = c = 1'], 'c'), 1);
    assert.equal(findDefLine(['X: TypeAlias = int'], 'X'), 1);
    assert.equal(findDefLine(['m, n = 1, 2'], 'n'), 1);
    assert.equal(findDefLine(['n == 2', 'm, n = 1, 2'], 'n'), 2);
    assert.equal(findDefLine(['x: int', 'x = 3'], 'x'), 2, 'a plain assignment is still preferred when there is one');
  });

  it('two files that star-import each other end, and a name defined nowhere stays without a site', () => {
    const files = { 'p/a.py': 'from .b import *\n', 'p/b.py': 'from .a import *\nfrom external_lib import zeros\n' };
    assert.equal(at(files, 'p/a.py', 'zeros'), null);
    assert.equal(at(files, 'p/a.py', 'nothing'), null);
  });

  it('end to end: names behind a second __init__ get a file and line; a compiled one still says so; the catalog is marked', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-chain-'));
    const w = (rel, text) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
    const run = (...a) => spawnSync(process.execPath, [path.join(CE_ROOT, 'src', 'index.js'), ...a], { cwd: dir, encoding: 'utf8', timeout: 120000 });
    try {
      w('nlib/__init__.py', 'from ._core import (\n    total,\n    atleast,\n    compiled_fn,\n)\n__all__ = ["total", "atleast", "compiled_fn", "starred"]\nfrom ._core import *\n');
      w('nlib/_core/__init__.py', 'from .numeric import *\nfrom .shape import atleast\nfrom ._ext import compiled_fn\n');
      w('nlib/_core/numeric.py', 'def total():\n    pass\n\ndef starred():\n    pass\n');
      w('nlib/_core/shape.py', 'def atleast():\n    pass\n');
      w('nlib/helpers.py', 'from nlib._core.numeric import total\ndef h():\n    return total()\n');
      w('nlib/sub/__init__.py', 'from nlib.sub.impl import S\n__all__ = ["S"]\n');
      w('nlib/sub/impl.py', 'from nlib.helpers import h\nclass S:\n    pass\n');
      w('app/main.py', 'from nlib import total, atleast, compiled_fn, starred\ndef run():\n    return total() + atleast() + compiled_fn() + starred()\n');
      for (const n of ['nlib', 'app']) { const r = run('--build-index', n, '--index-path', '.' + n); assert.equal(r.status, 0, r.stderr.slice(0, 300)); }
      const emit = run('--index-path', '.nlib', '--exports', '--all-results', '--emit-catalog', 'cat.json');
      assert.equal(emit.status, 0, emit.stderr.slice(0, 300));
      const cat = JSON.parse(fs.readFileSync(path.join(dir, 'cat.json'), 'utf8'));
      assert.ok(cat.libraries.nlib, 'libraries: ' + Object.keys(cat.libraries).join(', ') + ' | ' + emit.stderr.slice(-300));
      assert.equal(cat.libraries.nlib.importsReader, 3);
      const out = run('--index-path', '.app', '--imports', 'cat.json', '-v').stdout;
      assert.match(out, /total\s+->\s+\S*numeric\.py:1 \(tier [AB]\)/, out);
      assert.match(out, /atleast\s+->\s+\S*shape\.py:1 \(tier [AB]\)/);
      assert.match(out, /starred\s+->\s+\S*numeric\.py:4 \(tier A\)/, 'a name in __all__ reached only through a star-import');
      assert.match(out, /compiled_fn\s+->\s+no definition in this index/);
      assert.match(out, /total\s+->.*\n\s+.*reached through 1 re-export/, 'under -v the row says the site is not in the file imported from');
      assert.doesNotMatch(out, /chain of re-exports/);
      assert.doesNotMatch(out, /recorded before/);

      // A catalog as 40e597c wrote it: names complete, definitions not followed.
      cat.libraries.nlib.importsReader = 2;
      fs.writeFileSync(path.join(dir, 'cat.json'), JSON.stringify(cat));
      const old = run('--index-path', '.app', '--imports', 'cat.json').stdout;
      assert.match(old, /1 of \d librar(?:y|ies) in cat\.json (?:was|were) recorded before definitions were followed through re-exports.*Emit again to correct it: \.nlib/);
      assert.doesNotMatch(old, /recorded before long import lists/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
