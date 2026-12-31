// test_bom_points_to_services.js — the reports about imports say when the code also reaches services by URL, and --exports says when it also serves routes
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// bom-imports-exports-point-to-services-and-routes (2026-12-31). A reader of --census-imports,
// --imports or --imports-from sees packages and could take the list for everything the code
// depends on; a service reached by URL has no import. A reader of --exports could take the
// names for everything the code offers; an HTTP route is offered with no export. Each report
// gets one line with the count from this index and the report that has the rows.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { reachedWithoutImport, reachedLine, servedRoutes, routesLine } from '../src/core/imports.js';
import { doCensusImports } from '../src/commands/census.js';
import { doExports } from '../src/commands/exports.js';
import { doImportsFrom } from '../src/commands/imports-from.js';
import { CodeSearchIndex } from '../src/core/CodeSearchIndex.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const index = (files) => {
  const fileLines = new Map(Object.entries(files).map(([k, v]) => [k, v.split('\n')]));
  return { fileLines, files: fileLines, indexPath: '.t', functionIndex: {} };
};
const out = (fn) => { const lines = []; const o = console.log; console.log = (...a) => lines.push(a.join(' ')); try { fn(); } finally { console.log = o; } return lines.join('\n'); };

const CALLS = {
  'a.js': "import x from 'left-pad';\nconst r = await fetch('https://api.acme.io/v2/things');\n",
  'b.py': 'import os\nBASE_URL = "https://api.deepsea.com/v1"\n',
};
const SERVES = {
  'package.json': '{ "name": "svc", "main": "server.js" }\n',
  'server.js': "const express = require('express');\nconst app = express();\napp.get('/api/things', (req, res) => res.json([]));\napp.post('/api/things', (req, res) => res.json({}));\nmodule.exports = { app };\n",
};

describe('the line about services reached with no import', () => {
  it('counts the hosts --bom lists as services and names the first of them', () => {
    const r = reachedWithoutImport(index(CALLS));
    assert.equal(r.hosts, 2);
    assert.deepEqual([...r.top].sort(), ['api.acme.io', 'api.deepsea.com']);
    const line = reachedLine(r);
    assert.match(line, /^Reached with no import: 2 hosts where the code makes a request by URL \(/);
    assert.match(line, /api\.acme\.io/);
    assert.match(line, /--bom lists them under Services\.$/);
  });

  it('names three hosts and counts the rest', () => {
    const line = reachedLine({ hosts: 5, top: ['a.io', 'b.io', 'c.io'] });
    assert.match(line, /5 hosts .*\(a\.io, b\.io, c\.io and 2 more\)/);
  });

  it('is one host in the singular', () => {
    assert.match(reachedLine({ hosts: 1, top: ['a.io'] }), /: 1 host where the code makes a request by URL \(a\.io\)\./);
  });

  it('is absent when no URL is a service: a link in a comment or a document is not one', () => {
    const r = reachedWithoutImport(index({ 'a.js': "import x from 'left-pad';\n// see https://en.wikipedia.org/wiki/Thing\n", 'README.md': 'Visit https://acme.io\n' }));
    assert.equal(r.hosts, 0);
    assert.equal(reachedLine(r), null);
  });
});

describe('the line about routes served with no export', () => {
  it('counts the HTTP routes the code declares', () => {
    const n = servedRoutes(index(SERVES));
    assert.equal(n, 2);
    assert.match(routesLine(n), /^Offered with no export: 2 HTTP routes this code serves, which other code can call without importing anything\. --client-server lists them\.$/);
  });

  it('is absent when the code declares no route', () => {
    assert.equal(servedRoutes(index(CALLS)), 0);
    assert.equal(routesLine(0), null);
  });
});

describe('where the reports print them', () => {
  it('--census-imports says it among the lines about this index, before the Tips', () => {
    const o = out(() => doCensusImports(index(CALLS), {}));
    const at = o.indexOf('Reached with no import: 2 hosts');
    assert.ok(at > 0, o);
    assert.ok(o.indexOf('In this index:') > 0 && o.indexOf('In this index:') < at, 'under the heading for what is particular to this index');
    assert.ok(at < o.indexOf('Tip:'), 'before the Tips');
  });

  it('--census-imports prints no such line, and no empty heading, when there is no service', () => {
    const o = out(() => doCensusImports(index({ 'a.py': 'import os\nimport requests\n' }), {}));
    assert.doesNotMatch(o, /Reached with no import/);
    assert.doesNotMatch(o, /In this index:/);
  });

  // --imports-from loads the library index by path, so this one is built on disk. Its report has several printing
  // paths that each end in their own Tips; the line about this index goes ahead of them (Andrew, 2026-12-31).
  it('--imports-from says it before its Tips, once', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-points-'));
    const subs = ['a', 'b', 'c', 'd', 'e'];
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'acme', exports: Object.fromEntries(subs.map((s) => [`./${s}`, `./${s}.js`])) }));
    fs.writeFileSync(path.join(dir, 'other.js'), 'const x = 1;\n');
    const lib = path.join(dir, '.ix');
    const log = console.log; console.log = () => {};
    try { await new CodeSearchIndex({ indexPath: lib }).buildIndex(dir, { showProgress: false }); } finally { console.log = log; }
    const app = index({ 'main.js': subs.map((s) => `import { go as ${s} } from 'acme/${s}';\n`).join('') + "const r = await fetch('https://api.acme.io/v2/things');\n" });
    const write = process.stderr.write; process.stderr.write = () => true;
    let o;
    try { o = out(() => doImportsFrom(app, { _explicit: new Set(), imports_from: lib })); } finally { process.stderr.write = write; }
    const at = o.indexOf('Reached with no import: 1 host');
    assert.ok(at > 0, o);
    assert.equal(o.split('Reached with no import').length - 1, 1, 'once');
    assert.ok(o.indexOf('Tip:') > at, `before the first Tip:\n${o}`);
    // Since imports-catalog-short-notes it is one of the lines under "In this run:".
    assert.match(o, /\n  In this run:\n(    [^\n]*\n)*    Reached with no import[^\n]*\n\n  Tip:/);
  });

  it('--exports ends with the routes line, after a blank line', () => {
    const o = out(() => doExports(index(SERVES), {}));
    assert.match(o, /\n\n  Offered with no export: 2 HTTP routes this code serves[^\n]*--client-server lists them\.$/);
  });

  it('--exports prints no routes line when the code serves none', () => {
    const o = out(() => doExports(index({ 'package.json': '{ "name": "lib", "main": "i.js" }\n', 'i.js': 'module.exports = { a: 1 };\n' }), {}));
    assert.doesNotMatch(o, /Offered with no export/);
  });
});
