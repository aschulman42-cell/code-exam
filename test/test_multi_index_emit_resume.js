// test_multi_index_emit_resume.js — a multi-index catalog emit keeps each index's imports in a file beside the catalog: a stopped run goes on, and memory does not grow with the list
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// multi-index-emit-resume-and-memory (2026-12-31). A run over 171 indexes died twice at node's 4 GB:
// each index's imports were held in memory for the who-uses pass (about 1.1 GB by index 164), and a
// finished index stayed in memory until the next had been read (2.4 GB at that point). A restart read
// every index again. Now the imports go to `<catalog>.uses.jsonl`, an index is let go before the next
// is read, and an index already on record and unchanged is not read again.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { usesFileOf, linesOf, recordedUses } from '../src/commands/exports.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
// A catalog without the time each index was read, which differs from run to run.
// Keys are sorted: an index read again is credited after the others, which changes the order of users under a name
// and nothing else.
// An empty `alsoProvidedBy` is left out: emitting an index over its own entry adds one, and did before this change.
// `usesRun` is the catalog's own name for its uses file, different in every catalog.
const norm = (file) => JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8')), (k, v) => (k === 'recordedAt' || k === 'usesRun' || k === 'usesCredited' ? 0
  : k === 'alsoProvidedBy' && Array.isArray(v) && !v.length ? undefined
  : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v));

describe('linesOf reads a file a line at a time', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-lines-'));
  const f = (name, text) => { const p = path.join(dir, name); fs.writeFileSync(p, text); return p; };
  it('lines, a last line with no newline, and an empty line', () => {
    assert.deepEqual([...linesOf(f('a', 'one\ntwo\n\nfour'))], ['one', 'two', '', 'four']);
    assert.deepEqual([...linesOf(f('b', 'one\n'))], ['one']);
    assert.deepEqual([...linesOf(f('c', ''))], []);
  });
  it('a line longer than the read buffer, and one that ends exactly on it', () => {
    const long = 'x'.repeat((1 << 20) * 2 + 17); const exact = 'y'.repeat((1 << 20) - 1);
    assert.deepEqual([...linesOf(f('d', `${exact}\n${long}\nend\n`))].map((l) => l.length), [exact.length, long.length, 3]);
  });
  it('a file that is not there has no lines', () => {
    assert.deepEqual([...linesOf(path.join(dir, 'none'))], []);
  });
});

describe('the uses file records which indexes have been read', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-uses-'));
  const h = (index, size) => JSON.stringify({ index, indexFile: { size, mtimeMs: 1 }, options: {}, stamp: {} });
  const u = '{"usesGz":"AAAA"}';
  it('the last complete record of an index counts', () => {
    const p = path.join(dir, 'a.jsonl');
    fs.writeFileSync(p, `${h('.a', 1)}\n${u}\n${h('.b', 2)}\n${u}\n${h('.a', 3)}\n${u}\n`);
    const r = recordedUses(p);
    assert.deepEqual([...r.keys()], ['.a', '.b']);
    assert.equal(r.get('.a').indexFile.size, 3);
    assert.equal(r.get('.a').seq, 2);
  });
  it('a record cut short by a stopped run is not a record', () => {
    const p = path.join(dir, 'b.jsonl');
    fs.writeFileSync(p, `${h('.a', 1)}\n${u}\n${h('.b', 2)}\n{"usesGz":"AAA`);
    assert.deepEqual([...recordedUses(p).keys()], ['.a']);
    fs.writeFileSync(p, `${h('.a', 1)}\n${u}\n${h('.b', 2)}\n`);
    assert.deepEqual([...recordedUses(p).keys()], ['.a'], 'a header with nothing after it');
  });
  it('no file, no records', () => {
    assert.equal(recordedUses(path.join(dir, 'none')).size, 0);
    assert.equal(usesFileOf('cat.json'), 'cat.json.uses.jsonl');
  });
});

