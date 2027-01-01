// exports.js — reads a Python package's declared API (__all__, export decorators, __init__ re-exports) into A/B/C tiers; names a package as it is imported, with the archive or wrapper folder it was found under taken off (importDirs)
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * exports.js — declared-exports catalog, core extractors (#153).
 *
 * What a codebase SAYS its public API is, mechanically read from per-language
 * idioms and resolved to definition sites. The language-agnostic record:
 *
 *   { name, dottedPath?, tier, idiom, package, pkgDir,
 *     declSite: {file, line}, defSite: {file, line} | null }
 *
 * Tiers, by authority (#153):
 *   declared  (A) — author explicitly names the API: `__all__` lists,
 *                   `@keras_export("dotted.path")` / `@tf_export(...)`.
 *   promoted  (B) — `__init__.py` re-exports: names reachable as `pkg.X`.
 *                   Relative re-exports always promote; absolute imports
 *                   promote only when the module resolves INSIDE the index
 *                   (self-import) — `import os` is not an export.
 *   heuristic (C) — top-level non-underscore defs; emitted ONLY when a
 *                   package has neither A nor B, labeled as the fallback.
 *
 * HF's `_import_structure` / `_LazyModule` registry is detected but not yet
 * parsed (#153 fast-follow) — affected packages carry an explicit note so
 * the gap never reads as "no exports".
 *
 * Python here; Java/Kotlin is src/core/exports-java.js (2026-12-26), and no
 * other language is read. The records are language-neutral so other languages'
 * idiom extractors (JS `export`, Rust `pub use`, ...) can slot in later.
 */

import { extractPythonImports, isPythonFile } from './imports.js';
import { reTestExamplePath } from './ai-ml-detectors.js';

const norm = (fp) => fp.replace(/\\/g, '/');
const stripCr = (s) => (s || '').replace(/\r+$/, '');

// ---------------------------------------------------------------------------
// Index geography: packages and file lookup
// ---------------------------------------------------------------------------

/**
 * Every directory holding an __init__.py is a package. Root dir '' included.
 * Directories holding .py files but NO indexed __init__.py are added as
 * IMPLICIT packages (initFile null): the build skips zero-length files, so an
 * empty __init__.py (marcotcr/lime's real layout) never reaches the index —
 * and PEP 420 namespace packages have none at all. Without this, such
 * packages vanish from the catalog entirely instead of getting the Tier-C
 * floor they need most.
 */
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const importDirCache = new WeakMap();

/**
 * Where a directory sits as Python imports see it: the directory with the archive or wrapper folder it was
 * found under taken off. An index built from `pytorch-with-gpu.zip` holds `pytorch-with-gpu.zip!pytorch-main/
 * torch/nn`, and code imports `torch.nn`; named by its path the package was `pytorch-with-gpu.zip!pytorch-main
 * .torch.nn`, library `pytorch-with-gpu`, which nothing imports (measured 2026-12-31 on 169 indexes: 87 of 633
 * Python libraries, from 36 indexes, named after an archive, none of them with a user).
 *
 * Returns dir -> import dir (the same string where nothing is taken off). What is taken off, from the left:
 * everything up to the last archive boundary (`!`), then folders that cannot be part of an import path (not an
 * identifier: `pytorch-main`, `my repo`) and a `src` folder, each only while it holds no `__init__.py` itself.
 * And only when the folder then reached is a package in the index (has an `__init__.py`): loose scripts,
 * `tools/` and `docs/` under a wrapper keep their path, so a repository's odds and ends do not become libraries
 * named `tools`. A valid name with no `__init__.py` is left in place, since it may be a namespace package
 * (`google/cloud/...`). Where two wrappers of one index would give the same top-level name (two books' `utils`),
 * neither is renamed.
 *
 * Not handled: a package whose `__init__.py` is empty (the index holds no empty files, so it looks like a
 * folder), and a wrapper folder with a valid name and no archive (`myrepo/pkg` indexed from above).
 */
export function importDirs(index) {
  const hit = importDirCache.get(index);
  if (hit) return hit;
  const initDirs = new Set(); const dirs = new Set();
  for (const fp of index.fileLines.keys()) {
    const n = norm(fp);
    if (!/\.pyi?$/i.test(n)) continue;
    const dir = n.includes('/') ? n.slice(0, n.lastIndexOf('/')) : '';
    dirs.add(dir);
    if (/(^|\/)__init__\.pyi?$/i.test(n)) initDirs.add(dir);
  }
  // A directory as tokens: split at '/', and after '!' (an archive and the first folder inside it are two things).
  const cut = (dir) => {
    const out = []; let start = 0;
    for (let i = 0; i < dir.length; i++) {
      if (dir[i] === '/') { if (i > start) out.push({ text: dir.slice(start, i), start, end: i }); start = i + 1; }
      else if (dir[i] === '!') { out.push({ text: dir.slice(start, i + 1), start, end: i + 1 }); start = i + 1; }
    }
    if (dir.length > start) out.push({ text: dir.slice(start), start, end: dir.length });
    return out;
  };
  const split = (dir) => {
    const t = cut(dir);
    let k = 0;
    for (let i = 0; i < t.length; i++) if (t[i].text.endsWith('!')) k = i + 1;
    while (k < t.length && (!IDENT.test(t[k].text) || t[k].text === 'src') && !initDirs.has(dir.slice(0, t[k].end))) k++;
    if (k === 0 || k >= t.length || !initDirs.has(dir.slice(0, t[k].end))) return null;
    return { wrapper: dir.slice(0, t[k].start), top: t[k].text, rest: dir.slice(t[k].start) };
  };
  const found = new Map(); const wrappersOf = new Map();      // top-level name -> the wrappers it was found under
  for (const dir of dirs) {
    const s = split(dir); if (!s) continue;
    found.set(dir, s);
    if (!wrappersOf.has(s.top)) wrappersOf.set(s.top, new Set());
    wrappersOf.get(s.top).add(s.wrapper);
  }
  // A top-level name the index also has with no wrapper is taken as well.
  for (const dir of dirs) { if (found.has(dir) || !dir) continue; const top = dir.split('/')[0]; if (wrappersOf.has(top)) wrappersOf.get(top).add(''); }
  const out = new Map();
  for (const dir of dirs) {
    const s = found.get(dir);
    out.set(dir, s && wrappersOf.get(s.top).size === 1 ? s.rest : dir);
  }
  importDirCache.set(index, out);
  return out;
}

export function findPackages(index) {
  const pkgs = new Map();
  const asImported = importDirs(index);
  const dottedOf = (dir) => (asImported.get(dir) ?? dir).split('/').filter(Boolean).join('.');
  for (const fp of index.fileLines.keys()) {
    const n = norm(fp);
    if (/(^|\/)__init__\.pyi?$/i.test(n)) {
      const dir = n.replace(/(^|\/)__init__\.pyi?$/i, '');
      // A stub beside the module (__init__.pyi next to __init__.py) does not displace it:
      // the module is what runs, and its __all__ is the package's. A stub-only package
      // (a compiled extension shipped with .pyi) is read from the stub.
      const had = pkgs.get(dir);
      if (had && /\.py$/i.test(norm(had.initFile)) && /\.pyi$/i.test(n)) continue;
      pkgs.set(dir, {
        dir,
        dotted: dottedOf(dir),
        initFile: fp,
      });
    }
  }
  for (const fp of index.fileLines.keys()) {
    if (!isPythonFile(fp)) continue;
    const n = norm(fp);
    const dir = n.includes('/') ? n.slice(0, n.lastIndexOf('/')) : '';
    if (!pkgs.has(dir)) {
      pkgs.set(dir, {
        dir,
        dotted: dottedOf(dir),
        initFile: null,
        implicit: true,
      });
    }
  }
  return pkgs;
}

/**
 * Path -> file, for resolving a module to a file. A file under a wrapper that importDirs takes off is also
 * reachable by its path as imported (`torch/nn/functional.py`), which is how the code itself names it.
 */
export function buildFileMap(index) {
  const map = new Map();
  for (const fp of index.fileLines.keys()) map.set(norm(fp).toLowerCase(), fp);
  const asImported = importDirs(index);
  for (const fp of index.fileLines.keys()) {
    const n = norm(fp);
    if (!/\.pyi?$/i.test(n) || !n.includes('/')) continue;
    const dir = n.slice(0, n.lastIndexOf('/'));
    const as = asImported.get(dir);
    if (as === undefined || as === dir) continue;
    const key = (as + n.slice(dir.length)).toLowerCase();
    if (!map.has(key)) map.set(key, fp);
  }
  return map;
}

/**
 * Resolve an import module (relative `._pca` / `..base` or absolute
 * `sklearn.base`) to an indexed file. Absolute paths are tried as-is from the
 * index root AND with the first segment dropped — indexes are often built
 * INSIDE the package (`.scikit-learn` stores `base.py`, not `sklearn/base.py`),
 * so `sklearn.base` self-imports resolve only after dropping `sklearn`.
 * Returns the original fileLines key, or null (null on absolute = external).
 */
export function resolveModuleFile(fileMap, pkgDir, mod) {
  const candidates = [];
  if (mod.startsWith('.')) {
    const dots = (/^\.+/.exec(mod))[0].length;
    const rest = mod.slice(dots).split('.').filter(Boolean);
    const base = pkgDir ? pkgDir.split('/').filter(Boolean) : [];
    const up = base.slice(0, Math.max(0, base.length - (dots - 1)));
    candidates.push([...up, ...rest].join('/'));
  } else {
    const segs = mod.split('.');
    candidates.push(segs.join('/'));
    if (segs.length > 1) candidates.push(segs.slice(1).join('/'));
  }
  for (const c of candidates) {
    if (!c) continue;
    for (const suffix of ['.py', '.pyi', '/__init__.py', '/__init__.pyi']) {
      const hit = fileMap.get((c + suffix).toLowerCase());
      if (hit) return hit;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Idiom extractors
// ---------------------------------------------------------------------------

/**
 * `__all__ = [...]` (and `__all__ += [...]`) — bounded bracket scan so a
 * multi-line list parses whole; string literals only (computed entries are
 * beyond a mechanical read and simply don't appear).
 */
export function extractDunderAll(lines) {
  const names = [];
  let found = false;
  let computed = false;
  for (let i = 0; i < lines.length; i++) {
    const head = stripCr(lines[i]);
    if (!/^__all__\s*\+?=/.test(head)) continue;
    found = true;
    const startLine = i + 1;
    let buf = head;
    let depth = 0;
    const count = (s) => {
      for (const ch of s.replace(/#.*$/, '')) {
        if (ch === '[' || ch === '(') depth++;
        else if (ch === ']' || ch === ')') depth--;
      }
    };
    count(buf);
    let guard = 0;
    while (depth > 0 && i + 1 < lines.length && guard++ < 200) {
      const s = stripCr(lines[++i]);
      buf += ' ' + s;
      count(s);
    }
    for (const m of buf.matchAll(/["']([A-Za-z_]\w*)["']/g)) {
      names.push({ name: m[1], line: startLine });
    }
    // Honesty check: anything identifier-like left after removing the string
    // literals and syntax means a computed component (`__all__ = _submodules
    // + [...]`, list comprehensions, ...) the mechanical read cannot expand.
    const residue = buf
      .replace(/["'][^"']*["']/g, '')
      .replace(/^__all__\s*\+?=/, '')
      .replace(/#.*$/g, '');
    if (/[A-Za-z_]\w*/.test(residue)) computed = true;
  }
  return { names, found, computed };
}

/**
 * `@keras_export("keras.layers.X")` / `@tf_export(...)` — the decorator
 * argument is the canonical public dotted path; the decorated def/class
 * (within a few lines, past other decorators) is the definition itself.
 */
export function extractExportDecorators(lines, filepath) {
  const rows = [];
  const reDec = /^\s*@(keras_export|tf_export|keras_core_export|api_export)\(\s*["']([\w.]+)["']/;
  for (let i = 0; i < lines.length; i++) {
    const m = reDec.exec(stripCr(lines[i]));
    if (!m) continue;
    for (let j = i + 1; j <= Math.min(i + 10, lines.length - 1); j++) {
      const s = stripCr(lines[j]);
      if (/^\s*(@|$)/.test(s)) continue;          // more decorators / blanks
      const d = /^\s*(?:class|(?:async\s+)?def)\s+([A-Za-z_]\w*)/.exec(s);
      if (d) {
        rows.push({
          name: d[1], dottedPath: m[2], idiom: `@${m[1]}`,
          declLine: i + 1, defLine: j + 1, file: filepath,
        });
      }
      break;                                       // first real statement only
    }
  }
  return rows;
}

const PY_KEYWORDS = new Set(['if', 'elif', 'else', 'for', 'while', 'with', 'try', 'except', 'finally', 'class', 'def',
  'async', 'await', 'lambda', 'match', 'case', 'return', 'yield', 'assert', 'del', 'global', 'nonlocal', 'import', 'from',
  'raise', 'pass', 'break', 'continue', 'and', 'or', 'not', 'in', 'is', 'None', 'True', 'False']);
const RE_CHAIN = /^((?:[A-Za-z_]\w*\s*=(?!=)\s*)+)/;
const RE_ANNOT = /^([A-Za-z_]\w*)\s*:\s*[^=\s][^=]*(?:=(?!=)|$)/;
const RE_TUPLE = /^((?:[A-Za-z_]\w*\s*,\s*)+[A-Za-z_]\w*)\s*=(?!=)/;
/**
 * The names a line binds at column 0 by assignment: plain or chained
 * (a = b = ...), annotated (a: T = ... or a: T), tuple (a, b = ...).
 * null when the line is none of these. An indented line is never read: an
 * assignment in a class body is an attribute, not a module name.
 */
export function assignedNames(line) {
  let m = RE_CHAIN.exec(line);
  if (m) return m[1].split('=').map((x) => x.trim()).filter(Boolean);
  m = RE_TUPLE.exec(line);
  if (m) return m[1].split(',').map((x) => x.trim());
  m = RE_ANNOT.exec(line);
  if (m && !PY_KEYWORDS.has(m[1])) return [m[1]];
  return null;
}

/**
 * For each line, whether it starts inside a triple-quoted string. A module
 * docstring line such as "numerictypes: Define the numeric type objects"
 * reads as an annotation otherwise. Quotes are counted, not parsed: a
 * triple quote inside a comment or another string is miscounted, which is
 * accepted for a check that only withholds a weak form of evidence.
 */
export function insideTripleQuotes(lines) {
  const inside = new Array(lines.length).fill(false);
  let open = null;
  for (let i = 0; i < lines.length; i++) {
    inside[i] = open !== null;
    const l = lines[i] || '';
    for (let j = 0; j < l.length - 2; j++) {
      const three = l.slice(j, j + 3);
      if (open) { if (three === open) { open = null; j += 2; } }
      else if (three === '"""' || three === "'''") { open = three; j += 2; }
    }
  }
  return inside;
}

/** Top-level `class X` / `def x` / `async def x` / `X =` for NAME.
 *  Exported for the #154 imports-from join (private-or-internal verdict). */
export function findDefLine(lines, name) {
  const reTop = new RegExp(`^(?:class|(?:async\\s+)?def)\\s+${name}\\b`);
  const reAny = new RegExp(`^\\s*(?:class|(?:async\\s+)?def)\\s+${name}\\b`);
  const reAssign = new RegExp(`^${name}\\s*=(?!=)`);
  for (let pass = 0; pass < 3; pass++) {
    const re = pass === 0 ? reTop : pass === 1 ? reAny : reAssign;
    for (let i = 0; i < lines.length; i++) {
      if (re.test(stripCr(lines[i]))) return i + 1;
    }
  }
  // Then the other ways a module binds a name at column 0 (2026-12-26):
  // chained (a = name = c = ...), annotated (name: Type = ..., or name: Type),
  // tuple (a, name = ...). Without them 579 of 1,197 site-less names in one
  // site-packages catalog were sympy units and numpy / torch type aliases.
  let inside = null;
  for (let i = 0; i < lines.length; i++) {
    const names = assignedNames(stripCr(lines[i]));
    if (!names || !names.includes(name)) continue;
    inside ||= insideTripleQuotes(lines);
    if (!inside[i]) return i + 1;
  }
  return null;
}

/**
 * Where NAME is defined, starting at FILE and following its re-exports:
 * a named import of the name (under its original name when aliased), then
 * each star-import, file to file. Returns { file, line, via } with via = the
 * number of re-exporting files passed through, or null.
 *
 * numpy/__init__.py imports sum from ._core, whose __init__ star-imports it
 * from .fromnumeric. Looking only in the first file left 2,585 of 13,016
 * re-exported names in a site-packages index without a definition site;
 * following the chain finds 1,423 of them
 * (export-definition-follows-reexport-chain, 2026-12-26).
 *
 * Two passes: a top-level def or class anywhere along the chain first, so
 * that "sum = _wrap(sum)" in a re-exporting file does not hide the function
 * one file on; then anything findDefLine accepts (an indented def, an
 * assignment), nearest file first, which is where a constant is found.
 * A star-import is followed without reading the target's __all__.
 */
const MAX_REEXPORT_STEPS = 8;
export function findDefFollowing(index, fileMap, file, name, { maxSteps = MAX_REEXPORT_STEPS } = {}) {
  if (!file || !name) return null;
  const importsOf = (index._exportChainImports ||= new Map());
  const rowsOf = (fp) => {
    let rows = importsOf.get(fp);
    if (!rows) {
      try { rows = extractPythonImports(index.fileLines.get(fp) || [], fp, { includeRelative: true }); } catch { rows = []; }
      importsOf.set(fp, rows);
    }
    return rows;
  };
  const dirOf = (fp) => norm(fp).split('/').slice(0, -1).join('/');
  // Each file is read once for what it defines: a top-level def or class, an
  // indented one, an assignment at column 0. First occurrence of each, which
  // is what findDefLine returns, pass by pass. Without this the walk rescanned
  // a file for every name (14 s more on a 21,799-file index).
  const defsOf = (index._exportChainDefs ||= new Map());
  const RE_DEF = /^(\s*)(?:class|(?:async\s+)?def)\s+([A-Za-z_]\w*)/;
  const RE_ASSIGN = /^([A-Za-z_]\w*)\s*=(?!=)/;
  const tableOf = (fp) => {
    let t = defsOf.get(fp);
    if (t) return t;
    t = { top: new Map(), any: new Map(), assign: new Map(), other: new Map() };
    const lines = index.fileLines.get(fp) || [];
    let inside = null;
    for (let i = 0; i < lines.length; i++) {
      const l = stripCr(lines[i]);
      let m = RE_DEF.exec(l);
      if (m) {
        if (!m[1] && !t.top.has(m[2])) t.top.set(m[2], i + 1);
        if (!t.any.has(m[2])) t.any.set(m[2], i + 1);
        continue;
      }
      m = RE_ASSIGN.exec(l);
      if (m && !t.assign.has(m[1])) t.assign.set(m[1], i + 1);
      // Chained, annotated and tuple forms rank after a plain assignment of
      // the same name, as in findDefLine, so they go in a table of their own.
      const names = assignedNames(l);
      if (!names) continue;
      inside ||= insideTripleQuotes(lines);
      if (inside[i]) continue;
      for (const n of names) if (!t.other.has(n)) t.other.set(n, i + 1);
    }
    defsOf.set(fp, t);
    return t;
  };
  const walk = (fp, nm, steps, seen, strict) => {
    if (!fp || steps > maxSteps) return null;
    const key = fp + '\u0000' + nm;
    if (seen.has(key)) return null;
    seen.add(key);
    const t = tableOf(fp);
    const line = strict ? t.top.get(nm) : (t.top.get(nm) || t.any.get(nm) || t.assign.get(nm) || t.other.get(nm));
    if (line) return { file: fp, line, via: steps };
    const rows = rowsOf(fp);
    for (const r of rows) {
      if (r.star || !r.name || (r.alias || r.name) !== nm) continue;
      const hit = walk(resolveModuleFile(fileMap, dirOf(fp), r.module), r.name, steps + 1, seen, strict);
      if (hit) return hit;
    }
    for (const r of rows) {
      if (!r.star) continue;
      const hit = walk(resolveModuleFile(fileMap, dirOf(fp), r.module), nm, steps + 1, seen, strict);
      if (hit) return hit;
    }
    return null;
  };
  return walk(file, name, 0, new Set(), true) || walk(file, name, 0, new Set(), false);
}

// ---------------------------------------------------------------------------
// Catalog assembly
// ---------------------------------------------------------------------------

const HEURISTIC_CAP = 200;  // per-package Tier-C row bound (disclosed)

/**
 * Build the full export catalog for a loaded index.
 * Returns { records, packages, pyFiles } — packages is the findPackages map
 * augmented with per-package `notes` (e.g. the _LazyModule message).
 */
export function extractExports(index) {
  const packages = findPackages(index);
  const fileMap = buildFileMap(index);
  const records = [];
  let pyFiles = 0;

  const pkgDirs = [...packages.keys()].sort((a, b) => b.length - a.length);
  const pkgOfFile = (fp) => {
    const n = norm(fp);
    return pkgDirs.find(d => d === '' || n.startsWith(d + '/')) ?? null;
  };
  const labelOf = (dir) => (packages.get(dir)?.dotted) || '(root)';

  // --- Tier A, decorator idiom: one global pass over all Python files.
  for (const [fp, lines] of index.fileLines) {
    if (!isPythonFile(fp)) continue;
    pyFiles++;
    for (const d of extractExportDecorators(lines, fp)) {
      // Group under the dotted path's parent (the canonical public package),
      // e.g. keras.activations.relu -> keras.activations.
      const pkgLabel = d.dottedPath.includes('.')
        ? d.dottedPath.slice(0, d.dottedPath.lastIndexOf('.'))
        : d.dottedPath;
      records.push({
        name: d.name, dottedPath: d.dottedPath, tier: 'declared',
        idiom: d.idiom, package: pkgLabel, pkgDir: pkgOfFile(fp),
        declSite: { file: fp, line: d.declLine },
        defSite: { file: fp, line: d.defLine },
      });
    }
  }

  // --- Per package: __all__ (A) + __init__ re-exports (B).
  for (const pkg of packages.values()) {
    const initLines = (pkg.initFile && index.fileLines.get(pkg.initFile)) || [];
    pkg.notes = [];
    // pkg.implicit is rendered by the command layer: a compact [no-init]
    // marker in summary mode (the full sentence repeated per package drowned
    // corpus-scale output), the full note in name-listing mode.
    if (initLines.some(l => /_import_structure|_LazyModule/.test(l))) {
      pkg.notes.push(
        'declares exports via _import_structure/_LazyModule, which the exports ' +
        'detector does not yet parse (#153 fast-follow) — showing __init__ ' +
        're-exports and __all__ only.');
    }

    // Tier B — promoted via __init__ imports.
    const promoted = new Map();
    for (const row of extractPythonImports(initLines, pkg.initFile, { includeRelative: true })) {
      const modFile = resolveModuleFile(fileMap, pkg.dir, row.module);
      if (!row.relative && !modFile) continue;   // absolute + external: not an export
      if (!row.name) continue;                   // plain `import a.b` binds no name here
      const exportName = row.alias || row.name;
      let defSite = null;
      if (row.star) {
        defSite = modFile ? { file: modFile, line: 1 } : null;
      } else if (modFile) {
        // The file imported from, then on through its own re-exports.
        const hit = findDefFollowing(index, fileMap, modFile, row.name);
        if (hit) defSite = hit.via ? hit : { file: hit.file, line: hit.line };
        else {
          // `from . import utils` — the name IS a submodule.
          const subFile = resolveModuleFile(fileMap, pkg.dir,
            (row.module.endsWith('.') ? row.module : row.module + '.') + row.name);
          if (subFile) defSite = { file: subFile, line: 1 };
        }
      }
      const rec = {
        name: row.star ? `* (from ${row.module})` : exportName,
        dottedPath: null, tier: 'promoted', idiom: '__init__ re-export',
        package: labelOf(pkg.dir), pkgDir: pkg.dir,
        declSite: { file: pkg.initFile, line: row.line },
        defSite,
      };
      records.push(rec);
      if (!row.star) promoted.set(exportName, rec);
    }

    // Tier A — __all__.
    const dAll = extractDunderAll(initLines);
    pkg.hasDunderAll = dAll.found;
    if (dAll.computed) {
      pkg.notes.push(
        '__all__ includes computed (non-literal) entries — only string ' +
        'literals are read mechanically; the promoted (B) tier usually ' +
        'covers the rest.');
    }
    for (const { name, line } of dAll.names) {
      let defSite = promoted.get(name)?.defSite || null;
      if (!defSite) {
        // A submodule named in __all__ (sklearn's top-level style).
        const subFile = resolveModuleFile(fileMap, pkg.dir, '.' + name);
        if (subFile) defSite = { file: subFile, line: 1 };
      }
      if (!defSite) {
        // Defined in __init__ itself, or reached through its imports: a name
        // in __all__ that arrives by "from .core import *" has no row above.
        const hit = findDefFollowing(index, fileMap, pkg.initFile, name);
        if (hit) defSite = hit.via ? hit : { file: hit.file, line: hit.line };
      }
      records.push({
        name, dottedPath: null, tier: 'declared', idiom: '__all__',
        package: labelOf(pkg.dir), pkgDir: pkg.dir,
        declSite: { file: pkg.initFile, line },
        defSite,
      });
    }
  }

  // --- Tier C — heuristic floor, only for packages with nothing above.
  const covered = new Set(records.map(r => r.pkgDir).filter(d => d !== null));
  for (const pkg of packages.values()) {
    if (covered.has(pkg.dir)) continue;
    let emitted = 0;
    let skippedTests = 0;
    const direct = [...index.fileLines.keys()].filter(fp => {
      const n = norm(fp);
      const d = n.includes('/') ? n.slice(0, n.lastIndexOf('/')) : '';
      if (d !== pkg.dir || !isPythonFile(fp)) return false;
      // The heuristic floor reads "anything public-looking" — in test/example
      // files that's all noise (the #132 lesson). Skip them, disclosed below.
      if (reTestExamplePath.test(n)) { skippedTests++; return false; }
      return true;
    });
    for (const fp of direct) {
      const lines = index.fileLines.get(fp);
      for (let i = 0; i < lines.length && emitted < HEURISTIC_CAP; i++) {
        const m = /^(?:class|(?:async\s+)?def)\s+([A-Za-z]\w*)/.exec(stripCr(lines[i]));
        if (!m) continue;
        records.push({
          name: m[1], dottedPath: null, tier: 'heuristic',
          idiom: 'top-level def (no __all__ / __init__ re-exports found)',
          package: labelOf(pkg.dir), pkgDir: pkg.dir,
          declSite: { file: fp, line: i + 1 },
          defSite: { file: fp, line: i + 1 },
        });
        emitted++;
      }
    }
    if (emitted >= HEURISTIC_CAP) {
      pkg.notes.push(`heuristic floor capped at ${HEURISTIC_CAP} names.`);
    }
    if (skippedTests && emitted) {
      pkg.notes.push(`heuristic floor skipped ${skippedTests} test/example file(s).`);
    }
  }

  return { records, packages, pyFiles };
}
