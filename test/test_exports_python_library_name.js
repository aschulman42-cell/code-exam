// test_exports_python_library_name.js — a Python library found under an archive or a wrapper folder is named as it is imported (torch), not by where its files were found
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// exports-python-library-named-by-package-not-archive (2026-12-31). An index built from
// `pytorch-with-gpu.zip` named its packages `pytorch-with-gpu.zip!pytorch-main.torch.nn` and its
// library `pytorch-with-gpu`; everyone imports `torch`, so "used by" found nobody. Measured on a
// catalog of 169 indexes: 87 of 633 Python libraries, from 36 indexes, named after an archive, and
// not one of them with a user.
import { describe, it, before, after } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { importDirs, findPackages, buildFileMap, extractExports, resolveModuleFile } from '../src/core/exports.js';
import { buildCatalogEntry, mergeCatalog, annotateUsedBy, classifyAgainstCatalogEntry, CATALOG_VERSION, archiveNamedLibraries, oldReaderNote } from '../src/core/import-join.js';
import { extractImports } from '../src/core/imports.js';

const fakeIndex = (files, indexPath = '.x') => {
  const fileLines = new Map(Object.entries(files).map(([k, v]) => [k, v.split('\n')]));
  return { fileLines, files: fileLines, indexPath, functionIndex: {} };
};
const INIT = '__all__ = ["go"]\nfrom .core import go\n';
const CORE = 'def go():\n    return 1\n';
const dirsOf = (files) => Object.fromEntries([...importDirs(fakeIndex(files))].filter(([d, a]) => d !== a));

describe('a directory as Python imports see it', () => {
  it('an archive and its top folder are taken off a package', () => {
    assert.deepEqual(dirsOf({ 'acme-main.zip!acme-main/acme/__init__.py': INIT, 'acme-main.zip!acme-main/acme/core.py': CORE, 'acme-main.zip!acme-main/acme/sub/__init__.py': 'x = 1\n' }),
      { 'acme-main.zip!acme-main/acme': 'acme', 'acme-main.zip!acme-main/acme/sub': 'acme/sub' });
  });
  it('an archive whose top folder is the package itself', () => {
    assert.deepEqual(dirsOf({ 'x.zip!acme/__init__.py': INIT, 'x.zip!acme/core.py': CORE }), { 'x.zip!acme': 'acme' });
  });
  it('folders before the archive, whatever their names, and an archive inside an archive', () => {
    assert.deepEqual(dirsOf({ 'work/code/a.zip!a-main/acme/__init__.py': INIT }), { 'work/code/a.zip!a-main/acme': 'acme' });
    assert.deepEqual(dirsOf({ 'a.zip!a-main/third/b.zip!b-1.0/acme/__init__.py': INIT }), { 'a.zip!a-main/third/b.zip!b-1.0/acme': 'acme' });
  });
  it('a src folder, under a wrapper and at the top of the index', () => {
    assert.deepEqual(dirsOf({ 'sdk-main.zip!sdk-main/src/acme/__init__.py': INIT }), { 'sdk-main.zip!sdk-main/src/acme': 'acme' });
    assert.deepEqual(dirsOf({ 'src/acme/__init__.py': INIT, 'src/acme/core.py': CORE }), { 'src/acme': 'acme' });
  });
  it('a wrapper folder with no archive, when its name cannot be imported', () => {
    assert.deepEqual(dirsOf({ 'acme-1.2/acme/__init__.py': INIT }), { 'acme-1.2/acme': 'acme' });
  });

  it('a folder that is not a package keeps its path: scripts, tools and docs do not become libraries', () => {
    assert.deepEqual(dirsOf({ 'r.zip!r-main/acme/__init__.py': INIT, 'r.zip!r-main/tools/gen.py': CORE, 'r.zip!r-main/setup.py': 'x = 1\n', 'r.zip!r-main/docs/conf.py': 'x = 1\n' }),
      { 'r.zip!r-main/acme': 'acme' });
  });
  it('a valid name with no __init__.py may be a namespace package and stays in the name', () => {
    assert.deepEqual(dirsOf({ 'g.zip!g-main/google/cloud/__init__.py': INIT }), {});
    assert.deepEqual(dirsOf({ 'google/cloud/storage/__init__.py': INIT }), {});
  });
  it('an index with no wrapper is as it was: site-packages, and the inside of one package', () => {
    assert.deepEqual(dirsOf({ 'numpy/__init__.py': INIT, 'numpy/core/__init__.py': INIT, 'six.py': CORE }), {});
    assert.deepEqual(dirsOf({ '__init__.py': INIT, 'core.py': CORE, 'cluster/__init__.py': INIT }), {});
  });
  it('a package that has its own src folder inside keeps it', () => {
    assert.deepEqual(dirsOf({ 'acme/__init__.py': INIT, 'acme/src/__init__.py': INIT }), {});
  });
  it('two wrappers of one index with the same top-level name: neither is renamed', () => {
    assert.deepEqual(dirsOf({ 'a.zip!a-main/utils/__init__.py': INIT, 'b.zip!b-main/utils/__init__.py': INIT, 'b.zip!b-main/only/__init__.py': INIT }),
      { 'b.zip!b-main/only': 'only' });
  });
  it('nor when the index also has that name with no wrapper', () => {
    assert.deepEqual(dirsOf({ 'a.zip!a-main/utils/__init__.py': INIT, 'utils/helpers.py': CORE }), {});
  });
});

