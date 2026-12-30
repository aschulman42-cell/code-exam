// test_imports_exports_bom_tips.js — the Tip lines of --bom, --census-imports, --exports, --emit-catalog, --imports, --imports-from and --copyrights: printed in their case and not otherwise

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { doBom, doImports } from '../src/commands/imports.js';
import { doImportsFrom } from '../src/commands/imports-from.js';
import { doExports, doEmitCatalog, doEmitCatalogMulti } from '../src/commands/exports.js';
import { doCensusImports } from '../src/commands/census.js';
import { doCopyrights } from '../src/commands/copyrights.js';
import { CodeSearchIndex } from '../src/core/CodeSearchIndex.js';

const DOC = '  See docs/CODEEXAM_IMPORTS_EXPORTS_BOM.md.';

function fakeIndex(files, indexPath = '.fake') {
  const fileLines = new Map();
  for (const [fp, text] of Object.entries(files)) fileLines.set(fp, text.split('\n'));
  return { fileLines, indexPath, files: fileLines, functionIndex: {} };
}

const capture = (fn) => {
  const out = [];
  const log = console.log; const write = process.stderr.write;
  console.log = (...a) => out.push(a.join(' '));
  process.stderr.write = (s) => { out.push(String(s).replace(/\n$/, '')); return true; };
  try { fn(); } finally { console.log = log; process.stderr.write = write; }
  return out.join('\n');
};
const run = (cmd, index, args = {}) => capture(() => cmd(index, { _explicit: new Set(), ...args }));
const tips = (text) => text.split('\n').filter((l) => /^\s*Tip:/.test(l));
/** One doc pointer per report, on its last Tip. */
function pointerOnLast(text) {
  const t = tips(text);
  assert.ok(t.length, `no Tip in:\n${text}`);
  assert.ok(t[t.length - 1].endsWith(DOC), t[t.length - 1]);
  assert.equal(text.split(DOC.trim()).length - 1, 1, text);
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ce-tips-'));

/** A real index on disk, for the commands that load another index by path. Returns its path. */
async function onDisk(files) {
  const dir = tmp();
  for (const [fp, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, fp)), { recursive: true });
    fs.writeFileSync(path.join(dir, fp), text);
  }
  const ix = path.join(dir, '.ix');
  const log = console.log; console.log = () => {};
  try { await new CodeSearchIndex({ indexPath: ix }).buildIndex(dir, { showProgress: false }); } finally { console.log = log; }
  return ix;
}

const pyApp = () => fakeIndex({ 'app.py': 'import requests\n' }, '.py-app');
const pyLib = () => fakeIndex({ 'lib/__init__.py': '__all__ = ["Thing"]\nclass Thing:\n    pass\n' }, '.py-lib');

describe('--bom Tips', () => {
  const B = /Tip: -v shows up to 3 import sites of each target\./;
  const C = /Tip: --exports lists what a library in this index says it offers\./;

  it('points to -v when not verbose, and not with -v', () => {
    const out = run(doBom, pyApp());
    assert.match(out, B);
    pointerOnLast(out);
    assert.doesNotMatch(run(doBom, pyApp(), { verbose: true }), B);
  });

  it('points to --exports only when this index has something to list', () => {
    assert.doesNotMatch(run(doBom, pyApp()), C);
    const out = run(doBom, fakeIndex({ 'lib/__init__.py': 'import requests\n__all__ = ["Thing"]\nclass Thing:\n    pass\n' }));
    assert.match(out, C);
    pointerOnLast(out);
  });

  it('says how to use a catalog once, in the paragraph it already had', () => {
    const out = run(doBom, pyApp());
    assert.match(out, /If you have the sources or headers[\s\S]*--bom --catalog <file>/);
    assert.ok(!tips(out).some((l) => l.includes('--catalog')), out);
  });

  it('prints none when there is no external row and nothing to list', () => {
    assert.equal(tips(run(doBom, fakeIndex({ 'a.py': 'import os\n' }))).length, 0);
  });
});

describe('--census-imports Tip', () => {
  const T = /Tip: --bom classifies the same imports \(internal, stdlib, third-party, vendored, external\) and says why; --imports <catalog> judges each imported name against a library's exports\./;
  it('is printed once, last', () => {
    const out = run(doCensusImports, pyApp());
    assert.match(out, T);
    pointerOnLast(out);
  });
  it('is not printed when the census found nothing', () => {
    assert.equal(tips(run(doCensusImports, fakeIndex({ 'a.py': 'x = 1\n' }))).length, 0);
  });
});

