// test_notebook_build.js — a Jupyter notebook is indexed as its code, at the raw file's line numbers
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// build-index-jupyter-notebooks (2026-12-23): a notebook is JSON whose code sits in
// strings, so a build with --add-extensions .ipynb indexed it as text and found no
// functions (seen on the code for the book "Grokking Deep Learning", 15 notebooks,
// zero functions). The build now converts each notebook in place: every line of the
// raw file becomes code, a comment or a blank line, so a line number in CodeExam is the
// line number in the file.
import { describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CodeSearchIndex } from '../src/core/CodeSearchIndex.js';
import { convertNotebook, isNotebookFile, isConvertedNotebookLines } from '../src/core/notebook.js';
import { DEFAULT_EXTENSIONS } from '../src/utils.js';
import { SKIP_DIRS } from '../src/archive.js';

const B64 = 'iVBORw0KGgoAAAANSUhEUgAAAZAAAAEsCAYAAADtt'.repeat(20);

// A format-4 notebook as Jupyter writes it: one-space indent, one source line per JSON line.
const NOTEBOOK = {
  cells: [
    { cell_type: 'markdown', metadata: {}, source: ['# Forward propagation\n', 'A network with one weight.'] },
    {
      cell_type: 'code', execution_count: 1, metadata: {},
      outputs: [{ data: { 'image/png': B64, 'text/plain': ['<Figure size 432x288>'] }, metadata: {}, output_type: 'display_data' }],
      source: ['%matplotlib inline\n', 'import numpy as np\n', '\n', 'def neural_network(input, weight):\n', '    prediction = input * weight\n', '    return prediction'],
    },
    {
      cell_type: 'code', execution_count: 2, metadata: {}, outputs: [],
      source: ['class Tensor(object):\n', '    def __init__(self, data):\n', '        self.data = np.array(data)\n', '\n', '    def add(self, other):\n', '        return Tensor(self.data + other.data)'],
    },
    { cell_type: 'code', execution_count: 3, metadata: {}, outputs: [], source: ['%%bash\n', 'def not_python() { echo hi; }\n', 'ls -la'] },
  ],
  metadata: { kernelspec: { display_name: 'Python 3', language: 'python', name: 'python3' } },
  nbformat: 4, nbformat_minor: 2,
};
const RAW = JSON.stringify(NOTEBOOK, null, 1) + '\n';
const rawLines = RAW.split('\n');
const rawLineOf = (needle) => rawLines.findIndex((l) => l.includes(needle)) + 1;   // 1-based