describe('the package label, the listing and file lookup follow', () => {
  const files = {
    'acme-main.zip!acme-main/acme/__init__.py': 'from acme.core import go\n__all__ = ["go"]\n',
    'acme-main.zip!acme-main/acme/core.py': CORE,
    'acme-main.zip!acme-main/acme/nn/__init__.py': 'from acme.nn.layers import Linear\n__all__ = ["Linear"]\n',
    'acme-main.zip!acme-main/acme/nn/layers.py': 'class Linear:\n    pass\n',
    'acme-main.zip!acme-main/tools/gen.py': 'def gen():\n    return 1\n',
  };
  const index = fakeIndex(files, '.acme');
  it('packages are labelled acme and acme.nn; the loose folder keeps the archive in its label', () => {
    const labels = [...findPackages(index).values()].map((p) => p.dotted).sort();
    assert.deepEqual(labels, ['acme', 'acme-main.zip!acme-main.tools', 'acme.nn']);
  });
  it('the code\'s own absolute import resolves to the file under the archive', () => {
    const map = buildFileMap(index);
    assert.equal(resolveModuleFile(map, '', 'acme.nn.layers'), 'acme-main.zip!acme-main/acme/nn/layers.py');
    assert.equal(resolveModuleFile(map, '', 'acme.core'), 'acme-main.zip!acme-main/acme/core.py');
  });
  it('so a name re-exported by an absolute import is an export with its definition', () => {
    const recs = extractExports(index).records;
    const go = recs.find((r) => r.package === 'acme' && r.name === 'go');
    assert.ok(go, 'acme exports go');
    assert.equal(go.defSite && go.defSite.file, 'acme-main.zip!acme-main/acme/core.py');
    assert.ok(recs.find((r) => r.package === 'acme.nn' && r.name === 'Linear'));
  });

  const built = buildCatalogEntry(index, { indexName: '.acme' });
  it('the catalog library is acme, with packages keyed as imported', () => {
    assert.ok(built.acme, `libraries: ${Object.keys(built).join(', ')}`);
    assert.deepEqual(Object.keys(built.acme.packages).sort(), ['acme', 'acme.nn']);
    assert.ok(!Object.keys(built).some((k) => k === 'acme-main' && built[k].packages.acme), 'not under the archive name');
  });
  it('the note about archive names is for catalogs written before, not for an entry written now', () => {
    const now = fakeIndex({ 'a.zip!a-main/utils/__init__.py': INIT, 'a.zip!a-main/utils/core.py': CORE, 'b.zip!b-main/utils/__init__.py': INIT, 'b.zip!b-main/utils/core.py': CORE }, '.two');
    const fresh = { version: CATALOG_VERSION, libraries: {} };
    mergeCatalog(fresh, buildCatalogEntry(now, { indexName: '.two' }));
    assert.deepEqual(archiveNamedLibraries(fresh), [], 'two wrappers with one name keep the archive name, and that is current');
    assert.equal(oldReaderNote(fresh), null);
    const old = JSON.parse(JSON.stringify(fresh));
    for (const e of Object.values(old.libraries)) delete e.namedAsImported;
    assert.ok(archiveNamedLibraries(old).length >= 1);
    assert.match(oldReaderNote(old), /named after the archive/);
  });
  it('another index that imports acme is credited, and the index itself is not its own user', () => {
    const catalog = { version: CATALOG_VERSION, libraries: {} };
    mergeCatalog(catalog, built);
    assert.equal(classifyAgainstCatalogEntry(catalog.libraries.acme, 'acme.nn', 'Linear').verdict, 'resolved');
    const app = fakeIndex({ 'main.py': 'from acme import go\nfrom acme.nn import Linear\n' }, '.app');
    annotateUsedBy(catalog, '.app', extractImports(app).rows);
    annotateUsedBy(catalog, '.acme', extractImports(index).rows);
    assert.deepEqual(catalog.libraries.acme.usedBy, { go: { '.app': 1 }, Linear: { '.app': 1 } });
  });
});

