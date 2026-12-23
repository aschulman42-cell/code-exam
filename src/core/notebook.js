// notebook.js — turns a Jupyter notebook (.ipynb) into its code at index build, keeping the raw file's line numbers
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * notebook.js — Jupyter notebooks at index build (build-index-jupyter-notebooks, 2026-12-23).
 *
 * A notebook is a JSON file. Its code sits in strings, one source line per JSON
 * line, beside outputs, embedded images and metadata. Indexed as text, no parser
 * sees a `def` inside a quoted string, so the index had no functions (seen on the
 * code for the book "Grokking Deep Learning": 15 notebooks, zero functions).
 *
 * convertNotebook() returns the text the build indexes in the notebook's place:
 *
 *   mode 'inplace'  The normal case (format 4, written by Jupyter). The result has
 *                   exactly as many lines as the raw file and line N comes from
 *                   raw line N, so a line number in CodeExam is the line number
 *                   in the file as any text editor shows it.
 *                     a code cell's source line   -> the code
 *                     a markdown/raw cell's line  -> `# ` comment
 *                     the cell's "cell_type" line -> `# --- cell N (kind) ---`
 *                     a line magic (%x, !x)       -> `# ` comment
 *                     a cell starting with %%     -> every line a `# ` comment
 *                     the line a cell's outputs   -> `# (cell N output: M lines of the
 *                       start on                     notebook file, not indexed)`
 *                     everything else             -> blank
 *                   The lines taken this way are CHECKED against the parsed JSON:
 *                   cell count, kinds and each cell's source must all agree.
 *   mode 'compact'  The check failed or could not run (format 3 and older,
 *                   minified, an unusual layout). The cells are written one after
 *                   another from the parsed JSON, each under its marker comment.
 *                   Line numbers are then NOT the raw file's; `why` says so and
 *                   the build names the file.
 *   mode 'raw'      Not valid JSON, or no cells: the text is returned unchanged.
 *
 * Alternatives considered: a pre-step writing .py files (the index would cite files
 * the produced source does not contain); compact conversion always (line numbers
 * match nothing outside CodeExam). Both rejected; Andrew chose raw line numbers.
 *
 * Comments are written with `#` whatever the notebook's language; `language` is
 * returned so callers can tell a non-Python notebook.
 */

export function isNotebookFile(filepath) {
  return /\.ipynb$/i.test(String(filepath || ''));
}

const MARKER = (n, kind) => `# --- cell ${n} (${kind}) ---`;
const OUTPUT_NOTE = (n, lines) => `# (cell ${n} output: ${lines.toLocaleString('en-US')} lines of the notebook file, not indexed)`;
const _RE_MARKER =/^# --- cell \d+ \([^)]*\) ---$/;

/**
 * True when a notebook's indexed lines are the converted form (code, comments,
 * blanks) and not the raw JSON. An index built before 2026-12-23 holds notebooks
 * raw, and so does a notebook left in mode 'raw', so code that reads an index
 * asks this, not the extension. A converted notebook's first non-blank line is
 * a cell marker; a raw one's is `{`.
 */
