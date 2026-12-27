// test_cli_errors.js — CLI bad input fails before index load: banner, error, run-help, exit 2
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * test_cli_errors.js - CLI bad-input handling.
 *
 * Run: node --test test/test_cli_errors.js
 *
 * Verifies that bad CLI input fails cleanly BEFORE the index load (so the real
 * error isn't masked by "No index found"): banner + error + run-help, exit 2.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CodeSearchIndex } from '../src/core/CodeSearchIndex.js';
import { chartScope } from '../src/commands/claim-chart.js';

const ENTRY = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'index.js');
// A cwd with no default .code_search_index — so a pre-fix run would hit the
// "No index found" exit instead of the arg error. This is what guards the fix.
const CLEAN_CWD = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-cli-err-'));

function runCE(...args) {
  return spawnSync(process.execPath, [ENTRY, ...args], { cwd: CLEAN_CWD, encoding: 'utf8' });
}

describe('cmdline error handling', () => {
  it('unknown flag → exit 2, banner + error + run-help, not "No index found"', () => {
    const r = runCE('--foobar');
    assert.equal(r.status, 2);
    assert.match(r.stderr, /Unknown option '--foobar'/);
    assert.match(r.stderr, /CodeExam/);                       // banner
    assert.match(r.stderr, /Run 'ce --help'/);                // run-help hint
    assert.doesNotMatch(r.stdout + r.stderr, /No index found/);
  });

  it('unexpected positional → exit 2, banner + error, not "No index found"', () => {
    const r = runCE('foobar');
    assert.equal(r.status, 2);
    assert.match(r.stderr, /Unexpected argument 'foobar'/);
    assert.match(r.stderr, /CodeExam/);
    assert.match(r.stderr, /Run 'ce --help'/);
    assert.doesNotMatch(r.stdout + r.stderr, /No index found/);
  });

  it('--version still works → exit 0, CodeExam <major.minor>', () => {
    const r = runCE('--version');
    assert.equal(r.status, 0);
    assert.match(r.stdout, /CodeExam \d+\.\d+/);
  });

  it('--help still works → exit 0, banner present', () => {
    const r = runCE('--help');
    assert.equal(r.status, 0);
    assert.match(r.stdout, /CodeExam --/);
    assert.match(r.stdout, /USAGE:/);
  });
});

// classes-takes-a-pattern (2026-11-29). `ce --classes adaptive` answered "Unexpected argument
// 'adaptive'." and nothing else: --classes took no value where --files and --functions take a
// pattern, and the refusal named neither the option nor --filter, which does narrow the list.
describe('a word after an option that takes no value', () => {
  it('names the option, and for a listing that honours --filter gives the command to use', () => {
    const r = runCE('--tools', 'adaptive');
    assert.equal(r.status, 2);
    assert.match(r.stderr, /Unexpected argument 'adaptive': --tools takes no value\./);
    assert.match(r.stderr, /To narrow its list: --tools --filter adaptive/);
    assert.match(r.stderr, /Run 'ce --help'/);
  });

  it('quotes a word that needs it in the command it gives', () => {
    const r = runCE('--tools', 'two words');
    assert.match(r.stderr, /To narrow its list: --tools --filter "two words"/);
  });

  it('--command-catalog honours --filter since 2026-12-26, so a word after it gets the command too', () => {
    const r = runCE('--command-catalog', 'extract');
    assert.equal(r.status, 2);
    assert.match(r.stderr, /To narrow its list: --command-catalog --filter extract/);
  });

  // filter-on-client-server-and-data-structs-record (2026-12-26). These five were recorded as printing the
  // same with --filter as without, from a run on an index that had no rows for four of them. Four always
  // honoured --filter; --client-server does since that date.
  for (const opt of ['--data-structs', '--client-server', '--models', '--kernels', '--datasets']) {
    it(opt + ' honours --filter, so a word after it gets the command', () => {
      const r = runCE(opt, 'foo');
      assert.equal(r.status, 2);
      assert.match(r.stderr, new RegExp("Unexpected argument 'foo': " + opt + ' takes no value\\.'));
      assert.match(r.stderr, new RegExp('To narrow its list: ' + opt + ' --filter foo'));
    });
  }

  it('for an option that is not a listing, names the option and offers nothing', () => {
    const r = runCE('--mermaid', 'foo');
    assert.equal(r.status, 2);
    assert.match(r.stderr, /Unexpected argument 'foo': --mermaid takes no value\./);
    assert.doesNotMatch(r.stderr, /--filter/);
  });

  it('a deprecated spelling is named as typed', () => {
    const r = runCE('--list-tools', 'foo');
    assert.match(r.stderr, /Unexpected argument 'foo': --list-tools takes no value\./);
    assert.match(r.stderr, /To narrow its list: --list-tools --filter foo/);
  });

  it('only the word straight after the option is blamed on it', () => {
    const r = runCE('--tools', '--verbose', 'foo');
    assert.match(r.stderr, /Unexpected argument 'foo': --verbose takes no value\./);
    assert.doesNotMatch(r.stderr, /--tools takes no value/);
    const two = runCE('--tools', 'foo', 'bar');
    assert.match(two.stderr, /Unexpected argument 'foo': --tools takes no value\./);
    assert.match(two.stderr, /Unexpected argument 'bar'\.\n/);
  });

  it('a stray word with no option before it reads as it did', () => {
    const r = runCE('foobar');
    assert.match(r.stderr, /Unexpected argument 'foobar'\.\n/);
    assert.doesNotMatch(r.stderr, /takes no value/);
  });
});

