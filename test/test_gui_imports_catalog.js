// test_gui_imports_catalog.js — the GUI's exports catalog: set from the page, whose imports it counts, and the imports joined to it as --imports <catalog> prints them
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// imports-catalog-short-notes-and-gui-catalog (2026-12-31). The GUI took a catalog at start-up
// only, showed no join against it, and explained a "used by" column over rows that showed no user
// without saying whose imports the catalog counts. The bodies of the server's answers are in
// src/core/gui-catalog.js and are tested here without a server; the page and the routes are read
// as text for the parts that must be there.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalogState, importsCatalogList, noUsersLine, ADD_USERS_HOW } from '../src/core/gui-catalog.js';
import { doImports, joinImportsToCatalog } from '../src/commands/imports.js';
import { doEmitCatalog, loadUsedByCatalog } from '../src/commands/exports.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const fakeIndex = (files, indexPath) => {
  const fileLines = new Map(Object.entries(files).map(([k, v]) => [k, v.split('\n')]));
  return { fileLines, files: fileLines, indexPath, functionIndex: {} };
};
const capture = (fn) => {
  const out = []; const log = console.log; const write = process.stderr.write;
  console.log = (...a) => out.push(a.join(' ')); process.stderr.write = () => true;
  try { fn(); } finally { console.log = log; process.stderr.write = write; }
  return out.join('\n');
};

const lib = fakeIndex({ 'package.json': JSON.stringify({ name: 'acme', exports: { '.': './a.js', './b': './b.js' } }), 'a.js': 'export function go() {}\nexport function stop() {}\n', 'b.js': 'export const B = 1;\n' }, '.js-lib');
const app = fakeIndex({ 'src/main.js': "import { go, nope } from 'acme';\nimport { B } from 'acme/b';\ngo();\n", 'src/other.js': "import { go } from 'acme';\n" }, '.js-app');
const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ce-guicat-')), 'cat.json');
capture(() => doEmitCatalog(lib, { _explicit: new Set(), emit_catalog: file }));
const catalog = loadUsedByCatalog(file);

describe('which catalog the server holds', () => {
  it('none: no file, no users, and how to add one', () => {
    const s = catalogState(null, null);
    assert.equal(s.file, null);
    assert.deepEqual(s.users, []);
    assert.equal(s.addUsersHow, ADD_USERS_HOW);
  });

  it('one: its file, its libraries, and the indexes it counts as users, with the day each was recorded', () => {
    const s = catalogState(catalog, file);
    assert.equal(s.file, file);
    assert.equal(s.name, 'cat.json');
    assert.equal(s.libraries, 1);
    assert.deepEqual(s.users.map((u) => u.index), ['.js-lib']);
    assert.match(s.users[0].recordedAt, /^\d{4}-\d\d-\d\d$/);
  });
});

describe('a package with no user in the catalog says so once', () => {
  it('names the indexes the catalog counts and how to add another', () => {
    const l = noUsersLine(6, catalogState(catalog, file));
    assert.match(l, /^← used by: none of these 6 names is imported by the 1 index the catalog counts \(\.js-lib\)\./);
    assert.ok(l.endsWith(ADD_USERS_HOW));
    assert.match(ADD_USERS_HOW, /--imports --emit-catalog/);
  });
  it('a catalog that records no index says that', () => {
    assert.match(noUsersLine(1, catalogState({ libraries: {} }, 'x.json')), /none of these 1 name is imported by any index: the catalog records no index as a user/);
  });
  it('past eight indexes the rest are counted', () => {
    const users = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`.ix${String(i).padStart(2, '0')}`, {}]));
    assert.match(noUsersLine(2, catalogState({ libraries: {}, users }, 'x.json')), /the 11 indexes the catalog counts \(\.ix00, .*\.ix07, and 3 more\)/);
  });
});

