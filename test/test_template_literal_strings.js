// test_template_literal_strings.js — backtick strings that run over several lines, in the digest and the string table
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
// A prompt written as one backtick string over many lines used to be invisible: the digest's
// STRINGS IN BODY and the string table both read one line at a time. Found 2026-12-24 when a
// 111-line summarization prompt builder in a JavaScript bundle listed a single string, " + ".
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { CodeSearchIndex, multiLineTemplateLiterals } from '../src/core/CodeSearchIndex.js';

const vals = (src, opts) => multiLineTemplateLiterals(src.split('\n'), opts).map((t) => t.val);

describe('multiLineTemplateLiterals', () => {
  it('returns a backtick string that spans lines, with its opening line', () => {
    const out = multiLineTemplateLiterals(['const a = 1;', 'const p = `You are a helper.', 'Answer briefly.`;']);
    assert.equal(out.length, 1);
    assert.equal(out[0].val, 'You are a helper.\nAnswer briefly.');
    assert.equal(out[0].line, 1);
  });

  it('leaves a one-line backtick string to the per-line scan', () => {
    assert.deepEqual(vals('const p = `all on one line`;'), []);
  });

  it('keeps an interpolation as written, braces and nested quotes included', () => {
    assert.deepEqual(vals('x = `Total: ${f({ a: "}`" })}\nitems`;'), ['Total: ${f({ a: "}`" })}\nitems']);
  });

  it('is not opened by a backtick inside a quoted string or a comment', () => {
    assert.deepEqual(vals('const a = "`";\n// a ` here\n/* and ` here\n still comment */\nconst b = \'`\';'), []);
  });

  // Both of these put the scan out of step for hundreds of lines on a real bundle, reading the code
  // between two strings as a string, until checked against tree-sitter (1,562 strings, same lines).
  it('is not opened by a backtick inside a regular expression', () => {
    assert.deepEqual(vals('const re = /[`"\']+/g;\nconst n = a / b;\nconst p = `one\ntwo`;'), ['one\ntwo']);
    assert.deepEqual(vals('return /`/.test(x) ? `a\nb` : 1;'), ['a\nb']);
  });

  it('keeps its place through a regular expression inside an interpolation', () => {
    const src = 'c = [`\'${H.replace(/\'/g, "\'\\\\\'\'")}\'`, x].join(" ");\nlog(`one ${a}`);\nq = H.split(`\n`);';
    assert.deepEqual(vals(src), ['\n']);
  });

  it('treats a backtick string inside an interpolation as part of the outer one', () => {
    assert.deepEqual(vals('p = `a ${ok ? `yes\n` : "no"} b\nc`;'), ['a ${ok ? `yes\n` : "no"} b\nc']);
  });

  it('does not close on an escaped backtick', () => {
    assert.deepEqual(vals('p = `run \\`ls\\`\nthen stop`;'), ['run \\`ls\\`\nthen stop']);
  });

  it('gives up on a string that never closes, and still finds the next one', () => {
    const src = 'bad = `never closed\nline\nline\nline\nok = `first\nsecond`;';
    assert.deepEqual(vals(src, { maxLines: 2 }), ['first\nsecond']);
  });

  it('cuts a very long string to the same length on every call', () => {
    const [v] = vals('p = `' + 'x'.repeat(5000) + '\nend`;');
    assert.equal(v.length, 4003);
    assert.ok(v.endsWith('...'));
  });
});

describe('multi-line backtick strings in an index', () => {
  const SRC = path.join(os.tmpdir(), 'ce_tpl_strings_src');
  const IDX = path.join(os.tmpdir(), 'ce_tpl_strings_idx');
  let index;
  const PROMPT = 'You are summarizing a conversation.\n  Respond with text only.\n  Do not call tools.';

  before(async () => {
    fs.rmSync(SRC, { recursive: true, force: true });
    fs.rmSync(IDX, { recursive: true, force: true });
    fs.mkdirSync(SRC, { recursive: true });
    fs.writeFileSync(path.join(SRC, 'prompts.js'), [
      'function buildSummaryPrompt(extra) {',
      '  const head = `You are summarizing a conversation.',
      '  Respond with text only.',
      '  Do not call tools.`;',
      '  const done = "\\nSummary finished, restart the session.";',
      '  return head + " + " + extra + done;',
      '}',
      'function other() {',
      '  return "nothing to see in this one";',
      '}',
      '',
    ].join('\n'));
    // Not JavaScript: backticks here are markup and must not be read as strings.
    fs.writeFileSync(path.join(SRC, 'notes.py'), [
      'def notes():',
      '    # use `alpha',
      '    x = "between the two backticks"',
      '    # and beta` together',
      '    return x',
      '',
    ].join('\n'));
    index = new CodeSearchIndex({ indexPath: IDX });
    await index.buildIndex(SRC, { showProgress: false });
  });

  it('the string table holds the whole string, at its opening line', () => {
    const entry = index.ensureStringTable(8, false).find((e) => e.value === PROMPT);
    assert.ok(entry, 'multi-line prompt is in the string table');
    assert.equal(entry.count, 1);
    assert.equal(entry.locations[0].line, 2);
    assert.match(entry.locations[0].func || '', /buildSummaryPrompt/);
  });

  it('the function digest lists it, counted once in the index', () => {
    const d = index.buildDigest('buildSummaryPrompt');
    const s = d.strings.distinctive.find((x) => x.val === PROMPT);
    assert.ok(s, 'multi-line prompt is in STRINGS IN BODY');
    assert.equal(s.globalCount, 1);
  });

  it('the file digest lists it too', () => {
    const d = index.buildDigest('prompts.js');
    assert.equal(d.target_type, 'file');
    assert.ok(d.strings.distinctive.some((x) => x.val === PROMPT));
  });

  it('a string holding an escape still gets its count', () => {
    const d = index.buildDigest('buildSummaryPrompt');
    const s = d.strings.distinctive.find((x) => x.val.includes('Summary finished'));
    assert.ok(s);
    assert.equal(s.globalCount, 1);
  });

  it('backticks in a file that is not JavaScript or TypeScript open nothing', () => {
    const table = index.ensureStringTable(8, false);
    assert.ok(!table.some((e) => e.value.includes('alpha') || e.value.includes('beta')));
    assert.ok(table.some((e) => e.value === 'between the two backticks'));
  });
});
