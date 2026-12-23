// test_gui_mechanisms_route.js — /api/list-mechanisms answers the not-built line before the build and the records, with members a click can open, after it; the Build and Describe buttons' routes run their jobs
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// mechanisms-index-prebuild-cli-gui, Part C: the GUI has no automated
// coverage (#262), so the Mechanisms accordion is tested at its route, on
// the test_gui_imports_route.js pattern -- a tiny index, the real server on
// a free loopback port, GETs before and after the CLI build. The pane renders
// `message` as the whole list when `built` is false, and a member's
// filepath / start / end are what its click hands the source viewer.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CodeSearchIndex } from '../src/core/CodeSearchIndex.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-mechanisms-route-'));
const src = path.join(work, 'src');
const indexPath = path.join(work, '.mech_route_ndx');
// The CLI, without blocking this process: a blocking run of several seconds (the full suite's
// load) outlasts the server's keep-alive, and the next fetch on the idle connection is reset.
const runCli = (args) => new Promise((resolve) => {
  const p = spawn(process.execPath, ['src/index.js', '--index-path', indexPath, ...args], { cwd: ROOT });
  let stdout = '', stderr = '';
  p.stdout.on('data', (d) => { stdout += d; }); p.stderr.on('data', (d) => { stderr += d; });
  p.on('close', (status) => resolve({ status, stdout, stderr }));
});
const q = (extra = '') => `http://127.0.0.1:${port}/api/list-mechanisms?index=${encodeURIComponent(path.basename(indexPath))}${extra}`;
let server = null;
let port = 0;
let log = '';

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  s.on('error', reject);
});