describe('--exports summary', () => {
  const EMIT = /Tip: --exports --emit-catalog <file> writes every name of every (\w+) here to a catalog file, for --imports <file> on another index\./g;
  const py = { 'lib/__init__.py': '__all__ = ["Thing"]\nclass Thing:\n    pass\n' };
  const java = { 'src/main/java/com/acme/A.java': 'package com.acme;\n\npublic class A {}\n' };
  const js = { 'package.json': '{"name":"acme","main":"index.js"}', 'index.js': 'export function go() {}\n' };
  const c = { 'include/acme.h': '__declspec(dllexport) void go(void);\n' };
  const go = { 'go.mod': 'module example.com/acme\n', 'a.go': 'package acme\n\nfunc Go() {}\n' };

  for (const [name, files, word] of [['Python', py, 'package'], ['Java', java, 'library'], ['JavaScript', js, 'package'], ['C', c, 'directory']]) {
    it(`${name}: says it is a summary and how to write every name`, () => {
      const out = run(doExports, fakeIndex(files), { exports: '.' });
      assert.match(out, /This is a summary: one line for each \w+, no names\./);
      assert.deepEqual([...out.matchAll(EMIT)].map((m) => m[1]), [word]);
      pointerOnLast(out);
    });
  }

  it('says it once for several languages, the shared listing included', () => {
    const out = run(doExports, fakeIndex({ ...py, ...js, ...go }), { exports: '.' });
    assert.equal(out.split('This is a summary').length - 1, 1, out);
    assert.equal([...out.matchAll(EMIT)].length, 1, out);
    pointerOnLast(out);
  });

  it('a listing ends with its own Tip; the summary line and the catalog Tip close the run, together', () => {
    const out = run(doExports, fakeIndex(go), { exports: '.' });
    assert.match(out, /\n {2}Tip: --exports <module> [^\n]*\n\n {2}This is a summary: one line for each module, no names\.\n {2}Tip: --exports --emit-catalog/);
    pointerOnLast(out);
  });

  it('with several languages nothing of one listing comes between the summary line and the catalog Tip', () => {
    // On .sr_gh (2026-12-29) the JavaScript listing was printed between "This is a summary" and the catalog Tip.
    const out = run(doExports, fakeIndex({ ...py, ...js, ...go }), { exports: '.' });
    assert.match(out, /\n {2}This is a summary: one line for each library, no names\.\n {2}Tip: --exports --emit-catalog <file> writes every name of every library[^\n]*\n?$/);
    assert.ok(out.indexOf('This is a summary') > out.lastIndexOf('Exports catalog'), 'after the last listing');
    assert.doesNotMatch(out, /\n\n\n/, 'no doubled blank lines');
  });

  it('is not said when names are listed', () => {
    for (const args of [{ exports: 'lib' }, { exports: '.', verbose: true }, { exports: '.', filter: 'Thing' }]) {
      const out = run(doExports, fakeIndex(py), args);
      assert.doesNotMatch(out, /This is a summary|--emit-catalog/, JSON.stringify(args));
    }
  });
});

describe('--emit-catalog Tips', () => {
  const FIRST = /Tip: --imports <file> on another index judges that index's imports against this catalog\./;
  const SECOND = /Tip: --multi-index <listfile> --exports --emit-catalog <file>, then --exports --used-by <file>, shows who imports each name\./;

  it('follow the line that says the file was written', () => {
    const out = run(doEmitCatalog, pyLib(), { emit_catalog: path.join(tmp(), 'cat.json') });
    assert.match(out, /\[emit-catalog\] wrote [^\n]*\n {2}Tip: --imports/);
    assert.match(out, FIRST);
    assert.match(out, SECOND);
    pointerOnLast(out);
  });

  it('after --multi-index, do not send the user to --multi-index again', async () => {
    const ix = await onDisk({ 'lib/__init__.py': '__all__ = ["Thing"]\nclass Thing:\n    pass\n' });
    const out = capture(() => doEmitCatalogMulti([ix], { _explicit: new Set(), emit_catalog: path.join(tmp(), 'cat.json') }));
    assert.match(out, FIRST);
    assert.match(out, /Tip: --exports --used-by <file> on an index shows who imports each of its names\./);
    assert.doesNotMatch(out, /--multi-index <listfile>/);
    pointerOnLast(out);
  });
});

