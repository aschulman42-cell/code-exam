// Copyright (c) 2026 Andrew Schulman. All rights reserved.
// test_exports_named.js — the shared catalog, join and who-uses steps for the languages that state their own exports (Go, Rust, C#, Swift, Scala; Objective-C has test_exports_objc.js)
//
// exports-catalog-go-rust-csharp (2026-12-27). Each language has its own
// reader (test_exports_go.js and its siblings); what is tested here is what
// they share: catalog entries and their keys, a catalog read back giving the
// same answers as the index it came from, who-uses credit, the GUI route, and
// the commands end to end. The fixtures are Go.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  NAMED, namedById, namedModels, namedCatalogEntries, librariesFromCatalog, namedExportKeys, isNamedEntry,
  namedUses, annotateUsedByNamed, joinNamed, joinNamedToCatalog, namedFallbackNote, namedRecords, describeNamedVerdict,
} from '../src/core/exports-named.js';
import { buildCatalogEntry, mergeCatalog, annotateUsedBy, exportNames, CATALOG_VERSION } from '../src/core/import-join.js';
import { extractImports } from '../src/core/imports.js';

const CE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function fakeIndex(files, indexPath = '.fake') {
  const fileLines = new Map();
  for (const [fp, text] of Object.entries(files)) fileLines.set(fp, text.split('\n'));
  return { fileLines, indexPath, files: fileLines, functionIndex: {} };
}

/** A library: one module with a subpackage, an internal package, and a second module that uses the first. */
function sdk() {
  return {
    'go.mod': 'module example.com/acme/sdk\n\ngo 1.22\n',
    'client.go': 'package sdk\n\ntype Client struct{}\n\nfunc NewClient() *Client { return nil }\n\nfunc unexported() {}\n\nvar Version = "1"\n',
    'option/option.go': 'package option\n\nfunc WithKey(k string) int { return 0 }\n\nfunc WithURL(u string) int { return 0 }\n',
    'internal/enc/enc.go': 'package enc\n\nfunc Encode() {}\n',
    'examples/go.mod': 'module example.com/acme/sdk/examples\n',
    'examples/chat/main.go': 'package main\n\nimport (\n\t"example.com/acme/sdk"\n\t"example.com/acme/sdk/option"\n)\n\nfunc main() { _ = sdk.NewClient(); option.WithKey("k") }\n',
  };
}
/** Another codebase that uses it. */
function app() {
  return {
    'go.mod': 'module example.com/shop/app\n',
    'main.go': [
      'package main',
      '',
      'import (',
      '\t"fmt"',
      '\t"example.com/acme/sdk"',
      '\t"example.com/acme/sdk/option"',
      '\t"example.com/acme/sdk/internal/enc"',
      '\t_ "example.com/acme/sdk/option"',
      ')',
      '',
      'func main() {',
      '\tc := sdk.NewClient()',
      '\t_ = sdk.Removed',
      '\toption.WithKey("k")',
      '\tenc.Encode()',
      '\tfmt.Println(c)',
      '}',
    ].join('\n'),
  };
}

const GO = namedById('go');
const lib = fakeIndex(sdk(), '.sdk');
const user = fakeIndex(app(), '.app');

describe('named languages: what an index holds', () => {
  it('lists the languages that are read this way', () => {
    assert.ok(NAMED.some((d) => d.id === 'go'));
    for (const d of NAMED) for (const k of ['id', 'title', 'words', 'read', 'rows', 'link', 'resolve', 'join', 'show', 'legend', 'joinNote']) assert.ok(d[k], `${d.id}.${k}`);
  });

  it('an index with none of them holds none', () => {
    assert.deepEqual(namedModels(fakeIndex({ 'a.py': 'x = 1\n' })), []);
  });

  it('flat rows for the GUI: a package per unit, tier A, or R with its marker', () => {
    const rows = namedRecords(lib);
    const nc = rows.find((r) => r.name === 'NewClient');
    assert.deepEqual([nc.package, nc.tier, nc.library, nc.named, nc.defSite.file, nc.defSite.line], ['example.com/acme/sdk', 'declared', 'example.com/acme/sdk', 'go', 'client.go', 5]);
    const enc = rows.find((r) => r.name === 'Encode');
    assert.deepEqual([enc.tier, enc.marker], ['restricted', 'internal/ directory']);
    assert.ok(!rows.some((r) => r.name === 'unexported'));
  });
});

