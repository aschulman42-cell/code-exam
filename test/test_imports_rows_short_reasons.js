// test_imports_rows_short_reasons.js — a row of --imports or --imports-from carries its reason in a few words; the sentence is in the guide and the advice is said once
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// imports-rows-short-reasons (2026-12-31). On one JavaScript index 12 of 17 rows of
// `--imports <catalog>` repeated one of two sentences, each ending "(--imports-from reads the
// file)". The reason on a row is a few words now; what it means in full is JS_REASON_FULL, which
// the guide carries word for word.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeJsVerdict, JS_REASON_FULL, jsCatalogBlindNote } from '../src/core/exports-js.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const row = (reason, more = {}) => describeJsVerdict({ verdict: 'bound', reason, subpath: '.', spec: 'acme', package: 'acme', pattern: './lib/*', ...more });

describe('the reason on a row', () => {
  it('is a few words for each of the nine that were sentences', () => {
    assert.equal(row('pattern'), '(pattern ./lib/*: no names in a catalog)');
    assert.equal(row('path'), '(file path; the package has no exports map)');
    assert.equal(row('whole-partly'), '(bound whole, also used whole; members listed by name)');
    assert.equal(row('whole-only'), '(bound whole, only used whole)');
    assert.equal(row('whole-unused'), '(bound whole, never used)');
    assert.equal(row('whole-shadowed'), '(bound whole, name declared again; members not followed)');
    assert.equal(row('member'), '(not an export of acme; may be a property of one)');
    assert.equal(row('maybe-type'), '(not an exported value; may be a type)');
    assert.equal(row('incomplete'), '(not judged: the entry re-exports what is not in the index)');
  });

  it('none says where else to look: that is said once, under the rows', () => {
    for (const reason of Object.keys(JS_REASON_FULL)) assert.doesNotMatch(row(reason), /--imports-from/, reason);
  });

  it('none passes 64 characters with an ordinary package name', () => {
    for (const reason of ['namespace', 'module', 'star', 'opaque', 'type', 'minified', 'data', 'unread', ...Object.keys(JS_REASON_FULL)]) {
      assert.ok(row(reason).length <= 64, `${reason}: ${row(reason)}`);
    }
  });

  it('a member under a namespace keeps its own short text', () => {
    assert.equal(row('member', { under: 'z.core' }), '(not among the names under z.core)');
  });
});

describe('the advice, once', () => {
  it('counts the rows a catalog holds no names for', () => {
    const rows = [{ js: true, reason: 'pattern' }, { js: true, reason: 'path' }, { js: true, reason: 'namespace' }, { reason: 'pattern' }];
    assert.equal(jsCatalogBlindNote(rows),
      '2 row(s) name a file a catalog holds no names for (a pattern, or a path into a package with no exports map): --imports-from <library index> reads the file.');
  });
  it('is nothing when there is no such row', () => {
    assert.equal(jsCatalogBlindNote([{ js: true, reason: 'namespace' }]), null);
  });
});

describe('the guide has the sentences', () => {
  const flat = fs.readFileSync(path.join(ROOT, 'docs', 'CODEEXAM_IMPORTS_EXPORTS_BOM.md'), 'utf8').replace(/\s+/g, ' ');
  it('each short reason beside its full text, word for word', () => {
    for (const [reason, full] of Object.entries(JS_REASON_FULL)) {
      assert.ok(flat.includes(full), `${reason}: the page does not carry "${full}"`);
      const short = row(reason).slice(1, -1).replace('./lib/*', '<pattern>').replace(/\bacme\b/, '<package>');
      assert.ok(flat.includes(short), `${reason}: the page does not carry the short form "${short}"`);
    }
  });
});