describe('a multi-index emit on three small indexes', () => {
  let dir; let ce; let ok;
  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-emit-resume-'));
    const w = (rel, text) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
    ce = (...a) => spawnSync(process.execPath, [path.join(ROOT, 'src', 'index.js'), ...a], { cwd: dir, encoding: 'utf8', timeout: 120000 });
    ok = (r) => { assert.equal(r.status, 0, (r.stderr || '').slice(0, 800)); return r; };
    // A library, and two programs that import from it.
    w('lib/package.json', JSON.stringify({ name: 'acme', version: '1.0.0', main: './a.js' }));
    w('lib/a.js', 'export function go() { return 1; }\nexport function stop() { return 2; }\n');
    w('app/main.js', "import { go } from 'acme';\nexport const run = () => go();\n");
    w('tool/t.js', "import { go, stop } from 'acme';\nexport const both = () => go() + stop();\n");
    for (const n of ['lib', 'app', 'tool']) ok(ce('--build-index', n, '--index-path', '.' + n));
    fs.writeFileSync(path.join(dir, 'all.lst'), '.app\n.tool\n.lib\n');      // the users first: their provider is only known at the end
    fs.writeFileSync(path.join(dir, 'two.lst'), '.app\n.tool\n');
  });
  after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* a file still held on Windows */ } });
  const emit = (list, file, ...more) => ok(ce('--multi-index', '@' + list, '--exports', '--emit-catalog', file, ...more)).stderr;
  const at = (f) => path.join(dir, f);

  it('credits both users, and leaves the uses file beside the catalog', () => {
    const err = emit('all.lst', 'whole.json');
    const cat = JSON.parse(fs.readFileSync(at('whole.json'), 'utf8'));
    const acme = Object.values(cat.libraries).find((l) => l.usedBy);
    assert.deepEqual(acme.usedBy, { go: { '.app': 1, '.tool': 1 }, stop: { '.tool': 1 } });
    assert.deepEqual([...recordedUses(at('whole.json.uses.jsonl')).keys()], ['.app', '.tool', '.lib']);
    assert.match(err, /the imports of 3 indexes are kept in whole\.json\.uses\.jsonl \(\d+ KB\), so that this command run again reads only indexes that are new or have changed\. Nothing else reads that file; deleted, the next run reads every index\./);
    assert.ok(!fs.existsSync(at('whole.json.writing')));
  });

  it('a run stopped after two indexes and started again ends with the same catalog, reading only the third', () => {
    emit('two.lst', 'part.json');                        // as much as a stopped run leaves: the catalog and two records
    const err = emit('all.lst', 'part.json');
    assert.match(err, /\(1\/3\) \.app: read \d{4}-\d\d-\d\d and unchanged since; not read again/);
    assert.match(err, /\(2\/3\) \.tool: read \d{4}-\d\d-\d\d and unchanged since; not read again/);
    assert.match(err, /\(3\/3\) \.lib\n/);
    assert.match(err, /2 of 3 indexes had been read before \(part\.json\.uses\.jsonl\) and were not read again; --catalog-replace starts from nothing\./);
    assert.equal(norm(at('part.json')), norm(at('whole.json')));
  });

  it('run again with nothing changed, it reads no index, credits nothing again and leaves the file alone', () => {
    const before = fs.readFileSync(at('part.json'), 'utf8');
    const err = emit('all.lst', 'part.json');
    assert.match(err, /3 of 3 indexes had been read before/);
    assert.doesNotMatch(err, /Loaded existing index/);
    assert.match(err, /nothing has changed since who uses what was last added from these 3 indexes; part\.json is left as it is\./);
    assert.doesNotMatch(err, /who-uses provenance/);
    assert.match(err, /\[emit-catalog\] 1 library/, 'the closing summary and notes are still given');
    assert.equal(fs.readFileSync(at('part.json'), 'utf8'), before);
  });

  it('a run stopped before who uses what was added is not taken for a finished one', () => {
    emit('all.lst', 'half.json');
    // What a run stopped after its last index leaves: every record, and a catalog that does not say it was credited.
    const cat = JSON.parse(fs.readFileSync(at('half.json'), 'utf8'));
    assert.match(cat.usesCredited, /^3:\d+$/);
    delete cat.usesCredited; for (const l of Object.values(cat.libraries)) delete l.usedBy;
    fs.writeFileSync(at('half.json'), JSON.stringify(cat));
    const err = emit('all.lst', 'half.json');
    assert.match(err, /3 of 3 indexes had been read before/);
    assert.match(err, /who-uses provenance on 1 library/);
    assert.equal(norm(at('half.json')), norm(at('whole.json')));
  });

  it('a single-index emit takes the statement out, so the next multi-index run credits again', () => {
    emit('all.lst', 'half.json');
    ok(ce('--index-path', '.lib', '--exports', '--emit-catalog', 'half.json'));
    assert.equal(JSON.parse(fs.readFileSync(at('half.json'), 'utf8')).usesCredited, undefined);
    assert.match(emit('all.lst', 'half.json'), /who-uses provenance on 1 library/);
    assert.match(emit('all.lst', 'half.json'), /nothing has changed since/);
  });

  it('an index that changed on disk is read again, and its old record no longer counts', () => {
    const lit = at(path.join('.app', 'literal_index.json'));
    const later = new Date(Date.now() + 60000); fs.utimesSync(lit, later, later);
    const err = emit('all.lst', 'part.json');
    assert.match(err, /\(1\/3\) \.app\n/);
    assert.match(err, /2 of 3 indexes had been read before/);
    assert.equal(norm(at('part.json')).replace(/"mtimeMs":\d+/g, ''), norm(at('whole.json')).replace(/"mtimeMs":\d+/g, ''));
    assert.equal(JSON.parse(fs.readFileSync(at('part.json'), 'utf8')).libraries[Object.keys(JSON.parse(fs.readFileSync(at('whole.json'), 'utf8')).libraries).find((k) => /acme/.test(k))].usedBy.go['.app'], 1, 'credited once, not twice');
  });

  it('other options read the index again: a record made without --all-headers does not stand for one with it', () => {
    const err = emit('all.lst', 'part.json', '--all-headers');
    assert.match(err, /\(3\/3\) \.lib\n/);
    assert.doesNotMatch(err, /had been read before/);
  });

  it('--catalog-replace starts the uses file from nothing too', () => {
    const err = emit('two.lst', 'part.json', '--catalog-replace');
    assert.doesNotMatch(err, /not read again/);
    assert.deepEqual([...recordedUses(at('part.json.uses.jsonl')).keys()], ['.app', '.tool']);
  });

  it('a uses file left with no catalog is not trusted', () => {
    fs.rmSync(at('part.json'));
    const err = emit('all.lst', 'part.json');
    assert.doesNotMatch(err, /not read again/);
    assert.deepEqual([...recordedUses(at('part.json.uses.jsonl')).keys()], ['.app', '.tool', '.lib']);
  });

  it('a catalog made again some other way does not take the old uses file as its own', () => {
    emit('all.lst', 'swap.json');
    // A single-index emit that starts the catalog from nothing starts the uses file from nothing too (since
    // 2026-12-31 it keeps its own index's imports there): the other two indexes' old records are gone.
    ok(ce('--index-path', '.lib', '--exports', '--emit-catalog', 'swap.json', '--catalog-replace'));
    const err = emit('all.lst', 'swap.json');
    assert.match(err, /1 of 3 indexes had been read before/);
    assert.match(err, /\(3\/3\) \.lib: read [^\n]* not read again/);
    assert.match(err, /\(1\/3\) \.app\n/);
    assert.equal(norm(at('swap.json')).replace(/"mtimeMs":\d+/g, ''), norm(at('whole.json')).replace(/"mtimeMs":\d+/g, ''));
    // And from then on it is: the records of the run just made count.
    assert.match(emit('all.lst', 'swap.json'), /3 of 3 indexes had been read before/);
  });

  it('a single-index emit into the catalog keeps the two together', () => {
    ok(ce('--index-path', '.lib', '--exports', '--emit-catalog', 'swap.json'));
    assert.match(emit('all.lst', 'swap.json'), /3 of 3 indexes had been read before/);
    assert.equal(norm(at('swap.json')).replace(/"mtimeMs":\d+/g, ''), norm(at('whole.json')).replace(/"mtimeMs":\d+/g, ''));
  });

  it('a record cut short is read again', () => {
    emit('all.lst', 'cut.json');
    const uf = at('cut.json.uses.jsonl');
    const text = fs.readFileSync(uf, 'utf8');
    fs.writeFileSync(uf, text.slice(0, text.length - 40));         // the last record, of .lib, loses its end
    const err = emit('all.lst', 'cut.json');
    assert.match(err, /\(3\/3\) \.lib\n/);
    assert.match(err, /2 of 3 indexes had been read before/);
    // whole.json was written before the test above changed .app's date on disk.
    assert.equal(norm(at('cut.json')).replace(/"mtimeMs":\d+/g, ''), norm(at('whole.json')).replace(/"mtimeMs":\d+/g, ''));
  });
});

describe('the emit lets each index go and holds no imports', () => {
  const src = read('src', 'commands', 'exports.js');
  const multi = src.slice(src.indexOf('export function doEmitCatalogMulti'), src.indexOf('export function doCatalogForget'));
  it('the index is read inside a function of its own', () => {
    assert.doesNotMatch(multi, /new CodeSearchIndex/);
    assert.match(multi, /readOneForEmit\(p, args, catalog, report\)/);
  });
  it('nothing per index is kept in a list for the last pass', () => {
    assert.doesNotMatch(multi, /perIndex/);
    assert.match(multi, /for \(const line of unchanged \? \[\] : linesOf\(usesFile\)\)/);
  });
});
