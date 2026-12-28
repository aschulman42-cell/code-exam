// Copyright (c) 2026 Andrew Schulman. All rights reserved.
// test_multiple_reports.js — several report options on one command line; and what a command says when given an index where a catalog belongs, or the reverse
//
// bom-catalog-class-more-languages (2026-12-28). The rule pinned here is the one
// docs/cli.md and --help state: each report option prints its own report, in the
// program's order and not the order typed, against the one loaded index, and no
// report reads another's result. The source files are written by hand for the test.

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('several report options on one command line', () => {
  let dir;
  const ce = (...a) => spawnSync(process.execPath, [path.join(CE_ROOT, 'src', 'index.js'), ...a], { cwd: dir, encoding: 'utf8', timeout: 180000 });

  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-multi-'));
    // A library, and a program that imports it.
    fs.mkdirSync(path.join(dir, 'lib', 'shapes'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'lib', 'shapes', '__init__.py'), "__all__ = ['area']\n\ndef area(w, h):\n    return w * h\n");
    fs.mkdirSync(path.join(dir, 'app'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'app', 'main.py'), 'import os\nfrom shapes import area\nimport requests\n\nprint(area(2, 3))\n');
    assert.equal(ce('--build-index', 'lib', '--index-path', '.lib').status, 0);
    assert.equal(ce('--build-index', 'app', '--index-path', '.app').status, 0);
    assert.equal(ce('--index-path', '.lib', '--exports', '--emit-catalog', 'cat.json').status, 0);
  });
  after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best-effort cleanup */ } });

  it('prints each report, in the program\'s order whichever way they are typed', () => {
    for (const order of [['--bom', '--imports', 'cat.json'], ['--imports', 'cat.json', '--bom']]) {
      const out = ce('--index-path', '.app', ...order).stdout;
      const bom = out.indexOf('Bill of materials —');
      const join = out.indexOf('Imports join —');
      assert.ok(bom >= 0 && join > bom, `both reports, the bill of materials first (typed: ${order.join(' ')})`);
    }
  });

  it('the bill of materials does not read a catalog named under --imports, and says so with the option that would', () => {
    const out = ce('--index-path', '.app', '--bom', '--imports', 'cat.json').stdout;
    const bom = out.slice(0, out.indexOf('Imports join —'));
    assert.doesNotMatch(bom, /^\s+catalogued\s+\d+ site/m);
    assert.match(bom, /--imports cat\.json on this command line prints its own report after this one; this bill of materials did not read that catalog\./);
    assert.match(bom, /--bom --catalog cat\.json/);
    const alone = ce('--index-path', '.app', '--bom').stdout;
    assert.doesNotMatch(alone, /prints its own report after this one/);
  });

  it('--bom --catalog is what changes the bill of materials: the library\'s import is "catalogued"', () => {
    const out = ce('--index-path', '.app', '--bom', '--catalog', 'cat.json').stdout;
    assert.match(out, /^\s+catalogued\s+1 site\(s\) — provided by a library in cat\.json \(1 library, catalogued from \.lib\)/m);
    assert.match(out, /^\s+1\s+catalogued\s+shapes\s+package `shapes`, catalogued from \.lib/m);
    assert.match(out, /^\s+1\s+external\s+requests/m);
    assert.doesNotMatch(out, /^\s+platform\s+\d+ site/m, 'no platform line: nothing in the catalog was catalogued as a platform');
  });

  it('--as-platform at emit, or on a merge of a catalog already written, makes it "platform"', () => {
    assert.equal(ce('--index-path', '.lib', '--exports', '--emit-catalog', 'plat.json', '--as-platform').status, 0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'plat.json'), 'utf8')).libraries.shapes.platform, true);
    const out = ce('--index-path', '.app', '--bom', '--catalog', 'plat.json').stdout;
    assert.match(out, /^\s+platform\s+1 site\(s\) — provided by a library catalogued as a platform in plat\.json/m);
    assert.doesNotMatch(out, /^\s+catalogued\s+\d+ site/m);

    const m = ce('--merge-catalogs', 'cat.json', '--emit-catalog', 'marked.json', '--as-platform');
    assert.equal(m.status, 0, m.stderr);
    assert.match(m.stderr, /--as-platform: 1 library recorded as a platform's own/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'marked.json'), 'utf8')).libraries.shapes.platform, true);

    const bad = ce('--index-path', '.app', '--bom', '--as-platform');
    assert.notEqual(bad.status, 0);
    assert.match(bad.stdout + bad.stderr, /--as-platform goes with --exports --emit-catalog <file>/);
  });

  it('--platform-catalog still works, as the same option', () => {
    assert.match(ce('--index-path', '.app', '--bom', '--platform-catalog', 'cat.json').stdout, /^\s+catalogued\s+1 site/m);
  });

  it('a catalog given to --imports-from is named as one, with the command that takes it', () => {
    const out = ce('--index-path', '.app', '--imports-from', 'cat.json').stdout;
    assert.match(out, /cat\.json is an export catalog, not an index\. --imports-from takes a built library index \(a folder\); a catalog goes to --imports:\s+--index-path \.app --imports cat\.json/);
    assert.doesNotMatch(out, /No index found at/);
    assert.match(ce('--index-path', '.app', '--imports-from', path.join('app', 'main.py')).stdout, /is a file, not an index/);
  });

  it('an index given where a catalog belongs is named as one (was: "EISDIR: illegal operation on a directory, read")', () => {
    for (const args of [['--imports', '.lib'], ['--bom', '--catalog', '.lib'], ['--exports', '--used-by', '.lib']]) {
      const r = ce('--index-path', '.app', ...args);
      const out = r.stdout + r.stderr;
      assert.doesNotMatch(out, /EISDIR/, args.join(' '));
      assert.match(out, /\.lib is a folder, not a catalog file\./, args.join(' '));
      assert.match(out, /--imports-from \.lib/, args.join(' '));
    }
  });
});