describe('named languages: the catalog', () => {
  const entries = namedCatalogEntries(lib, { indexName: '.sdk' });

  it('a library named by its manifest is keyed by language and name, the same in any index', () => {
    assert.deepEqual(Object.keys(entries).sort(), ['go:example.com/acme/sdk', 'go:example.com/acme/sdk/examples']);
    const e = entries['go:example.com/acme/sdk'];
    assert.equal(e.language, 'go'); assert.equal(e.manifest, true); assert.equal(e.index, '.sdk');
    assert.equal(e.exportCount, 6);
    assert.deepEqual(e.units['example.com/acme/sdk/option'].names.WithKey, { kind: 'func', at: 'option/option.go:3' });
    assert.equal(e.units['example.com/acme/sdk/internal/enc'].restricted, 'internal/ directory');
    assert.ok(isNamedEntry(e));
  });

  it('a library named by directory carries the index in its key', () => {
    const loose = fakeIndex({ 'p/pkg/store/store.go': 'package store\n\nfunc Open() {}\n', 'p/pkg/queue/q.go': 'package queue\n\nfunc Push() {}\n' }, '.loose');
    // Named without the path both share (p/pkg), as the reader documents.
    assert.deepEqual(Object.keys(namedCatalogEntries(loose, { indexName: '.loose' })).sort(), ['go:.loose/queue', 'go:.loose/store']);
    const m = namedModels(loose)[0];
    assert.match(namedFallbackNote(m.d, m.x), /No go\.mod in this index covers 2 package directories, so each is listed as a library of its own/);
    assert.equal(namedFallbackNote(GO, GO.read(lib)), null);
  });

  it('builds into the same catalog as the other languages, and its names are listed qualified', () => {
    const cat = { version: CATALOG_VERSION, libraries: {} };
    mergeCatalog(cat, buildCatalogEntry(lib, { indexName: '.sdk' }));
    const e = cat.libraries['go:example.com/acme/sdk'];
    assert.ok(e);
    assert.deepEqual(exportNames(e), namedExportKeys(e));
    assert.ok(namedExportKeys(e).includes('example.com/acme/sdk/option.WithKey'));
    assert.ok(namedExportKeys(e).includes('example.com/acme/sdk.NewClient'));
  });

  it('read back from a catalog, the libraries answer as the index did', () => {
    const cat = { version: CATALOG_VERSION, libraries: JSON.parse(JSON.stringify(entries)) };
    const rows = GO.rows(user);
    const live = joinNamed(GO, GO.read(lib).libraries, rows);
    const baked = joinNamed(GO, librariesFromCatalog(GO, cat), rows);
    const shape = (r) => [...r.joined.values()].map((j) => [j.library, j.unit, j.name, j.verdict, j.def || null, j.marker || null]).sort();
    assert.deepEqual(shape(baked), shape(live));
    assert.equal(live.joined.size, 5);
  });
});