describe('convertNotebook', () => {
  const r = convertNotebook('nb/Chapter3.ipynb', RAW);
  const out = r.text.split('\n');

  it('keeps the raw file\'s line count, and each code line stays on its own line', () => {
    assert.equal(r.mode, 'inplace');
    assert.equal(out.length, rawLines.length);
    assert.equal(out[rawLineOf('def neural_network') - 1], 'def neural_network(input, weight):');
    assert.equal(out[rawLineOf('prediction = input * weight') - 1], '    prediction = input * weight');
    assert.equal(out[rawLineOf('class Tensor') - 1], 'class Tensor(object):');
    assert.equal(out[rawLineOf('def add(self') - 1], '    def add(self, other):');
  });

  it('turns markdown into comments and marks each cell', () => {
    assert.equal(out[rawLineOf('# Forward propagation') - 1], '# # Forward propagation');
    assert.equal(out[rawLineOf('A network with one weight') - 1], '# A network with one weight.');
    const markers = out.filter((l) => /^# --- cell \d+ \((markdown|code)\) ---$/.test(l));
    assert.deepEqual(markers, ['# --- cell 1 (markdown) ---', '# --- cell 2 (code) ---', '# --- cell 3 (code) ---', '# --- cell 4 (code) ---']);
  });

  it('drops outputs and image data, and blanks everything that is not a cell\'s source', () => {
    assert.ok(!r.text.includes('iVBORw0KGgo'), 'no embedded image data');
    assert.ok(!r.text.includes('Figure size'), 'no output text');
    assert.ok(!r.text.includes('kernelspec') && !r.text.includes('execution_count'));
    assert.equal(out[0], '');
  });

  it('comments out magic lines, and a whole cell that starts with a cell magic', () => {
    assert.equal(out[rawLineOf('%matplotlib inline') - 1], '# %matplotlib inline');
    assert.equal(out[rawLineOf('%%bash') - 1], '# %%bash');
    assert.equal(out[rawLineOf('def not_python') - 1], '# def not_python() { echo hi; }');
    assert.equal(out[rawLineOf('ls -la') - 1], '# ls -la');
  });

  it('reads the notebook\'s language', () => {
    assert.equal(r.language, 'python');
    assert.equal(convertNotebook('x.ipynb', RAW.replace('"language": "python"', '"language": "R"')).language, 'r');
  });

  it('falls back to a compact conversion, and says why, when the layout cannot be followed line by line', () => {
    const minified = convertNotebook('min.ipynb', JSON.stringify(NOTEBOOK));
    assert.equal(minified.mode, 'compact');
    assert.match(minified.why, /line/);
    assert.ok(minified.text.includes('\ndef neural_network(input, weight):\n'));
    assert.ok(minified.text.includes('# A network with one weight.'));
    assert.ok(!minified.text.includes('iVBORw0KGgo'));

    // Format 3: cells under worksheets, code under `input`.
    const v3 = { metadata: { name: 'old' }, nbformat: 3, nbformat_minor: 0, worksheets: [{ cells: [
      { cell_type: 'heading', level: 1, metadata: {}, source: ['Old notebook'] },
      { cell_type: 'code', collapsed: false, input: ['def old_style(x):\n', '    return x + 1'], language: 'python', metadata: {}, outputs: [] },
    ] }] };
    const old = convertNotebook('old.ipynb', JSON.stringify(v3, null, 1));
    assert.equal(old.mode, 'compact');
    assert.match(old.why, /format 3/);
    assert.ok(old.text.includes('def old_style(x):\n    return x + 1'));
    assert.ok(old.text.includes('# Old notebook'));
  });

  it('leaves a file that is not a notebook as it was', () => {
    const bad = convertNotebook('broken.ipynb', '{ "cells": [ oops');
    assert.equal(bad.mode, 'raw');
    assert.equal(bad.text, '{ "cells": [ oops');
    const notNb = convertNotebook('data.ipynb', '{"a": 1}');
    assert.equal(notNb.mode, 'raw');
  });

  it('handles Windows line endings and a source written as one string', () => {
    const crlf = convertNotebook('crlf.ipynb', RAW.replace(/\n/g, '\r\n'));
    assert.equal(crlf.mode, 'inplace');
    assert.equal(crlf.text.split('\n')[rawLineOf('class Tensor') - 1], 'class Tensor(object):');
    const oneLine = { cells: [{ cell_type: 'code', execution_count: null, metadata: {}, outputs: [], source: 'x = 1' }], metadata: {}, nbformat: 4, nbformat_minor: 5 };
    const s = convertNotebook('one.ipynb', JSON.stringify(oneLine, null, 1));
    assert.equal(s.mode, 'inplace');
    assert.ok(s.text.split('\n').includes('x = 1'));
  });

  it('tells converted text from a notebook indexed as raw JSON (an older index)', () => {
    assert.ok(isConvertedNotebookLines(out));
    assert.ok(isConvertedNotebookLines(convertNotebook('min.ipynb', JSON.stringify(NOTEBOOK)).text.split('\n')));
    assert.ok(!isConvertedNotebookLines(rawLines));
    assert.ok(!isConvertedNotebookLines([]));
  });

  it('knows a notebook by its extension', () => {
    assert.ok(isNotebookFile('a/b/Chapter 3.ipynb') && isNotebookFile('X.IPYNB'));
    assert.ok(!isNotebookFile('a.py') && !isNotebookFile('ipynb'));
  });
});

describe('a default build indexes notebooks', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-notebook-'));
  const write = (rel, text) => {
    const p = path.join(root, 'src', rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
  };
  write('Chapter3 - Forward Propagation.ipynb', RAW);
  write('.ipynb_checkpoints/Chapter3 - Forward Propagation-checkpoint.ipynb', RAW);
  write('old/minified.ipynb', JSON.stringify(NOTEBOOK));
  write('plain.py', 'def helper(x):\n    return x\n');

  it('.ipynb is a default extension and the checkpoint folder is skipped', () => {
    assert.ok(DEFAULT_EXTENSIONS.has('.ipynb'));
    assert.ok(SKIP_DIRS.has('.ipynb_checkpoints'));
  });

  it('finds the notebook\'s functions at the raw file\'s line numbers', async () => {
    const idx = new CodeSearchIndex({ indexPath: path.join(root, '.idx') });
    const stats = await idx.buildIndex(path.join(root, 'src'), { showProgress: false });
    const files = [...idx.fileLines.keys()].map((p) => p.replace(/\\/g, '/')).sort();
    assert.deepEqual(files, ['Chapter3 - Forward Propagation.ipynb', 'old/minified.ipynb', 'plain.py']);

    const nb = 'Chapter3 - Forward Propagation.ipynb';
    const lines = idx.fileLines.get(nb);
    assert.equal(lines.length, rawLines.length);
    assert.ok(!lines.join('\n').includes('iVBORw0KGgo'));

    const fns = idx.functionIndex[nb] || {};
    const names = Object.keys(fns);
    assert.ok(fns.neural_network, `functions found: ${names.join(', ') || '(none)'}`);
    assert.equal(fns.neural_network.start, rawLineOf('def neural_network'));
    assert.ok(names.some((n) => /Tensor/.test(n) && /add/.test(n)), `a method of Tensor: ${names.join(', ')}`);
    assert.ok(!names.some((n) => /not_python/.test(n)), 'a cell-magic cell is not parsed as Python');

    // The build names the notebook it could not follow line by line.
    const nbStats = stats && stats.notebooks;
    assert.ok(nbStats, 'build stats carry a notebooks record');
    assert.equal(nbStats.inplace, 1);
    assert.deepEqual(nbStats.compact.map((c) => c.file), ['old/minified.ipynb']);
  });
});