export function isConvertedNotebookLines(lines) {
  for (const l of lines || []) {
    const t = String(l || '').replace(/\r$/, '');
    if (t.trim() === '') continue;
    return _RE_MARKER.test(t);
  }
  return false;
}
const _LINE_MAGIC = /^\s*(?:%{1,2}[A-Za-z_]|![A-Za-z_.\/~$"'])/;
const _CELL_MAGIC = /^\s*%%[A-Za-z_]/;

function _sourceText(v) {
  if (Array.isArray(v)) return v.join('');
  return typeof v === 'string' ? v : '';
}

function _language(nb, cells) {
  const m = (nb && nb.metadata) || {};
  const lang = (m.kernelspec && m.kernelspec.language)
    || (m.language_info && m.language_info.name)
    || m.language
    || (cells.find((c) => c && c.cell_type === 'code' && c.language) || {}).language
    || 'python';
  return String(lang).toLowerCase();
}

/** The parsed notebook's cells as [{kind, text}], for format 4 (`cells`) and
 *  format 3 and older (`worksheets[].cells`, code under `input`). */
function _parsedCells(nb) {
  let cells = null, old = false;
  if (Array.isArray(nb.cells)) cells = nb.cells;
  else if (Array.isArray(nb.worksheets)) {
    old = true;
    cells = nb.worksheets.flatMap((w) => (w && Array.isArray(w.cells)) ? w.cells : []);
  }
  if (!cells) return null;
  const out = cells.filter((c) => c && typeof c === 'object').map((c) => {
    const kind = String(c.cell_type || 'unknown');
    const text = kind === 'code' && c.input !== undefined && c.source === undefined
      ? _sourceText(c.input) : _sourceText(c.source);
    return { kind, text, language: c.language };
  });
  return { cells: out, old };
}

/** One cell's source lines as indexed text. Code keeps its lines, with magics
 *  commented; anything else becomes comments. */
function _renderLines(kind, lines) {
  if (kind !== 'code') return lines.map((l) => (l === '' ? '#' : `# ${l}`));
  const first = lines.find((l) => l.trim() !== '');
  if (first !== undefined && _CELL_MAGIC.test(first)) return lines.map((l) => (l === '' ? '#' : `# ${l}`));
  return lines.map((l) => {
    if (!_LINE_MAGIC.test(l)) return l;
    const indent = l.match(/^\s*/)[0];
    return `${indent}# ${l.slice(indent.length)}`;
  });
}

function _compact(parsed) {
  const out = [];
  parsed.cells.forEach((c, i) => {
    if (i > 0) out.push('');
    out.push(MARKER(i + 1, c.kind));
    let text = c.text.replace(/\r\n?/g, '\n');
    if (text.endsWith('\n')) text = text.slice(0, -1);
    if (text !== '') out.push(..._renderLines(c.kind, text.split('\n')));
  });
  return out.join('\n') + '\n';
}

/** Follow the raw text line by line. Returns {lines} or {fail: reason}. */
function _inplace(rawLines, parsed) {
  const out = new Array(rawLines.length).fill('');
  const reType = /^(\s*)"cell_type":\s*"([^"\\]*)"\s*,?\s*$/;
  const reStr = /^\s*("(?:[^"\\]|\\.)*")\s*,?\s*$/;
  let indent = null;          // indentation of a cell's own keys
  let cellNo = 0;
  let cur = null;             // { kind, typeLine, srcLines: [[lineIdx, text]], done }
  const found = [];
  let inSource = false;
  let reSourceOpen = null, reSourceClose = null, reSourceOne = null, reOutputsOpen = null;
  let outputsFrom = -1;       // line index where the current cell's outputs opened

  const setIndent = (ws) => {
    indent = ws;
    const esc = ws.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    reSourceOpen = new RegExp(`^${esc}"source":\\s*\\[\\s*$`);
    reOutputsOpen = new RegExp(`^${esc}"outputs":\\s*\\[\\s*$`);
    reSourceClose = new RegExp(`^${esc}\\]\\s*,?\\s*$`);
    reSourceOne = new RegExp(`^${esc}"source":\\s*(\\[\\s*\\]|"(?:[^"\\\\]|\\\\.)*")\\s*,?\\s*$`);
  };

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (inSource) {
      if (reSourceClose.test(line)) { inSource = false; cur.done = true; continue; }
      const m = line.match(reStr);
      if (!m) return { fail: `line ${i + 1} is inside a cell's source but is not one quoted line` };
      let s;
      try { s = JSON.parse(m[1]); } catch { return { fail: `line ${i + 1} is not a readable string` }; }
      cur.srcLines.push([i, s]);
      continue;
    }
    if (outputsFrom >= 0) {
      // Inside a cell's outputs: nothing here is indexed. The line where they
      // start says how many lines of the file they took, so a long blank stretch
      // in a file view is explained where it begins.
      if (reSourceClose.test(line)) {
        out[outputsFrom] = OUTPUT_NOTE(cellNo, i - outputsFrom + 1);
        outputsFrom = -1;
      }
      continue;
    }
    const t = line.match(reType);
    if (t && (indent === null || t[1] === indent)) {
      if (indent === null) setIndent(t[1]);
      cellNo++;
      cur = { kind: t[2], typeLine: i, srcLines: [], done: false };
      found.push(cur);
      out[i] = MARKER(cellNo, cur.kind);
      continue;
    }
    if (cur && !cur.done && indent !== null) {
      if (reOutputsOpen.test(line)) { outputsFrom = i; continue; }
      if (reSourceOpen.test(line)) { inSource = true; continue; }
      const one = line.match(reSourceOne);
      if (one) {
        cur.done = true;
        if (one[1][0] === '"') {
          let s;
          try { s = JSON.parse(one[1]); } catch { return { fail: `line ${i + 1} is not a readable string` }; }
          cur.srcLines.push([i, s]);
        }
      }
    }
  }
  if (inSource) return { fail: 'a cell\'s source never closes' };
  if (outputsFrom >= 0) return { fail: 'a cell\'s outputs never close' };

  // The check: what was taken line by line must be what the JSON says.
  if (found.length !== parsed.cells.length) {
    return { fail: `${found.length} cells found line by line, ${parsed.cells.length} in the notebook` };
  }
  for (let n = 0; n < found.length; n++) {
    const f = found[n], p = parsed.cells[n];
    if (f.kind !== p.kind) return { fail: `cell ${n + 1} reads as ${f.kind} line by line and ${p.kind} in the notebook` };
    if (f.srcLines.map((x) => x[1]).join('') !== p.text) return { fail: `cell ${n + 1}'s source does not match line by line` };
    const texts = [];
    for (let k = 0; k < f.srcLines.length; k++) {
      let s = f.srcLines[k][1].replace(/\r\n?/g, '\n');
      if (s.endsWith('\n')) s = s.slice(0, -1);
      if (s.includes('\n')) return { fail: `cell ${n + 1} holds several source lines on one line of the file` };
      texts.push(s);
    }
    const rendered = _renderLines(f.kind, texts);
    f.srcLines.forEach((x, k) => { out[x[0]] = rendered[k]; });
  }
  return { lines: out };
}

