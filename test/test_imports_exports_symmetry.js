// test_imports_exports_symmetry.js — --imports mirrors --exports (bare lists, --emit-catalog writes), and the GUI sets exports against a catalog as it sets imports
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// imports-exports-symmetry (2026-12-31). `--imports` with no value was an error where `--exports`
// with no value lists; `--imports --emit-catalog` was refused although `--exports --emit-catalog`
// is what records an index's imports; and the GUI had "Imports against catalog" (who provides)
// with no "Exports against catalog" (who uses).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from '../src/argparse.js';
import { emitDidLines, doEmitCatalog, loadUsedByCatalog, ownUseOption, writeCatalogFile } from '../src/commands/exports.js';
import { joinImportsToCatalog } from '../src/commands/imports.js';
import { stripOwnUse } from '../src/core/import-join.js';
import { exportsCatalogList, catalogState, withoutSelfUse, ADD_USERS_HOW } from '../src/core/gui-catalog.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const ce = (...a) => spawnSync(process.execPath, [path.join(ROOT, 'src', 'index.js'), ...a], { encoding: 'utf8', cwd: ROOT });
const fakeIndex = (files, indexPath) => {
  const fileLines = new Map(Object.entries(files).map(([k, v]) => [k, v.split('\n')]));
  return { fileLines, files: fileLines, indexPath, functionIndex: {} };
};
const quiet = (fn) => {
  const out = []; const log = console.log; const write = process.stderr.write;
  console.log = () => {}; process.stderr.write = (s) => { out.push(String(s)); return true; };
  try { fn(); } finally { console.log = log; process.stderr.write = write; }
  return out.join('');
};