describe('--classes [pattern]', () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-classes-'));
  const indexPath = path.join(work, '.classes_ndx');
  const ce = (...args) => spawnSync(process.execPath, [ENTRY, '--index-path', indexPath, ...args], { cwd: CLEAN_CWD, encoding: 'utf8' });
  const rows = (out) => out.split(/\r?\n/).filter((l) => /^\s+\d+\s+\d+\s+\S/.test(l)).map((l) => l.trim().split(/\s+/)[2]).sort();
  before(async () => {
    const cls = (name, m) => `export class ${name} {\n  ${m}One(a) {\n    const r = a + 1;\n    return r * 2;\n  }\n  ${m}Two(a) {\n    const r = a + 2;\n    return r * 3;\n  }\n}\n`;
    const tree = path.join(work, 'tree');
    fs.mkdirSync(tree, { recursive: true });
    fs.writeFileSync(path.join(tree, 'a.js'), cls('IndexManager', 'load') + cls('SessionManager', 'open'));
    fs.writeFileSync(path.join(tree, 'b.js'), cls('AdaptiveSelector', 'pick'));
    const idx = new CodeSearchIndex({ indexPath });
    await idx.buildIndex(tree, { showProgress: false });
  });
  after(() => { try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* a handle may linger on Windows */ } });

  it('alone lists every class, as before', () => {
    const r = ce('--classes');
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(rows(r.stdout), ['AdaptiveSelector', 'IndexManager', 'SessionManager']);
  });

  it('with a word lists the classes whose name matches (the reported case), and is not case sensitive', () => {
    const r = ce('--classes', 'adaptive');
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(rows(r.stdout), ['AdaptiveSelector']);
    assert.deepEqual(rows(ce('--classes', 'Manager').stdout), ['IndexManager', 'SessionManager']);
  });

  it('the word and --filter give the same rows', () => {
    assert.deepEqual(rows(ce('--classes', 'Manager').stdout), rows(ce('--classes', '--filter', 'Manager').stdout));
    assert.deepEqual(rows(ce('--classes=Manager').stdout), ['IndexManager', 'SessionManager']);
  });

  it('given both, a class has to match both', () => {
    assert.deepEqual(rows(ce('--classes', 'Manager', '--filter', 'Index').stdout), ['IndexManager']);
  });

  it('a word that matches nothing says so, with how many classes there are', () => {
    const r = ce('--classes', 'zzqq');
    assert.equal(r.status, 0);
    assert.match(r.stdout, /No classes match filter "zzqq" \(3 exist/);
  });

  it('a word and a --filter that no class matches together says a class has to match both', () => {
    const r = ce('--classes', 'Adaptive', '--filter', 'Manager');
    assert.match(r.stdout, /No classes match both "Adaptive" and --filter "Manager" \(3 exist; a class has to match both\)\./);
  });

  it('a number that matches no class name is told it is a pattern and not a count', () => {
    const r = ce('--classes', '20');
    assert.match(r.stdout, /No classes match filter "20"/);
    assert.match(r.stdout, /A word after --classes is a name pattern, not a count; the class list is always printed whole\./);
    assert.doesNotMatch(ce('--classes', 'zzqq').stdout, /not a count/);
  });

  // The tip above must stay true: nothing limits the class list today.
  it('--max-results does not limit the class list (what the tip above says)', () => {
    assert.equal(rows(ce('--classes', '--max-results', '1').stdout).length, 3);
  });

  // Andrew, 2026-11-29: "--classes adaptive -v does not list the methods". -v never had: it
  // only switched the table to declaration / implementation files, and only when a listed
  // class had methods in another file.
  it('-v with a pattern lists each class\'s methods under it, with their lines', () => {
    const r = ce('--classes', 'Manager', '-v');
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(rows(r.stdout), ['IndexManager', 'SessionManager']);
    for (const m of ['IndexManager::loadOne', 'IndexManager::loadTwo', 'SessionManager::openOne', 'SessionManager::openTwo']) assert.match(r.stdout, new RegExp(`^\\s+L\\s*\\d+-\\d+\\s+\\d+ lines\\s+${m}$`, 'm'), m);
    assert.doesNotMatch(r.stdout, /AdaptiveSelector::/);
    // each method sits under its own class's row
    let under = null; const owner = {};
    for (const l of r.stdout.split(/\r?\n/)) {
      const row = /^\s+\d+\s+\d+\s+(\S+)/.exec(l);
      if (row) { under = row[1]; continue; }
      const m = /^\s+L\s*\d+-\d+\s+\d+ lines\s+(\S+::\S+)/.exec(l);
      if (m) owner[m[1]] = under;
    }
    assert.deepEqual(owner, { 'IndexManager::loadOne': 'IndexManager', 'IndexManager::loadTwo': 'IndexManager', 'SessionManager::openOne': 'SessionManager', 'SessionManager::openTwo': 'SessionManager' });
  });

  it('-v with --filter does the same as -v with a pattern', () => {
    assert.equal(ce('--classes', '--filter', 'Manager', '-v').stdout, ce('--classes', 'Manager', '-v').stdout);
  });

  it('without -v no methods are listed, and a narrowed list says how to see them', () => {
    const r = ce('--classes', 'Manager');
    assert.doesNotMatch(r.stdout, /IndexManager::loadOne/);
    assert.match(r.stdout, /Tip: add -v to list each class's methods/);
  });

  it('-v on the whole list does not list methods, and says how to', () => {
    const r = ce('--classes', '-v');
    assert.doesNotMatch(r.stdout, /IndexManager::loadOne/);
    assert.match(r.stdout, /Tip: for a class's methods, name it: --classes <pattern> -v/);
  });

  it('the deprecated spelling takes the word too', () => {
    assert.deepEqual(rows(ce('--list-classes', 'adaptive').stdout), ['AdaptiveSelector']);
  });

  // Rides here because this group has an index: the provenance header's AI line named
  // --claude-model on a Gemini run (found 2026-12-26 while writing docs/cli.md from the code).
  it('--provenance names the Gemini model on a Gemini run, not the Claude one', () => {
    const out = ce('--provenance', '--llm', 'gemini', '--gemini-model', 'gem-X', '--claude-model', 'claude-Y', '--classes').stdout;
    assert.match(out, /^AI: gemini — gem-X/m);
    assert.doesNotMatch(out, /^AI: .*claude-Y/m);
  });

  it('an option after --classes is not taken as its word', () => {
    const r = ce('--classes', '--verbose');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(rows(r.stdout).length, 3);
  });
});

// Found while writing docs/cli.md's entries from the code (2026-12-26): each of these was
// accepted without a word and then meant something else, or nothing. All are refused before
// an index is loaded, so they run here with no index at all.
describe('values and combinations that used to be accepted in silence', () => {
  const refused = (r, re) => { assert.equal(r.status, 2, r.stdout + r.stderr); assert.match(r.stderr, re); assert.doesNotMatch(r.stdout + r.stderr, /No index found/); };

  it('--group-by with a value that is neither multi nor concept is refused (it was read as multi)', () => {
    refused(runCE('--candidates', '-', '--group-by', 'zzz'), /--group-by takes multi \(the default\) or concept; got "zzz"/);
  });
  it('--loop-k 0 and --sponge-t 0 are refused (they were read as the defaults)', () => {
    refused(runCE('--claims-loop', 'x.md', '--loop-k', '0'), /--loop-k takes a whole number of 1 or more \(default 3\); got "0"/);
    refused(runCE('--claims-loop', 'x.md', '--sponge-t', '0'), /--sponge-t takes a whole number of 1 or more \(default 2\); got "0"/);
    refused(runCE('--claims-loop', 'x.md', '--loop-k', 'two'), /--loop-k takes a whole number/);
  });
  it('--ask-ai with a mistyped --grounding is refused, as --overview-by-ai already did (it ran as grounded)', () => {
    refused(runCE('--ask-ai', 'what is this', '--grounding', 'groundd'), /--grounding takes grounded \(the default\), augmented or attributed; got "groundd"/);
  });
  it('--emit-catalog without --exports is refused and writes nothing (it ran no command)', () => {
    const out = path.join(CLEAN_CWD, 'cat.json');
    refused(runCE('--emit-catalog', out), /--emit-catalog <file> goes with --exports/);
    assert.equal(fs.existsSync(out), false);
  });
  it('several at once are all named', () => {
    const r = runCE('--candidates', '-', '--group-by', 'zzz', '--loop-k', '0');
    refused(r, /--group-by takes/); assert.match(r.stderr, /--loop-k takes/);
  });
  it('--split-bundle with no --build-index says it has no effect (it was ignored without a word)', () => {
    const r = runCE('--split-bundle', '--version');
    const r2 = runCE('--split-bundle', '--index-path', path.join(CLEAN_CWD, 'no-such-index'), '--stats');
    assert.match(r.stderr + r2.stderr, /--split-bundle applies only while an index is being built/);
  });
  it('--claim-family on an input with one numbered claim says there are no dependents to chart', () => {
    const one = chartScope('1. A method comprising: receiving a request; and sending a reply.', { family: true });
    assert.match(one.note, /--claim-family: the input holds no second numbered claim/);
    assert.equal(chartScope('1. A method comprising: receiving a request.', { family: false }).note, null);
    const two = chartScope('1. A method comprising: receiving a request.\n2. The method of claim 1, wherein the request is signed.', { family: true });
    assert.doesNotMatch(String(two.note || ''), /no second numbered claim/);
  });
});

// The AI/ML listings group their rows by default and apply --max-results to the
// -v rows only. Their headers said "showing N rows" either way, over a table that
// showed all of them; and --training's summary counted loops and harnesses while
// listing tracking calls too (cli-findings-left-open, 2026-12-26).
describe('an AI/ML listing header says only what the listing does', () => {
  let dir; let idx;
  const run = (...a) => { const r = runCE('--index-path', idx, ...a); assert.equal(r.status, 0, r.stderr.slice(0, 300)); return r.stdout; };
  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-aiml-hdr-'));
    fs.mkdirSync(path.join(dir, 'src'));
    fs.writeFileSync(path.join(dir, 'src', 'train.py'), [
      'import torch', 'import mlflow', 'from transformers import AutoModel', '', '',
      'def train(model, opt, data):', '    for x in data:', '        loss = model(x)', '        loss.backward()', '        opt.step()',
      '    mlflow.log_metric("loss", 1.0)', '    mlflow.log_param("lr", 0.1)', '', '',
      'def infer(model):', '    model.eval()', '    with torch.no_grad():', '        out = model.generate(max_new_tokens=5)',
      '    torch.save(model, "m.pt")', '    other = AutoModel.from_pretrained("bert-base-uncased")', '    return out, other', '',
    ].join('\n'));
    idx = path.join(dir, '.idx');
    const b = runCE('--build-index', path.join(dir, 'src'), '--index-path', idx);
    assert.equal(b.status, 0, b.stderr.slice(0, 300));
  });
  after(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  const dataRows = (out) => out.split(/\r?\n/).filter((l) => /^~?(HF|PyTorch|MLflow|HF\/PyTorch)\s/.test(l)).length;

  for (const [opt, rows] of [['--inference', 3], ['--artifacts', 2], ['--training', 3]]) {
    it(`${opt} --max-results 1 without -v: every grouped row is listed, and the header does not say "showing"`, () => {
      const all = run(opt);
      const capped = run(opt, '--max-results', '1');
      assert.equal(dataRows(all), rows, all);
      assert.equal(dataRows(capped), rows, 'the limit is not applied to the grouped table');
      assert.doesNotMatch(capped, /showing \d/);
    });
    it(`${opt} -v --max-results 1: the limit is applied, and the header says so`, () => {
      assert.match(run(opt, '-v', '--max-results', '1'), /; showing 1( rows)?:/);
    });
  }

  it('--training counts the experiment-tracking calls it lists', () => {
    const out = run('--training');
    assert.match(out, /2 training-loop sites, 0 harness defs, 2 experiment-tracking calls \(/);
    assert.match(out, /^MLflow\s+tracking\s/m);
  });
});