// Feedback 2026-12-31: `.Manning_books` emitted alone and then `.pytorch` asked for its users: none, and nothing
// said why. Two things: --used-by says when the catalog holds nothing from the index, and a single-index emit
// credits the indexes emitted before it, so the order of emits does not decide who is a user.
describe('single-index emits in either order, and a catalog the index is not in', () => {
  let dir, ce;
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const users = (file) => {
    const c = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    return (c.libraries.acme && c.libraries.acme.usedBy) || null;
  };
  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-pyname-'));
    ce = (...a) => spawnSync(process.execPath, [path.join(ROOT, 'src', 'index.js'), ...a], { cwd: dir, encoding: 'utf8', timeout: 120000 });
    const w = (rel, text) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
    w('lib/acme-1.2/acme/__init__.py', 'from acme.core import go\n__all__ = ["go"]\n');
    w('lib/acme-1.2/acme/core.py', CORE);
    w('app/main.py', 'from acme import go\n\ndef run():\n    return go()\n');
    w('tool/t.py', 'from acme import go\n\ndef t():\n    return go()\n');
    for (const n of ['lib', 'app', 'tool']) assert.equal(ce('--build-index', n, '--index-path', '.' + n).status, 0);
  });
  after(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  it('--used-by on a catalog written from the user alone joins the provider to it, and writes nothing', () => {
    // "the user is in one catalog, and the provider is in a different catalog" (Andrew, 2026-12-31)
    assert.equal(ce('--ndx', '.app', '--imports', '--emit-catalog', 'user_only.json').status, 0);
    const before = fs.readFileSync(path.join(dir, 'user_only.json'), 'utf8');
    const usesBefore = fs.readFileSync(path.join(dir, 'user_only.json.uses.jsonl'), 'utf8');
    const r = ce('--ndx', '.lib', '--exports', '--used-by', 'user_only.json');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /\[used-by\] user_only\.json holds no library written from \.lib\. Its 1 library is joined here to the imports of the 1 index the file has on record; 1 of them uses a name of it\. Nothing is written to the file\./);
    assert.match(r.stdout, /used by \.app/);
    assert.equal(fs.readFileSync(path.join(dir, 'user_only.json'), 'utf8'), before);
    assert.equal(fs.readFileSync(path.join(dir, 'user_only.json.uses.jsonl'), 'utf8'), usesBefore);
    // The same rows as when both are in one catalog.
    assert.equal(ce('--ndx', '.lib', '--exports', '--emit-catalog', 'pair.json').status, 0);
    assert.equal(ce('--ndx', '.app', '--exports', '--emit-catalog', 'pair.json').status, 0);
    assert.equal(ce('--ndx', '.lib', '--exports', '--used-by', 'pair.json').stdout, r.stdout);
  });
  it('a catalog with no record of what its indexes import cannot be joined, and says so', () => {
    fs.copyFileSync(path.join(dir, 'user_only.json'), path.join(dir, 'no_record.json'));
    const r = ce('--ndx', '.lib', '--exports', '--used-by', 'no_record.json');
    assert.match(r.stderr, /\[used-by\] no_record\.json holds no library written from \.lib, and has no record of what its own indexes import/);
    assert.match(r.stderr, /--ndx \.lib --exports --emit-catalog no_record\.json/);
    assert.doesNotMatch(r.stdout, /used by \.app/);
  });
  it('a user that imports nothing of the provider: joined, and said to use none', () => {
    assert.equal(ce('--ndx', '.lib', '--exports', '--emit-catalog', 'lib_only.json').status, 0);
    const r = ce('--ndx', '.app', '--exports', '--used-by', 'lib_only.json');
    assert.match(r.stderr, /joined here to the imports of the 1 index the file has on record; none of them uses a name of it/);
  });
  it('and says nothing of the kind when the index is in it', () => {
    assert.equal(ce('--ndx', '.lib', '--exports', '--emit-catalog', 'both.json').status, 0);
    const r = ce('--ndx', '.lib', '--exports', '--used-by', 'both.json');
    assert.doesNotMatch(r.stderr, /holds no library written from/);
  });
  it('users emitted first are credited when the library arrives', () => {
    for (const n of ['.app', '.tool']) assert.equal(ce('--ndx', n, '--exports', '--emit-catalog', 'users_first.json').status, 0);
    assert.equal(users('users_first.json'), null, 'no acme yet');
    const r = ce('--ndx', '.lib', '--exports', '--emit-catalog', 'users_first.json');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /earlier: 2 indexes emitted before are now recorded as using \.lib's libraries: \.app, \.tool/);
    assert.deepEqual(users('users_first.json'), { go: { '.app': 1, '.tool': 1 } });
    assert.doesNotMatch(r.stderr, /not counted until/, 'the note for indexes that could not be gone over is not said of these');
  });
  it('the same users as the other order, and as one multi-index emit', () => {
    for (const n of ['.lib', '.app', '.tool']) assert.equal(ce('--ndx', n, '--exports', '--emit-catalog', 'lib_first.json').status, 0);
    fs.writeFileSync(path.join(dir, 'all.lst'), '.app\n.tool\n.lib\n');
    assert.equal(ce('--multi-index', '@all.lst', '--exports', '--emit-catalog', 'multi.json').status, 0);
    assert.deepEqual(users('lib_first.json'), users('users_first.json'));
    assert.deepEqual(users('multi.json'), users('users_first.json'));
  });
  it('emitting the library again does not count its users twice', () => {
    assert.equal(ce('--ndx', '.lib', '--exports', '--emit-catalog', 'users_first.json').status, 0);
    assert.deepEqual(users('users_first.json'), { go: { '.app': 1, '.tool': 1 } });
  });
  it('an index taken out with --catalog-forget is not brought back by a later emit', () => {
    assert.equal(ce('--emit-catalog', 'users_first.json', '--catalog-forget', '.tool').status, 0);
    assert.equal(ce('--ndx', '.lib', '--exports', '--emit-catalog', 'users_first.json').status, 0);
    assert.deepEqual(users('users_first.json'), { go: { '.app': 1 } });
  });
  it('a multi-index emit after single emits does not read the unchanged indexes again', () => {
    fs.writeFileSync(path.join(dir, 'all.lst'), '.app\n.lib\n');
    const r = ce('--multi-index', '@all.lst', '--exports', '--emit-catalog', 'lib_first.json');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /2 of 2 indexes had been read before/);
  });
  it('a catalog whose earlier users have no record says which to emit again', () => {
    fs.rmSync(path.join(dir, 'old.json'), { force: true });
    assert.equal(ce('--ndx', '.app', '--exports', '--emit-catalog', 'old.json').status, 0);
    fs.rmSync(path.join(dir, 'old.json.uses.jsonl'));      // as a catalog written before 2026-12-31 is
    const r = ce('--ndx', '.lib', '--exports', '--emit-catalog', 'old.json');
    assert.match(r.stderr, /acme has exports new since 1 other index was recorded \(\.app\); its use of those is not counted until it is emitted again/);
    assert.equal(users('old.json'), null);
  });
});