describe('named languages: the join', () => {
  const r = joinNamed(GO, GO.read(lib).libraries, GO.rows(user));
  const by = (name, verdict) => [...r.joined.values()].find((j) => j.name === name && (!verdict || j.verdict === verdict));

  it('each name a file takes is one row, with its verdict and where it is declared', () => {
    assert.equal(by('NewClient').verdict, 'resolved');
    assert.match(describeNamedVerdict(by('NewClient')), /->  client\.go:5 \(func\)/);
    assert.equal(by('Removed').verdict, 'notfound');
    assert.equal(by('Encode').verdict, 'restricted');
    assert.match(describeNamedVerdict(by('Encode')), /\[internal\/ directory\]/);
    assert.equal(by(null, 'bound').unit, 'example.com/acme/sdk/option');
  });

  it('a site is an import statement; an import of the standard library is nobody\'s here', () => {
    assert.equal(r.totalSites, 4);
    assert.equal(r.verdicts.resolved.length, 2);
    assert.ok(![...r.joined.values()].some((j) => j.unit === 'fmt'));
  });

  it('a library\'s imports of its own packages can be left out, and are counted', () => {
    const self = joinNamed(GO, GO.read(lib).libraries, GO.rows(lib), { ownLibrary: (row, v) => row.from === v.library });
    assert.equal(self.totalSites, 2);
    assert.deepEqual([...self.joined.values()].map((j) => j.name).sort(), ['NewClient', 'WithKey']);
    assert.ok([...self.byUser.keys()].every((u) => u === 'example.com/acme/sdk/examples'));
  });

  it('against a catalog, the rows carry the catalog key and a display name', () => {
    const cat = { version: CATALOG_VERSION, libraries: {} };
    mergeCatalog(cat, buildCatalogEntry(lib, { indexName: '.sdk' }));
    const [g] = joinNamedToCatalog(user, cat);
    assert.equal(g.d.id, 'go'); assert.equal(g.sites, 4);
    const nc = g.items.find((j) => j.name === 'sdk.NewClient');
    assert.equal(nc.library, 'go:example.com/acme/sdk');
    assert.equal(nc.module, 'example.com/acme/sdk');
    assert.deepEqual(joinNamedToCatalog(fakeIndex({ 'a.py': 'import os\n' }), cat), []);
  });
});

describe('named languages: who uses a name', () => {
  const build = () => {
    const cat = { version: CATALOG_VERSION, libraries: {} };
    mergeCatalog(cat, buildCatalogEntry(lib, { indexName: '.sdk' }));
    mergeCatalog(cat, buildCatalogEntry(user, { indexName: '.app' }));
    return cat;
  };

  it('another index is credited by name; another library of the same index as "<index> :: <library>"; a library is not its own user', () => {
    const cat = build();
    annotateUsedByNamed(cat, '.app', user);
    annotateUsedByNamed(cat, '.sdk', lib);
    const used = cat.libraries['go:example.com/acme/sdk'].usedBy;
    assert.deepEqual(used['example.com/acme/sdk.NewClient'], { '.app': 1, '.sdk :: example.com/acme/sdk/examples': 1 });
    assert.deepEqual(used['example.com/acme/sdk/option.WithKey'], { '.app': 1, '.sdk :: example.com/acme/sdk/examples': 1 });
    assert.deepEqual(used['example.com/acme/sdk/internal/enc.Encode'], { '.app': 1 }, 'a restricted name that is used is still credited');
    assert.ok(!used['example.com/acme/sdk.Removed'], 'a name that is not found is not credited');
    assert.ok(!used['example.com/acme/sdk/option.WithURL']);
  });

  it('the rows of an index can be kept after the index is let go, and credit the same', () => {
    const a = build(); const b = build();
    annotateUsedByNamed(a, '.app', user);
    annotateUsedByNamed(b, '.app', JSON.parse(JSON.stringify(namedUses(user))));
    assert.deepEqual(b.libraries['go:example.com/acme/sdk'].usedBy, a.libraries['go:example.com/acme/sdk'].usedBy);
  });

  it('the catalog\'s own who-uses step runs it with the other languages', () => {
    const cat = build();
    annotateUsedBy(cat, '.app', extractImports(user).rows, { index: user });
    assert.equal(cat.libraries['go:example.com/acme/sdk'].usedBy['example.com/acme/sdk.NewClient']['.app'], 1);
  });
});

