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
import { annotateUsedBy, whoUsesSnapshot, whoUsesLost, CATALOG_VERSION } from '../src/core/import-join.js';
import { CodeSearchIndex } from '../src/core/CodeSearchIndex.js';
import { doEmitCatalog } from '../src/commands/exports.js';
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

// A catalog file is merged into across runs, but who-uses data is not: a
// --multi-index emit recomputes it from that run's indexes alone and a
// single-index emit rewrites its library's entry without it. Both used to do
// so without a word (cli-findings-left-open, 2026-12-26).
describe('who-uses data a write drops is named', () => {
  it('whoUsesSnapshot lists, per library, the indexes credited', () => {
    const c = cat();
    assert.deepEqual(whoUsesSnapshot(c), {});
    annotateUsedBy(c, '.user2', [imp('sklearn.decomposition', 'PCA')]);
    annotateUsedBy(c, '.user1', [imp('sklearn.decomposition', 'PCA')]);
    assert.deepEqual(whoUsesSnapshot(c), { sklearn: ['.user1', '.user2'] });
  });

  it('whoUsesLost names the credits present before and gone after', () => {
    const c = cat();
    annotateUsedBy(c, '.user1', [imp('sklearn.decomposition', 'PCA')]);
    annotateUsedBy(c, '.user2', [imp('sklearn.decomposition', 'PCA')]);
    const before = whoUsesSnapshot(c);
    assert.deepEqual(whoUsesLost(before, c), []);
    delete c.libraries.sklearn.usedBy;
    annotateUsedBy(c, '.user2', [imp('sklearn.decomposition', 'PCA')]);
    assert.deepEqual(whoUsesLost(before, c), [{ library: 'sklearn', indexes: ['.user1'] }]);
    delete c.libraries.sklearn;
    assert.deepEqual(whoUsesLost(before, c), [{ library: 'sklearn', indexes: ['.user1', '.user2'] }]);
  });

  it('a single-index emit over a library that had who-uses data says it dropped it, and how to get it back', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-whouses-'));
    const file = path.join(dir, 'catalog.json');
    const idx = new CodeSearchIndex({ indexPath: '.mypkg' });
    idx.fileLines = new Map(Object.entries({
      '__init__.py': 'from .core import Thing\n__all__ = ["Thing"]',
      'core.py': 'from mypkg.helpers import h\nclass Thing:\n    pass',
      'helpers.py': 'def h():\n    pass',
      'sub/__init__.py': 'from mypkg.sub.impl import S\n__all__ = ["S"]',
      'sub/impl.py': 'from mypkg.helpers import h\nclass S:\n    pass',
    }).map(([p, src]) => [p, src.split('\n')]));
    const emit = () => {
      const seen = []; const real = process.stderr.write;
      process.stderr.write = (t) => { seen.push(String(t)); return true; };
      try { doEmitCatalog(idx, { emit_catalog: file }); } finally { process.stderr.write = real; }
      return seen.join('');
    };
    try {
      assert.doesNotMatch(emit(), /who-uses/, 'nothing to drop on the first write');
      const c = JSON.parse(fs.readFileSync(file, 'utf8'));
      c.libraries.mypkg.usedBy = { Thing: { '.app': 2 } };
      fs.writeFileSync(file, JSON.stringify(c));
      const err = emit();
      assert.match(err, /who-uses data for mypkg \(from \.app\) was dropped/);
      assert.match(err, /--multi-index/);
      assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).libraries.mypkg.usedBy, undefined);
      assert.doesNotMatch(emit(), /who-uses/, 'and nothing to say once it is gone');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('a --multi-index emit over fewer indexes than the file was built from', () => {
  it('names the index whose who-uses data it dropped, once, and says nothing when the list is whole', () => {
    // End to end on purpose: the library's own entry is rewritten in the emit's
    // first pass, so a snapshot taken any later than the load sees nothing to
    // lose. That mistake passed every unit test above when this was written.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-whouses-multi-'));
    const w = (rel, text) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
    const ce = (...a) => spawnSync(process.execPath, [path.join(CE_ROOT, 'src', 'index.js'), ...a], { cwd: dir, encoding: 'utf8', timeout: 120000 });
    try {
      w('mypkg/__init__.py', 'from .core import Thing\n__all__ = ["Thing"]\n');
      w('mypkg/core.py', 'from mypkg.helpers import h\nclass Thing:\n    pass\n');
      w('mypkg/helpers.py', 'def h():\n    pass\n');
      w('mypkg/sub/__init__.py', 'from mypkg.sub.impl import S\n__all__ = ["S"]\n');
      w('mypkg/sub/impl.py', 'from mypkg.helpers import h\nclass S:\n    pass\n');
      w('app1/main.py', 'from mypkg import Thing\ndef run():\n    return Thing()\n');
      w('app2/main.py', 'from mypkg import Thing\ndef go():\n    return Thing()\n');
      for (const n of ['mypkg', 'app1', 'app2']) {
        const r = ce('--build-index', n, '--index-path', '.' + n);
        assert.equal(r.status, 0, r.stderr.slice(0, 400));
      }
      w('all.lst', '.mypkg\n.app1\n.app2\n');
      w('two.lst', '.mypkg\n.app1\n');
      const emit = (list) => { const r = ce('--multi-index', '@' + list, '--exports', '--emit-catalog', 'cat.json'); assert.equal(r.status, 0, r.stderr.slice(0, 400)); return r.stderr; };
      const users = () => Object.keys(JSON.parse(fs.readFileSync(path.join(dir, 'cat.json'), 'utf8')).libraries.mypkg.usedBy.Thing).sort();

      assert.doesNotMatch(emit('all.lst'), /note: who-uses/);
      assert.deepEqual(users(), ['.app1', '.app2']);
      const err = emit('two.lst');
      assert.match(err, /note: who-uses data from 1 index not in this run was dropped \(\.app2\)/);
      assert.match(err, /Add it to the list to keep it\./);
      assert.deepEqual(users(), ['.app1']);
      assert.doesNotMatch(emit('two.lst'), /note: who-uses/, 'said once, not on every later run');
      assert.doesNotMatch(emit('all.lst'), /note: who-uses/);
      assert.deepEqual(users(), ['.app1', '.app2']);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
