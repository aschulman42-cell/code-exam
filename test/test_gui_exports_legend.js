// test_gui_exports_legend.js — /api/exports says what the letters on an Exports row mean, in the words --exports prints, for the languages the index holds; /api/doc-part serves rows of a named document
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// gui-exports-tier-legend (2026-12-28). The GUI's Exports list showed `A:34 R:5` and a
// warning mark with nothing beside them; `--exports` prints a legend. The list is tested at
// its route, on the test_gui_carve_route.js pattern: two small indexes built from files
// written inside this test (one Python, one Python and Go), the real server on a free
// loopback port. That the legend reads well in the pane is for a person to judge.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CodeSearchIndex } from '../src/core/CodeSearchIndex.js';
import { LEGEND } from '../src/commands/exports.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-exports-legend-'));
const servers = [];
const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  s.on('error', reject);
});

async function serve(name, files) {
  const tree = path.join(work, name + '_tree'), indexPath = path.join(work, '.' + name);
  for (const [rel, text] of Object.entries(files)) { const p = path.join(tree, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); }
  await new CodeSearchIndex({ indexPath }).buildIndex(tree, { showProgress: false });
  const port = await freePort();
  const server = spawn(process.execPath, ['src/server.js', '--port', String(port), '--index-path', indexPath], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  servers.push(server);
  let log = '';
  server.stdout.on('data', (d) => { log += d; }); server.stderr.on('data', (d) => { log += d; });
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    try { const r = await fetch(`http://127.0.0.1:${port}/api/indexes`); if (r.ok) break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  const get = async (route, extra = '') => { const r = await fetch(`http://127.0.0.1:${port}/api/${route}?index=${encodeURIComponent(path.basename(indexPath))}${extra}`); return { status: r.status, body: await r.json() }; };
  return { get, indexPath, log: () => log };
}

const PY = { 'shapes/__init__.py': '__all__ = ["area"]\nfrom .core import area\n', 'shapes/core.py': 'def area(w, h):\n    return w * h\n\ndef perimeter(w, h):\n    return 2 * (w + h)\n' };
const GO = { 'go.mod': 'module example.com/shapes\n\ngo 1.21\n', 'geom/geom.go': 'package geom\n\n// Area of a rectangle.\nfunc Area(w, h int) int {\n\treturn w * h\n}\n\nfunc helper() int { return 1 }\n' };

describe('the Exports list says what its letters mean', () => {
  let py, both;
  before(async () => { py = await serve('legend_py', PY); both = await serve('legend_both', { ...PY, ...GO }); });
  after(() => { for (const s of servers) s.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* a handle may linger on Windows */ } });

  it('a Python index gets the Python line, and only that one', async () => {
    const { status, body } = await py.get('exports');
    assert.equal(status, 200);
    assert.ok(body.exports.length > 0, 'the index has exports');
    assert.deepEqual(body.legend, [{ lang: 'Python', text: LEGEND }]);
    assert.match(body.noteMark, /⚠.*note.*hover/);
  });

  it('the line is the one --exports prints for the same index', async () => {
    const r = spawnSync(process.execPath, ['src/index.js', '--index-path', py.indexPath, '--exports'], { cwd: ROOT, encoding: 'utf8' });
    assert.ok(r.stdout.split(/\r?\n/).includes(LEGEND), r.stdout.slice(0, 400));
  });

  it('an index of Python and Go gets a line for each, the Go one in the words the Go listing prints', async () => {
    const { body } = await both.get('exports');
    assert.deepEqual(body.legend.map((l) => l.lang), ['Python', 'Go']);
    assert.match(body.legend[1].text, /^Go: a name is exported when it starts with a capital letter/);
  });

  it('a filter that leaves one language in the list does not drop the other\'s line', async () => {
    const { body } = await both.get('exports', '&filter=Area');
    assert.deepEqual(body.legend.map((l) => l.lang), ['Python', 'Go']);
  });

  it('a Python package row carries the meaning of its letters for the upper pane\'s heading; a Go row carries it in its note', async () => {
    const { body } = await both.get('exports');
    const pyRow = body.exports.find((p) => p.package === 'shapes');
    assert.equal(pyRow.legend, LEGEND);
    const goRow = body.exports.find((p) => /geom/.test(p.package));
    assert.equal(goRow.legend, '');
    assert.match(goRow.notes.join(' '), /starts with a capital letter/);
  });
});

describe('a part of a document for a pane', () => {
  let s;
  before(async () => { s = await serve('legend_doc', PY); });
  after(() => { for (const x of servers) x.kill(); });

  it('the Exports rows of the notation document: each a mark, its meaning and an example', async () => {
    const { status, body } = await s.get('doc-part', '&doc=notation&part=' + encodeURIComponent('export|restricted|`R`'));
    assert.equal(status, 200);
    assert.equal(body.doc, 'CODEEXAM_NOTATION.md');
    assert.ok(body.rows.length >= 25, `rows: ${body.rows.length}`);
    for (const r of body.rows) { assert.ok(r.length >= 2, JSON.stringify(r)); assert.match(r.join(' '), /export|restricted|`R`/i); }
    const text = body.rows.map((r) => r.join(' ')).join('\n');
    assert.match(text, /__all__/, 'the Python tiers have a row');
    assert.match(text, /⚠/, 'the warning mark has a row');
    for (const w of ['internal/ directory', 'doc(hidden)', 'EditorBrowsable', '_spi', 'private[spark]']) assert.ok(text.includes(w), `the row about ${w}`);
  });

  it('only a document from the fixed list, by name: a path is refused', async () => {
    for (const doc of ['../package.json', 'CODEEXAM_NOTATION.md', '', '..%2F..%2FREADME']) {
      const { status, body } = await s.get('doc-part', '&doc=' + doc);
      assert.equal(status, 404, doc);
      assert.match(body.error, /Unknown document/);
    }
  });

  it('one section of a document by its heading: its paragraphs and list entries, and nothing after the next heading', async () => {
    const { status, body } = await s.get('doc-part', '&doc=bom&section=' + encodeURIComponent('What `--bom` reads'));
    assert.equal(status, 200);
    assert.equal(body.doc, 'CODEEXAM_IMPORTS_EXPORTS_BOM.md');
    assert.ok(body.paragraphs.length >= 6, 'each list entry is its own paragraph');
    assert.ok(body.paragraphs.some((p) => /^\*\*Manifests, lockfiles and build files\*\* are indexed by name/.test(p)), 'an entry, its wrapped lines joined, its bullet removed');
    assert.ok(!body.paragraphs.some((p) => /taken from/.test(p)), 'nothing from the next section');
    const none = await s.get('doc-part', '&doc=bom&section=zzzznotthere');
    assert.deepEqual(none.body.paragraphs, []);
  });

  it('a row that mentions none of the words is left out', async () => {
    const { body } = await s.get('doc-part', '&doc=notation&part=zzzznotthere');
    assert.deepEqual(body.rows, []);
  });
});