describe('--imports takes a value or none, as --exports does', () => {
  const parse = (...argv) => { const saved = process.argv; process.argv = ['node', 'src/index.js', ...argv]; try { return parseArgs(); } finally { process.argv = saved; } };
  it('no value: present, with no catalog named', () => {
    assert.equal(parse('--imports').imports, true);
    assert.equal(parse('--imports', '--emit-catalog', 'c.json').imports, true);
  });
  it('a value: the catalog to join against, as before', () => {
    assert.equal(parse('--imports', 'c.json').imports, 'c.json');
    assert.equal(parse('--imports=c.json').imports, 'c.json');
  });
  it('the dispatcher sends each form where it belongs', () => {
    const src = read('src', 'index.js');
    assert.match(src, /if \(args\.imports === true\) \{\s*\n\s*if \(args\.emit_catalog\) \{ if \(!args\._explicit\.has\('exports'\)\) doEmitCatalog\(index, args\); \}\s*\n\s*else if \(!args\.census_imports\) doCensusImports\(index, args\);/);
    assert.match(src, /\} else if \(args\.imports\)\s+doImports\(index, args\);/);
    // --census-imports stays, with its reduction across indexes; bare --imports reaches the same one.
    assert.match(src, /if \(args\.census_imports \|\| \(args\.imports === true && !args\.emit_catalog\)\) \{\s*\n\s*const failures = doCensusImportsMulti/);
    assert.match(src, /\(args\._explicit\.has\('exports'\) \|\| args\.imports === true\) && args\.emit_catalog/);
  });
  it('--help says what each form does', () => {
    const help = read('src', 'argparse.js');
    assert.match(help, /--imports {18}With no value: list this index's imports/);
    assert.match(help, /--emit-catalog <file> {6}With --exports or --imports/);
  });
});

describe('--imports <catalog> --emit-catalog is refused, and says why', () => {
  it('a value reads a catalog; to write one, give none', () => {
    const r = ce('--imports', 'c.json', '--emit-catalog', 'out.json');
    assert.notEqual(r.status, 0);
    assert.match(r.stderr + r.stdout, /--emit-catalog <file> goes with --exports or --imports/);
    assert.match(r.stderr + r.stdout, /--imports was given a value \(c\.json\), which reads a catalog; to write one, give --imports no value\./);
    assert.ok(!fs.existsSync(path.join(ROOT, 'out.json')));
  });
});

describe('an emit says the two things it did', () => {
  const lib = fakeIndex({ 'package.json': JSON.stringify({ name: 'acme', main: './a.js' }), 'a.js': 'export function go() {}\n' }, '.sym-lib');
  const app = fakeIndex({ 'package.json': JSON.stringify({ name: 'app', main: './m.js' }), 'm.js': "import { go } from 'acme';\nexport const x = go;\n" }, '.sym-app');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ce-sym-')), 'cat.json');
  quiet(() => doEmitCatalog(lib, { _explicit: new Set(['exports']), emit_catalog: file }));

  it('from --imports: the imports line first, then the exports line', () => {
    const err = quiet(() => doEmitCatalog(app, { _explicit: new Set(['imports']), imports: true, emit_catalog: file }));
    const at = (re) => err.search(re);
    assert.ok(at(/\[emit-catalog\] imports: \.sym-app recorded as a user of 1 of the 2 libraries in the file/) >= 0, err);
    assert.ok(at(/\[emit-catalog\] exports: 1 library of \.sym-app written/) > at(/\[emit-catalog\] imports:/), err);
  });
  it('from --exports: the same two lines, exports first', () => {
    const err = quiet(() => doEmitCatalog(app, { _explicit: new Set(['exports']), emit_catalog: file }));
    assert.ok(err.search(/\[emit-catalog\] exports:/) < err.search(/\[emit-catalog\] imports:/), err);
  });
  it('and the catalog then names the importer as a user of the name', () => {
    const cat = loadUsedByCatalog(file);
    assert.ok(JSON.stringify(cat.libraries).includes('.sym-app'));
    assert.deepEqual(Object.keys(cat.users).sort(), ['.sym-app', '.sym-lib']);
  });
  it('an index that imports none of the libraries says so', () => {
    const [, imp] = emitDidLines({ libraries: { a: { usedBy: { go: { '.other': 1 } } } } }, '.lone', 0);
    assert.match(imp, /\.lone recorded as a user of 0 of the 1 libraries in the file .*; it imports no name of any of them$/);
  });
});

describe('the list "Exports against catalog"', () => {
  const state = catalogState({ libraries: { x: {} }, users: { '.a': { recordedAt: '2026-12-31T00:00:00Z' }, '.b': {}, '.ab': {} } }, 'cat.json');
  const payload = { exports: [
    { package: 'quiet', sites: [{ name: 'n1', usedBy: '' }, { name: 'n2', usedBy: '' }] },
    { package: 'busy', sites: [{ name: 'go', tier: 'A', usedBy: '.a(3), .b(1)', filepath: 'busy/a.js', line: 4 }, { name: 'stop', usedBy: '' }, { name: 'run', usedBy: '.b :: lib/x(2), lib/y(1)' }] },
    { package: 'once', sites: [{ name: 'only', usedBy: '.b(1)' }] },
  ] };

  it('with no catalog: a hint, and no rows', () => {
    const d = exportsCatalogList(null, catalogState(null, null));
    assert.equal(d.catalog, null);
    assert.match(d.hint, /No catalog is set/);
  });

  const d = exportsCatalogList(payload, state);
  it('lists the packages that have a user, the most-used first, and leaves out the rest', () => {
    assert.deepEqual(d.groups.map((g) => g.package), ['busy', 'once']);
    assert.equal(d.total, 2);
    assert.equal(d.packages, 3);
  });
  it('a package has its used names with their users, and a count of the names nobody uses', () => {
    const busy = d.groups[0];
    assert.deepEqual(busy.items.map((s) => s.name), ['go', 'run']);
    assert.equal(busy.used, 2);
    assert.equal(busy.unused, 1);
    assert.equal(busy.names, 3);
    assert.equal(busy.items[0].filepath, 'busy/a.js');
    assert.equal(busy.items[0].usedBy, '.a(3), .b(1)');
  });
  it('users are the catalog\'s indexes named in the text, whole: .a is not found in .ab', () => {
    assert.deepEqual(d.groups[0].users, ['.a', '.b']);
    assert.deepEqual(d.groups[1].users, ['.b']);
  });
  it('the summary counts packages, names and users', () => {
    assert.equal(d.summary[0], '2 of this index\'s 3 packages are imported by 2 of the 3 indexes the catalog counts: 3 of 6 exported names have a user.');
  });
  it('none used: says so, names the indexes counted, and how to add one', () => {
    const e = exportsCatalogList({ exports: [payload.exports[0]] }, state);
    assert.deepEqual(e.groups, []);
    assert.equal(e.empty[0], 'None of this index\'s 1 package is imported by another of the 3 indexes the catalog counts (.a, .ab, .b).');
    assert.equal(e.empty[1], ADD_USERS_HOW);
    assert.match(ADD_USERS_HOW, /--imports --emit-catalog/);
  });
});

describe('who uses leaves out an index\'s use of itself', () => {
  it('by its index name alone, or as one of its own libraries', () => {
    const users = [{ index: '.zlib :: zlib-1.3.2/test', count: 1 }, { index: '.zlib', count: 2 }, { index: '.app', count: 3 }, { index: '.app :: lib/x', count: 1 }];
    assert.deepEqual(withoutSelfUse(users, '.zlib').map((u) => u.index), ['.app', '.app :: lib/x']);
  });
  it('the same index written another way is still itself, and a longer name is not', () => {
    assert.deepEqual(withoutSelfUse([{ index: './.zlib', count: 1 }, { index: '.zlib2', count: 1 }], '.zlib').map((u) => u.index), ['.zlib2']);
  });
  it('the server leaves it out of every list unless asked (own=1), as the commands do unless --show-own-use', () => {
    const server = read('src', 'server.js');
    assert.match(server, /exportsPayload\(index, \{ \.\.\.q, noSelf: q\.own !== '1' \}\)/);
    assert.match(server, /const showOwnUse = q\.own === '1';/);
    assert.match(server, /showOwnUse: q\.own === '1' \}\)\);/);
  });
  it('the page has one box for both lists', () => {
    const ctl = read('public', 'catalog-control.js');
    assert.match(ctl, /Show own use/);
    assert.match(ctl, /state\.showOwnUse = ownBox\.checked/);
    const app = read('public', 'app.js');
    assert.equal((app.match(/own: state\.showOwnUse \? 1 : ''/g) || []).length, 3, 'Exports, Exports against catalog, Imports against catalog');
  });
});