describe('/api/list-mechanisms', () => {
  before(async () => {
    fs.mkdirSync(path.join(src, 'pkg'), { recursive: true });
    fs.writeFileSync(path.join(src, 'pkg', 'ledger.py'), [
      '"""ledger.py -- keeps a running balance per account and settles the day\'s entries into one statement per account."""',
      '',
      'class Ledger:',
      '    """Holds the entries of one day."""',
      '',
      '    def __init__(self):',
      '        self.entries = []',
      '        self.closed = False',
      '        self.total = 0',
      '',
      '    def post_entry(self, amount):',
      '        self.entries.append(amount)',
      '        self.total += amount',
      '        return self.total',
      '',
      '    def settle(self):',
      '        self.closed = True',
      '        s = sum(self.entries)',
      '        return s',
      '',
      '',
      'def statement(ledger):',
      '    """One line per entry and the total."""',
      '    lines = [str(e) for e in ledger.entries]',
      '    lines.append(str(ledger.total))',
      '    return lines',
      '',
    ].join('\n'));
    fs.writeFileSync(path.join(src, 'util.js'), [
      '// util.js — small helpers the ledger scripts share: padding and rounding.',
      'export function pad(s, n) {',
      '  const t = String(s);',
      '  const k = Math.max(0, n - t.length);',
      '  return t + " ".repeat(k);',
      '}',
      'export function round2(x) {',
      '  const y = Math.round(x * 100);',
      '  const z = y / 100;',
      '  return z;',
      '}',
      '',
    ].join('\n'));
    // mechanisms-toc-one-row-per-mechanism: a one-class file, so the cover
    // holds `[class] Vault` and `[file] vault.py` with the same members and
    // the route lists them as one entry.
    fs.writeFileSync(path.join(src, 'pkg', 'vault.py'), [
      '"""vault.py -- keeps secrets under a key and hands them back on demand."""',
      '',
      'class Vault:',
      '    """Holds the secrets of one owner."""',
      '',
      '    def __init__(self):',
      '        self.items = {}',
      '        self.sealed = False',
      '',
      '    def put(self, key, value):',
      '        self.items[key] = value',
      '        n = len(self.items)',
      '        return n',
      '',
      '    def take_out(self, key):',
      '        v = self.items.get(key)',
      '        w = v if not self.sealed else None',
      '        return w',
      '',
      '    def lock_up(self):',
      '        self.sealed = True',
      '        n = len(self.items)',
      '        return n',
      '',
    ].join('\n'));
    const idx = new CodeSearchIndex({ indexPath });
    await idx.buildIndex(src, { showProgress: false });
    port = await freePort();
    // CE_MECHANISMS_DESCRIBE_STUB: the Describe route runs a stub drafter, so
    // the start / poll / re-fetch cycle is exercised without a model.
    server = spawn(process.execPath, ['src/server.js', '--port', String(port), '--index-path', indexPath], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CE_MECHANISMS_DESCRIBE_STUB: '1' } });
    server.stdout.on('data', (d) => { log += d; });
    server.stderr.on('data', (d) => { log += d; });
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      try { const r = await fetch(`http://127.0.0.1:${port}/api/indexes`); if (r.ok) return; } catch { /* not up yet */ }
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(`server did not answer on ${port}:\n${log.slice(0, 2000)}`);
  });

  after(() => {
    if (server) server.kill();
    try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* a handle may linger on Windows */ }
  });

  it('before the build: built is false and the message is the one not-built line with the command to run', async () => {
    const r = await fetch(q());
    assert.equal(r.status, 200, `status ${r.status}\n${log.slice(0, 1000)}`);
    const body = await r.json();
    assert.equal(body.built, false);
    assert.equal(body.total, 0);
    assert.deepEqual(body.records, []);
    assert.match(body.message, /^not built: run .*--index-path .* --build-mechanisms \(about \d+ minutes? on an index this size\)$/, body.message);
    // part B of gui-mechanisms-and-function-texts-say-what-they-are: what the build does not do
    assert.match(body.next_step, /^That groups the functions; .*needs a model: ce --index-path .* --describe --llm claude \(or --llm gemini, or --model <file> for a local model; in the GUI, the Describe button\)\. Without it /, body.next_step);
    assert.equal(body.toc, undefined);
  });

  // gui-mechanisms-describe-button, Andrew's feedback: the Build button's
  // routes. The worker-thread build on the tiny index is the real build (the
  // grouper and the harvester), so the records it leaves are the ones the
  // next test's CLI rebuild reproduces. Not tested: the 409s while a build or
  // a describe run is in progress (racy on an index this small).
  it('Build: the not-built answer carries the estimate, the build starts in a worker, is polled to done, and the list then has the records', async () => {
    const before = await (await fetch(q())).json();
    assert.equal(before.built, false);
    assert.ok(before.functions >= 3 && before.minutes >= 1, JSON.stringify({ functions: before.functions, minutes: before.minutes }));
    const url = `http://127.0.0.1:${port}/api/build-mechanisms`;
    assert.equal((await fetch(url)).status, 405, 'GET is refused');
    const start = await (await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ index: path.basename(indexPath) }) })).json();
    assert.ok(start.jobId >= 1, JSON.stringify(start));
    assert.deepEqual([start.functions, start.minutes], [before.functions, before.minutes]);
    let s = null;
    for (let i = 0; i < 600; i++) {
      s = await (await fetch(`${url}-status?jobId=${start.jobId}`)).json();
      if (s.status !== 'running') break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(s.status, 'done', JSON.stringify(s) + '\n' + log.slice(-1500));
    assert.match(s.outcome, /^Built \d+ record\(s\) covering (\d+) of \1 functions \(100%\), \d+ of \d+ files in [\d.]+ s(; \d+ records? with no purpose text)?\.$/, s.outcome);
    assert.ok(s.done >= 3 && s.done === s.total, JSON.stringify(s));
    assert.equal((await fetch(`${url}-status?jobId=${start.jobId}`)).status, 404, 'a delivered job is forgotten');
    assert.ok(fs.existsSync(path.join(indexPath, 'mechanisms.json')), 'the worker wrote the file beside the index');
    const body = await (await fetch(q())).json();
    assert.equal(body.built, true, JSON.stringify(body).slice(0, 300));
    assert.ok(body.total >= 3 && body.total === body.total_all && body.records.some((r) => r.label === '[class] Ledger'), body.records.map((r) => r.label).join(' | '));
    assert.equal(body.described, null);
    // part D: toc=1 adds the text --toc prints for the same rows; without it the answer is as before
    assert.equal(body.toc, undefined);
    const t = await (await fetch(`${q()}&toc=1`)).json();
    const lines = t.toc.split('\n');
    assert.match(lines[0], new RegExp(`^${t.total} mechanisms.*: a cover of (\\d+) of \\1 functions \\(100%\\)`), lines[0]);
    assert.equal(lines.filter((l) => /^\s*\d+\. +m\d+ /.test(l)).length, t.total, t.toc);
    assert.ok(lines.some((l) => l.includes('[class] Ledger')), t.toc);
    assert.doesNotMatch(t.toc, /--describe/, 'the Describe button says it in the pane');
    const cli = (await runCli(['--toc'])).stdout.split(/\r?\n/);
    for (const l of lines.filter((x) => /^\s*\d+\. +m\d+ /.test(x))) assert.ok(cli.includes(l), `the CLI prints this row too: ${l}`);
  });

  it('after the CLI build: the records, each with counts, text, tags and members a click can open; the filter and the cap work', async () => {
    const b = await runCli(['--build-mechanisms']);
    assert.equal(b.status, 0, (b.stdout || '') + (b.stderr || ''));
    const body = await (await fetch(q())).json();
    assert.equal(body.built, true, JSON.stringify(body).slice(0, 300));
    assert.ok(body.generated && body.coverage && body.coverage.inGroups === body.coverage.functions, JSON.stringify(body.coverage));
    assert.equal(body.total, body.total_all);
    assert.ok(body.total >= 3, `records: ${body.records.map((r) => r.label).join(' | ')}`);
    const ledger = body.records.find((r) => r.label === '[class] Ledger');
    assert.ok(ledger, body.records.map((r) => r.label).join(' | '));
    assert.equal(ledger.kind, 'class');
    assert.equal(ledger.files, 1);
    assert.match(ledger.purpose, /^Holds the entries of one day\./);
    assert.equal(ledger.description, null);
    assert.equal(ledger.names_subject, null, 'no sentence, no verdict on its subject');
    assert.equal(ledger.lead, null, 'no sentence, nothing to lead with');
    assert.deepEqual(ledger.tags, []);
    assert.equal(ledger.members_total, ledger.members.length);
    const add = ledger.members.find((m) => m.name === 'Ledger::post_entry');
    assert.ok(add, ledger.members.map((m) => m.name).join(', '));
    assert.ok(/ledger\.py$/.test(add.filepath) && add.start >= 1 && add.end >= add.start && add.lines === add.end - add.start + 1, JSON.stringify(add));
    assert.equal(add.display_name, 'Ledger::post_entry');
    const file = body.records.find((r) => r.label === '[file] ledger.py');
    assert.match(file.purpose, /^ledger\.py -- keeps a running balance per account/);
    assert.ok(file.members.some((m) => m.name === 'Ledger::post_entry'), 'overlap: the method is in its file record too');
    const util = body.records.find((r) => r.label === '[file] util.js');
    assert.match(util.purpose, /^util\.js — small helpers/);
    // mechanisms-filter-names-its-match: a filter that matched what the
    // collapsed row does not show is explained on the record; a label match
    // adds nothing, and no filter means no note.
    assert.equal(ledger.match_note, '', 'no filter, no note');
    const inPkg = await (await fetch(q('&filter=pkg/'))).json();
    assert.ok(inPkg.records.length >= 1 && inPkg.records.every((r) => /^in pkg\/\w+\.py$/.test(r.match_note)), JSON.stringify(inPkg.records.map((r) => [r.label, r.match_note])));
    const byLabel = await (await fetch(q('&filter=Ledger'))).json();
    assert.ok(byLabel.records.length >= 1 && byLabel.records.every((r) => r.match_note === ''), JSON.stringify(byLabel.records.map((r) => [r.label, r.match_note])));

    const filtered = await (await fetch(q('&filter=statement'))).json();
    assert.ok(filtered.total >= 1 && filtered.total < body.total_all, JSON.stringify({ total: filtered.total, all: filtered.total_all }));
    assert.equal(filtered.total_all, body.total_all);
    assert.ok(filtered.records.every((r) => r.label.includes('ledger') || r.members.some((m) => m.name === 'statement')), filtered.records.map((r) => r.label).join(' | '));
    const none = await (await fetch(q('&filter=zzz-nothing'))).json();
    assert.equal(none.built, true); assert.equal(none.total, 0); assert.deepEqual(none.records, []);
    const capped = await (await fetch(q('&max=1'))).json();
    assert.equal(capped.records.length, 1); assert.equal(capped.total, body.total);
  });

  // gui-mechanisms-describe-button: the pane's Describe button, at its routes.
  // mechanisms-toc-one-row-per-mechanism: the pane lists entries; a ×N row
  // carries its aliases and record_count for the upper middle pane.
  it('a one-class file is one row: the class entry carries the file record as an alias, the counts say so, and the filter reads the alias', async () => {
    const body = await (await fetch(q())).json();
    const vault = body.records.find((r) => r.label === '[class] Vault');
    assert.ok(vault, body.records.map((r) => r.label).join(' | '));
    assert.deepEqual(vault.aliases.map((a) => a.label), ['[file] vault.py']);
    assert.equal(vault.record_count, 2);
    assert.equal(vault.purpose, 'Holds the secrets of one owner.');
    assert.ok(!body.records.some((r) => r.label === '[file] vault.py'), 'the file record is not its own row');
    assert.equal(body.total_all, body.records_all - 1);
    assert.equal(body.total, body.total_all);
    assert.ok(body.records.every((r) => r.aliases.length === r.record_count - 1));
    const f = await (await fetch(q('&filter=vault.py'))).json();
    assert.deepEqual(f.records.map((r) => r.label), ['[class] Vault']);
    assert.deepEqual([f.total, f.total_all, f.records_all], [1, body.total_all, body.records_all]);
  });

  it('Describe: a dry run projects the listed records, the run starts, is polled to done, writes the file, and the next dry run has nothing left until redo', async () => {
    const post = (b) => fetch(`http://127.0.0.1:${port}/api/describe-mechanisms`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ index: path.basename(indexPath), ...b }) });
    const none = await (await post({ filter: 'zzz-nothing', dryRun: true })).json();
    assert.equal(none.ok, false); assert.equal(none.todo, 0); assert.match(none.reason, /^No mechanisms match filter "zzz-nothing"/);
    const dry = await (await post({ filter: 'Ledger', dryRun: true })).json();
    assert.equal(dry.dryRun, true, JSON.stringify(dry));
    assert.equal(dry.engine, 'stub');
    assert.ok(dry.todo >= 1, JSON.stringify(dry));
    assert.deepEqual([dry.skipped, dry.cloud, dry.usd, dry.overGuard, dry.reason], [0, false, 0, false, null]);
    const start = await (await post({ filter: 'Ledger' })).json();
    assert.ok(start.jobId >= 1 && start.total === dry.todo, JSON.stringify(start));
    let s = null;
    for (let i = 0; i < 200; i++) {
      s = await (await fetch(`http://127.0.0.1:${port}/api/describe-mechanisms-status?jobId=${start.jobId}`)).json();
      if (s.status !== 'running') break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(s.status, 'done', JSON.stringify(s) + '\n' + log.slice(-1500));
    assert.equal(s.done, dry.todo); assert.equal(s.failed, 0);
    assert.match(s.outcome, new RegExp(`^Described ${dry.todo} of ${dry.todo} mechanism\\(s\\) matching 'Ledger' via stub; ${dry.todo} of \\d+ records now carry a description\\.$`), s.outcome);
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/describe-mechanisms-status?jobId=${start.jobId}`)).status, 404, 'a delivered job is forgotten');
    const body = await (await fetch(q('&filter=Ledger'))).json();
    assert.ok(body.records.length >= 1 && body.records.every((r) => /does its part\.$/.test(r.description || '')), body.records.map((r) => `${r.label}: ${r.description}`).join(' | '));
    assert.equal(body.described.records, dry.todo, JSON.stringify(body.described));
    const again = await (await post({ filter: 'Ledger', dryRun: true })).json();
    assert.equal(again.todo, 0); assert.equal(again.skipped, dry.todo);
    const startNone = await (await post({ filter: 'Ledger' })).json();
    assert.equal(startNone.ok, false); assert.match(startNone.reason, /already carry a description \(Redescribe rewrites them\)\.$/);
    const redo = await (await post({ filter: 'Ledger', redo: true, dryRun: true })).json();
    assert.equal(redo.todo, dry.todo);
    // A folded pair is one call and both records take the sentence.
    const vd = await (await post({ filter: 'Vault', dryRun: true })).json();
    assert.deepEqual([vd.wanted, vd.todo, vd.records, vd.unify], [1, 1, 2, 0], JSON.stringify(vd));
    const vs = await (await post({ filter: 'Vault' })).json();
    let v = null;
    for (let i = 0; i < 200; i++) {
      v = await (await fetch(`http://127.0.0.1:${port}/api/describe-mechanisms-status?jobId=${vs.jobId}`)).json();
      if (v.status !== 'running') break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(v.status, 'done', JSON.stringify(v));
    assert.match(v.outcome, new RegExp(`^Described 1 of 1 mechanism\\(s\\) matching 'Vault' via stub; ${dry.todo + 2} of \\d+ records now carry a description\\.$`), v.outcome);
    const vb = await (await fetch(q('&filter=Vault'))).json();
    assert.equal(vb.records.length, 1); assert.match(vb.records[0].description, /does its part\.$/);
    assert.equal(vb.described.records, dry.todo + 2, 'the alias record carries the sentence too');
    assert.equal(vb.records[0].names_subject, true, 'the stub opens with the label, so its sentence names its subject');
    // mechanisms-descriptions-name-the-subject: the route judges each sentence
    // with core's rule, so the pane carries no copy of it. A sentence that
    // opens with "These" is written into the file by hand; the loader's
    // cache is keyed on mtime and size, and both change.
    const mp = path.join(indexPath, 'mechanisms.json');
    const file = JSON.parse(fs.readFileSync(mp, 'utf8'));
    for (const rec of file.records) if (rec.label === '[class] Vault') rec.description = 'These methods keep the secrets of one owner.';
    await new Promise((r) => setTimeout(r, 20));
    fs.writeFileSync(mp, JSON.stringify(file));
    const va = await (await fetch(q('&filter=Vault'))).json();
    assert.equal(va.records.length, 1);
    assert.match(va.records[0].description, /^These methods keep/, 'the described class record names the folded row');
    assert.equal(va.records[0].names_subject, false, 'a sentence opening with These does not name its subject');
    const bad = await fetch(`http://127.0.0.1:${port}/api/describe-mechanisms`);
    assert.equal(bad.status, 405, 'GET is refused');
  });
});