describe('named languages in the GUI route', () => {
  it('/api/exports lists a Go index by package, a row per exported name', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-named-route-'));
    let server = null; let log = '';
    try {
      for (const [fp, text] of Object.entries(sdk())) { const p = path.join(dir, 'sdksrc', fp); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); }
      const built = spawnSync(process.execPath, [path.join(CE_ROOT, 'src', 'index.js'), '--build-index', 'sdksrc', '--index-path', '.sdksrc'], { cwd: dir, encoding: 'utf8', timeout: 120000 });
      assert.equal(built.status, 0, (built.stderr || '').slice(0, 600));
      const port = await new Promise((resolve, reject) => {
        const s = net.createServer();
        s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
        s.on('error', reject);
      });
      server = spawn(process.execPath, ['src/server.js', '--port', String(port), '--index-path', path.join(dir, '.sdksrc')], { cwd: CE_ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
      server.stdout.on('data', (d) => { log += d; }); server.stderr.on('data', (d) => { log += d; });
      const deadline = Date.now() + 60000; let up = false;
      while (!up && Date.now() < deadline) {
        try { up = (await fetch(`http://127.0.0.1:${port}/api/indexes`)).ok; } catch { /* not up yet */ }
        if (!up) await new Promise((r) => setTimeout(r, 250));
      }
      assert.ok(up, `server did not answer on ${port}:\n${log.slice(0, 1500)}`);
      const r = await fetch(`http://127.0.0.1:${port}/api/exports?index=.sdksrc`);
      assert.equal(r.status, 200, `status ${r.status}\n${log.slice(0, 800)}`);
      const body = await r.json();
      const labels = body.exports.map((p) => p.package);
      assert.ok(labels.includes('example.com/acme/sdk') && labels.includes('example.com/acme/sdk/option'), `packages: ${labels.join(', ')}`);
      const root = body.exports.find((p) => p.package === 'example.com/acme/sdk');
      assert.equal(root.a, 3);
      assert.match(root.notes.join(' '), /Go: a package of module example\.com\/acme\/sdk\./);
      const nc = root.sites.find((s) => s.name === 'NewClient');
      assert.equal(nc.tier, 'A'); assert.match(nc.filepath, /client\.go$/); assert.equal(nc.line, 5); assert.equal(nc.dottedPath, 'func');
      const enc = body.exports.find((p) => p.package === 'example.com/acme/sdk/internal/enc');
      assert.equal(enc.r, 1);
      assert.equal(enc.sites[0].tier, 'R'); assert.equal(enc.sites[0].dottedPath, '[internal/ directory]');
    } finally {
      if (server) server.kill();
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best-effort cleanup */ }
    }
  });
});

