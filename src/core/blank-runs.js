// blank-runs.js — folds a long run of blank lines in a file view into one row, keeping line numbers
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * blank-runs.js — one rule for the three places that print a file's lines
 * (CLI --show-file, the MCP show_file tool, the GUI file view, which carries its
 * own copy of segmentBlankRuns in public/source-viewer.js: the page cannot
 * import from src/).
 *
 * build-index-jupyter-notebooks (2026-12-23): a Jupyter notebook is indexed at
 * the notebook file's own line numbers, so the lines that held outputs, images
 * and JSON scaffolding are blank: 62% of the lines of the 15 "Grokking Deep
 * Learning" notebooks, one run of 1,112 in a row. Andrew, on the GUI file view:
 * "mostly blank lines ... sounds wrong". A run of BLANK_RUN_MIN or more blank
 * lines is shown as one row naming the lines it stands for; numbering goes on
 * correctly after it. Ordinary spacing in source (one to four blank lines) is
 * untouched. The rule is for any file, not notebooks alone.
 *
 * Alternative rejected: index notebooks compactly, with no blank lines. That
 * gives up the raw file's line numbers, which Andrew chose to keep.
 */

/** A run this long or longer is folded. */
export const BLANK_RUN_MIN = 5;

/**
 * Split `lines` into segments. `firstLine` is the 1-based file line of lines[0].
 * A run that contains `keepLine` (a line the caller is scrolling to) is not folded.
 * @returns {Array<{kind:'lines', from:number, lines:string[]} | {kind:'gap', from:number, to:number}>}
 *   `from`/`to` are 1-based file lines, inclusive.
 */
export function segmentBlankRuns(lines, { firstLine = 1, min = BLANK_RUN_MIN, keepLine = 0 } = {}) {
  const out = [];
  let buf = [], bufFrom = firstLine;
  const flush = () => { if (buf.length) out.push({ kind: 'lines', from: bufFrom, lines: buf }); buf = []; };
  const isBlank = (l) => l === undefined || l === null || String(l).trim() === '';
  let i = 0;
  while (i < lines.length) {
    if (!isBlank(lines[i])) { if (!buf.length) bufFrom = firstLine + i; buf.push(lines[i]); i++; continue; }
    let j = i;
    while (j < lines.length && isBlank(lines[j])) j++;
    const from = firstLine + i, to = firstLine + j - 1;
    if (j - i >= min && !(keepLine >= from && keepLine <= to)) {
      flush();
      out.push({ kind: 'gap', from, to });
    } else {
      if (!buf.length) bufFrom = from;
      for (let k = i; k < j; k++) buf.push(lines[k]);
    }
    i = j;
  }
  flush();
  return out;
}

/** The text of a folded run, the same words on every surface. */
export function gapText(gap) {
  const n = gap.to - gap.from + 1;
  return `⋮ lines ${gap.from}-${gap.to} blank (${n.toLocaleString('en-US')})`;
}
