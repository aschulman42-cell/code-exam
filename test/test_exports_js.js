// test_exports_js.js — JavaScript/TypeScript exports: packages from package.json, subpaths through the exports map, the import join and who-uses credits
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * test_exports_js.js — exports-catalog-javascript (2026-12-27): the third
 * language of the export catalog. A library is a package.json with a name; an
 * import is taken through the package's `exports` map (a subpath it does not
 * expose is its own verdict), then to the entry file (an entry that is not in
 * the index is its own verdict), then, for a named import, to a name. An
 * import that binds the whole module (namespace, default, require) is judged
 * at package level: member access is not followed (a follow-up item).
 * The Python and Java tests are the guard that none of this changed them.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  extractJsExports, buildJsJoinContext, classifyJsImport, splitJsSpecifier,
  jsCatalogEntries, classifyJsAgainstCatalog, annotateUsedByJs, JS_KEY, jsUsedKey,
} from '../src/core/exports-js.js';
import { extractImports } from '../src/core/imports.js';
import { buildCatalogEntry, mergeCatalog, annotateUsedBy, forgetUser, exportNames, CATALOG_VERSION } from '../src/core/import-join.js';

const CE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function fakeIndex(files, indexPath = '.fake') {
  const fileLines = new Map();
  for (const [fp, text] of Object.entries(files)) fileLines.set(fp, text.split('\n'));
  return { fileLines, indexPath, files: [...fileLines.keys()] };
}
const pj = (o) => JSON.stringify(o, null, 2);
const imp = (module, name = null, extra = {}) => ({ target: name ? `${module}.${name}` : module, file: 'app/src/a.js', line: 1, module, name, alias: null, relative: false, star: false, lang: 'js', ...extra });