/**
 * @param {string} relPath  the notebook's path, for messages only
 * @param {string} content  the raw file text
 * @returns {{text: string, mode: 'inplace'|'compact'|'raw', why: string, language: string, cells: number}}
 */
export function convertNotebook(relPath, content) {
  const raw = String(content == null ? '' : content);
  let nb;
  try { nb = JSON.parse(raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw); } catch (e) {
    return { text: raw, mode: 'raw', why: 'it is not valid JSON, so it is indexed as text', language: '', cells: 0 };
  }
  const parsed = nb && typeof nb === 'object' ? _parsedCells(nb) : null;
  if (!parsed) {
    return { text: raw, mode: 'raw', why: 'it has no cells, so it is indexed as text', language: '', cells: 0 };
  }
  const language = _language(nb, parsed.cells);
  const base = { language, cells: parsed.cells.length };

  if (parsed.old) {
    const v = Number.isFinite(nb.nbformat) ? nb.nbformat : 'before 4';
    return { ...base, text: _compact(parsed), mode: 'compact', why: `notebook format ${v} keeps code in a layout that cannot be followed line by line` };
  }
  const rawLines = raw.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  const r = _inplace(rawLines, parsed);
  if (r.fail) return { ...base, text: _compact(parsed), mode: 'compact', why: `its layout cannot be followed line by line (${r.fail})` };
  return { ...base, text: r.lines.join('\n'), mode: 'inplace', why: '' };
}

/** Build-output lines naming the notebooks whose line numbers are not the raw
 *  file's, and those left as text. `nb` is the build's stats.notebooks. */
export function notebookReportLines(nb, max = 5) {
  if (!nb) return [];
  const out = [];
  const total = nb.inplace + nb.compact.length + nb.raw.length;
  if (!total) return out;
  out.push(`  Notebooks: ${nb.inplace} of ${total} converted to code at the file's own line numbers`);
  const list = (items, head) => {
    if (!items.length) return;
    out.push(`  ${head}`);
    for (const it of items.slice(0, max)) out.push(`    ${it.file}: ${it.why}`);
    if (items.length > max) out.push(`    ... and ${items.length - max} more`);
  };
  list(nb.compact, `${nb.compact.length} converted with line numbers that are NOT the file's:`);
  list(nb.raw, `${nb.raw.length} not converted:`);
  return out;
}