const T5 = /Tip: many names resolved only to the package, or to an entry file that is not indexed: the library's own source is probably not in the index it was read from\. Index the dependency folder \(node_modules\/<package>, the SDK's headers\) and rebuild the catalog\./;

/**
 * A JS package of five subpaths. With the files missing, each subpath imported from is one row, "entry not in the
 * index"; the report counts rows, so five names from one unfollowed subpath would be one.
 */
const SUBS = ['a', 'b', 'c', 'd', 'e'];
const pkgJson = JSON.stringify({ name: 'acme', exports: Object.fromEntries(SUBS.map((s) => [`./${s}`, `./${s}.js`])) });
const jsNoEntry = (p) => fakeIndex({ 'package.json': pkgJson }, p);
const jsWithEntry = (p) => fakeIndex({ 'package.json': pkgJson, ...Object.fromEntries(SUBS.map((s) => [`${s}.js`, 'export function go() {}\n'])) }, p);
const jsApp = (n) => fakeIndex({ 'main.js': SUBS.slice(0, n).map((s) => `import { go as ${s} } from 'acme/${s}';\n`).join('') }, '.js-app');

function catalogOf(libIndex) {
  const file = path.join(tmp(), 'cat.json');
  capture(() => doEmitCatalog(libIndex, { _explicit: new Set(), emit_catalog: file }));
  return file;
}

describe('--imports: many names not followed into the library', () => {
  it('is said when at least 5 and a quarter are', () => {
    const out = run(doImports, jsApp(5), { imports: catalogOf(jsNoEntry('.js-lib')) });
    assert.match(out, T5);
    pointerOnLast(out);
  });
  it('is not said for fewer than 5', () => {
    assert.doesNotMatch(run(doImports, jsApp(4), { imports: catalogOf(jsNoEntry('.js-lib')) }), T5);
  });
  it('is not said when the names resolve', () => {
    assert.doesNotMatch(run(doImports, jsApp(5), { imports: catalogOf(jsWithEntry('.js-lib')) }), T5);
  });
  it('is not said of Go, where an import of a package with no names is package level by nature', () => {
    const lib = {}; let uses = 'package main\n\nimport (\n';
    lib['go.mod'] = 'module example.com/acme\n';
    for (const p of ['a', 'b', 'c', 'd', 'e']) { lib[`${p}/${p}.go`] = `package ${p}\n\nfunc Go() {}\n`; uses += `\t_ "example.com/acme/${p}"\n`; }
    const out = run(doImports, fakeIndex({ 'main.go': `${uses})\n` }, '.go-app'), { imports: catalogOf(fakeIndex(lib, '.go-lib')) });
    assert.match(out, /package level/);
    assert.doesNotMatch(out, T5);
  });
});

describe('--imports-from: many names not followed into the library', () => {
  const noEntry = () => onDisk({ 'package.json': pkgJson, 'other.js': 'const x = 1;\n' });

  it('is said after the -v Tip, and carries the doc pointer', async () => {
    const out = run(doImportsFrom, jsApp(5), { imports_from: await noEntry() });
    assert.match(out, T5);
    assert.match(tips(out)[0], /-v adds the import statement/);
    pointerOnLast(out);
  });
  it('is not said for fewer than 5', async () => {
    assert.doesNotMatch(run(doImportsFrom, jsApp(4), { imports_from: await noEntry() }), T5);
  });
});

describe('--copyrights Tip', () => {
  const T = /Tip: --bom classes what this code imports by origin \(internal, vendored, third-party\), and lists the holders at its foot\./;
  const two = () => fakeIndex({ 'a.js': '// Copyright (c) 2020 One Corp\n', 'b.js': '// Copyright (c) 2021 Two Corp\n' });
  it('is printed when more than one holder is listed', () => {
    const out = run(doCopyrights, two());
    assert.match(out, T);
    pointerOnLast(out);
  });
  it('is not printed for one holder, or one left by --filter', () => {
    assert.doesNotMatch(run(doCopyrights, fakeIndex({ 'a.js': '// Copyright (c) 2020 One Corp\n' })), T);
    assert.doesNotMatch(run(doCopyrights, two(), { filter: 'Two' }), T);
  });
});