/** A small node_modules: ESM with a map, CJS, a single-value CJS, a package whose entry is not indexed. */
function lib() {
  return {
    'node_modules/shapes/package.json': pj({ name: 'shapes', version: '2.1.0', type: 'module',
      exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js' }, './v2': './dist/v2/index.js', './plugins/*': './dist/plugins/*.js', './package.json': './package.json', './internal': null } }),
    'node_modules/shapes/dist/index.js': [
      '/* shapes */', 'export function circle(r) { return r; }', 'export const PI = 3.14;', 'export class Box {}',
      'export { square, tri as triangle } from "./more.js";', 'export * from "./extra.js";', 'const hidden = 1;', 'export default circle;', ''].join('\n'),
    'node_modules/shapes/dist/more.js': 'export function square(s) { return s; }\nexport function tri() {}\nexport const unlisted = 1;\n',
    'node_modules/shapes/dist/extra.js': 'export const extraOne = 1;\nexport {\n  extraTwo,\n  three as extraThree,\n};\nfunction extraTwo() {}\nfunction three() {}\n',
    'node_modules/shapes/dist/v2/index.js': 'export const hex = 6;\n',
    'node_modules/shapes/dist/plugins/glow.js': 'export const glow = 1;\n',
    'node_modules/shapes/dist/secret.js': 'export const secret = 1;\n',
    'node_modules/cjslib/package.json': pj({ name: 'cjslib', version: '1.0.0', main: 'lib/main.js' }),
    'node_modules/cjslib/lib/main.js': [
      '"use strict";', 'Object.defineProperty(exports, "__esModule", { value: true });', 'exports.alpha = exports.beta = void 0;',
      'exports.alpha = function () {};', 'exports.beta = 2;', 'Object.defineProperty(exports, "gamma", { enumerable: true, get: function () { return 1; } });',
      '__exportStar(require("./rest"), exports);', ''].join('\n'),
    'node_modules/cjslib/lib/rest.js': 'exports.delta = 4;\n',
    'node_modules/cjslib/lib/deep.js': 'exports.deepOne = 1;\n',
    'node_modules/onefn/package.json': pj({ name: 'onefn', version: '3.0.0' }),
    'node_modules/onefn/index.js': 'function onefn() {}\nonefn.sync = function () {};\nmodule.exports = onefn;\n',
    'node_modules/objlit/package.json': pj({ name: 'objlit', version: '1.0.0', main: './index.js' }),
    'node_modules/objlit/index.js': 'function a() {}\nmodule.exports = {\n  a,\n  b: 2,\n  c() { return { nested: 1 }; },\n};\n',
    'node_modules/@scope/gone/package.json': pj({ name: '@scope/gone', version: '0.9.0', exports: { '.': './dist/index.js', './server': './dist/server.js' } }),
    'node_modules/@scope/gone/README.md': 'docs\n',
  };
}

describe('JS exports: a library is a package.json with a name', () => {
  it('reads ESM declarations, lists, re-exports and the default from the entry the exports map names', () => {
    const x = extractJsExports(fakeIndex(lib()));
    const p = x.byName.get('shapes');
    assert.equal(p.version, '2.1.0'); assert.equal(p.hasMap, true);
    const dot = p.subpaths.get('.');
    assert.deepEqual(dot.files, ['node_modules/shapes/dist/index.js'], 'the .d.ts named first is not the entry');
    const names = [...dot.names.keys()].sort();
    assert.deepEqual(names, ['Box', 'PI', 'circle', 'default', 'extraOne', 'extraThree', 'extraTwo', 'square', 'triangle']);
    assert.equal(dot.names.get('circle').tier, 'declared');
    assert.equal(dot.names.get('square').tier, 'promoted', 'a name that arrives through a re-export');
    assert.equal(dot.names.get('square').file, 'node_modules/shapes/dist/more.js');
    assert.equal(dot.names.get('square').line, 1);
    assert.equal(dot.names.get('triangle').line, 2, 'an aliased re-export leads to the original definition');
    assert.equal(dot.names.get('extraTwo').file, 'node_modules/shapes/dist/extra.js');
    assert.ok(!dot.names.has('unlisted'), 'a named re-export takes only the names it lists');
    assert.ok(!dot.names.has('hidden'));
  });

  it('keeps each subpath of the map apart, with patterns and nulls', () => {
    const p = extractJsExports(fakeIndex(lib())).byName.get('shapes');
    assert.deepEqual([...p.subpaths.keys()].sort(), ['.', './internal', './package.json', './plugins/*', './v2']);
    assert.deepEqual([...p.subpaths.get('./v2').names.keys()], ['hex']);
    assert.equal(p.subpaths.get('./plugins/*').pattern, true);
    assert.equal(p.subpaths.get('./internal').closed, true);
  });

  it('reads CommonJS: exports.x, chained assignments, defineProperty, __exportStar', () => {
    const p = extractJsExports(fakeIndex(lib())).byName.get('cjslib');
    const dot = p.subpaths.get('.');
    assert.equal(p.hasMap, false);
    assert.deepEqual([...dot.names.keys()].sort(), ['alpha', 'beta', 'delta', 'gamma']);
    assert.equal(dot.names.get('delta').tier, 'promoted');
    assert.equal(dot.cjs, true);
    assert.equal(dot.names.get('alpha').line, 4, 'the assignment of a value, not the void 0 line');
  });

  it('a package that exports one value has a default and an unread set of properties', () => {
    const x = extractJsExports(fakeIndex(lib()));
    const one = x.byName.get('onefn').subpaths.get('.');
    assert.deepEqual(one.files, ['node_modules/onefn/index.js'], 'no main: index.js');
    assert.deepEqual([...one.names.keys()], ['default']);
    assert.equal(one.opaque, true);
    const obj = x.byName.get('objlit').subpaths.get('.');
    assert.deepEqual([...obj.names.keys()].sort(), ['a', 'b', 'c', 'default'], 'the keys of a module.exports object literal, top level only');
    assert.equal(obj.opaque, false);
  });

  it('a package whose entry file is not in the index says which file it names', () => {
    const p = extractJsExports(fakeIndex(lib())).byName.get('@scope/gone');
    const dot = p.subpaths.get('.');
    assert.deepEqual(dot.files, []); assert.deepEqual(dot.declared, ['./dist/index.js']);
  });

  it('a file belongs to the nearest package.json that has a name; the shallowest copy of a name is the library', () => {
    const files = { ...lib(),
      'package.json': pj({ name: 'the-app', private: true }),
      'src/a.js': 'import { circle } from "shapes";\n',
      'node_modules/cjslib/node_modules/shapes/package.json': pj({ name: 'shapes', version: '1.0.0', main: 'index.js' }),
      'node_modules/cjslib/node_modules/shapes/index.js': 'exports.old = 1;\n',
      'node_modules/shapes/dist/esm/package.json': pj({ type: 'module' }),
    };
    const x = extractJsExports(fakeIndex(files));
    assert.equal(x.fileLibrary.get('src/a.js'), 'the-app');
    assert.equal(x.fileLibrary.get('node_modules/shapes/dist/more.js'), 'shapes');
    assert.equal(x.byName.get('shapes').version, '2.1.0');
    assert.equal(x.byName.get('shapes').otherCopies, 1);
  });

  it('an index with JavaScript and no named package.json has no libraries', () => {
    const x = extractJsExports(fakeIndex({ 'a.js': 'export const a = 1;\n' }));
    assert.equal(x.jsFiles, 1); assert.equal(x.byName.size, 0);
  });
});

describe('JS import join, against a live index', () => {
  const ctx = buildJsJoinContext(fakeIndex(lib(), '.lib'));
  const v = (...a) => classifyJsImport(ctx, imp(...a));

  it('splits a specifier into package and subpath', () => {
    assert.deepEqual(splitJsSpecifier('zod'), { pkg: 'zod', sub: '.' });
    assert.deepEqual(splitJsSpecifier('zod/v4'), { pkg: 'zod', sub: './v4' });
    assert.deepEqual(splitJsSpecifier('@a/b/c/d.js'), { pkg: '@a/b', sub: './c/d.js' });
    assert.equal(splitJsSpecifier('node:fs'), null);
  });

  it('a named import resolves to its definition, with a tier', () => {
    const a = v('shapes', 'circle');
    assert.equal(a.verdict, 'resolved'); assert.equal(a.tier, 'declared'); assert.equal(a.defSite, 'node_modules/shapes/dist/index.js:2');
    const b = v('shapes', 'square');
    assert.equal(b.tier, 'promoted'); assert.equal(b.defSite, 'node_modules/shapes/dist/more.js:1');
    assert.equal(v('shapes/v2', 'hex').verdict, 'resolved');
    assert.equal(v('cjslib', 'gamma').verdict, 'resolved');
  });

  it('a name the entry does not export is not found, and only where the entry can be read in full', () => {
    const a = v('shapes', 'nope');
    assert.equal(a.verdict, 'notfound'); assert.equal(a.reason, 'name');
    const b = v('onefn', 'sync');
    assert.equal(b.verdict, 'bound', 'the properties of a single exported value are not read');
    assert.equal(b.reason, 'opaque');
  });

  it('an import that binds the whole module is judged at package level', () => {
    const ns = v('shapes', null, { star: true, alias: 'S' });
    assert.equal(ns.verdict, 'bound'); assert.equal(ns.reason, 'namespace');
    const rq = v('cjslib', null, { alias: 'c' });
    assert.equal(rq.verdict, 'bound'); assert.equal(rq.reason, 'module');
    const d = v('onefn', 'default', { alias: 'onefn' });
    assert.equal(d.verdict, 'resolved'); assert.equal(d.name, 'default');
    assert.equal(v('cjslib', 'default').verdict, 'resolved', 'a default import of a CommonJS module is its module.exports');
    assert.equal(v('shapes/v2', 'default').verdict, 'notfound', 'an ES module with no default export');
  });

  it('a subpath the exports map does not expose is its own verdict', () => {
    const a = v('shapes/dist/secret.js', 'secret');
    assert.equal(a.verdict, 'unexposed'); assert.equal(a.subpath, './dist/secret.js'); assert.equal(a.fileInIndex, true);
    assert.equal(v('shapes/internal', 'x').verdict, 'unexposed', 'a subpath mapped to null');
    assert.equal(v('shapes/nowhere', 'x').fileInIndex, false);
  });

  it('a pattern subpath is followed to its file', () => {
    const a = v('shapes/plugins/glow', 'glow');
    assert.equal(a.verdict, 'resolved'); assert.equal(a.defSite, 'node_modules/shapes/dist/plugins/glow.js:1');
  });

  it('a package with no exports map takes a subpath as a file path; such a name is tier C', () => {
    const a = v('cjslib/lib/deep', 'deepOne');
    assert.equal(a.verdict, 'resolved'); assert.equal(a.tier, 'heuristic'); assert.equal(a.noMap, true);
    assert.equal(v('cjslib/lib/absent', 'x').verdict, 'noentry');
  });

  it('a package whose entry is not in the index is its own verdict, not not-found', () => {
    const a = v('@scope/gone', 'thing');
    assert.equal(a.verdict, 'noentry'); assert.deepEqual(a.declared, ['./dist/index.js']);
    assert.equal(v('@scope/gone/server', null, { star: true, alias: 's' }).verdict, 'noentry');
  });

  it('a subpath that publishes a data file is not a missing entry', () => {
    const c = buildJsJoinContext(fakeIndex({
      'node_modules/datapkg/package.json': pj({ name: 'datapkg', version: '1.0.0', exports: { '.': './index.js', './package.json': './package.json' } }),
      'node_modules/datapkg/index.js': 'export const a = 1;\n',
    }, '.data'));
    const d = classifyJsImport(c, imp('datapkg/package.json', null, { alias: 'meta' }));
    assert.equal(d.verdict, 'bound'); assert.equal(d.reason, 'data');
  });

  it('a package the index does not declare, a relative import and a built-in are not joined', () => {
    assert.equal(v('left-pad', 'x'), null);
    assert.equal(v('node:fs', 'readFileSync'), null);
    assert.equal(classifyJsImport(ctx, imp('./x', 'y', { relative: true })), null);
  });

  // Found reading the real join of a TypeScript project against node_modules (2026-12-27).
  it('`import type { A }` is no default import, and a type is not reported as a missing name', () => {
    const app = fakeIndex({ 'app/src/t.ts': 'import type { Shape, circle } from "shapes";\nimport type Whole from "shapes/v2";\nimport { type Other, PI } from "shapes";\nimport { Untyped } from "shapes";\n',
      'app/src/j.js': 'import { Untyped } from "shapes";\n' });
    const rows = extractImports(app).rows;
    assert.deepEqual(rows.map((r) => `${r.module}#${r.name}${r.typeOnly ? ' type' : ''}`),
      ['shapes#Shape type', 'shapes#circle type', 'shapes/v2#default type', 'shapes#Other type', 'shapes#PI', 'shapes#Untyped', 'shapes#Untyped']);
    const got = rows.map((r) => classifyJsImport(ctx, r)).map((j) => `${j.verdict}${j.reason ? ':' + j.reason : ''}`);
    assert.deepEqual(got, ['bound:type', 'resolved', 'bound:type', 'bound:type', 'resolved', 'bound:maybe-type', 'notfound:name'],
      'a type-only name is in declarations, which are not read; an unmarked name missing from a TypeScript importer may be a type; from JavaScript it is missing');
  });

  it('an entry with no export statement the reader knows is not judged name by name', () => {
    const c2 = buildJsJoinContext(fakeIndex({ 'node_modules/umd/package.json': pj({ name: 'umd', main: 'umd.js' }),
      'node_modules/umd/umd.js': ';(function (root, factory) { root.umd = factory(); }(this, function () { return {}; }));\n' }));
    const j = classifyJsImport(c2, imp('umd', 'chunk'));
    assert.equal(j.verdict, 'bound'); assert.equal(j.reason, 'unread');
  });

  it('reads the rows the import extractor produces', () => {
    const app = fakeIndex({ 'app/src/a.mjs': 'import { circle, nope } from "shapes";\nimport * as S from "shapes/v2";\nimport onefn from "onefn";\nconst c = require("cjslib");\nimport { secret } from "shapes/dist/secret.js";\n' });
    const got = extractImports(app).rows.map((r) => classifyJsImport(ctx, r)).map((j) => j && j.verdict);
    assert.deepEqual(got, ['resolved', 'notfound', 'bound', 'resolved', 'bound', 'unexposed']);
  });
});

describe('JS in a catalog', () => {
  const libIdx = fakeIndex(lib(), '.lib');
  const fresh = () => { const c = { version: CATALOG_VERSION, libraries: {} }; mergeCatalog(c, buildCatalogEntry(libIdx, { indexName: '.lib' })); return c; };

  it('each package is an entry keyed js:<name>, with its subpaths and names', () => {
    const c = fresh();
    const e = c.libraries[JS_KEY + 'shapes'];
    assert.equal(e.language, 'js'); assert.equal(e.name, 'shapes'); assert.equal(e.version, '2.1.0'); assert.equal(e.index, '.lib');
    assert.equal(e.packages['.'].circle.tier, 'declared');
    assert.equal(e.packages['.'].square.defSite, 'node_modules/shapes/dist/more.js:1');
    assert.equal(e.subpaths['./plugins/*'].pattern, true);
    assert.equal(e.subpaths['.'].inIndex, true);
    assert.equal(c.libraries[JS_KEY + '@scope/gone'].subpaths['.'].inIndex, false);
    assert.equal(e.exportCount, 10, 'nine names of "." and one of "./v2"');
    assert.ok(!Object.keys(c.libraries).some((k) => !k.startsWith(JS_KEY)), 'no Python or Java entry from a JS index');
  });

  it('judges an import from the baked data as the live join does', () => {
    const c = fresh();
    const j = (...a) => classifyJsAgainstCatalog(c, imp(...a));
    assert.equal(j('shapes', 'circle').verdict, 'resolved');
    assert.equal(j('shapes', 'nope').verdict, 'notfound');
    assert.equal(j('shapes/dist/secret.js', 'secret').verdict, 'unexposed');
    assert.equal(j('@scope/gone', 'x').verdict, 'noentry');
    assert.equal(j('onefn', 'sync').verdict, 'bound');
    assert.equal(j('shapes', null, { star: true, alias: 'S' }).verdict, 'bound');
    const pat = j('shapes/plugins/glow', 'glow');
    assert.equal(pat.verdict, 'bound'); assert.equal(pat.reason, 'pattern', 'a pattern subpath is exposed; a catalog holds no file to read its names from');
    const deep = j('cjslib/lib/deep', 'deepOne');
    assert.equal(deep.verdict, 'bound'); assert.equal(deep.reason, 'path');
    assert.equal(j('left-pad', 'x'), null);
  });

  it('credits who uses a name, a subpath and a whole package; a package is not its own user', () => {
    const c = fresh();
    const app = fakeIndex({ 'package.json': pj({ name: 'app' }),
      'src/a.js': 'import { circle } from "shapes";\nimport * as S from "shapes/v2";\nimport onefn from "onefn";\nimport { x } from "@scope/gone";\nimport { nope } from "shapes";\n',
      'src/b.js': 'import { circle } from "shapes";\n' }, '.app');
    annotateUsedBy(c, '.app', extractImports(app).rows, { index: app });
    const u = c.libraries[JS_KEY + 'shapes'].usedBy;
    assert.deepEqual(u[jsUsedKey('.', 'circle')], { '.app': 2 });
    assert.deepEqual(u[jsUsedKey('./v2', null)], { '.app': 1 }, 'a namespace import credits the subpath as a whole');
    assert.equal(u[jsUsedKey('.', 'nope')], undefined, 'a name that is not found is not credited');
    assert.deepEqual(c.libraries[JS_KEY + 'onefn'].usedBy[jsUsedKey('.', 'default')], { '.app': 1 });
    assert.deepEqual(c.libraries[JS_KEY + '@scope/gone'].usedBy[jsUsedKey('.', null)], { '.app': 1 }, 'a package with no entry in the index still has users');
    // The provider index: one package using another is credited under the index, by package.
    const withUser = fakeIndex({ ...lib(), 'node_modules/cjslib/lib/uses.js': 'const { circle } = require("shapes");\nimport { PI } from "shapes";\nimport { alpha } from "cjslib";\n' }, '.lib');
    const c2 = { version: CATALOG_VERSION, libraries: {} };
    mergeCatalog(c2, buildCatalogEntry(withUser, { indexName: '.lib' }));
    annotateUsedBy(c2, '.lib', extractImports(withUser).rows, { index: withUser });
    assert.deepEqual(c2.libraries[JS_KEY + 'shapes'].usedBy[jsUsedKey('.', 'PI')], { '.lib :: cjslib': 1 });
    assert.equal(c2.libraries[JS_KEY + 'cjslib'].usedBy, undefined, 'cjslib importing cjslib is not a use');
    assert.equal(forgetUser(c2, '.lib') > 0, true, 'forgetting the index removes its in-index credits');
  });

  it('export names include the keys who-uses data is recorded under, so an emit carries it', () => {
    const c = fresh();
    const names = exportNames(c.libraries[JS_KEY + 'shapes']);
    assert.ok(names.has(jsUsedKey('.', 'circle'))); assert.ok(names.has(jsUsedKey('./v2', null))); assert.ok(names.has(jsUsedKey('./v2', 'hex')));
  });

  it('a JavaScript import is not joined to a Python library of the same name', () => {
    const c = { version: CATALOG_VERSION, libraries: { shapes: { language: 'python', index: '.py', exportCount: 1, insidePackage: true, packages: { '(root)': { circle: { tier: 'declared', defSite: 'shapes/__init__.py:1' } } } } } };
    annotateUsedBy(c, '.app', [imp('shapes', 'circle')], {});
    assert.equal(c.libraries.shapes.usedBy, undefined);
  });
});

describe('JS exports, end to end on the command line', () => {
  it('--exports, --emit-catalog, --imports, --used-by and --imports-from on two small indexes', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-js-exports-'));
    const w = (rel, text) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
    const ce = (...a) => spawnSync(process.execPath, [path.join(CE_ROOT, 'src', 'index.js'), ...a], { cwd: dir, encoding: 'utf8', timeout: 120000 });
    const ok = (r) => { assert.equal(r.status, 0, (r.stderr || '').slice(0, 600)); return r; };
    try {
      // The indexer leaves a node_modules directory out; a dependency index is built from inside it.
      // It leaves dist/ out too, which is where most published packages keep their code: here it is esm/, except for
      // one package left as published, to show what that reads as.
      const moved = (t) => t.replace(/\bdist\//g, 'esm/');
      for (const [fp, text] of Object.entries(lib())) { const keep = fp.includes('@scope/gone'); w('deps/' + (keep ? fp : moved(fp)).replace(/^node_modules\//, ''), keep ? text : moved(text)); }
      w('app/package.json', pj({ name: 'the-app', private: true }));
      w('app/src/a.js', 'import { circle, nope } from "shapes";\nimport * as S from "shapes/v2";\nimport onefn from "onefn";\nimport { secret } from "shapes/esm/secret.js";\nimport { thing } from "@scope/gone";\nexport function run() { return circle(1); }\n');
      w('plain/a.js', 'export const lonely = 1;\n');
      w('all.txt', '.deps\n.app\n');
      for (const n of ['deps', 'app', 'plain']) ok(ce('--build-index', n, '--index-path', '.' + n));

      const ex = ok(ce('--index-path', '.deps', '--exports')).stdout;
      assert.match(ex, /JavaScript\/TypeScript/);
      assert.match(ex, /shapes@2\.1\.0\b.*A:\d+.*B:\d+/);
      assert.match(ex, /@scope\/gone@0\.9\.0.*entry not in this index/);
      const exs = ok(ce('--index-path', '.deps', '--exports', 'shapes')).stdout;
      assert.match(exs, /A\s+circle\s.*esm[\\/]index\.js:2/);
      assert.match(exs, /B\s+square\s.*more\.js:1/);
      assert.match(exs, /shapes\/v2/);
      assert.doesNotMatch(exs, /cjslib/);

      // JavaScript with no named package.json: says why nothing is listed.
      const plain = ok(ce('--index-path', '.plain', '--exports')).stdout;
      assert.match(plain, /package\.json/);

      ok(ce('--multi-index', '@all.txt', '--exports', '--emit-catalog', 'cat.json', '--catalog-replace'));
      const cat = JSON.parse(fs.readFileSync(path.join(dir, 'cat.json'), 'utf8'));
      assert.ok(cat.libraries['js:shapes']);
      assert.deepEqual(cat.libraries['js:shapes'].usedBy['circle'], { '.app': 1 });

      const im = ok(ce('--index-path', '.app', '--imports', 'cat.json')).stdout;
      assert.match(im, /shapes \[JS\]/);
      assert.match(im, /\s circle\s.*index\.js:2.*tier A/);
      assert.match(im, /\?\s+nope/);
      assert.match(im, /U\s+shapes\/esm\/secret\.js/);
      assert.match(im, /leaves out dist\//, 'why an entry under dist/ is not in an index');
      assert.match(im, /N\s+@scope\/gone/);
      assert.match(im, /P\s+shapes\/v2/);
      assert.match(im, /not exposed/); assert.match(im, /entry not in/);

      const ub = ok(ce('--index-path', '.deps', '--exports', 'shapes', '--used-by', 'cat.json')).stdout;
      assert.match(ub, /circle[\s\S]*?used by \.app\(1\)/);

      const jf = ok(ce('--index-path', '.app', '--imports-from', '.deps')).stdout;
      assert.match(jf, /JavaScript\/TypeScript/);
      assert.match(jf, /1 not exposed/); assert.match(jf, /1 entry not in the index/);
      assert.match(jf, /circle\s.*index\.js:2/);
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best-effort cleanup */ }
    }
  });

  it('/api/exports lists a JavaScript index by package and subpath', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-js-exports-route-'));
    let server = null; let log = '';
    try {
      const moved = (t) => t.replace(/\bdist\//g, 'esm/');
      for (const [fp, text] of Object.entries(lib())) {
        const p = path.join(dir, 'deps', moved(fp).replace(/^node_modules\//, '')); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, moved(text));
      }
      const built = spawnSync(process.execPath, [path.join(CE_ROOT, 'src', 'index.js'), '--build-index', 'deps', '--index-path', '.deps'], { cwd: dir, encoding: 'utf8', timeout: 120000 });
      assert.equal(built.status, 0, (built.stderr || '').slice(0, 600));
      const port = await new Promise((resolve, reject) => {
        const s = net.createServer();
        s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
        s.on('error', reject);
      });
      server = spawn(process.execPath, ['src/server.js', '--port', String(port), '--index-path', path.join(dir, '.deps')], { cwd: CE_ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
      server.stdout.on('data', (d) => { log += d; }); server.stderr.on('data', (d) => { log += d; });
      const deadline = Date.now() + 60000; let up = false;
      while (!up && Date.now() < deadline) {
        try { up = (await fetch(`http://127.0.0.1:${port}/api/indexes`)).ok; } catch { /* not up yet */ }
        if (!up) await new Promise((r) => setTimeout(r, 250));
      }
      assert.ok(up, `server did not answer on ${port}:\n${log.slice(0, 1500)}`);
      const r = await fetch(`http://127.0.0.1:${port}/api/exports?index=.deps`);
      assert.equal(r.status, 200, `status ${r.status}\n${log.slice(0, 800)}`);
      const body = await r.json();
      const labels = body.exports.map((p) => p.package);
      assert.ok(labels.includes('shapes') && labels.includes('shapes/v2') && labels.includes('cjslib'), `packages: ${labels.join(', ')}`);
      const shapes = body.exports.find((p) => p.package === 'shapes');
      assert.ok(shapes.a >= 4 && shapes.b >= 2, `tiers A:${shapes.a} B:${shapes.b}`);
      const sq = shapes.sites.find((s) => s.name === 'square');
      assert.equal(sq.tiers, 'B'); assert.match(sq.filepath, /more\.js$/); assert.equal(sq.line, 1);
    } finally {
      if (server) server.kill();
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best-effort cleanup */ }
    }
  });
});
