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
  it('names the indexes recorded before a library was added, which cannot yet be credited with using it', () => {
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
      const second = emit('mypkg');       // the library arrives
      assert.deepEqual(thing(), [], 'app1 was recorded before mypkg was there');
      assert.match(second, /note: mypkg has exports new since 1 other index was recorded \(\.app1\); its use of those is not counted until it is emitted again/);
      assert.doesNotMatch(emit('app1'), /exports new since/);
      assert.deepEqual(thing(), ['.app1']);
      assert.doesNotMatch(emit('mypkg'), /exports new since/, 'nothing new the second time');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