describe('the list "Imports against catalog"', () => {
  it('with no catalog: a hint, and no rows', () => {
    const d = importsCatalogList(app, null, null);
    assert.equal(d.catalog, null);
    assert.deepEqual(d.groups, []);
    assert.match(d.hint, /No catalog is set/);
  });

  const d = importsCatalogList(app, catalog, file);
  const printed = capture(() => doImports(app, { _explicit: new Set(), imports: file }));

  it('is the rows --imports <catalog> prints: same mark, name, detail and site count', () => {
    assert.equal(d.catalog, file);
    assert.ok(d.groups.length >= 1, JSON.stringify(d));
    for (const g of d.groups) {
      assert.ok(printed.includes(g.heading), `the command prints the heading "${g.heading}"`);
      for (const it of g.items) {
        const line = `  ${it.glyph}  ${it.name.padEnd(28)} ${it.detail}  | ${it.siteCount} site(s)`;
        assert.ok(printed.includes(line), `the command prints: ${line}`);
      }
    }
    const rows = d.groups.reduce((n, g) => n + g.items.length, 0);
    assert.equal(rows, d.names);
    assert.equal(rows, printed.split('\n').filter((l) => /\| \d+ site\(s\)/.test(l)).length, 'and no row more or less');
  });

  it('a row has where it is imported, as file and line', () => {
    const go = d.groups.flatMap((g) => g.items).find((it) => it.name === 'go');
    assert.ok(go, JSON.stringify(d.groups));
    assert.equal(go.siteCount, 2);
    assert.deepEqual(go.sites.map((s) => `${s.filepath}:${s.line}`).sort(), ['src/main.js:1', 'src/other.js:1']);
  });

  it('a group carries the marks on its rows and its counts', () => {
    const g = d.groups[0];
    assert.equal(g.names, g.items.length);
    assert.equal(g.count, g.items.reduce((n, it) => n + it.siteCount, 0));
    assert.match(g.marks, /\?/, 'nope is not exported by acme');
  });

  it('under the rows: the command\'s summary and its closing lines, the marks first', () => {
    assert.equal(d.summary.length, 2);
    assert.ok(printed.includes(d.summary[0]) && printed.includes(d.summary[1]));
    assert.ok(printed.includes(d.notes.marks));
    assert.equal(d.notes.docSection, 'Reading the marks of --imports and --imports-from');
    for (const l of d.notes.own) assert.ok(printed.includes(l), l);
  });

  it('a filter narrows it as --filter does', () => {
    const f = importsCatalogList(app, catalog, file, { filter: 'nope' });
    assert.deepEqual(f.groups.flatMap((g) => g.items.map((it) => it.name)), ['nope']);
  });

  it('a catalog none of whose libraries is imported says so, in the command\'s words', () => {
    const lone = fakeIndex({ 'x.js': "import fs from 'node:fs';\n" }, '.lone');
    const e = importsCatalogList(lone, catalog, file);
    assert.deepEqual(e.groups, []);
    assert.equal(e.notes, null);
    assert.match(e.empty[0], /^The 1 library in .* is not imported by A\.$/);
  });
});

describe('the command and the list are one function', () => {
  it('doImports prints from joinImportsToCatalog', () => {
    const src = read('src', 'commands', 'imports.js');
    assert.match(src, /const m = joinImportsToCatalog\(index, catalog, \{ file, filter: args\.filter, showOwnUse: !!args\.show_own_use \}\)/);
    const m = joinImportsToCatalog(app, catalog, { file });
    assert.equal(m.count, 3, 'go, nope and B');
  });
});

describe('the routes and the page', () => {
  const server = read('src', 'server.js');
  it('the server answers which catalog it holds, takes another from the page, and lists the join', () => {
    assert.match(server, /routes\['\/api\/catalog'\]/);
    assert.match(server, /routes\['\/api\/imports-catalog'\]/);
    assert.match(server, /if \(params\.clear\)/);
    // A file that is not a catalog: the error is answered before the held catalog is replaced.
    const at = server.indexOf("routes['/api/catalog']");
    const body = server.slice(at, server.indexOf('\n};', at));
    assert.ok(body.indexOf('catch (e) { return errorResponse') < body.indexOf('exportsCatalog = loaded'), 'a failed load leaves the catalog held');
    assert.match(body, /validateFilePath/);
  });
  it('the file browser lists .json files when asked', () => {
    assert.match(server, /q\.files === 'json'/);
  });
  it('the page has the list, the menu entry and the control', () => {
    const html = read('public', 'index.html');
    assert.match(html, /data-section="imports-catalog"/);
    assert.match(html, /data-action="set-catalog"/);
    assert.match(read('public', 'menu-bar.js'), /case 'set-catalog'/);
    const app2 = read('public', 'app.js');
    assert.match(app2, /case 'imports-catalog'/);
    assert.match(app2, /p\.noUsers/);
    const ctl = read('public', 'catalog-control.js');
    for (const word of ['Browse', 'Load', 'Clear', 'Not loaded:']) assert.ok(ctl.includes(word), word);
  });
});
