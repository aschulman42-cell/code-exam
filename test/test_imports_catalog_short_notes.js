// test_imports_catalog_short_notes.js — --imports <catalog> and --imports-from end with three general lines and the run's own lines apart; the per-language text is in the guide
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// imports-catalog-short-notes (2026-12-31). `--imports <catalog>` on one JavaScript index ended
// with a single line of 1,317 characters: a paragraph that is the same for every index, with two
// counts about that index inside it. Every language had such a paragraph. They are in
// docs/CODEEXAM_IMPORTS_EXPORTS_BOM.md now, and this test holds the page to the code's text.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { doImports } from '../src/commands/imports.js';
import { doEmitCatalog } from '../src/commands/exports.js';
import { printJoinNotes, holdBeforeTips, sayBeforeTips, MARKS_DOC_SECTION } from '../src/commands/exports-named.js';
import { NAMED } from '../src/core/exports-named.js';
import { JS_NOENTRY_NOTE, JS_MEMBER_RULES, jsMemberNote } from '../src/core/exports-js.js';
import { C_JOIN_NOTE } from '../src/core/exports-c.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const fakeIndex = (files, indexPath) => {
  const fileLines = new Map(Object.entries(files).map(([k, v]) => [k, v.split('\n')]));
  return { fileLines, files: fileLines, indexPath, functionIndex: {} };
};
const capture = (fn) => {
  const out = []; const log = console.log; const write = process.stderr.write;
  console.log = (...a) => out.push(a.join(' ')); process.stderr.write = () => true;
  try { fn(); } finally { console.log = log; process.stderr.write = write; }
  return out.join('\n');
};

describe('the closing notes, as a block', () => {
  it('three general lines, then what is about this run under its own heading', () => {
    const o = capture(() => printJoinNotes(['resolved', 'bound', 'noentry', 'bound'], ['2 names were left out.', null, 'Another fact.']));
    assert.deepEqual(o.split('\n'), [
      '  Marks: P package level, N entry not in the index. A row with no mark resolved.',
      '  What each mark means in each language, and why a name can stop at the package:',
      `  docs/CODEEXAM_IMPORTS_EXPORTS_BOM.md, "${MARKS_DOC_SECTION}".`,
      '',
      '  In this run:',
      '    2 names were left out.',
      '    Another fact.',
    ]);
  });

  it('no heading when nothing is particular to the run, and a plain sentence when no row is marked', () => {
    const o = capture(() => printJoinNotes(['resolved'], [null, '']));
    assert.equal(o.split('\n').length, 3);
    assert.match(o, /^  No row here carries a mark: every name shown resolved\./);
    assert.doesNotMatch(o, /In this run/);
  });

  it('a line held for the Tips is one of the run\'s lines, printed once', () => {
    holdBeforeTips('Reached with no import: 1 host.');
    const o = capture(() => { printJoinNotes(['bound'], ['First.']); sayBeforeTips(); });
    assert.match(o, /In this run:\n    First\.\n    Reached with no import: 1 host\.$/);
  });

  it('names every mark the reports use', () => {
    const o = capture(() => printJoinNotes(['restricted', 'private', 'notfound', 'ambiguous', 'bound', 'unexposed', 'noentry']));
    assert.match(o, /R restricted, ! private-or-internal, \? not found, M ambiguous, P package level, U not exposed, N entry not in the index\./);
  });
});

describe('--imports <catalog> on a JavaScript index', () => {
  const SUBS = ['a', 'b', 'c', 'd', 'e'];
  const lib = fakeIndex({ 'package.json': JSON.stringify({ name: 'acme', exports: Object.fromEntries(SUBS.map((s) => [`./${s}`, `./${s}.js`])) }), 'a.js': 'export function go() {}\n' }, '.js-lib');
  const app = fakeIndex({ 'main.js': SUBS.map((s) => `import { go as ${s} } from 'acme/${s}';\n`).join('') + "import * as all from 'acme/a';\nall.go();\n" }, '.js-app');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ce-notes-')), 'cat.json');
  capture(() => doEmitCatalog(lib, { _explicit: new Set(), emit_catalog: file }));
  const out = capture(() => doImports(app, { _explicit: new Set(), imports: file }));
  const lines = out.split('\n');
  const from = lines.findIndex((l) => /^  (Marks:|No row here carries a mark)/.test(l));

  it('ends with the short block, and the paragraph is gone', () => {
    assert.ok(from > 0, out);
    assert.match(lines[from + 2], /docs\/CODEEXAM_IMPORTS_EXPORTS_BOM\.md, "Reading the marks of --imports and --imports-from"\.$/);
    assert.doesNotMatch(out, /an import is taken to a package, then through/);
    assert.doesNotMatch(out, /The usual cause: the indexer leaves out dist/);
    assert.doesNotMatch(out, /A member is one site per file/);
  });

  it('no closing line is a paragraph: none passes 200 characters, Tips aside', () => {
    const long = lines.slice(from).filter((l) => !/^\s*Tip:/.test(l) && l.length > 200);
    assert.deepEqual(long, []);
  });

  it('the general lines are apart from the run\'s lines by a blank line and a heading', () => {
    const at = lines.indexOf('  In this run:');
    assert.ok(at > from, out);
    assert.equal(lines[at - 1], '');
    assert.ok(lines[at + 1].startsWith('    '), 'the run\'s lines are indented under the heading');
  });
});

describe('the member counts', () => {
  it('are the counts only; the rules about members are in the guide', () => {
    const n = jsMemberNote({ bindings: 2, wholeOnly: 2 });
    assert.equal(n, 'Members: of 2 name(s) bound to a whole module (import * as x, const x = require()), 2 only used whole (called, passed, constructed).');
  });
});

describe('the guide has what the reports no longer print', () => {
  const page = fs.readFileSync(path.join(ROOT, 'docs', 'CODEEXAM_IMPORTS_EXPORTS_BOM.md'), 'utf8');
  const flat = page.replace(/\s+/g, ' ');
  const has = (text) => flat.includes(text.replace(/\s+/g, ' '));

  it('under the heading the reports name', () => {
    assert.match(page, /^#### Reading the marks of `--imports` and `--imports-from`$/m);
    assert.equal(MARKS_DOC_SECTION, 'Reading the marks of --imports and --imports-from');
  });

  it('each language\'s text, word for word', () => {
    for (const d of NAMED) assert.ok(has(d.joinNote), `${d.title}: the page does not carry its join note as the code has it`);
    assert.ok(has(JS_NOENTRY_NOTE), 'JavaScript: entry not in the index');
    assert.ok(has(JS_MEMBER_RULES), 'JavaScript: members');
    assert.ok(has(C_JOIN_NOTE), 'C/C++');
    for (const lang of ['Python', 'Java/Kotlin', 'JavaScript/TypeScript', 'C/C++']) assert.ok(page.includes(`**${lang}**`), lang);
  });
});
