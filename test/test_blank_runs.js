// test_blank_runs.js — a long run of blank lines in a file view is one row, and line numbers still hold
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// build-index-jupyter-notebooks (2026-12-23): a notebook indexed at its file's own line
// numbers is mostly blank where its outputs were, and the file view showed every one of
// those lines (Andrew: "mostly blank lines ... sounds wrong"). The CLI, the MCP tool and
// the GUI now fold a run of five or more; the GUI's copy of the rule is checked against
// the shared one here.
import { describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { segmentBlankRuns, gapText, BLANK_RUN_MIN } from '../src/core/blank-runs.js';
import { doShowFile } from '../src/commands/browse.js';
import { convertNotebook } from '../src/core/notebook.js';
import { handleTool, setIndex } from '../src/mcp-server.js';

const blanks = (n) => new Array(n).fill('');
const FILE = ['a = 1', '', '', 'b = 2', ...blanks(7), 'def f():', '    return 1', ...blanks(4), 'c = 3', ...blanks(12)];

describe('segmentBlankRuns', () => {
  it('folds a run of five or more and leaves ordinary spacing alone', () => {
    assert.equal(BLANK_RUN_MIN, 5);
    const segs = segmentBlankRuns(FILE);
    assert.deepEqual(segs.map((s) => s.kind), ['lines', 'gap', 'lines', 'gap']);
    assert.deepEqual(segs[0], { kind: 'lines', from: 1, lines: ['a = 1', '', '', 'b = 2'] });
    assert.deepEqual(segs[1], { kind: 'gap', from: 5, to: 11 });
    assert.equal(segs[2].from, 12);
    assert.deepEqual(segs[2].lines, ['def f():', '    return 1', '', '', '', '', 'c = 3']);
    assert.deepEqual(segs[3], { kind: 'gap', from: 19, to: 30 });
  });

  it('accounts for every line exactly once', () => {
    let next = 1;
    for (const s of segmentBlankRuns(FILE)) {
      assert.equal(s.from, next);
      next = s.kind === 'gap' ? s.to + 1 : s.from + s.lines.length;
    }
    assert.equal(next, FILE.length + 1);
  });

  it('numbers from the given first line, and does not fold a run holding the line asked for', () => {
    const segs = segmentBlankRuns(FILE, { firstLine: 101 });
    assert.deepEqual(segs[1], { kind: 'gap', from: 105, to: 111 });
    const kept = segmentBlankRuns(FILE, { keepLine: 8 });
    assert.deepEqual(kept.map((s) => s.kind), ['lines', 'gap']);
    assert.equal(kept[0].lines.length, 18);
  });

  it('says which lines a folded run stands for', () => {
    assert.equal(gapText({ from: 413, to: 1523 }), '⋮ lines 413-1523 blank (1,111)');
  });

  it('the GUI carries the same rule', () => {
    const src = fs.readFileSync(new URL('../public/source-viewer.js', import.meta.url), 'utf8');
    const m = src.match(/\/\/ blank-runs:start([\s\S]*?)\/\/ blank-runs:end/);
    assert.ok(m, 'public/source-viewer.js has its copy between the blank-runs markers');
    const mod = new Function(`${m[1].replace(/export /g, '')}; return { segmentBlankRuns, gapText, BLANK_RUN_MIN };`)();
    assert.equal(mod.BLANK_RUN_MIN, BLANK_RUN_MIN);
    for (const opts of [{}, { firstLine: 40 }, { keepLine: 8 }]) {
      assert.deepEqual(mod.segmentBlankRuns(FILE, opts), segmentBlankRuns(FILE, opts));
    }
    assert.equal(mod.gapText({ from: 5, to: 11 }), gapText({ from: 5, to: 11 }));
  });
});

describe('--show-file', () => {
  const run = (verbose) => {
    const index = {
      fileLines: new Map([['nb.py', FILE]]),
      resolveExactFileTarget: (p) => (p === 'nb.py' ? { filepath: 'nb.py', anchored: false } : null),
    };
    const out = [];
    const log = console.log;
    console.log = (...a) => out.push(a.join(' '));
    try { doShowFile(index, { show_file: 'nb.py', verbose }); } finally { console.log = log; }
    return out;
  };

  it('folds long blank runs, keeps the numbers, and says how to see every line', () => {
    const out = run(false);
    assert.ok(out.includes('    1: a = 1'));
    assert.ok(out.includes('   12: def f():'), out.join('\n'));
    assert.ok(out.some((l) => l.includes('⋮ lines 5-11 blank (7)')));
    assert.ok(out.some((l) => l.includes('⋮ lines 19-30 blank (12)')));
    assert.ok(!out.includes('    6: '));
    assert.ok(out.some((l) => /2 runs of blank lines folded/.test(l) && /-v/.test(l)), out.join('\n'));
  });

  it('-v prints every line', () => {
    const out = run(true);
    assert.ok(out.includes('    6: ') && out.includes('   30: '));
    assert.ok(!out.some((l) => l.includes('⋮')));
  });
});

describe('the MCP show_file tool', () => {
  // 3 lines, a run of 300 blanks, then 400 numbered lines.
  const big = ['x = 1', '', 'y = 2', ...blanks(300), ...Array.from({ length: 400 }, (_, i) => `z${i} = ${i}`)];
  const stub = { files: new Map([['nb.py', big.join('\n')]]), fileLines: new Map([['nb.py', big]]) };
  const call = async (args) => { setIndex(stub); return String(await handleTool('show_file', { filepath: 'nb.py', ...args })); };

  it('folds the run, and its 200-row cap counts rows shown, not file lines', async () => {
    const text = await call({});
    const rows = text.split('\n');
    assert.ok(rows.includes('⋮ lines 4-303 blank (300)'), text.slice(0, 300));
    assert.ok(rows.includes('304: z0 = 0'));
    // 3 lines + 1 folded row + 196 more lines = 200 rows, the last being file line 499.
    assert.ok(rows.includes('499: z195 = 195') && !rows.includes('500: z196 = 196'));
    assert.match(rows[0], /703 lines total, showing 1-499/);
    assert.match(text, /204 more lines/);
  });

  it('a range is folded too, and still ends where it was asked to', async () => {
    const text = await call({ start_line: 2, end_line: 305 });
    assert.match(text, /showing 2-305/);
    assert.ok(text.includes('3: y = 2\n⋮ lines 4-303 blank (300)\n304: z0 = 0\n305: z1 = 1'));
  });
});

describe('a notebook labels where a cell\'s output was', () => {
  const nb = { cells: [
    { cell_type: 'code', execution_count: 1, metadata: {},
      outputs: [{ name: 'stdout', output_type: 'stream', text: ['0.85\n', '0.9\n', '0.95\n'] }],
      source: ['print(x)'] },
    { cell_type: 'code', execution_count: 2, metadata: {}, outputs: [], source: ['y = 2'] },
  ], metadata: {}, nbformat: 4, nbformat_minor: 2 };
  const raw = JSON.stringify(nb, null, 1);
  const rawLines = raw.split('\n');
  const r = convertNotebook('a.ipynb', raw);
  const out = r.text.split('\n');

  it('on the line where the output starts, with the number of lines left out', () => {
    assert.equal(r.mode, 'inplace');
    const open = rawLines.findIndex((l) => /^\s*"outputs": \[\s*$/.test(l));
    let close = open; while (!/^   \],?$/.test(rawLines[close])) close++;
    assert.equal(out[open], `# (cell 1 output: ${close - open + 1} lines of the notebook file, not indexed)`);
    assert.equal(out.length, rawLines.length);
    assert.ok(!r.text.includes('0.85'));
  });

  it('and says nothing for a cell with no output', () => {
    assert.equal(out.filter((l) => /output:/.test(l)).length, 1);
    assert.ok(out.includes('y = 2') && out.includes('print(x)'));
  });
});
