// test_filter_matched_on.js — the line that says which field of a row a --filter value matched
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * `--models --filter quant` kept all 30 model classes of an index where six had "quant" in the
 * name: the filter also matches the file path, every class sat under a folder with "quant" in
 * it, and nothing in the output said so (2026-12-26).
 *
 * Run: node --test test/test_filter_matched_on.js
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { filterMatchedOnNote } from '../src/core/filter-match.js';

const FIELDS = [['class name', (m) => m.name], ['file path', (m) => m.filepath], ['framework', (m) => m.framework]];
const rows = [
  { name: 'QuantizedWrapper', filepath: 'ch08_quantization/qat.py', framework: 'PyTorch' },
  { name: 'TinyConv', filepath: 'ch08_quantization/qat.py', framework: 'PyTorch' },
  { name: 'MinMaxObserver', filepath: 'ch08_quantization/observers.py', framework: 'PyTorch' },
];

describe('the line that says what a filter matched on', () => {
  it('counts the rows per field and names the rows a field kept alone', () => {
    assert.equal(filterMatchedOnNote('quant', rows, FIELDS),
      'Filter "quant" matched on: class name 1, file path 3 (2 by file path alone).');
  });

  it('says nothing about a field alone when the first field accounts for every row', () => {
    assert.equal(filterMatchedOnNote('tinyconv', rows, FIELDS), 'Filter "tinyconv" matched on: class name 1.');
  });

  it('reads a /regex/ the way the filter does', () => {
    assert.equal(filterMatchedOnNote('/^pytorch$/', rows, FIELDS), 'Filter "/^pytorch$/" matched on: framework 3 (3 by framework alone).');
  });

  it('is empty with no filter or no rows', () => {
    assert.equal(filterMatchedOnNote(null, rows, FIELDS), '');
    assert.equal(filterMatchedOnNote('quant', [], FIELDS), '');
  });
});