describe('named languages, end to end on the command line (Go)', () => {
  it('--exports at three depths, --emit-catalog, --used-by, --imports and --imports-from', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-named-'));
    try {
      const w = (rel, text) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
      for (const [fp, text] of Object.entries(sdk())) w('sdksrc/' + fp, text);
      for (const [fp, text] of Object.entries(app())) w('appsrc/' + fp, text);
      w('all.txt', '.sdksrc\n.appsrc\n');
      const ce = (...a) => spawnSync(process.execPath, [path.join(CE_ROOT, 'src', 'index.js'), ...a], { cwd: dir, encoding: 'utf8', timeout: 180000 });
      for (const n of ['sdksrc', 'appsrc']) assert.equal(ce('--build-index', n, '--index-path', '.' + n).status, 0);

      const bare = ce('--index-path', '.sdksrc', '--exports').stdout;
      assert.match(bare, /2 libraries \(modules\), 4 packages, 6 exported name\(s\) \(Go\)/);
      assert.match(bare, /example\.com\/acme\/sdk\s+3 packages\s+6 names\s+1 restricted \(R\)/);
      assert.match(bare, /example\.com\/acme\/sdk\/examples\s+1 package\s+0 names\s+1 is a program/);
      assert.doesNotMatch(bare, /named by package directory/);

      const byLibrary = ce('--index-path', '.sdksrc', '--exports', 'example.com/acme/sdk').stdout;
      assert.match(byLibrary, /library example\.com\/acme\/sdk\s+\(go\.mod in/);
      assert.match(byLibrary, /R\s+example\.com\/acme\/sdk\/internal\/enc\s+1 name\(s\)\s+\[internal\/ directory\]/);
      assert.doesNotMatch(byLibrary, /WithKey/, 'a library scope lists packages, not names');

      const byPackage = ce('--index-path', '.sdksrc', '--exports', 'option').stdout;
      assert.match(byPackage, /1 package, 2 exported name\(s\)/);
      assert.match(byPackage, /WithKey\s+func\s+->\s+.*option\.go:3/);
      const byName = ce('--index-path', '.sdksrc', '--exports', '--filter', 'NewClient').stdout;
      assert.match(byName, /1 package, 1 exported name\(s\)/);
      assert.doesNotMatch(byName, /Version/);
      assert.match(ce('--index-path', '.sdksrc', '--exports', 'nosuch').stdout, /No module or package is named 'nosuch'/);

      const emit = ce('--multi-index', '@all.txt', '--exports', '--emit-catalog', 'cat.json', '--catalog-replace');
      assert.equal(emit.status, 0, (emit.stderr || '').slice(0, 600));
      const cat = JSON.parse(fs.readFileSync(path.join(dir, 'cat.json'), 'utf8'));
      const used = cat.libraries['go:example.com/acme/sdk'].usedBy;
      assert.equal(used['example.com/acme/sdk.NewClient']['.appsrc'], 1);
      assert.equal(used['example.com/acme/sdk.NewClient']['.sdksrc :: example.com/acme/sdk/examples'], 1);

      const usedBy = ce('--index-path', '.sdksrc', '--exports', 'option', '--used-by', 'cat.json').stdout;
      assert.match(usedBy, /WithKey[\s\S]*used by .*\.appsrc\(1\)/);

      const im = ce('--index-path', '.appsrc', '--imports', 'cat.json').stdout;
      assert.match(im, /4 Go import sites/);
      assert.match(im, /example\.com\/acme\/sdk \[Go\]/);
      assert.match(im, /sdk\.NewClient\s+->\s+.*client\.go:5 \(func\)/);
      assert.match(im, /R\s+enc\.Encode\s.*\[internal\/ directory\]/);
      assert.match(im, /\?\s+sdk\.Removed\s/);
      assert.match(im, /P\s+option\s.*side effects/);
      assert.match(im, /1 restricted/); assert.match(im, /1 package level/);
      // The paragraph on how Go is joined moved to the guide (2026-12-31); the report names the marks and the section.
      assert.match(im, /Marks: .*\n.*\n.*"Reading the marks of --imports and --imports-from"/);
      assert.doesNotMatch(im, /Go: an import names a package/);

      const from = ce('--index-path', '.appsrc', '--imports-from', '.sdksrc').stdout;
      assert.match(from, /\(Go; B declares 4 packages in 2 modules\)/);
      assert.match(from, /verdicts: 2 resolved, 1 package level, 1 restricted, 0 private-or-internal, 1 not found/);
      assert.match(from, /sdk\.NewClient\s+->\s+.*client\.go:5/);

      const self = ce('--index-path', '.sdksrc', '--imports-from', '.sdksrc').stdout;
      assert.match(self, /A import sites targeting B: 2 \(2 distinct names\)/);
      assert.match(self, /option\.WithKey/);

      const none = ce('--index-path', '.appsrc', '--imports-from', '.appsrc').stdout;
      assert.match(none, /No module of this index imports a package of another/);
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best-effort cleanup */ }
    }
  });
});