describe('--multi-index --emit-catalog writes the file as it goes', () => {
  it('a catalog is written whole: a temporary file, then a rename', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-grow-'));
    const file = path.join(dir, 'c.json');
    const n = writeCatalogFile(file, { libraries: { a: {} } });
    assert.equal(n, fs.statSync(file).size);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { libraries: { a: {} } });
    assert.deepEqual(fs.readdirSync(dir), ['c.json'], 'nothing left beside it');
  });
  it('after each index, with who-uses at the end', () => {
    const src = read('src', 'commands', 'exports.js');
    const multi = src.slice(src.indexOf('export function doEmitCatalogMulti'), src.indexOf('export function doCatalogForget'));
    assert.equal((multi.match(/writeCatalogFile\(args\.emit_catalog, catalog\)/g) || []).length, 2, 'once in the loop, once at the end');
    assert.ok(multi.indexOf('writeCatalogFile') < multi.indexOf('appendUses('), 'the first is inside the loop over indexes, before that index is put on record');
    assert.match(multi, /who uses what is added at the end, once every index has been read/);
  });
});

describe('--show-own-use', () => {
  const parse = (...argv) => { const saved = process.argv; process.argv = ['node', 'src/index.js', ...argv]; try { return parseArgs(); } finally { process.argv = saved; } };
  it('is a flag, off by default', () => {
    assert.ok(!parse('--imports', 'c.json').show_own_use);
    assert.equal(parse('--imports', 'c.json', '--show-own-use').show_own_use, true);
  });

  it('--used-by: credits by the index itself are taken out of the catalog as read, and counted', () => {
    const cat = { libraries: {
      a: { usedBy: { go: { '.lib': 2, '.lib :: a/test': 1, '.app': 3 }, stop: { './.lib': 1 } } },
      b: { usedBy: { x: { '.lib2': 1 } } },
      c: {},
    } };
    assert.equal(stripOwnUse(cat, '.lib'), 3);
    assert.deepEqual(cat.libraries.a.usedBy, { go: { '.app': 3 } }, 'a name left with no user is gone too');
    assert.deepEqual(cat.libraries.b.usedBy, { x: { '.lib2': 1 } }, '.lib2 is not .lib');
  });
  it('the five --used-by listings all read the catalog that way', () => {
    const src = read('src', 'commands', 'exports.js');
    assert.equal((src.match(/loadUsedByCatalog\(args\.used_by, ownUseOption\(index, args\)\)/g) || []).length, 4);
    assert.match(read('src', 'commands', 'exports-named.js'), /deps\.loadUsedByCatalog\(args\.used_by, deps\.ownUseOption/);
    // ofIndex, index: the index being listed, for a catalog it was never written into (2026-12-31).
    const x = { indexPath: '.x' };
    assert.deepEqual(ownUseOption(x, {}), { hideOwnUseOf: '.x', ofIndex: '.x', index: x, allHeaders: false });
    assert.deepEqual(ownUseOption(x, { show_own_use: true }), { hideOwnUseOf: null, ofIndex: '.x', index: x, allHeaders: false });
  });

  // An index of two packages, one importing the other: its own provider. And an app that imports one of them.
  const mods = fakeIndex({
    'node_modules/acme/package.json': JSON.stringify({ name: 'acme', main: './a.js' }), 'node_modules/acme/a.js': 'export function go() {}\n',
    'node_modules/beta/package.json': JSON.stringify({ name: 'beta', main: './b.js' }), 'node_modules/beta/b.js': "import { go } from 'acme';\nexport const b = go;\n",
  }, '.own-mods');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ce-own-')), 'cat.json');
  quiet(() => doEmitCatalog(mods, { _explicit: new Set(['exports']), emit_catalog: file }));
  const cat = loadUsedByCatalog(file);

  it('--imports <catalog>: a library this index itself provides is left out, and counted in a line', () => {
    const m = joinImportsToCatalog(mods, cat, { file });
    assert.equal(m.count, 0);
    assert.match(m.empty[0], /Every catalogued library A imports is one A itself provides\. 1 name\(s\) of 1 library this index itself provides were left out \(own use\); --show-own-use lists them\./);
  });
  it('with --show-own-use it is listed', () => {
    const m = joinImportsToCatalog(mods, cat, { file, showOwnUse: true });
    assert.equal(m.count, 1);
    assert.equal(m.groups[0].items[0].name, 'go');
    assert.ok(!m.own.some((l) => /own use/.test(l)));
  });
  it('another index\'s imports of the same library are not own use', () => {
    const app = fakeIndex({ 'm.js': "import { go } from 'acme';\n" }, '.own-app');
    const m = joinImportsToCatalog(app, cat, { file });
    assert.equal(m.count, 1);
    assert.ok(!m.own.some((l) => /own use/.test(l)));
  });
});

describe('the page sets the two directions side by side', () => {
  const html = read('public', 'index.html');
  it('Exports, Exports against catalog, Imports, Imports against catalog, in that order', () => {
    const order = ['exports', 'exports-catalog', 'imports', 'imports-catalog'].map((s) => html.indexOf(`data-section="${s}"`));
    assert.ok(order.every((n) => n > 0), String(order));
    assert.deepEqual([...order].sort((a, b) => a - b), order);
    assert.match(html, /Exports against catalog \(who uses\)/);
    assert.match(html, /Imports against catalog \(who provides\)/);
  });
  it('the server has the route, built from the Exports list\'s own rows', () => {
    const server = read('src', 'server.js');
    assert.match(server, /routes\['\/api\/exports-catalog'\]/);
    assert.match(server, /exportsCatalogList\(all, cs/);
    assert.match(server, /jsonResponse\(res, exportsPayload\(index, \{ \.\.\.q, noSelf/);
  });
});

describe('the guide says there are two directions and one file', () => {
  const page = read('docs', 'CODEEXAM_IMPORTS_EXPORTS_BOM.md');
  it('under a heading of its own', () => {
    assert.match(page, /^## The two directions$/m);
    for (const word of ['who uses', 'who provides', '--imports --emit-catalog', '--exports --emit-catalog', 'Exports against catalog', 'Imports against catalog']) assert.ok(page.includes(word), word);
  });
});
