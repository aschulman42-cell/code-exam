// imports.js — per-language import extractor (Py/JS/C/Java/C#/Go/Rust, plus HTML script/link/importmap tags and run-time dynamic loads) classifying rows internal/stdlib/third-party/vendored; reads manifests, build files and lockfiles
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * imports.js — shared per-language import extractor (#156; #153/#154 reuse).
 *
 * Catalogs import statements as DATA. Each row:
 *
 *   { target, file, line, module, name, alias, relative, star }
 *
 *   import a.b.c [as x][, d.e]   ->  target a.b.c (module a.b.c, name null)
 *   from a.b import X, Y as z    ->  target a.b.X (module a.b, name X);
 *                                    target a.b.Y (name Y, alias z)
 *   from a.b import *            ->  target a.b.* (star true)
 *   from . import x / from .r import y  ->  SKIPPED by default — relative
 *     imports are intra-package wiring, not external API usage; the census
 *     ranks the de facto external surface. Pass { includeRelative: true }
 *     to get them (the #153 exports catalog needs exactly these: `__init__`
 *     re-exports are mostly relative).
 *
 * Languages: extractImports covers Python (.py/.pyi); extractJsImports,
 * extractCImports (incl. ObjC #import/@import), extractJavaImports and
 * extractCSharpImports cover the other families, extractHtmlImports reads
 * what a page LOADS (script/link/importmap tags), manifestDeps reads the
 * package manifests, and classifyImports resolves every row four ways
 * (internal / stdlib-platform / third-party / vendored) for --bom. The AI/ML
 * detectors still match imports ad hoc per framework family
 * (ai-ml-detectors.js); this is the one place imports are cataloged
 * generically.
 */

import { makeFilterMatcher } from './filter-match.js';
import { extractRustExports, rustImportRows } from './exports-rust.js';
import { isTestPath } from './test-paths.js';
import { extractServices } from './referenced-resources.js';
import { extractClientServer, countServerRoutes } from './client-server.js';

export function isPythonFile(filepath) {
  return /\.(?:pyi?|ipynb)$/i.test(filepath);   // .ipynb: converted to its code at build (notebook.js)
}

// Strip a trailing \r FIRST: indexes built from CRLF sources store it in the
// line, and `.`/`$` in JS regexes don't cross \r — without this, every import
// in a CRLF corpus silently fails to parse (found on .scikit-learn).
// Imports never legitimately contain `#` outside a comment.
const stripComment = (s) => (s || '').replace(/\r+$/, '').replace(/#.*$/, '');

/**
 * How many lines a multi-line import statement is followed for. It was 50
 * (Python) and 30 (Rust, JS/TS), which cut numpy/__init__.py's 323-line
 * re-export list at its 50th line and lost the rest in silence
 * (long-import-lists-cut-at-50-lines). The guard is now far above any real
 * list and speaks when it is reached.
 */
export const MAX_IMPORT_JOIN = 5000;
const _joinWarned = new Set();
function joinLimit(opts) { return opts && opts.maxJoin > 0 ? opts.maxJoin : MAX_IMPORT_JOIN; }
function joinLimitReached(opts, filepath, line, limit) {
  const msg = '[imports] ' + filepath + ':' + line + ': an import statement longer than ' + limit +
    ' lines was read only that far; names after it are not counted';
  if (opts && typeof opts.warn === 'function') { opts.warn(msg); return; }
  if (_joinWarned.has(filepath)) return;
  _joinWarned.add(filepath);
  console.error(msg);
}

// `Name` or `Name as Alias` (or `*`).
const reNameAs = /^([A-Za-z_]\w*|\*)(?:\s+as\s+([A-Za-z_]\w*))?$/;
// Plain-import path: `a.b.c` or `a.b.c as x`.
const rePathAs = /^([A-Za-z_][\w.]*)(?:\s+as\s+([A-Za-z_]\w*))?$/;

/**
 * Extract import rows from one Python file's lines.
 *
 * Backslash continuations and parenthesized from-imports
 * (`from x import (a,\n b)`) are joined with a bounded scan so a
 * pathological literal can't run away. Doctest lines (`>>> import x`)
 * don't match the line anchor, so they're excluded for free.
 */
export function extractPythonImports(lines, filepath, opts = {}) {
  const rows = [];
  const MAX_JOIN = joinLimit(opts);
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*(?:import|from)\s/.test(lines[i])) continue;
    const startLine = i + 1;
    let line = stripComment(lines[i]);
    // Join backslash continuations.
    let guard = 0;
    while (/\\\s*$/.test(line) && i + 1 < lines.length) {
      if (guard++ >= MAX_JOIN) { joinLimitReached(opts, filepath, startLine, MAX_JOIN); break; }
      line = line.replace(/\\\s*$/, ' ') + stripComment(lines[++i]);
    }
    // Join a parenthesized from-import name list.
    if (/^\s*from\s/.test(line) && line.includes('(') && !line.includes(')')) {
      guard = 0;
      while (!line.includes(')') && i + 1 < lines.length) {
        // A list that never closes (a damaged or truncated file) ends at the
        // next statement, which is then read in its own right.
        if (/^\s*(?:import|from|def|class)\s/.test(lines[i + 1] || '')) break;
        if (guard++ >= MAX_JOIN) { joinLimitReached(opts, filepath, startLine, MAX_JOIN); break; }
        line += ' ' + stripComment(lines[++i]);
      }
    }

    let m;
    if ((m = /^\s*from\s+(\.+[\w.]*|[A-Za-z_][\w.]*)\s+import\s+(.+)$/.exec(line))) {
      const mod = m[1];
      const relative = mod.startsWith('.');
      if (relative && !opts.includeRelative) continue;
      const join = mod.endsWith('.') ? '' : '.';
      const names = m[2].replace(/[()]/g, '');
      for (const piece of names.split(',')) {
        const nm = reNameAs.exec(piece.trim());
        if (!nm) continue;
        const [, name, alias] = nm;
        rows.push({
          target: `${mod}${join}${name}`,
          file: filepath, line: startLine,
          module: mod, name, alias: alias || null,
          relative, star: name === '*',
        });
      }
    } else if ((m = /^\s*import\s+(.+)$/.exec(line))) {
      for (const piece of m[1].split(',')) {
        const nm = rePathAs.exec(piece.trim());
        if (!nm) continue;
        const [, path, alias] = nm;
        rows.push({
          target: path,
          file: filepath, line: startLine,
          module: path, name: null, alias: alias || null,
          relative: false, star: false,
        });
      }
    }
  }
  return rows;
}

/**
 * Extract import rows from every Python file in a loaded index.
 * Returns { rows, pyFiles } — pyFiles so callers can distinguish
 * "no Python here" from "Python with no imports".
 */
export function extractImports(index, opts = {}) {
  const rows = [];
  let pyFiles = 0;
  const filesByLang = {};
  for (const [filepath, lines] of index.fileLines) {
    const got = extractFileImports(lines, filepath, opts);
    if (got == null) continue;
    const lang = got.length ? got[0].lang
      : isPythonFile(filepath) ? 'py' : isJsFile(filepath) ? 'js'
        : isCFile(filepath) ? 'c' : isJavaFile(filepath) ? 'java'
          : (isHtmlFile(filepath) || isTemplateFile(filepath)) ? 'html'
            : isGoFile(filepath) ? 'go' : isRustFile(filepath) ? 'rust'
              : isSwiftFile(filepath) ? 'swift' : isScalaFile(filepath) ? 'scala' : 'cs';
    filesByLang[lang] = (filesByLang[lang] || 0) + 1;
    if (lang === 'py') pyFiles++;
    rows.push(...got);
  }
  return { rows, pyFiles, filesByLang };
}

// ===========================================================================
// imports-bill-of-materials tier 1 (#312, #315 A3): the other languages.
// Same row shape as Python -- { target, file, line, module, name, alias,
// relative, star } -- plus `lang` on every row (Python rows carry it too,
// via extractImports). Semantics mapped per language:
//
//   relative  JS/TS: specifier starts with ./ or ../ (intra-package wiring).
//             C/C++: a QUOTED include ("local.h") -- project-local by
//             convention, exactly the intra-package sense; <system.h> is the
//             external surface, relative:false.
//             Java/Kotlin/C#: always false (no relative form exists).
//   star      import * as ns (JS), import a.b.* (Java), using static (C#
//             brings members into scope -- star:false, name carries the type).
//
// Comment handling is line-level and deliberately simple: a `//` outside
// quotes ends the line. An import specifier containing `//` (a URL import)
// is vanishingly rare in indexed corpora and is the disclosed limit.
// ===========================================================================

// .xs is xmlui's JavaScript-dialect script file — plain JS import syntax
// (bom-small-fixes-sweep-residue: the .xmlui_code index read "no extractable
// files" while holding a JS-dialect corpus).
export function isJsFile(filepath) { return /\.(?:jsx?|tsx?|mjs|cjs|mts|cts|xs)$/i.test(filepath); }
export function isCFile(filepath) { return /\.(?:c|h|cc|hh|cpp|hpp|cxx|hxx|inl|ipp|tcc|ixx|cppm)$/i.test(filepath); }
/**
 * Objective-C / C++ implementation files and prefix headers (.pch), read for
 * their #import / #include / @import lines. Kept apart from isCFile, which the
 * C export reader also uses. Until 2026-12-29 --bom read an Objective-C
 * project's headers only.
 */
export function isObjcSourceFile(filepath) { return /\.(?:m|mm|pch)$/i.test(filepath); }
/** COM / MIDL interface definitions: indexed as text, read for their own import statement. */
export function isIdlFile(filepath) { return /\.idl$/i.test(filepath); }
export function isJavaFile(filepath) { return /\.(?:java|kt|kts)$/i.test(filepath); }
export function isCSharpFile(filepath) { return /\.cs$/i.test(filepath); }
export function isHtmlFile(filepath) { return /\.(?:html?|xhtml)$/i.test(filepath); }
export function isGoFile(filepath) { return /\.go$/i.test(filepath); }
export function isRustFile(filepath) { return /\.rs$/i.test(filepath); }
export function isSwiftFile(filepath) { return /\.swift$/i.test(filepath); }
export function isScalaFile(filepath) { return /\.(?:scala|sc)$/i.test(filepath); }

// exports-catalog-swift-scala (2026-12-28): Swift and Scala had no import
// reader, so the census and the bill of materials left their files out.

/**
 * Swift: `import Module`, `import Module.Submodule`, `import struct Module.Name`
 * (also class, enum, protocol, typealias, func, let, var), with any attributes
 * before it (`@testable`, `@preconcurrency`, `@_exported`). `module` is the
 * first segment: the thing a package provides. Conditional compilation
 * (`#if canImport(X)`) is not evaluated: every branch's imports are read.
 */
export function extractSwiftImports(lines, filepath) {
  const rows = [];
  let block = false;
  for (let i = 0; i < lines.length; i++) {
    let s = String(lines[i]);
    if (block) { const e = s.indexOf('*/'); if (e < 0) continue; s = s.slice(e + 2); block = false; }
    s = stripSlashComment(s);
    const b = s.indexOf('/*');
    if (b >= 0) { if (s.indexOf('*/', b) < 0) block = true; s = s.slice(0, b); }
    const m = /^\s*((?:@\w+(?:\([^)]*\))?\s+)*)import\s+(?:(typealias|struct|class|enum|protocol|let|var|func)\s+)?([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s*;?\s*$/.exec(s);
    if (!m) continue;
    const segs = m[3].split('.');
    rows.push({
      target: m[3], file: filepath, line: i + 1, module: segs[0],
      name: m[2] ? segs[segs.length - 1] : null, alias: null, relative: false, star: false, lang: 'swift',
      ...(/@testable\b/.test(m[1]) ? { testable: true } : {}),
    });
  }
  return rows;
}

/**
 * The lines of a Scala file with comments removed (block comments nest) and
 * the text of string literals emptied, a """ string over several lines
 * included: such a string often holds other code (SQL, Python).
 */
export function scalaClean(lines) {
  const out = new Array(lines.length);
  let block = 0, triple = false;
  for (let n = 0; n < lines.length; n++) {
    const s = String(lines[n]); let o = ''; let str = false;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (block) { if (c === '/' && s[i + 1] === '*') { block++; i++; } else if (c === '*' && s[i + 1] === '/') { block--; i++; } continue; }
      if (triple) { if (s.startsWith('"""', i)) { let k = i; while (s[k] === '"') k++; triple = false; o += '"'; i = k - 1; } continue; }
      if (str) { if (c === '\\') i++; else if (c === '"') { str = false; o += '"'; } continue; }
      if (c === '/' && s[i + 1] === '/') break;
      if (c === '/' && s[i + 1] === '*') { block = 1; i++; continue; }
      if (c === '"') { if (s.startsWith('"""', i)) { triple = true; i += 2; } else str = true; o += '"'; continue; }
      if (c === "'") { const m = /^'(?:\\u[0-9a-fA-F]{4}|\\.|[^'\\])'/.exec(s.slice(i)); if (m) { o += "''"; i += m[0].length - 1; continue; } }
      o += c;
    }
    out[n] = o;
  }
  return out;
}

/**
 * Scala 2 and 3: `import a.b.C`, `import a.b.{C, D => E, _}`, `import a.b._`,
 * `import a.b.*`, `import a.b.C as T`, `import a.b.given`, several paths on
 * one statement, and a brace list over several lines. One row per name;
 * a wildcard is a `star` row for its package or object.
 *
 * Scala also imports from values (`import spark.implicits._`) and resolves a
 * path against the packages the file is in (`import sql.Row` inside
 * `package org.apache.spark`). So each row carries `scope`, the file's
 * packages from the innermost out, and an import whose first segment is a
 * name the file itself declares (a class, object, value or parameter), or a
 * wildcard import of a single name, is marked `relative` and held back unless
 * includeRelative: it is not an import of a library.
 */
export function extractScalaImports(lines, filepath, opts = {}) {
  const rows = [];
  const MAX_JOIN = joinLimit(opts);
  const clean = scalaClean(lines);
  // The packages the file is in: `package a.b` then `package c` is a.b.c, and the names of a.b.c and of a.b
  // are in scope (not those of `a`: only a package named by a package line is opened).
  let pkg = '';
  const scope = [];
  const local = new Set();
  for (const s of clean) {
    let m;
    if ((m = /^\s*package\s+([A-Za-z_][\w.]*)\s*(?:\{.*)?$/.exec(s)) && !/^\s*package\s+object\b/.test(s)) { pkg = pkg ? `${pkg}.${m[1]}` : m[1]; scope.unshift(pkg); }
    const decl = /\b(?:val|var|def|object|class|trait|enum|given)\s+([A-Za-z_]\w*)/g;
    while ((m = decl.exec(s))) local.add(m[1]);
    const param = /[(,]\s*(?:(?:implicit|using|private|protected|override|val|var|final)\s+)*([a-z_]\w*)\s*:/g;
    while ((m = param.exec(s))) local.add(m[1]);
  }
  const push = (module0, name, alias, star, line) => {
    const rooted = module0.startsWith('_root_.');          // `_root_.io.netty`: from the top, whatever the file is in
    const module = rooted ? module0.slice(7) : module0;
    const segs = module.split('.'); const first = segs[0];
    const cap = segs.findIndex((x) => /^[A-Z]/.test(x));
    // Not a library path: a name the file declares; a capitalised first segment (an object or class: packages are
    // lower-case by convention); a wildcard import of a single name; or a segment written lowerCamel before any
    // class name (sparkSession.implicits._, testImplicits._), which is a value the file inherits.
    const relative = !rooted && (local.has(first) || cap === 0 || (star && segs.length === 1)
      || (cap < 0 ? segs : segs.slice(0, cap)).some((x) => /^[a-z]+[A-Z]/.test(x))
      || (segs.length === 1 && !name && /^[a-z]+[A-Z]/.test(first)));
    if (relative && !opts.includeRelative) return;
    rows.push({ target: star ? `${module}.*` : name ? `${module}.${name}` : module, file: filepath, line, module, name: name || null, alias: alias || null, relative, star: !!star, lang: 'scala', scope: rooted ? [] : scope });
  };
  const PATH = /^[A-Za-z_`][\w`]*(?:\.[A-Za-z_`][\w`]*)*$/;
  for (let i = 0; i < clean.length; i++) {
    let s = clean[i];
    const startLine = i + 1;
    if (!/^\s*import\s+\S/.test(s)) continue;
    let guard = 0;
    while ((s.match(/\{/g) || []).length > (s.match(/\}/g) || []).length && i + 1 < clean.length) {
      if (guard++ >= MAX_JOIN) { joinLimitReached(opts, filepath, startLine, MAX_JOIN); break; }
      s += ' ' + clean[++i];
    }
    const body = s.replace(/^\s*import\s+/, '').replace(/;\s*$/, '').trim();
    // Split on commas that are not inside braces: `import a.b.C, d.e.F`.
    const exprs = []; let depth = 0, cur = '';
    for (const ch of body) {
      if (ch === '{') depth++;
      if (ch === '}') depth--;
      if (ch === ',' && depth === 0) { exprs.push(cur); cur = ''; } else cur += ch;
    }
    if (cur.trim()) exprs.push(cur);
    for (const e0 of exprs) {
      const e = e0.trim().replace(/`/g, '');
      const brace = e.indexOf('{');
      if (brace >= 0) {
        const prefix = e.slice(0, brace).trim().replace(/\.$/, '');
        if (!PATH.test(prefix)) continue;
        for (const sel0 of e.slice(brace + 1, e.lastIndexOf('}') < 0 ? e.length : e.lastIndexOf('}')).split(',')) {
          const sel = sel0.trim(); if (!sel) continue;
          if (sel === '_' || sel === '*' || /^given\b/.test(sel)) { push(prefix, null, null, true, startLine); continue; }
          const rn = /^([A-Za-z_]\w*)\s*(?:=>|\bas\b)\s*([A-Za-z_]\w*)$/.exec(sel);
          if (rn) { push(prefix, rn[1], rn[2] === '_' ? null : rn[2], false, startLine); continue; }
          if (/^[A-Za-z_]\w*$/.test(sel)) push(prefix, sel, null, false, startLine);
        }
        continue;
      }
      const as = /^(\S+)\s+as\s+([A-Za-z_]\w*)$/.exec(e);
      const path = (as ? as[1] : e).trim();
      const wild = /^(.*)\.(?:_|\*|given)$/.exec(path);
      if (wild) { if (PATH.test(wild[1])) push(wild[1], null, null, true, startLine); continue; }
      if (!PATH.test(path)) continue;
      const segs = path.split('.');
      if (segs.length === 1) push(segs[0], null, as ? as[2] : null, false, startLine);
      else push(segs.slice(0, -1).join('.'), segs[segs.length - 1], as ? as[2] : null, false, startLine);
    }
  }
  return rows;
}

// ===========================================================================
// bom-tier2-notices-and-build-manifests, part 1: Go and Rust. Their manifests
// (go.mod, Cargo.toml) have parsed since tier 1, but their imports were never
// extracted, so manifest corroboration could never fire for a Go or Rust
// corpus and a whole tree read as importing nothing.
// ===========================================================================

/** Go: `import "x"`, `import alias "x"`, and grouped `import ( … )` over lines. */
export function extractGoImports(lines, filepath) {
  const rows = [];
  // `.` imports the package's names into scope (star); `_` imports for side
  // effects only (no alias); anything else is an alias.
  const push = (mod, alias, line) => rows.push({
    target: mod, file: filepath, line, module: mod, name: null,
    alias: alias && alias !== '_' && alias !== '.' ? alias : null, relative: false, star: alias === '.', lang: 'go',
  });
  const spec = /(?:([A-Za-z_]\w*|\.|_)\s+)?"([^"]+)"/g;
  let inGroup = false;
  for (let i = 0; i < lines.length; i++) {
    const s = stripSlashComment(lines[i]);
    if (inGroup) {
      if (/^\s*\)/.test(s)) { inGroup = false; continue; }
      let m; spec.lastIndex = 0;
      while ((m = spec.exec(s))) push(m[2], m[1] || null, i + 1);
      continue;
    }
    let m;
    if ((m = /^\s*import\s+(?:([A-Za-z_]\w*|\.|_)\s+)?"([^"]+)"/.exec(s))) { push(m[2], m[1] || null, i + 1); continue; }
    if (/^\s*import\s*\(\s*$/.test(s)) { inGroup = true; continue; }
    if ((m = /^\s*import\s*\(\s*(.+?)\s*\)\s*$/.exec(s))) {
      let mm; spec.lastIndex = 0;
      while ((mm = spec.exec(m[1]))) push(mm[2], mm[1] || null, i + 1);
    }
  }
  return rows;
}

// `a::b::{c, d::{e, f as g}, self, *}` → one call per leaf path.
function _expandRustUse(body, prefix, emit) {
  const b = body.trim();
  const brace = b.indexOf('{');
  if (brace < 0) {
    const m = /^([\w:*]+)(?:\s+as\s+([A-Za-z_]\w*))?$/.exec(b.replace(/\s+/g, ' '));
    if (!m) return;
    const path = (prefix + m[1]).replace(/::self$/, '');
    if (path === '*' || path.endsWith('::*')) emit(path.replace(/(?:^|::)\*$/, ''), null, true);
    else emit(path, m[2] || null, false);
    return;
  }
  const head = b.slice(0, brace).trim();
  const inner = b.slice(brace + 1, b.lastIndexOf('}'));
  const parts = [];
  let depth = 0, cur = '';
  for (const ch of inner) {
    if (ch === '{') depth++;
    if (ch === '}') depth--;
    if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  for (const p of parts) {
    const t = p.trim();
    if (!t) continue;
    if (t === 'self') emit((prefix + head).replace(/::$/, ''), null, false);
    else _expandRustUse(t, prefix + head, emit);
  }
}

/**
 * Rust: `use a::b::{c, d as e}`, `use a::*`, `extern crate x`, and `mod x;`
 * (the crate's own module tree, relative). `crate::`, `self::` and `super::`
 * paths are relative too; held back unless includeRelative, like JS.
 */
export function extractRustImports(lines, filepath, opts = {}) {
  const rows = [];
  const MAX_JOIN = joinLimit(opts);
  const push = (module, name, alias, star, line, relative) => {
    if (relative && !opts.includeRelative) return;
    rows.push({ target: name ? `${module}::${name}` : module, file: filepath, line, module, name: name || null, alias: alias || null, relative, star: !!star, lang: 'rust' });
  };
  const ownMods = new Set();
  for (const l of lines) { const m = /^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_]\w*)\s*[;{]/.exec(String(l)); if (m) ownMods.add(m[1]); }
  for (let i = 0; i < lines.length; i++) {
    let s = stripSlashComment(lines[i]);
    const startLine = i + 1;
    let m;
    if ((m = /^\s*(?:pub(?:\([^)]*\))?\s+)?extern\s+crate\s+([A-Za-z_]\w*)(?:\s+as\s+([A-Za-z_]\w*))?\s*;/.exec(s))) { push(m[1], null, m[2] || null, false, startLine, false); continue; }
    if ((m = /^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_]\w*)\s*;/.exec(s))) { push(m[1], null, null, false, startLine, true); continue; }
    if (!/^\s*(?:pub(?:\([^)]*\))?\s+)?use\s+/.test(s)) continue;
    let guard = 0;
    while (!/;\s*$/.test(s) && i + 1 < lines.length) {
      if (guard++ >= MAX_JOIN) { joinLimitReached(opts, filepath, startLine, MAX_JOIN); break; }
      s += ' ' + stripSlashComment(lines[++i]);
    }
    const body = s.replace(/^\s*(?:pub(?:\([^)]*\))?\s+)?use\s+/, '').replace(/;\s*$/, '').trim();
    _expandRustUse(body, '', (path, alias, star) => {
      const segs = path.split('::').filter(Boolean);
      if (!segs.length) return;
      // The crate's own, as much as `crate::` is: a capitalised first segment (crate names are lower case;
      // `use OwnedKind::{Dir, File};` names an enum's variants) or a module this file declares with `mod x`.
      // A module declared in another file of the crate is recognised by the bill of materials, which knows the
      // crate; here it is still listed (bom-external-rows-that-are-not-external, Part B).
      const relative = segs[0] === 'crate' || segs[0] === 'self' || segs[0] === 'super' || /^[A-Z]/.test(segs[0]) || ownMods.has(segs[0]);
      if (star) { push(segs.join('::'), null, null, true, startLine, relative); return; }
      const module = segs.length > 1 ? segs.slice(0, -1).join('::') : segs[0];
      const name = segs.length > 1 ? segs[segs.length - 1] : null;
      push(module, name, alias, false, startLine, relative);
    });
  }
  return rows;
}
// Server-side page templates carry a web app's <script>/<link> tags as often
// as .html does, so the tag scan runs on them when they are indexed (most of
// these extensions need --add-extensions at build). Only what the page LOADS
// is read: the template language's own imports (PHP use/require, Ruby
// require) have no extractor here.
export function isTemplateFile(filepath) {
  return /\.(?:php|phtml|jsp|jspx|aspx|ascx|cshtml|vbhtml|razor|erb|ejs|hbs|handlebars|mustache|twig|njk|nunjucks|jinja2?|j2|liquid|tpl|tmpl)$/i.test(filepath);
}

const stripSlashComment = (s) => {
  const t = (s || '').replace(/\r+$/, '');
  let out = '';
  let q = null;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { out += c; if (c === q && t[i - 1] !== '\\') q = null; continue; }
    if (c === '"' || c === "'" || c === '`') { q = c; out += c; continue; }
    if (c === '/' && t[i + 1] === '/') break;
    if (c === '/' && t[i + 1] === '*') {
      const end = t.indexOf('*/', i + 2);
      if (end < 0) break;
      i = end + 1; continue;
    }
    out += c;
  }
  return out;
};

/** JS/TS: import declarations, re-exports from a module, require(), dynamic import(). */
export function extractJsImports(lines, filepath, opts = {}) {
  const rows = [];
  const MAX_JOIN = joinLimit(opts);
  // A clause that opens a brace list: "import {", "import type {",
  // "import def, {", "export {", "export type {". Only these are followed by
  // brace balance, so "export const table = {" is not read as a list.
  const BRACE_LIST = /^\s*(?:import|export)\s+(?:type\s+)?(?:[A-Za-z_$][\w$]*\s*,\s*)?\{/;
  const openBraces = (t) => (t.match(/\{/g) || []).length - (t.match(/\}/g) || []).length;
  const push = (module, name, alias, star, line, typeOnly = false, reexport = false) => {
    const relative = module.startsWith('./') || module.startsWith('../');
    if (relative && !opts.includeRelative) return;
    // A URL specifier (`import x from 'https://esm.sh/preact@10'`) is a
    // library loaded over the network, not an npm name: carry the host and
    // the library/version the URL names (bom-html-loaded-libraries).
    const isUrl = /^(?:https?:)?\/\//i.test(module);
    const lib = isUrl ? libFromUrl(module) : null;
    const head = lib && lib.name ? lib.name : module;   // the census ranks `preact.default`, not the URL
    rows.push({
      target: name ? `${head}.${name}` : head,
      file: filepath, line, module, name: name || null, alias: alias || null,
      relative, star: !!star, lang: 'js',
      ...(typeOnly ? { typeOnly: true } : {}),
      // `export { a } from`, `export * from`: the name is passed on, not bound in this file (exports-catalog-javascript-member-access).
      ...(reexport ? { reexport: true } : {}),
      ...(isUrl ? { url: true, host: lib ? lib.host : null, libName: lib ? lib.name : null, libVersion: lib ? lib.version : null } : {}),
    });
  };
  for (let i = 0; i < lines.length; i++) {
    const startLine = i + 1;
    let line = stripSlashComment(lines[i]);
    if (!/^\s*(?:import\b|export\b.*\bfrom\b|(?:const|let|var)\b.*\brequire\s*\()/.test(line)
      && !/\brequire\s*\(\s*['"]/.test(line) && !/\bimport\s*\(\s*['"]/.test(line)
      // A multi-line "export {" has no "from" on its first line: admit it by
      // its open brace list; the join finds out whether a specifier follows.
      && !(BRACE_LIST.test(line) && openBraces(line) > 0)) continue;
    // Join a multi-line import/export clause until its from-specifier lands.
    let guard = 0;
    while (/^\s*(?:import|export)\b/.test(line) && !/['"][^'"]*['"]/.test(line.split(/\bfrom\b/)[1] || '')
      && !/^\s*import\s*['"]/.test(line) && !/\bfrom\b\s*['"]/.test(line)
      && i + 1 < lines.length
      // Until the brace list closes (the last name need not end in a comma);
      // then, as before, while the clause visibly continues; and one more
      // line after a closed list when "from" is written on its own line.
      && ((BRACE_LIST.test(line) && openBraces(line) > 0)
        || /[{,]\s*$|^\s*(?:import|export)\s*$/.test(line.trimEnd())
        || (BRACE_LIST.test(line) && /\}\s*$/.test(line.trimEnd()) && /^\s*from\b/.test(lines[i + 1] || '')))) {
      if (guard++ >= MAX_JOIN) { joinLimitReached(opts, filepath, startLine, MAX_JOIN); break; }
      line += ' ' + stripSlashComment(lines[++i]);
    }
    let m;
    // import 'mod';  (bare side-effect import)
    if ((m = /^\s*import\s*['"]([^'"]+)['"]/.exec(line))) { push(m[1], null, null, false, startLine); continue; }
    // import ... from 'mod'  /  export ... from 'mod'
    if ((m = /^\s*(import|export)\s+(.+?)\s+from\s*['"]([^'"]+)['"]/.exec(line))) {
      // TypeScript `import type ...` / `export type ...`: the whole clause is types.
      // Before 2026-12-27 the word `type` in `import type { A } from` was read as
      // a default import named `type`, one phantom row per such statement.
      const typeClause = /^type\s+(?=[{*A-Za-z_$])(?!from\b)/.test(m[2]) && !/^type\s*,/.test(m[2]);
      const clause = typeClause ? m[2].replace(/^type\s+/, '') : m[2];
      const mod = m[3];
      let mm;
      const reexp = m[1] === 'export';
      if ((mm = /\*\s+as\s+([A-Za-z_$][\w$]*)/.exec(clause))) push(mod, null, mm[1], true, startLine, typeClause, reexp);
      const braces = /\{([^}]*)\}/.exec(clause);
      if (braces) {
        for (const piece of braces[1].split(',')) {
          const p = piece.trim();
          if (!p) continue;
          const nm = /^(type\s+)?([A-Za-z_$][\w$]*|default)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(p);
          if (nm) push(mod, nm[2], nm[3] || null, false, startLine, typeClause || !!nm[1], reexp);
        }
      }
      const head = clause.replace(/\{[^}]*\}/, '').replace(/\*\s+as\s+[A-Za-z_$][\w$]*/, '').replace(/[,\s]+/g, ' ').trim();
      if (m[1] === 'import' && /^[A-Za-z_$][\w$]*$/.test(head)) push(mod, 'default', head, false, startLine, typeClause);
      // export * from 'mod' -- the whole-surface re-export; the bare star
      // survives the head-stripping above precisely when there was no `as`.
      if (head === '*') push(mod, null, null, true, startLine, false, true);
      continue;
    }
    // export * from 'mod'
    if ((m = /^\s*export\s*\*\s*from\s*['"]([^'"]+)['"]/.exec(line))) { push(m[1], null, null, true, startLine, false, true); continue; }
    // const { a, b: c } = require('mod')  -- the names it takes, as a named import says them
    // (exports-catalog-javascript-member-access; before, one row for the module and no names).
    if ((m = /^\s*(?:const|let|var)\s*\{([^{}]*)\}\s*=\s*require\s*\(\s*['"]([^'"]+)['"]\s*\)\s*;?\s*$/.exec(line))) {
      let took = 0;
      for (const piece of m[1].split(',')) {
        const nm = /^([A-Za-z_$][\w$]*)(?:\s*:\s*([A-Za-z_$][\w$]*))?(?:\s*=.*)?$/.exec(piece.trim());
        if (nm) { push(m[2], nm[1], nm[2] || null, false, startLine); took++; }
      }
      if (took) continue;
    }
    // require('mod') -- one row per call, alias from a simple const binding.
    let re = /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
    let hadReq = false;
    while ((m = re.exec(line))) {
      hadReq = true;
      const bind = /^\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/.exec(line);
      push(m[1], null, bind ? bind[1] : null, false, startLine);
    }
    if (hadReq) continue;
    // dynamic import('mod')
    re = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
    while ((m = re.exec(line))) push(m[1], null, null, false, startLine);
  }
  return rows;
}

/** C/C++: #include; ObjC: #import and @import. Quoted includes are `relative` (project-local); angle-bracket includes are the external surface. */
export function extractCImports(lines, filepath, opts = {}) {
  const rows = [];
  for (let i = 0; i < lines.length; i++) {
    // ObjC modules: `@import Foundation;` — a module name, no header file.
    // (bom-small-fixes-sweep-residue; with #import below, the fix for the iOS
    // headers index reading 26,175 files / zero import sites.)
    const om = /^\s*@import\s+([A-Za-z_][\w.]*)\s*;/.exec((lines[i] || '').replace(/\r+$/, ''));
    if (om) {
      rows.push({
        target: om[1], file: filepath, line: i + 1,
        module: om[1], name: null, alias: null, relative: false, star: false, lang: 'c', objcModule: true,
      });
      continue;
    }
    // MSVC linker inputs declared in source: the closest thing Windows C code
    // has to a dependency manifest that lives IN the corpus. One row per
    // pragma, linkLib:true, so the BoM shows the .lib surface beside the
    // header surface (Andrew's ask, 2026-09-04: "something that showed .lib
    // files rather than .h"). Build-file manifests (.vcxproj AdditionalDeps,
    // CMake target_link_libraries) are a later manifest kind.
    const pl = /^\s*#\s*pragma\s+comment\s*\(\s*lib\s*,\s*"([^"]+)"\s*\)/.exec((lines[i] || '').replace(/\r+$/, ''));
    if (pl) {
      rows.push({
        target: pl[1], file: filepath, line: i + 1,
        module: pl[1], name: null, alias: null, relative: false, star: false, lang: 'c', linkLib: true,
      });
      continue;
    }
    // #import is ObjC's #include-with-once semantics — same quoted-vs-angle
    // meaning, same row shape.
    const m = /^\s*#\s*(?:include|import)\s*(<([^>]+)>|"([^"]+)")/.exec((lines[i] || '').replace(/\r+$/, ''));
    if (!m) continue;
    const relative = m[3] != null;               // quoted form
    if (relative && !opts.includeRelative) continue;
    const module = (m[2] || m[3]).trim();
    rows.push({
      target: module, file: filepath, line: i + 1,
      module, name: null, alias: null, relative, star: false, lang: 'c',
    });
  }
  return rows;
}

/** Java (and Kotlin: same line shape, optional semicolon): import [static] a.b.C[.*]. */
export function extractJavaImports(lines, filepath) {
  const rows = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*import\s+(static\s+)?([A-Za-z_][\w.]*?)(\.\*)?\s*;?\s*$/.exec(stripSlashComment(lines[i]));
    if (!m || !m[2].includes('.')) continue;
    const star = !!m[3];
    const path = m[2];
    const name = star ? '*' : path.split('.').pop();
    const module = star ? path : path.split('.').slice(0, -1).join('.');
    rows.push({
      target: star ? `${path}.*` : path,
      file: filepath, line: i + 1,
      module, name, alias: null, relative: false, star, lang: 'java',
    });
  }
  return rows;
}

/** C#: using directives (namespace, static, alias). `using (resource)` statements never match. */
export function extractCSharpImports(lines, filepath) {
  const rows = [];
  for (let i = 0; i < lines.length; i++) {
    const line = stripSlashComment(lines[i]);
    let m;
    if ((m = /^\s*using\s+static\s+([A-Za-z_][\w.]*)\s*;/.exec(line))) {
      const path = m[1];
      rows.push({ target: path, file: filepath, line: i + 1, module: path.split('.').slice(0, -1).join('.'),
        name: path.split('.').pop(), alias: null, relative: false, star: false, lang: 'cs' });
      continue;
    }
    if ((m = /^\s*using\s+([A-Za-z_][\w]*)\s*=\s*([A-Za-z_][\w.]*)\s*;/.exec(line))) {
      rows.push({ target: m[2], file: filepath, line: i + 1, module: m[2], name: null, alias: m[1],
        relative: false, star: false, lang: 'cs' });
      continue;
    }
    if ((m = /^\s*(?:global\s+)?using\s+([A-Za-z_][\w.]*)\s*;/.exec(line))) {
      rows.push({ target: m[1], file: filepath, line: i + 1, module: m[1], name: null, alias: null,
        relative: false, star: false, lang: 'cs' });
    }
  }
  return rows;
}

/**
 * IDL (default-extensions-import-export-files): `import "unknwn.idl";` (several
 * names may share one statement), `importlib("stdole2.tlb")` inside a library
 * block, and the preprocessor's #include. An IDL import is always a quoted
 * name and says nothing about local versus system, so it is not `relative`:
 * on the Windows samples every one sampled names an SDK file. Rows are
 * lang 'c' with idl: true; an importlib row also carries typeLib: true.
 * A cpp_quote("#include ...") is text passed to the generated header, not an
 * import of the IDL file, and is not read.
 */
export function extractIdlImports(lines, filepath, opts = {}) {
  const rows = [];
  const row = (module, i, extra) => rows.push({
    target: module, file: filepath, line: i + 1,
    module, name: null, alias: null, relative: false, star: false, lang: 'c', idl: true, ...extra,
  });
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] || '').replace(/\r+$/, '');
    if (/^\s*\/\//.test(line)) continue;
    const im = /^\s*import\s+((?:"[^"]+"\s*,\s*)*"[^"]+")\s*;/.exec(line);
    if (im) { for (const q of im[1].match(/"[^"]+"/g)) row(q.slice(1, -1), i); continue; }
    const inc = /^\s*#\s*include\s*(<([^>]+)>|"([^"]+)")/.exec(line);
    if (inc) {
      const relative = inc[3] != null;
      if (relative && !opts.includeRelative) continue;
      row((inc[2] || inc[3]).trim(), i, { relative });
      continue;
    }
    const lib = /\bimportlib\s*\(\s*"([^"]+)"\s*\)/g; let m;
    while ((m = lib.exec(line))) row(m[1], i, { typeLib: true });
  }
  return rows;
}

/** Per-language dispatch for one file; null when the language has no extractor yet. */
export function extractFileImports(lines, filepath, opts = {}) {
  if (isIdlFile(filepath)) return extractIdlImports(lines, filepath, opts);
  if (isPythonFile(filepath)) return extractPythonImports(lines, filepath, opts).map((r) => ({ lang: 'py', ...r }));
  if (isJsFile(filepath)) return extractJsImports(lines, filepath, opts);
  if (isCFile(filepath)) return extractCImports(lines, filepath, opts);
  if (isObjcSourceFile(filepath)) {
    // A .m file may be MATLAB: one with no such line is not counted as a C file.
    const got = extractCImports(lines, filepath, opts);
    return got.length ? got : null;
  }
  if (isJavaFile(filepath)) return extractJavaImports(lines, filepath);
  if (isCSharpFile(filepath)) return extractCSharpImports(lines, filepath);
  if (isHtmlFile(filepath) || isTemplateFile(filepath)) return extractHtmlImports(lines, filepath, opts);
  if (isGoFile(filepath)) return extractGoImports(lines, filepath);
  if (isRustFile(filepath)) return extractRustImports(lines, filepath, opts);
  if (isSwiftFile(filepath)) return extractSwiftImports(lines, filepath);
  if (isScalaFile(filepath)) return extractScalaImports(lines, filepath, opts);
  return null;
}

// ===========================================================================
// bom-html-loaded-libraries: what a web page LOADS. A front end's libraries
// often arrive by <script src>, <link rel="stylesheet">, an importmap or a
// URL import rather than by an import statement, and none of those were
// read: Mermaid, loaded by one <script> tag in public/index.html, was absent
// from --bom and --census-imports on CodeExam's own index (2026-10-17).
//
// Rows keep the shape above. `module` is the raw src/href/URL, `target` the
// library name the tag loads (what the census ranks), `lang` is 'html' and
// `kind` names the tag (script-tag / stylesheet / modulepreload / preload /
// importmap). `libName` / `libVersion` come from the filename
// (jquery-3.7.1.min.js) or a CDN path (jsDelivr, unpkg, esm.sh, cdnjs,
// Google Hosted Libraries) — never from the loaded file's contents, which
// the index usually does not hold: vendor/ and its kin are skipped at build
// (archive.js SKIP_DIRS). A local path under such a directory is still a
// library (relative: false, so the census counts it); any other local path
// is the page's own asset (relative: true, intra-package wiring).
// ===========================================================================

const _CDN_PATH_PATTERNS = [
  /^\/npm\/((?:@[^/@]+\/)?[^/@]+)(?:@v?([^/]+))?/,   // cdn.jsdelivr.net/npm/<name>@<ver>/…
  /^\/gh\/[^/]+\/([^/@]+)(?:@v?([^/]+))?/,            // cdn.jsdelivr.net/gh/<user>/<repo>@<ver>/…
  /^\/ajax\/libs\/([^/]+)\/([^/]+)\//,                // cdnjs.cloudflare.com and ajax.googleapis.com /ajax/libs/<name>/<ver>/…
  /^\/((?:@[^/@]+\/)?[^/@]+)@v?([^/]+)/,              // unpkg.com/<name>@<ver>/…, esm.sh/<name>@<ver>
];

/**
 * Library name and version from a loaded file's basename:
 *   jquery-3.7.1.min.js -> { name: 'jquery', version: '3.7.1' }
 *   mermaid.min.js      -> { name: 'mermaid', version: null }
 *   bootstrap.bundle.min.js -> 'bootstrap';  d3.v7.min.js -> { 'd3', '7' }
 */
export function libFromBasename(base) {
  let b = String(base || '').split(/[?#]/)[0];
  b = b.replace(/\.(?:m?js|cjs|css|wasm)$/i, '');
  b = b.replace(/\.(?:min|bundle|umd|esm|iife|global|prod|production|development|dev|slim)(?=\.|$)/gi, '');
  let version = null;
  const v = /^(.*?)[-_.@](?:v(\d+(?:\.\d+)*)|(\d+(?:\.\d+)+)(?:[-+][\w.]+)?)$/.exec(b);
  if (v) { b = v[1]; version = v[2] || v[3]; }
  b = b.replace(/[-_.]+$/, '');
  return { name: b || String(base || ''), version };
}

/** Library name, version and host from a URL; CDN path conventions first, then the basename rule. */
export function libFromUrl(url) {
  let u;
  try { u = new URL(/^\/\//.test(url) ? `https:${url}` : url); } catch { return null; }
  for (const re of _CDN_PATH_PATTERNS) {
    const m = re.exec(u.pathname);
    if (m) return { host: u.hostname, name: m[1], version: m[2] || null, fromPath: true };
  }
  const { name, version } = libFromBasename(u.pathname.split('/').pop());
  return { host: u.hostname, name, version, fromPath: false };
}

// Attribute value out of one tag's attribute text; `(?:^|[\s"'])` keeps
// `data-src=` from matching `src=`.
const _htmlAttr = (tag, name) => {
  const m = new RegExp(`(?:^|[\\s"'])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '').trim() : null;
};

/** HTML: <script src>, <link rel="stylesheet"|"modulepreload"|"preload" as=script/style>, importmap entries. */
export function extractHtmlImports(lines, filepath, opts = {}) {
  const rows = [];
  const raw = (lines || []).map((l) => String(l || '').replace(/\r+$/, '')).join('\n');
  // Blank comments, keeping their newlines so offsets still map to lines.
  const text = raw.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lineStarts.push(i + 1);
  const lineOf = (at) => {
    let lo = 0, hi = lineStarts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStarts[mid] <= at) lo = mid; else hi = mid - 1; }
    return lo + 1;
  };
  const push = (kind, src, at, extra = {}) => {
    const s = String(src || '').trim();
    if (!s || /^(?:data|javascript|blob|about):/i.test(s)) return;
    // A templated value (`{{ static('js/app.js') }}`, `<?= asset('x.js') ?>`,
    // `<%= asset_path 'x.js' %>`) names its asset in a quoted literal when it
    // names one at all; that literal is what resolves. The raw value stays in
    // `module` so the row is traceable. With no literal the row is kept but
    // treated as the page's own wiring (relative), so the census does not
    // rank a template expression as a library; --bom still lists it.
    const templated = /\{\{|\{%|<%|<\?|\$\{|@\(/.test(s);
    const literal = templated ? ((/['"]([^'"]*\.(?:m?js|cjs|css|wasm))(?:\?[^'"]*)?['"]/i.exec(s) || [])[1] || null) : null;
    const effective = templated ? literal : s;
    const isUrl = !!effective && /^(?:https?:)?\/\//i.test(effective);
    const path = effective ? effective.split(/[?#]/)[0] : null;
    const vendored = !!path && !isUrl && VENDOR_DIR_RE.test(path);
    const relative = !isUrl && !vendored;
    if (relative && !opts.includeRelative) return;
    const lib = !effective ? null : isUrl ? libFromUrl(effective) : libFromBasename(path.split('/').pop());
    const name = (lib && lib.name) || s;
    rows.push({
      target: name, file: filepath, line: lineOf(at),
      module: s, name: null, alias: null, relative, star: false, lang: 'html', kind,
      url: isUrl, host: isUrl && lib ? lib.host : null,
      libName: name, libVersion: lib ? lib.version : null,
      ...(templated ? { templated: true, templatedPath: path } : {}), ...extra,
    });
  };
  // A quoted attribute value may itself contain `>` (`src="<?= asset('x') ?>"`),
  // so the tag body is quoted strings or non-`>` characters, not just non-`>`.
  const tagRe = /<(script|link)\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/gi;
  let m;
  while ((m = tagRe.exec(text))) {
    const tag = m[2];
    if (m[1].toLowerCase() === 'script') {
      if ((_htmlAttr(tag, 'type') || '').toLowerCase() === 'importmap') {
        const end = text.indexOf('</script', tagRe.lastIndex);
        const body = end < 0 ? '' : text.slice(tagRe.lastIndex, end);
        let map = null;
        try { map = JSON.parse(body); } catch { map = null; }
        const imports = map && map.imports && typeof map.imports === 'object' ? map.imports : {};
        for (const [specifier, dest] of Object.entries(imports)) {
          if (typeof dest !== 'string') continue;
          const at = text.indexOf(JSON.stringify(specifier), tagRe.lastIndex);
          push('importmap', dest, at < 0 ? m.index : at, { importName: specifier });
        }
        continue;
      }
      const src = _htmlAttr(tag, 'src');
      if (src) push('script-tag', src, m.index);
      continue;
    }
    const rel = (_htmlAttr(tag, 'rel') || '').toLowerCase();
    const href = _htmlAttr(tag, 'href');
    if (!href) continue;
    if (/\bstylesheet\b/.test(rel)) push('stylesheet', href, m.index);
    else if (/\bmodulepreload\b/.test(rel)) push('modulepreload', href, m.index);
    else if (/\bpreload\b/.test(rel) && /^(?:script|style)$/i.test(_htmlAttr(tag, 'as') || '')) push('preload', href, m.index);
  }
  return rows;
}

/**
 * The HTML half of a report's coverage statement, or null when nothing needs
 * saying. An index stores the extensions its ARCHIVE expansion skipped (#191,
 * `skipped_extensions`; a plain directory build stores none — its on-disk skip
 * census is a live scan at build time), so an archive-built index can name the
 * HTML it never saw; otherwise an index with JS and no HTML gets the
 * conditional form. Reading the source tree to count is not an option here:
 * reports answer from the index alone.
 */
export function htmlCoverageNote(index, filesByLang) {
  const skipped = (index && index.skippedExtensions) || {};
  const n = ['.html', '.htm', 'html', 'htm'].reduce((s, k) => s + (Number(skipped[k]) || 0), 0);
  if (n) {
    return `${n} HTML file(s) were not indexed at build (not in the default extensions), so their tags were not read; ` +
      'rebuild with --add-extensions .html,.htm to include them.';
  }
  const html = (filesByLang && filesByLang.html) || 0;
  const js = (filesByLang && filesByLang.js) || 0;
  if (!html && js) {
    return 'No HTML in this index: if the source has pages that load libraries by <script> or <link> tags, ' +
      'those were not read; rebuild with --add-extensions .html,.htm.';
  }
  return null;
}

/**
 * Tag-shaped strings in NON-page files: HTML that code emits
 * (`writeText("<script src=\"http://…/ga.js\">")` — jdiff, in
 * .android-1.5-java — or a snippet in a README). Not rows: a dependency of the
 * generated output, not of the program, with no page context to resolve a
 * local path, and --referenced-resources already catalogues the URLs. But the
 * reports say they exist, so "not in the BoM" is not read as "nothing this
 * code makes loads it" (Andrew, 2026-10-17). Counts sites and distinct files.
 */
const _CODE_TAG_RE = /<(?:script\b[^>]*?\bsrc\s*=|link\b[^>]*?\bhref\s*=)/gi;
export function tagsInCodeStrings(index) {
  let sites = 0;
  const files = new Set();
  for (const [filepath, lines] of index.fileLines) {
    if (isHtmlFile(filepath) || isTemplateFile(filepath)) continue;
    for (const line of lines) {
      if (!/<(?:script|link)\b/i.test(line)) continue;
      const n = (String(line).match(_CODE_TAG_RE) || []).length;
      if (n) { sites += n; files.add(filepath); }
    }
  }
  return { sites, files: files.size };
}

/** The signpost line for `tagsInCodeStrings` counts, or null when there are none. */
export function codeStringTagNote({ sites = 0, files = 0 } = {}) {
  if (!sites) return null;
  return `${sites} script/link tag(s) inside non-page files (code strings, docs) in ${files} file(s), not counted above; ` +
    '--referenced-resources catalogues the URLs they name.';
}

// ===========================================================================
// bom-tier2-notices-and-build-manifests, part 3: run-time dynamic linking,
// #27's third phase item — what import tables miss. Every site names its API;
// a literal target is classified by the same rules as an import (a .dll/.so
// basename as a link library, a Java class as a Java import, a .NET assembly
// as a C# namespace, a Python module as a Python import); a computed target
// is counted, never guessed. Symbol lookups (GetProcAddress, dlsym) are
// counted beside the load calls they complete.
// ===========================================================================

const DYNAMIC_LOAD_PATTERNS = [
  // [api label, regex (group 1 = literal target when the call has one), kind]
  ['LoadLibrary', /\bLoadLibrary(?:Ex)?[AW]?\s*\(\s*(?:L?"([^"]+)")?/g, 'lib'],
  ['GetProcAddress', /\bGetProcAddress\s*\(/g, 'symbol'],
  ['dlopen', /\bdlopen\s*\(\s*(?:"([^"]+)")?/g, 'lib'],
  ['dlsym', /\bdlsym\s*\(/g, 'symbol'],
  ['CFBundleGetFunctionPointerForName', /\bCFBundleGetFunctionPointerForName\s*\(/g, 'symbol'],
  ['NSLookupSymbolInModule', /\bNSLookupSymbolInModule\s*\(/g, 'symbol'],
  ['Class.forName', /\bClass\.forName\s*\(\s*(?:"([^"]+)")?/g, 'java'],
  ['ClassLoader.loadClass', /\b(?:[Cc]lassLoader|loader)\.loadClass\s*\(\s*(?:"([^"]+)")?/g, 'java'],
  ['System.loadLibrary', /\bSystem\.load(?:Library)?\s*\(\s*(?:"([^"]+)")?/g, 'lib'],
  ['Assembly.Load', /\bAssembly\.Load(?:From|File|WithPartialName)?\s*\(\s*(?:@?"([^"]+)")?/g, 'dotnet'],
  ['importlib.import_module', /\bimportlib\.import_module\s*\(\s*(?:['"]([^'"]+)['"])?/g, 'py'],
  ['__import__', /\b__import__\s*\(\s*(?:['"]([^'"]+)['"])?/g, 'py'],
  ['require(expr)', /\brequire\s*\(\s*(?!['"`])([A-Za-z_$][\w$.]*)\s*\)/g, 'node-expr'],
  ['import(expr)', /\bimport\s*\(\s*(?!['"`])([A-Za-z_$][\w$.]*)/g, 'node-expr'],
];
const DYNAMIC_PREFILTER_RE = /LoadLibrary|GetProcAddress|dlopen|dlsym|CFBundleGetFunctionPointerForName|NSLookupSymbolInModule|\.forName|\.loadClass|System\.load|Assembly\.Load|import_module|__import__|require\s*\(|import\s*\(/;

function _classifyDynamicTarget(e, facts) {
  if (e.kind === 'lib') {
    const base = String(e.target).split(/[\\/]/).pop().replace(/\.(?:dll|dylib|so(?:\.\d+)*|a|lib)$/i, '').replace(/^lib(?=[a-z])/i, '');
    return classifyImportRow({ lang: 'c', linkLib: true, module: base, target: base, dynamic: `loaded at run time by ${e.api}` }, facts);
  }
  if (e.kind === 'java' && /^\[/.test(e.target)) {
    return { cls: 'stdlib', source: `loaded at run time by ${e.api}; JVM array class descriptor` };
  }
  const lang = e.kind === 'java' ? 'java' : e.kind === 'dotnet' ? 'cs' : 'py';
  const r = classifyImportRow({ lang, module: e.target, target: e.target, relative: false }, facts);
  return { cls: r.cls, source: `loaded at run time by ${e.api}; ${r.source}` };
}

/**
 * Run-time dynamic loads over the indexed code. Returns
 *   { total, literal, rows: [{ api, kind, target, label, count, cls, why, sites }],
 *     computed: [{ api, kind, count, sites }] }
 * where `rows` are the literal targets, classified, and `computed` the calls
 * whose target is built at run time or whose call is a symbol lookup.
 */
export function dynamicLoads(index, facts = null) {
  const f = facts || corpusFacts(index);
  const literal = new Map();
  const computed = new Map();
  let total = 0;
  for (const [file, lines] of index.fileLines) {
    const py = isPythonFile(file);
    if (!(py || isJsFile(file) || isCFile(file) || isJavaFile(file) || isCSharpFile(file) || isGoFile(file) || isRustFile(file) || /\.(?:m|mm|swift)$/i.test(file))) continue;
    for (let i = 0; i < (lines || []).length; i++) {
      const raw = String(lines[i] || '');
      if (!DYNAMIC_PREFILTER_RE.test(raw)) continue;
      const s = py ? raw.replace(/#.*$/, '') : stripSlashComment(raw);
      for (const [api, re, kind] of DYNAMIC_LOAD_PATTERNS) {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(s))) {
          total++;
          const target = (kind === 'node-expr' || kind === 'symbol') ? null : (m[1] || null);
          const site = { filepath: file, line: i + 1, name: api };
          if (target) {
            const key = `${api}\u0000${target}`;
            let e = literal.get(key);
            if (!e) { e = { api, kind, target, count: 0, sites: [] }; literal.set(key, e); }
            e.count++;
            if (e.sites.length < 20) e.sites.push(site);
          } else {
            let e = computed.get(api);
            if (!e) { e = { api, kind, count: 0, sites: [] }; computed.set(api, e); }
            e.count++;
            if (e.sites.length < 20) e.sites.push(site);
          }
        }
      }
    }
  }
  const rows = [...literal.values()].map((e) => {
    const { cls, source } = _classifyDynamicTarget(e, f);
    return { ...e, cls, why: source, label: `${e.api} → ${e.target}` };
  }).sort((a, b) => b.count - a.count || a.target.localeCompare(b.target));
  return {
    total, literal: rows.reduce((s, r) => s + r.count, 0), rows,
    computed: [...computed.values()].sort((a, b) => b.count - a.count),
  };
}

/** The census signpost for dynamic loads, or null when there are none. */
export function dynamicLoadNote({ total = 0 } = {}) {
  if (!total) return null;
  return `${total} run-time dynamic-loading site(s) (dlopen, LoadLibrary, Class.forName, importlib, require(expr), ...) are not counted above; --bom lists them.`;
}

// ===========================================================================
// imports-bill-of-materials: the RESOLVER (#312's missing layer). For any
// import row, answer: is the target inside the corpus, in the language's
// standard library / platform SDK, third-party, or vendored?
//
// Every classification REPORTS ITS SOURCE — a fixed list, a manifest, a
// declared package, a resolved path — and a target that resolves to none
// says so rather than being guessed at (the residue-reports-itself rule).
// The word lists below are the resolver's whole vocabulary: nothing learned,
// nothing hidden, and a wrong entry is a one-line fix.
//
// Four classes plus the residue:
//   internal     the target is this corpus's own code
//   stdlib       the language's standard library, or the platform SDK the
//                corpus is built against (the source string names which list)
//   third-party  declared by a package manifest indexed with the corpus
//   vendored     resolves into a subtree that is someone else's code carried
//                in-tree (vendor/, third_party/, node_modules/, ...)
//   external     the residue: none of the above could be shown from what the
//                index holds. NOT a finding of third-party — a statement that
//                no manifest or list confirmed it.
// ===========================================================================

const NODE_BUILTINS = new Set(('assert async_hooks buffer child_process cluster console constants crypto dgram'
  + ' diagnostics_channel dns domain events fs http http2 https inspector module net os path perf_hooks process'
  + ' punycode querystring readline repl stream string_decoder timers tls trace_events tty url util v8 vm wasi'
  + ' worker_threads zlib').split(' '));

// The public standard modules of Python 3.14 (`sys.stdlib_module_names`, taken
// from a 3.14 interpreter on 2026-12-28), plus the modules removed in 3.9
// through 3.13, so code written for an older Python still reads as using the
// standard library. Until that date this was 98 names, and an import of any
// other (fcntl, pty, termios, atexit, tomllib) read as external
// (bom-external-rows-that-are-not-external, Part A).
const PY_STDLIB = new Set(('__future__ _thread abc annotationlib antigravity argparse array ast asyncio atexit base64 bdb'
  + ' binascii bisect builtins bz2 cProfile calendar cmath cmd code codecs codeop collections colorsys compileall'
  + ' compression concurrent configparser contextlib contextvars copy copyreg csv ctypes curses dataclasses datetime'
  + ' dbm decimal difflib dis doctest email encodings ensurepip enum errno faulthandler fcntl filecmp fileinput'
  + ' fnmatch fractions ftplib functools gc genericpath getopt getpass gettext glob graphlib grp gzip hashlib heapq'
  + ' hmac html http idlelib imaplib importlib inspect io ipaddress itertools json keyword linecache locale logging'
  + ' lzma mailbox marshal math mimetypes mmap modulefinder msvcrt multiprocessing netrc nt ntpath nturl2path numbers'
  + ' opcode operator optparse os pathlib pdb pickle pickletools pkgutil platform plistlib poplib posix posixpath'
  + ' pprint profile pstats pty pwd py_compile pyclbr pydoc pydoc_data pyexpat queue quopri random re readline reprlib'
  + ' resource rlcompleter runpy sched secrets select selectors shelve shlex shutil signal site smtplib socket'
  + ' socketserver sqlite3 sre_compile sre_constants sre_parse ssl stat statistics string stringprep struct'
  + ' subprocess symtable sys sysconfig syslog tabnanny tarfile tempfile termios textwrap this threading time timeit'
  + ' tkinter token tokenize tomllib trace traceback tracemalloc tty turtle turtledemo types typing unicodedata'
  + ' unittest urllib uuid venv warnings wave weakref webbrowser winreg winsound wsgiref xml xmlrpc zipapp zipfile'
  + ' zipimport zlib zoneinfo'
  // removed in 3.9–3.13
  + ' aifc asynchat asyncore audioop binhex cgi cgitb chunk crypt distutils dummy_threading formatter imghdr imp'
  + ' lib2to3 mailcap msilib nis nntplib ossaudiodev parser pipes smtpd sndhdr spwd sunau symbol telnetlib uu'
  + ' xdrlib').split(' '));

// ISO C through C23 (both `x.h` and the C++ `cx` form) and the C++ standard
// library headers through C++23. Until 2026-12-28 the `cx` forms and the
// newer C++ headers were partly missing (`cerrno`, `climits`; Part F).
const C_STD_HEADERS = new Set(('assert.h complex.h ctype.h errno.h fenv.h float.h inttypes.h iso646.h limits.h'
  + ' locale.h math.h setjmp.h signal.h stdalign.h stdarg.h stdatomic.h stdbit.h stdbool.h stdckdint.h stddef.h'
  + ' stdint.h stdio.h stdlib.h stdnoreturn.h string.h tgmath.h threads.h time.h uchar.h wchar.h wctype.h'
  + ' cassert ccomplex cctype cerrno cfenv cfloat cinttypes ciso646 climits clocale cmath csetjmp csignal cstdalign'
  + ' cstdarg cstdbool cstddef cstdint cstdio cstdlib cstring ctgmath ctime cuchar cwchar cwctype'
  + ' algorithm any array atomic barrier bit bitset charconv chrono codecvt compare complex concepts'
  + ' condition_variable coroutine deque exception execution expected filesystem flat_map flat_set format'
  + ' forward_list fstream functional future generator initializer_list iomanip ios iosfwd iostream istream'
  + ' iterator latch limits list locale map mdspan memory memory_resource mutex new numbers numeric optional'
  + ' ostream print queue random ranges ratio regex scoped_allocator semaphore set shared_mutex source_location'
  + ' span spanstream sstream stack stacktrace stdexcept stdfloat stop_token streambuf string string_view strstream'
  + ' syncstream system_error thread tuple type_traits typeindex typeinfo unordered_map unordered_set utility'
  + ' valarray variant vector version').split(' '));

// Headers a compiler ships for its own intrinsics. They are not the standard
// library and not anyone's third-party code (Part F: `arm_neon.h`).
const COMPILER_HEADERS = new Set(('arm_neon.h arm_acle.h arm_sve.h arm_fp16.h arm_bf16.h arm_cmse.h immintrin.h'
  + ' xmmintrin.h emmintrin.h pmmintrin.h tmmintrin.h smmintrin.h nmmintrin.h wmmintrin.h ammintrin.h avxintrin.h'
  + ' avx2intrin.h x86intrin.h x86gprintrin.h mmintrin.h mm3dnow.h intrin.h cpuid.h altivec.h wasm_simd128.h'
  + ' unwind.h').split(' '));

const POSIX_HEADERS = new Set(('unistd.h fcntl.h pthread.h dirent.h dlfcn.h poll.h semaphore.h termios.h getopt.h'
  + ' sys/types.h sys/stat.h sys/time.h sys/socket.h sys/mman.h sys/wait.h sys/ioctl.h netinet/in.h netinet/tcp.h'
  + ' arpa/inet.h netdb.h').split(' '));

const WINDOWS_HEADERS = new Set(('windows.h io.h direct.h conio.h tchar.h winsock2.h ws2tcpip.h process.h'
  + ' winbase.h wincrypt.h shlobj.h').split(' '));

// Pre-standard C++ iostream-era headers, still met in older corpora.
const LEGACY_CXX_HEADERS = new Set('fstream.h iostream.h iomanip.h strstream.h'.split(' '));

/**
 * True for a header name on the standard, POSIX, Windows or legacy C++ lists
 * (`string.h`, `sys/types.h`, `vector`). The C export join uses it: an
 * angle-bracket include of such a name is the system's, even when a tree
 * carries a compatibility header of the same name (exports-catalog-c-cpp).
 */
export function isSystemHeaderName(module) {
  const n = String(module || '').replace(/\\/g, '/').toLowerCase();
  const b = n.split('/').pop();
  if (!/\.[a-z+]+$/.test(b)) return !n.includes('/');   // <vector>, <cstdio>: extensionless standard C++
  return C_STD_HEADERS.has(n) || C_STD_HEADERS.has(b) || POSIX_HEADERS.has(n) || POSIX_HEADERS.has(b)
    || WINDOWS_HEADERS.has(b) || LEGACY_CXX_HEADERS.has(b) || /^(afx|atl)[a-z0-9_]*\.h$/.test(b);
}

// Windows SDK import libraries met in #pragma comment(lib, ...) — the OS
// surface, as distinct from a third-party .lib shipped beside the code.
const WINDOWS_SYSTEM_LIBS = new Set(('kernel32 user32 gdi32 advapi32 shell32 ole32 oleaut32 comctl32 comdlg32'
  + ' winmm ws2_32 wsock32 crypt32 secur32 iphlpapi wininet winhttp version shlwapi psapi setupapi rpcrt4'
  + ' uuid dbghelp netapi32 userenv mpr opengl32 glu32 dsound ddraw dinput8 xinput d3d9 d3d11 dxgi msimg32'
  + ' gdiplus wtsapi32 pdh powrprof cfgmgr32').split(' '));

// ObjC `@import <Module>;` and `#import <Module/Header.h>` — the common Apple
// platform frameworks. A name not on the list stays external and says so; the
// list is the whole vocabulary (`<ATen/...>` looks like a framework and is not).
const APPLE_FRAMEWORKS = new Set(('Foundation UIKit AppKit CoreFoundation CoreGraphics CoreData CoreMedia'
  + ' CoreVideo CoreAudio CoreLocation CoreText CoreImage AVFoundation AVKit QuartzCore Security'
  + ' SystemConfiguration Metal MetalKit MapKit WebKit StoreKit CloudKit HealthKit HomeKit GameKit SpriteKit'
  + ' SceneKit ARKit Photos PhotosUI Contacts EventKit MessageUI SafariServices UserNotifications Network'
  + ' Combine SwiftUI ObjectiveC Darwin os simd Accelerate AudioToolbox VideoToolbox MediaPlayer CallKit'
  + ' Intents WidgetKit XCTest AssetsLibrary ImageIO MobileCoreServices CoreServices WatchKit WatchConnectivity'
  + ' CommonCrypto CFNetwork Cocoa Carbon IOKit ApplicationServices CoreBluetooth CoreMotion CoreML CoreMIDI'
  + ' CoreTelephony CoreSpotlight Vision PDFKit PassKit PushKit Social Accounts AdSupport AuthenticationServices'
  + ' LocalAuthentication AddressBook AddressBookUI ContactsUI EventKitUI GLKit OpenGL OpenGLES GameController'
  + ' GameplayKit iAd Messages NotificationCenter QuickLook UniformTypeIdentifiers JavaScriptCore').split(' '));

// Apple SDK headers that no framework name covers: C system headers, met as
// angle includes (bom-and-join on Objective-C, 2026-12-29).
const APPLE_SDK_HEADERS = new Set('TargetConditionals.h Availability.h AvailabilityMacros.h'.split(' '));
const APPLE_SDK_DIRS = new Set('objc libkern mach dispatch os'.split(' '));

/**
 * Where a dependency manager put a file, or null: CocoaPods installs under
 * `Pods/<name>/` (public header links under `Pods/Headers/<kind>/<name>/`),
 * Carthage under `Carthage/Checkouts/<name>/` and `Carthage/Build/.../<name>.framework/`.
 * The directory names are matched in this exact case.
 */
function _installedAt(p) {
  const m = /(?:^|[\/!])(Pods|Carthage\/(?:Checkouts|Build))\//.exec(p);
  if (!m) return null;
  const start = m.index + m[0].length;
  const rest = p.slice(start).split('/');
  let n = 0;                                   // index in `rest` of the library's directory
  if (m[1] === 'Pods') {
    if (rest[0] === 'Headers') n = 2;
    else if (rest[0] === 'Target Support Files') n = 1;
  } else if (m[1] === 'Carthage/Build') {
    n = rest.findIndex((s) => /\.(?:xc)?framework$/i.test(s));
  }
  if (n < 0 || rest.length < n + 2) return null;   // a file beside the libraries (Pods/Manifest.lock)
  const lib = rest[n].replace(/\.(?:xc)?framework$/i, '');
  const dir = p.slice(0, start - 1 - (m[1] === 'Pods' ? 0 : m[1].length - 'Carthage'.length));
  return { lib, dir, key: _pkgKey(lib), by: m[1] === 'Pods' ? 'CocoaPods' : 'Carthage', root: p.slice(0, start) + rest.slice(0, n + 1).join('/') };
}

const POD_MANIFEST_RE = /^(?:.*\.podspec|podfile|podfile\.lock|cartfile|cartfile\.resolved)$/i;

/** The name a podspec gives its own pod, or null. */
function _podspecName(lines) {
  for (const l of lines || []) {
    const m = /^\s*[A-Za-z_]\w*\.name\s*=\s*['"]([^'"\/]+)['"]/.exec(String(l));
    if (m) return m[1];
  }
  return null;
}

/**
 * Pod and Carthage dependency names declared by one manifest. The pod name is
 * the part before `/` (a subspec). The project's own pod — a podspec's own
 * name, or one a Podfile takes from a local path — is not a dependency.
 */
function _podDeps(base, lines) {
  const names = new Set(), own = new Set();
  const pod = (s) => String(s).split('/')[0].trim();
  const clean = (lines || []).map((l) => String(l).replace(/\r+$/, ''));
  if (/\.podspec$/.test(base)) {
    const self = _podspecName(clean);
    if (self) own.add(self);
    for (const l of clean) {
      const m = /^\s*[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*\.dependency[\s(]+['"]([^'"]+)['"]/.exec(l);
      if (m) names.add(pod(m[1]));
    }
  } else if (base === 'podfile') {
    for (const l of clean) {
      const m = /^\s*pod[\s(]+['"]([^'"]+)['"](.*)$/.exec(l);
      if (m) (/(?::path\s*=>|\bpath:)/.test(m[2]) ? own : names).add(pod(m[1]));
    }
  } else if (base === 'podfile.lock') {
    let listing = false;
    for (const l of clean) {
      if (/^\S/.test(l)) { listing = /^(?:PODS|DEPENDENCIES):/.test(l); continue; }
      const m = listing && /^\s+-\s+"?([^\s\/(":]+)(.*)$/.exec(l);
      if (!m) continue;
      names.add(m[1]);
      const from = /\(from `([^`]+)`/.exec(m[2]);
      if (from && !/:\/\/|^git@|\.podspec$/.test(from[1])) own.add(m[1]);
    }
  } else {   // Cartfile, Cartfile.resolved: github "owner/Name", git "url"; a `binary` line names a JSON file, not a library
    for (const l of clean) {
      const m = /^\s*(?:github|git)\s+"([^"]+)"/.exec(l);
      if (m) names.add(m[1].replace(/\/+$/, '').split(/[\/:]/).pop().replace(/\.git$/i, ''));
    }
  }
  for (const n of own) names.delete(n);
  names.delete('');
  return names;
}

// Ordered: first match wins, so a corpus that IS androidx (ExoPlayer) still
// classifies androidx.* as internal — declared corpus packages are checked
// BEFORE these lists ever apply.
const JAVA_PLATFORM_PREFIXES = [
  ['java.', 'java standard library'], ['javax.', 'java standard library'], ['jdk.', 'java standard library'],
  ['kotlin.', 'kotlin standard library'], ['kotlinx.', 'kotlinx (JetBrains) library'],
  ['android.', 'android platform SDK'], ['androidx.', 'androidx (jetpack) library'],
  ['dalvik.', 'android platform SDK'],
  ['scala.', 'scala standard library'],
];

// Modules a Swift toolchain or an Apple SDK provides, beyond APPLE_FRAMEWORKS
// below (exports-catalog-swift-scala). Written by hand from the SDKs' module
// names; a framework not listed reads as external.
const SWIFT_PLATFORM = new Set(('Swift Foundation FoundationEssentials FoundationNetworking Dispatch XCTest Testing'
  + ' Observation OSLog os Darwin Glibc Musl WinSDK CRT ucrt Android PackageDescription PackagePlugin RegexBuilder'
  + ' Synchronization Distributed Cocoa CoreBluetooth Speech AppIntents ActivityKit BackgroundTasks CryptoKit'
  + ' LocalAuthentication ScreenCaptureKit ServiceManagement IOKit Carbon ApplicationServices CoreServices'
  + ' UniformTypeIdentifiers Vision NaturalLanguage CoreML CreateML PDFKit QuickLook QuickLookUI CoreMotion'
  + ' CoreSpotlight CoreHaptics CoreNFC CoreTelephony AuthenticationServices LinkPresentation PencilKit RealityKit'
  + ' SwiftData Charts TipKit StoreKitTest WatchKit WatchConnectivity ClockKit TVUIKit GameController GameplayKit'
  + ' ModelIO MultipeerConnectivity NetworkExtension PassKit PushKit Social Accounts AdSupport AppTrackingTransparency'
  + ' AVFAudio AVRouting CoreAudioKit CoreMIDI SoundAnalysis Translation UserNotificationsUI IOSurface OpenGL OpenGLES'
  + ' CoreWLAN DiskArbitration ExceptionHandling FinderSync InputMethodKit Quartz ScriptingBridge SecurityInterface'
  + ' Sharing SharedWithYou DeviceCheck DeveloperToolsSupport'
  + ' _Concurrency _StringProcessing CoreTransferable Combine SwiftUI AppKit UIKit EventKitUI ContactsUI MediaAccessibility'
  + ' Accessibility CFNetwork CoreFoundation ImageIO VisionKit HealthKitUI Messages iAd Dispatch MachO System'
  + ' TabularData JavaScriptCore XPC Virtualization Hypervisor EndpointSecurity SystemExtensions DriverKit').split(' '));
const CS_PLATFORM_PREFIXES = [
  ['System', '.NET standard library'], ['Microsoft.', '.NET platform'], ['Windows.', 'windows platform'],
  ['WinRT.', 'windows runtime projection (CsWinRT)'],
];

// COM type-library interop namespaces follow the tlbimp `XxxLib` convention
// (FAXCOMEXLib, CERTENROLLLib). The name alone cannot say whether the
// underlying COM component is a Windows one or third-party, so the class
// stays external — but the WHY names the convention instead of shrugging.
const COM_TLB_RE = /^[A-Z][A-Za-z0-9]*Lib$/;

export const VENDOR_DIR_RE = /(^|[\\/])(vendor|vendors|third[-_]?party|thirdparty|external|extern|node_modules|deps|contrib)([\\/]|$)/i;

const _norm = (p) => String(p || '').replace(/\\/g, '/');
const _pkgKey = (s) => String(s || '').toLowerCase().replace(/[-_.]/g, '');

/** Best-effort dependency names from one indexed manifest file. */
export function manifestDeps(filepath, lines) {
  const base = _norm(filepath).split('/').pop().toLowerCase();
  const text = (lines || []).join('\n');
  const deps = new Set();
  const add = (d) => { const t = String(d || '').trim(); if (t) deps.add(t); };
  try {
    if (POD_MANIFEST_RE.test(base)) {
      for (const d of _podDeps(base, lines)) add(d);
    } else if (base === 'package.json') {
      const j = JSON.parse(text);
      for (const k of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
        for (const d of Object.keys(j[k] || {})) add(d);
      }
    } else if (/^requirements[^/]*\.txt$/.test(base) || base === 'constraints.txt') {
      for (const l of lines) {
        const m = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(l.replace(/\r+$/, ''));
        if (m && !l.trim().startsWith('#') && !l.trim().startsWith('-')) add(m[1]);
      }
    } else if (base === 'pyproject.toml' || base === 'cargo.toml') {
      // dependencies arrays and [*dependencies] table keys, regex-level only.
      let inDeps = false;
      for (const l of lines) {
        const s = l.replace(/\r+$/, '');
        if (/^\s*\[.*dependencies.*\]\s*$/i.test(s)) { inDeps = true; continue; }
        if (/^\s*\[/.test(s)) { inDeps = false; continue; }
        if (inDeps) { const m = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*=/.exec(s); if (m) add(m[1]); }
        const arr = /^\s*"([A-Za-z0-9][A-Za-z0-9._-]*)[^"]*"\s*,?\s*$/.exec(s);
        if (arr) add(arr[1]);
      }
    } else if (base === 'go.mod') {
      for (const l of lines) { const m = /^\s*(?:require\s+)?([\w.-]+(?:\/[\w.-]+)+)\s+v/.exec(l); if (m) add(m[1]); }
    } else if (base === 'package.swift') {
      // SwiftPM: a package depended on (named by the last segment of its URL or path) and the products taken from
      // it; a module is imported under the product's name, or the package's when they are the same.
      let m;
      const pk = /\.package\s*\(\s*(?:name:\s*"([^"]+)"\s*,\s*)?(?:url|path):\s*"([^"]+)"/g;
      while ((m = pk.exec(text))) { if (m[1]) add(m[1]); add(m[2].replace(/\/+$/, '').split('/').pop().replace(/\.git$/i, '')); }
      const pr = /\.product\s*\(\s*name:\s*"([^"]+)"/g;
      while ((m = pr.exec(text))) add(m[1]);
    } else if (base === 'pom.xml') {
      let group = null;
      for (const l of lines) {
        let m;
        if ((m = /<groupId>([^<]+)<\/groupId>/.exec(l))) group = m[1].trim();
        if ((m = /<artifactId>([^<]+)<\/artifactId>/.exec(l)) && group) { add(group); add(`${group}:${m[1].trim()}`); }
      }
    } else if (/\.gradle(\.kts)?$/.test(base)) {
      for (const l of lines) {
        const re = /['"]([\w.-]+):([\w.-]+):[^'"]*['"]/g;
        let m; while ((m = re.exec(l))) { add(m[1]); add(`${m[1]}:${m[2]}`); }
      }
    } else if (/\.csproj$/.test(base) || base === 'packages.config') {
      for (const l of lines) {
        const m = /(?:PackageReference\s+Include|id)\s*=\s*"([^"]+)"/.exec(l);
        if (m) add(m[1]);
      }
    // bom-tier2-notices-and-build-manifests, part 2: build files as manifests —
    // the Windows .lib answer key beyond `#pragma comment(lib)`, and the
    // libraries a CMake or Makefile links.
    } else if (/\.vcxproj$/.test(base)) {
      for (const l of lines) {
        const m = /<AdditionalDependencies>([^<]*)<\/AdditionalDependencies>/i.exec(l);
        if (!m) continue;
        for (const lib of m[1].split(';')) { const t = lib.trim(); if (t && !t.startsWith('%(')) add(t.replace(/\.lib$/i, '')); }
      }
    } else if (base === 'cmakelists.txt' || /\.cmake$/.test(base)) {
      const src = text.replace(/#[^\n]*/g, '');
      let m;
      const tll = /target_link_libraries\s*\(([^)]*)\)/gi;
      while ((m = tll.exec(src))) {
        const toks = m[1].split(/\s+/).filter(Boolean);
        for (const t of toks.slice(1)) {
          if (/^(?:PRIVATE|PUBLIC|INTERFACE|LINK_PRIVATE|LINK_PUBLIC|LINK_INTERFACE_LIBRARIES|debug|optimized|general)$/i.test(t)) continue;
          if (t.startsWith('${') || t.startsWith('$<')) continue;
          add(t.replace(/^-l/, '').replace(/^.*::/, '').replace(/\.(?:lib|a|so|dylib)$/i, '').replace(/^lib(?=[a-z])/, ''));
        }
      }
      const fp = /find_package\s*\(\s*([A-Za-z0-9_]+)/gi;
      while ((m = fp.exec(src))) add(m[1]);
    } else if (/^(?:makefile|gnumakefile)$/.test(base) || /\.mk$/.test(base)) {
      for (const l of lines) {
        const s = String(l).replace(/#.*$/, '');
        const re = /(?:^|\s)-l([\w.+-]+)/g;
        let m;
        while ((m = re.exec(s))) add(m[1]);
        // Android.mk: the libraries a module links, by name.
        const al = /^\s*LOCAL_(?:SHARED|STATIC|WHOLE_STATIC)_LIBRARIES\s*[:+]?=\s*(.+)$/.exec(s);
        if (al) for (const t of al[1].split(/\s+/)) { const n = t.replace(/^lib(?=[a-z])/, ''); if (n && !n.startsWith('$')) add(n); }
      }
    }
  } catch { /* a malformed manifest yields what it yields; best-effort by design */ }
  return deps;
}

const MANIFEST_BASENAME_RE = /^(package\.json|package\.swift|requirements[^/]*\.txt|constraints\.txt|pyproject\.toml|cargo\.toml|go\.mod|pom\.xml|.*\.gradle(\.kts)?|.*\.csproj|packages\.config|.*\.vcxproj|cmakelists\.txt|.*\.cmake|makefile|gnumakefile|.*\.mk|.*\.podspec|podfile|podfile\.lock|cartfile|cartfile\.resolved)$/i;

/**
 * Which kind each declared dependency is — runtime, dev, peer, optional —
 * for the manifests that say (package.json sections; requirements files
 * named dev/test/docs/lint; pyproject and Cargo tables). `manifestDeps`
 * keeps its flat Set; this is the companion the declared-versus-imported
 * join needs, so a build-time tool is not reported as an unused dependency.
 */
export function manifestDepKinds(filepath, lines) {
  const base = _norm(filepath).split('/').pop().toLowerCase();
  const kinds = new Map();
  try {
    if (base === 'package.json') {
      const j = JSON.parse((lines || []).join('\n'));
      for (const [k, kind] of [['dependencies', 'runtime'], ['devDependencies', 'dev'], ['peerDependencies', 'peer'], ['optionalDependencies', 'optional']]) {
        for (const d of Object.keys(j[k] || {})) if (!kinds.has(d)) kinds.set(d, kind);
      }
    } else if (/^requirements[^/]*\.txt$/.test(base) || base === 'constraints.txt') {
      const dev = /dev|test|lint|docs?/i.test(base);
      for (const d of manifestDeps(filepath, lines)) kinds.set(d, dev ? 'dev' : 'runtime');
    } else if (base === 'pyproject.toml' || base === 'cargo.toml') {
      let kind = 'runtime';
      for (const l of lines || []) {
        const s = String(l).replace(/\r+$/, '');
        const h = /^\s*\[([^\]]+)\]\s*$/.exec(s);
        if (h) { kind = /dev|test|docs|lint|build-dependencies|optional-dependencies|group\./i.test(h[1]) ? 'dev' : 'runtime'; continue; }
        const m = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*=/.exec(s) || /^\s*"([A-Za-z0-9][A-Za-z0-9._-]*)[^"]*"\s*,?\s*$/.exec(s);
        if (m && !kinds.has(m[1])) kinds.set(m[1], kind);
      }
    }
  } catch { /* best-effort, like manifestDeps */ }
  return kinds;
}

// ===========================================================================
// bom-lockfiles-resolved-tree: what gets INSTALLED. A manifest declares; a
// lockfile resolves the declaration to pinned versions, the full transitive
// set, and the sources they come from (registries, git, tarballs, file:).
// Six kinds are read when indexed; yarn.lock and pnpm-lock.yaml are
// recognised and reported as not read. The direct-versus-transitive split
// comes from the lockfile's own root (package-lock v2/v3) or from the
// manifest beside it (corpusFacts fills it in). No lockfile is read from the
// source tree: reports answer from the index alone.
// ===========================================================================

const LOCKFILE_BASENAME_RE = /^(package-lock\.json|npm-shrinkwrap\.json|pipfile\.lock|composer\.lock|go\.sum|cargo\.lock|poetry\.lock)$/i;
const UNREAD_LOCKFILE_RE = /^(yarn\.lock|pnpm-lock\.yaml)$/i;

const _sourceHost = (src) => {
  const s = String(src || '');
  if (!s) return null;
  if (/^registry\+/.test(s)) return 'crates.io';   // Cargo: registry+https://github.com/rust-lang/crates.io-index
  try { return new URL(s.replace(/^(?:git|hg|svn)\+/, '')).hostname || null; } catch { return null; }
};
const _nonRegistrySource = (src) => {
  const s = String(src || '');
  return /^(?:git\+|git:|file:|link:|workspace:|path\+|hg\+)/i.test(s) || /\.git(?:[#?]|$)/.test(s);
};

/**
 * Read one lockfile into { kind, packages: Map(name -> { version, source, dev, optional, nested }),
 * direct: Set (names the lockfile itself marks direct; empty when it cannot say),
 * total (installed entries; a name can appear nested at several versions),
 * directCount, hosts: Map(host -> count), nonRegistry: [{ name, version, source }] }.
 */
export function lockfileDeps(filepath, lines) {
  const base = _norm(filepath).split('/').pop().toLowerCase();
  const text = (lines || []).join('\n');
  const packages = new Map();
  const direct = new Set();
  // bom-why-package: the lockfile's own dependency edges, kept per NODE so a
  // nested copy (node_modules/a/node_modules/b) resolves the way the package
  // manager resolves it. nodes: Map(nodePath -> { name, version, deps: [{ name, kind }] });
  // '' is the root. `edges` is false for kinds that record none (go.sum, Pipfile.lock).
  const nodes = new Map();
  let edges = false;
  const addDep = (list, name, kind) => {
    const e = list.find((d) => d.name === name);
    if (!e) list.push({ name, kind });
    else if (kind !== 'prod') e.kind = kind;     // optional/peer/dev override a plain listing
  };
  const npmDeps = (e, withDev = false) => {
    const list = [];
    const fields = [['dependencies', 'prod'], ['optionalDependencies', 'optional'], ['peerDependencies', 'peer']];
    if (withDev) fields.push(['devDependencies', 'dev']);
    for (const [k, kind] of fields) for (const d of Object.keys((e && e[k]) || {})) addDep(list, d, kind);
    return list;
  };
  const hosts = new Map();          // per installed entry, so the counts add up to `total`
  const nonRegistry = [];           // per distinct name + source
  let unsourced = 0;                // entries with no download of their own (bundled, linked, workspace)
  let total = 0;
  let kind = null;
  const put = (name, info) => {
    total++;
    if (!packages.has(name)) packages.set(name, info);
    if (!info.source) { unsourced++; return; }
    if (_nonRegistrySource(info.source)) {
      if (!nonRegistry.some((n) => n.name === name && n.source === info.source)) nonRegistry.push({ name, version: info.version, source: info.source });
      return;
    }
    const h = _sourceHost(info.source);
    if (h) hosts.set(h, (hosts.get(h) || 0) + 1);
  };
  try {
    if (base === 'package-lock.json' || base === 'npm-shrinkwrap.json') {
      kind = 'npm';
      const j = JSON.parse(text);
      if (j.packages && typeof j.packages === 'object') {           // lockfileVersion 2/3
        edges = true;
        const root = j.packages[''] || {};
        for (const k of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
          for (const d of Object.keys(root[k] || {})) direct.add(d);
        }
        nodes.set('', { name: '', version: root.version || null, deps: npmDeps(root, true) });
        for (const [p, e] of Object.entries(j.packages)) {
          if (p === '' || !e || typeof e !== 'object') continue;
          const i = p.lastIndexOf('node_modules/');
          const name = i >= 0 ? p.slice(i + 'node_modules/'.length) : p;
          put(name, { version: e.version || null, source: e.resolved || null, dev: !!e.dev, optional: !!e.optional, nested: i > 0 });
          nodes.set(p, { name, version: e.version || null, deps: npmDeps(e) });
        }
      } else if (j.dependencies) {                                    // lockfileVersion 1: nested tree
        // v1 records each entry's `requires`; the root's own set is not in the
        // file, so lockfileChains takes it from the manifest beside it.
        edges = true;
        nodes.set('', { name: '', version: j.version || null, deps: [] });
        const walk = (deps, depth, parentPath) => {
          for (const [name, e] of Object.entries(deps || {})) {
            if (!e || typeof e !== 'object') continue;
            const p = parentPath ? `${parentPath}/node_modules/${name}` : `node_modules/${name}`;
            put(name, { version: e.version || null, source: e.resolved || null, dev: !!e.dev, optional: !!e.optional, nested: depth > 0 });
            nodes.set(p, { name, version: e.version || null, deps: Object.keys(e.requires || {}).map((n) => ({ name: n, kind: 'prod' })) });
            walk(e.dependencies, depth + 1, p);
          }
        };
        walk(j.dependencies, 0, '');
      }
    } else if (base === 'pipfile.lock') {
      kind = 'pipenv';
      const j = JSON.parse(text);
      const sources = new Map(((j._meta && j._meta.sources) || []).map((s) => [s.name, s.url]));
      const firstSource = sources.size ? [...sources.values()][0] : null;
      for (const [sect, dev] of [['default', false], ['develop', true]]) {
        for (const [name, e] of Object.entries(j[sect] || {})) {
          const src = e && e.index && sources.has(e.index) ? sources.get(e.index) : firstSource;
          put(name, { version: e && e.version ? String(e.version).replace(/^==/, '') : null, source: src, dev, optional: false, nested: false });
        }
      }
    } else if (base === 'composer.lock') {
      kind = 'composer';
      const j = JSON.parse(text);
      edges = true;
      for (const [sect, dev] of [['packages', false], ['packages-dev', true]]) {
        for (const e of j[sect] || []) {
          if (!e || !e.name) continue;
          put(e.name, { version: e.version || null, source: (e.dist && e.dist.url) || (e.source && e.source.url) || null, dev, optional: false, nested: false });
          // `php`, `ext-*`, `lib-*` and `composer-*` are platform requirements, not packages.
          const deps = Object.keys(e.require || {}).filter((n) => !/^(?:php|hhvm|ext-|lib-|composer-)/i.test(n)).map((n) => ({ name: n, kind: 'prod' }));
          if (!nodes.has(e.name)) nodes.set(e.name, { name: e.name, version: e.version || null, deps });
        }
      }
    } else if (base === 'go.sum') {
      kind = 'go';
      const seen = new Set();
      for (const l of lines || []) {
        const m = /^(\S+)\s+(v\S+?)(\/go\.mod)?\s+h1:/.exec(String(l).replace(/\r+$/, ''));
        if (!m || m[3]) continue;
        const key = `${m[1]}@${m[2]}`;
        if (seen.has(key)) continue;
        seen.add(key);
        put(m[1], { version: m[2], source: `https://${m[1]}`, dev: false, optional: false, nested: false });
      }
    } else if (base === 'cargo.lock' || base === 'poetry.lock') {
      kind = base === 'cargo.lock' ? 'cargo' : 'poetry';
      edges = true;
      let cur = null;
      const flush = () => {
        if (cur && cur.name) {
          put(cur.name, { version: cur.version || null, source: cur.source || null, dev: !!cur.dev, optional: !!cur.optional, nested: false });
          if (!nodes.has(cur.name)) nodes.set(cur.name, { name: cur.name, version: cur.version || null, deps: cur.deps || [] });
        }
        cur = null;
      };
      // Cargo: `dependencies = [ "name version (source)", ... ]`, one item per
      // line or all on one. Poetry: a `[package.dependencies]` table, one
      // `name = constraint` per line, `optional = true` inside the value.
      const cargoItem = (item) => { const m = /^"?([^"\s]+)/.exec(item.trim()); return m ? m[1] : null; };
      for (const l of lines || []) {
        const s = String(l).replace(/\r+$/, '');
        if (/^\s*\[\[package\]\]\s*$/.test(s)) { flush(); cur = {}; continue; }
        if (!cur) continue;
        if (cur.inDepList) {
          if (/^\s*\]/.test(s)) { cur.inDepList = false; continue; }
          const n = cargoItem(s.replace(/,\s*$/, ''));
          if (n) cur.deps.push({ name: n, kind: 'prod' });
          continue;
        }
        if (/^\s*\[package\.source\]/.test(s)) { cur.inSource = true; cur.inDeps = false; continue; }
        if (/^\s*\[package\.dependencies\]/.test(s)) { cur.inDeps = true; cur.inSource = false; cur.deps = cur.deps || []; continue; }
        if (/^\s*\[/.test(s)) { cur.inSource = false; cur.inDeps = false; continue; }
        let m;
        if ((m = /^\s*dependencies\s*=\s*\[(.*)$/.exec(s))) {
          cur.deps = cur.deps || [];
          const rest = m[1];
          if (/\]\s*$/.test(rest)) {
            for (const item of rest.replace(/\]\s*$/, '').split(',')) { const n = cargoItem(item); if (n) cur.deps.push({ name: n, kind: 'prod' }); }
          } else cur.inDepList = true;
        }
        else if (cur.inDeps && (m = /^\s*"?([A-Za-z0-9_.\-\[\]]+)"?\s*=\s*(.*)$/.exec(s))) cur.deps.push({ name: m[1], kind: /optional\s*=\s*true/.test(m[2]) ? 'optional' : 'prod' });
        else if ((m = /^\s*name\s*=\s*"([^"]+)"/.exec(s))) cur.name = m[1];
        else if ((m = /^\s*version\s*=\s*"([^"]+)"/.exec(s))) cur.version = m[1];
        else if ((m = /^\s*source\s*=\s*"([^"]+)"/.exec(s))) cur.source = m[1];
        else if (cur.inSource && (m = /^\s*url\s*=\s*"([^"]+)"/.exec(s))) cur.source = m[1];
        else if (/^\s*category\s*=\s*"dev"/.test(s)) cur.dev = true;
        else if (/^\s*optional\s*=\s*true/.test(s)) cur.optional = true;
      }
      flush();
    }
  } catch { /* a malformed lockfile yields what it yields; best-effort by design */ }
  const directCount = [...packages.keys()].filter((n) => direct.has(n)).length;
  return { kind, packages, direct, total, directCount, hosts, nonRegistry, unsourced, nodes, edges };
}

/**
 * bom-why-package: every chain from a lockfile's root to `target`, walked from
 * the lockfile's own edges (no node_modules needed). Each hop is
 * { name, version, kind }; `kind` is the edge's kind where the lockfile
 * records one (prod / dev / optional / peer). npm edges resolve the way npm
 * does, from the dependent's own node_modules upward; the other kinds are
 * name-keyed. Simple paths only (no revisits on a path), reachability-pruned
 * so a 350-package lockfile does not explode, capped at `max` chains.
 * `heads` names the direct dependency at the start of each chain.
 */
export function lockfileChains(lf, target, { max = 50, maxDepth = 40 } = {}) {
  const key = _pkgKey(target);
  const packages = lf.packages || new Map();
  const installedEntry = [...packages.entries()].find(([n]) => _pkgKey(n) === key);
  const out = {
    installed: !!installedEntry, version: installedEntry ? installedEntry[1].version : null,
    direct: [...(lf.direct || [])].some((n) => _pkgKey(n) === key),
    edges: !!lf.edges, chains: [], truncated: false, heads: [],
  };
  if (!lf.edges || !lf.nodes) return out;
  const nodes = lf.nodes;
  const byName = new Map();
  for (const [p, n] of nodes) { if (p === '') continue; const k = _pkgKey(n.name); if (!byName.has(k)) byName.set(k, p); }
  const resolve = (name, fromPath) => {
    if (lf.kind !== 'npm') return byName.get(_pkgKey(name)) || null;
    let base = fromPath;
    for (;;) {
      const cand = base ? `${base}/node_modules/${name}` : `node_modules/${name}`;
      if (nodes.has(cand)) return cand;
      if (!base) return null;
      const i = base.lastIndexOf('/node_modules/');
      base = i >= 0 ? base.slice(0, i) : '';
    }
  };
  const root = nodes.get('');
  const rootDeps = root && root.deps && root.deps.length
    ? root.deps
    : [...(lf.direct || [])].map((n) => { const e = packages.get(n); return { name: n, kind: e && e.dev ? 'dev' : 'prod' }; });
  const depsOf = (p) => (p === '' ? rootDeps : ((nodes.get(p) || {}).deps || []));
  // Can `target` be reached from node p? Memoized; a node on the current
  // descent counts as unreachable until it resolves, which breaks cycles.
  const reach = new Map();
  const canReach = (p) => {
    if (reach.has(p)) return reach.get(p);
    reach.set(p, false);
    let r = false;
    for (const d of depsOf(p)) {
      const q = resolve(d.name, p);
      if (!q) continue;
      if (_pkgKey(nodes.get(q).name) === key || canReach(q)) { r = true; break; }
    }
    reach.set(p, r);
    return r;
  };
  const walk = (p, hops, onPath) => {
    if (out.truncated || hops.length > maxDepth) return;
    for (const d of depsOf(p)) {
      const q = resolve(d.name, p);
      if (!q || onPath.has(q)) continue;
      const n = nodes.get(q);
      const hop = { name: n.name, version: n.version, kind: d.kind };
      if (_pkgKey(n.name) === key) {
        if (out.chains.length >= max) { out.truncated = true; return; }
        out.chains.push([...hops, hop]);
        continue;
      }
      if (!canReach(q)) continue;
      onPath.add(q);
      walk(q, [...hops, hop], onPath);
      onPath.delete(q);
    }
  };
  walk('', [], new Set());
  out.heads = [...new Set(out.chains.map((c) => c[0].name))];
  return out;
}

// ", locked at 1.2.3" for a third-party row's why, or '' when no lockfile pins it.
// Keyed by the FULL package name: `@anthropic-ai/sdk` and
// `@modelcontextprotocol/sdk` both end in `sdk` and must not share a version.
const _lockNote = (facts, name) => {
  const v = facts.lockedVersions && facts.lockedVersions.get(_pkgKey(String(name || '')));
  return v && v.version ? `, locked at ${v.version}` : '';
};

/**
 * One pass over the index: everything the classifier keys on. Cheap relative
 * to extraction; recomputed per call, never cached on the index.
 */
export function corpusFacts(index) {
  const facts = {
    basenames: new Set(),            // every indexed file's basename (C include resolution)
    paths: new Set(),                // normalized indexed paths
    scalaValues: new Set(),          // val / var / def names declared in Scala files: an import from one is not a library
    swiftTargets: new Set(),         // targets of indexed Package.swift files: `import X` of one is this corpus
    topLevel: new Set(),             // top-level dir / module names (Python roots)
    pyModules: new Set(),            // indexed .py basenames (bare sibling imports)
    javaPackages: [],                // declared `package a.b.c` / `namespace A.B` prefixes, longest first
    vendorSubtrees: new Map(),       // vendor dir path -> file count
    byBase: new Map(),               // basename -> paths having it, in index order
    installed: new Map(),            // normalized name -> _installedAt() of a library under Pods/ or Carthage/
    podKeys: new Map(),              // normalized pod / Carthage name -> { name, file }: asked by C/ObjC and Swift rows only
    manifests: [],                   // { file, dir, deps:Set, kinds:Map }
    depKeys: new Set(),              // normalized dep names across manifests
    lockfiles: [],                   // lockfileDeps() results + { file, dir, read }; unread kinds carry read:false
    lockedKeys: new Set(),           // normalized package names across read lockfiles
    lockedVersions: new Map(),       // normalized name -> { version, file, name }
    manifestsNoLock: [],             // package.json / Cargo.toml / go.mod with no lockfile beside them
    goModule: null,                  // go.mod `module` path: imports under it are this corpus
    crateNames: new Set(),           // Cargo.toml [package] names: `use` of them is this corpus
    builtLibs: new Map(),            // normalized library name -> build file that BUILDS it (CMake add_library, Android.mk LOCAL_MODULE)
    depPrefixes: [],                 // dotted dep prefixes (java groupIds, go modules)
  };
  const pkgSet = new Set();
  const pyInitDirs = new Set();        // folders holding an __init__.py
  for (const [filepath, lines] of index.fileLines) {
    const p = _norm(filepath);
    facts.paths.add(p);
    const segs = p.split('/');
    facts.basenames.add(segs[segs.length - 1]);
    const same = facts.byBase.get(segs[segs.length - 1]);
    if (same) same.push(p); else facts.byBase.set(segs[segs.length - 1], [p]);
    facts.topLevel.add(segs[0].replace(/\.(py|pyi)$/i, ''));
    // A bare `import config_parser` beside config_parser.py ANYWHERE in the
    // corpus is intra-corpus wiring, whatever directory it sits in.
    if (isPythonFile(p)) facts.pyModules.add(segs[segs.length - 1].replace(/\.(py|pyi)$/i, ''));
    if (/^__init__\.pyi?$/i.test(segs[segs.length - 1]) && segs.length > 1) pyInitDirs.add(segs.slice(0, -1).join('/'));
    const inst = _installedAt(p);
    const vm = inst ? null : VENDOR_DIR_RE.exec(p);
    if (inst) {
      // The install directory is the vendored subtree, as vendor/ is; each row names its library.
      facts.vendorSubtrees.set(inst.dir, (facts.vendorSubtrees.get(inst.dir) || 0) + 1);
      // Kept per library: its own directory rather than the header links under Pods/Headers.
      const had = facts.installed.get(inst.key);
      if (!had || (had.root.includes('Pods/Headers/') && !inst.root.includes('Pods/Headers/'))) facts.installed.set(inst.key, inst);
    }
    if (vm) {
      const at = p.toLowerCase().indexOf(vm[2].toLowerCase());
      const subtree = p.slice(0, at + vm[2].length);
      facts.vendorSubtrees.set(subtree, (facts.vendorSubtrees.get(subtree) || 0) + 1);
    }
    if (isScalaFile(filepath)) {
      // `package a.b` then `package c` puts the file in a.b.c; every such line is a package the index declares.
      let pk = '';
      for (const l of lines.slice(0, 80)) {
        const m = /^\s*package\s+([A-Za-z_][\w.]*)\s*(?:\{.*)?$/.exec(stripSlashComment(String(l)));
        if (m && !/^\s*package\s+object\b/.test(String(l))) { pk = pk ? `${pk}.${m[1]}` : m[1]; pkgSet.add(pk); }
      }
      // Values a class or trait declares: `import spark.implicits._` in a file that inherits `spark` names one.
      for (const l of lines) {
        if (!/\b(?:val|var|def)\s/.test(l)) continue;
        const re = /\b(?:val|var|def)\s+([a-z]\w*)/g; let m;
        while ((m = re.exec(l))) facts.scalaValues.add(m[1]);
      }
    }
    if (/(?:^|\/)Package\.swift$/.test(p)) {
      const text = lines.join('\n'); let m;
      const re = /\.(?:target|executableTarget|testTarget|macro|plugin|systemLibrary|binaryTarget)\s*\(\s*name:\s*"([^"]+)"/g;
      while ((m = re.exec(text))) facts.swiftTargets.add(m[1]);
    }
    if (isJavaFile(filepath) || isCSharpFile(filepath)) {
      for (const l of lines.slice(0, 40)) {
        const m = /^\s*(?:package|namespace)\s+([A-Za-z_][\w.]*)/.exec(stripSlashComment(l));
        if (m) { pkgSet.add(m[1]); break; }
      }
    }
    const baseName = segs[segs.length - 1];
    const dir = segs.slice(0, -1).join('/');
    if (/\.def$/i.test(baseName)) {
      // A module-definition file names the DLL it is the export list of:
      // `LIBRARY "name"`. The corpus builds that DLL, so a LoadLibrary of it is
      // internal, as for a CMake target below (exports-catalog-c-cpp).
      for (const raw of lines || []) {
        const m = /^\s*LIBRARY\s+"?([A-Za-z0-9_.+-]+)"?/i.exec(String(raw || '').replace(/;.*$/, ''));
        if (m) { facts.builtLibs.set(_pkgKey(m[1].replace(/\.(?:dll|ocx|ax|cpl|drv)$/i, '').replace(/^lib(?=[a-z])/, '')), p); break; }
      }
    }
    if (MANIFEST_BASENAME_RE.test(baseName)) {
      const lowerBase = baseName.toLowerCase();
      if (lowerBase === 'go.mod') {
        for (const l of lines) { const m = /^\s*module\s+(\S+)/.exec(String(l)); if (m) { facts.goModule = m[1]; break; } }
      } else if (lowerBase === 'cargo.toml') {
        let inPackage = false;
        for (const l of lines) {
          const s = String(l).replace(/\r+$/, '');
          if (/^\s*\[package\]\s*$/.test(s)) { inPackage = true; continue; }
          if (/^\s*\[/.test(s)) { inPackage = false; continue; }
          const m = inPackage && /^\s*name\s*=\s*"([^"]+)"/.exec(s);
          if (m) facts.crateNames.add(_pkgKey(m[1]));
        }
      } else if (lowerBase === 'cmakelists.txt' || /\.cmake$/.test(lowerBase) || /^(?:makefile|gnumakefile)$/.test(lowerBase) || /\.mk$/.test(lowerBase)) {
        // What a build file BUILDS is this corpus's own: a dlopen or
        // System.loadLibrary of it is internal, not an external dependency.
        const text = lines.join('\n').replace(/#[^\n]*/g, '');
        let m;
        const cm = /\badd_(?:library|executable)\s*\(\s*([A-Za-z0-9_.+-]+)/g;
        while ((m = cm.exec(text))) facts.builtLibs.set(_pkgKey(m[1].replace(/^lib(?=[a-z])/, '')), filepath);
        const am = /^\s*LOCAL_MODULE\s*[:+]?=\s*([A-Za-z0-9_.+-]+)/gm;
        while ((m = am.exec(text))) facts.builtLibs.set(_pkgKey(m[1].replace(/^lib(?=[a-z])/, '')), filepath);
      }
      const deps = manifestDeps(filepath, lines);
      if (deps.size) {
        const podManifest = POD_MANIFEST_RE.test(baseName);
        facts.manifests.push({ file: filepath, dir, deps, kinds: manifestDepKinds(filepath, lines), ...(podManifest ? { pod: true } : {}) });
        if (podManifest) for (const d of deps) {
          // Where a pod is declared: a podspec, Podfile or Cartfile is named before a lockfile.
          const had = facts.podKeys.get(_pkgKey(d));
          if (!had || (/\.(?:lock|resolved)$/i.test(had.file) && !/\.(?:lock|resolved)$/i.test(filepath))) facts.podKeys.set(_pkgKey(d), { name: d, file: filepath });
        }
        // A Package.swift answers for Swift imports only (classifyImportRow reads it from facts.manifests): put in the
        // shared pool, its `Testing` made a JavaScript import of a local `testing/` folder third-party (measured 2026-12-28).
        // Pod and Carthage names are kept out of it for the same reason (`pod 'React'` says nothing of a JS import).
        if (lowerBase !== 'package.swift' && !podManifest) for (const d of deps) {
          facts.depKeys.add(_pkgKey(d.includes(':') ? d.split(':').pop() : d.split('/').pop()));
          if (d.includes('.') || d.includes('/')) facts.depPrefixes.push(d.replace(/:/g, '.'));
        }
      }
    } else if (LOCKFILE_BASENAME_RE.test(baseName)) {
      const lf = lockfileDeps(filepath, lines);
      if (lf.kind) {
        facts.lockfiles.push({ file: filepath, dir, read: true, ...lf });
        for (const [name, e] of lf.packages) {
          const key = _pkgKey(name);   // full name: scoped packages must not collide on their last segment
          facts.lockedKeys.add(key);
          if (!facts.lockedVersions.has(key)) facts.lockedVersions.set(key, { version: e.version, file: filepath, name });
        }
      }
    } else if (UNREAD_LOCKFILE_RE.test(baseName)) {
      facts.lockfiles.push({ file: filepath, dir, read: false, kind: /^yarn/i.test(baseName) ? 'yarn' : 'pnpm',
        packages: new Map(), direct: new Set(), total: 0, directCount: 0, hosts: new Map(), nonRegistry: [] });
    }
  }
  facts.javaPackages = [...pkgSet].sort((a, b) => b.length - a.length);
  // A pod that a podspec of this project names is this project, whatever another manifest says of it.
  for (const m of facts.manifests) {
    if (!/\.podspec$/i.test(m.file) || _installedAt(_norm(m.file))) continue;
    const self = _podspecName(index.fileLines.get(m.file));
    if (self) facts.podKeys.delete(_pkgKey(self));
  }
  // Python packages importable by a bare name: a folder with __init__.py whose parent folder has none (Part J).
  facts.pyPackages = new Map();
  for (const d of pyInitDirs) {
    const up = d.split('/').slice(0, -1).join('/');
    if (pyInitDirs.has(up)) continue;
    const name = d.split('/').pop();
    if (/^[A-Za-z_]\w*$/.test(name) && !facts.pyPackages.has(name)) facts.pyPackages.set(name, d);
  }
  // Rust (Parts B and C): which crate each file belongs to, what that crate's Cargo.toml declares, and the
  // modules each crate declares. The export reader already works this out (src/core/exports-rust.js).
  facts.rustCrateOf = () => null;
  facts.rustMods = new Map();
  if ([...facts.paths].some((p) => /\.rs$/i.test(p))) {
    try {
      const x = extractRustExports(index);
      const byNorm = new Map();
      for (const [fp, c] of x.fileCrate) byNorm.set(_norm(fp), c);
      facts.rustCrateOf = (file) => byNorm.get(_norm(file)) || null;
      for (const [fp, lines] of x.rsFiles) {
        const c = byNorm.get(_norm(fp));
        const key = c ? c.dir : '';
        let set = facts.rustMods.get(key);
        if (!set) facts.rustMods.set(key, (set = new Set()));
        for (const l of lines || []) {
          const m = /^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_]\w*)\s*[;{]/.exec(String(l));
          if (m) set.add(m[1]);
        }
      }
    } catch { /* the Rust reader could not read this index: rows fall back to the name-only rules */ }
  }
  facts.depPrefixes.sort((a, b) => b.length - a.length);
  // A lockfile that cannot name its direct set (every kind but package-lock
  // v2+) takes it from the manifest beside it, and says so.
  const manifestFor = { npm: /^package\.json$/i, go: /^go\.mod$/i, cargo: /^cargo\.toml$/i, poetry: /^pyproject\.toml$/i };
  for (const lf of facts.lockfiles) {
    if (!lf.read || lf.direct.size) continue;
    const re = manifestFor[lf.kind];
    const m = re && facts.manifests.find((x) => x.dir === lf.dir && re.test(x.file.split('/').pop()));
    if (m) {
      for (const d of m.deps) lf.direct.add(d);
      lf.directCount = [...lf.packages.keys()].filter((n) => lf.direct.has(n)).length;
      lf.directFrom = m.file;
    }
  }
  // Manifests of lockfile-bearing ecosystems with no lockfile beside them.
  const lockKindFor = { 'package.json': 'npm', 'cargo.toml': 'cargo', 'go.mod': 'go' };
  for (const m of facts.manifests) {
    const k = lockKindFor[m.file.split('/').pop().toLowerCase()];
    if (k && !facts.lockfiles.some((lf) => lf.dir === m.dir)) facts.manifestsNoLock.push({ file: m.file, kind: k });
  }
  return facts;
}

/**
 * The joins a lockfile makes decidable, for npm and Python manifests (the
 * ecosystems whose import names match their manifest names):
 *   declaredNotImported  manifest entries no import site reaches for, runtime
 *                        apart from dev/peer/optional (the 4c1ed10 class);
 *   importedNotDeclared  external rows whose package no manifest declares,
 *                        split by whether a lockfile holds it (transitive
 *                        reliance) or nothing does;
 *   declaredNotLocked    runtime manifest entries absent from the lockfile
 *                        beside the manifest (drift).
 * `checked` is false when no npm or Python manifest is indexed.
 */
export function bomJoins(rows, facts) {
  const npmPkg = (r) => {
    const bare = String(r.module || '').replace(/^node:/, '');
    if (!bare || /^[@~]\//.test(bare)) return null;
    return bare.startsWith('@') ? bare.split('/').slice(0, 2).join('/') : bare.split('/')[0];
  };
  const keyOf = (name) => _pkgKey(String(name || ''));   // full name; scoped packages stay distinct
  const imported = new Set();
  for (const r of rows) {
    if (r.lang === 'js' && !r.relative && !r.url) { const p = npmPkg(r); if (p) imported.add(keyOf(p)); }
    else if (r.lang === 'py' && !r.relative) imported.add(_pkgKey(String(r.module || '').split('.')[0]));
    else if ((r.lang === 'html' || r.url) && r.libName) imported.add(keyOf(r.libName));
  }
  const isNpm = (m) => /^package\.json$/i.test(m.file.split('/').pop());
  const isPy = (m) => /^(?:requirements[^/]*\.txt|constraints\.txt|pyproject\.toml)$/i.test(m.file.split('/').pop());
  const declaredNotImported = [];
  for (const m of facts.manifests) {
    if (!isNpm(m) && !isPy(m)) continue;
    const runtime = [], dev = [];
    for (const d of m.deps) {
      if (imported.has(keyOf(d))) continue;
      const kind = m.kinds && m.kinds.get(d);
      (kind && kind !== 'runtime' ? dev : runtime).push(d);
    }
    if (runtime.length || dev.length) declaredNotImported.push({ manifest: m.file, runtime, dev });
  }
  const haveNpm = facts.manifests.some(isNpm), havePy = facts.manifests.some(isPy);
  const transitive = [], absent = [];
  const seen = new Set();
  for (const r of rows) {
    if (r.cls !== 'external') continue;
    let shown = null;
    if (r.lang === 'js' && haveNpm && !r.relative && !r.url) shown = npmPkg(r);
    else if (r.lang === 'py' && havePy && !r.relative) shown = String(r.module || '').split('.')[0];
    if (!shown) continue;
    const key = keyOf(shown);
    if (seen.has(key)) continue;
    seen.add(key);
    const lv = facts.lockedVersions.get(key);
    if (lv) transitive.push({ pkg: shown, lockfile: lv.file, version: lv.version }); else absent.push(shown);
  }
  const declaredNotLocked = [];
  for (const lf of facts.lockfiles) {
    if (!lf.read) continue;
    const m = facts.manifests.find((x) => x.file === lf.directFrom)
      || facts.manifests.find((x) => x.dir === lf.dir && (isNpm(x) || isPy(x)));
    if (!m) continue;
    const locked = new Set([...lf.packages.keys()].map(keyOf));
    const names = [...m.deps].filter((d) => { const k = m.kinds && m.kinds.get(d); return (!k || k === 'runtime') && !locked.has(keyOf(d)); });
    if (names.length) declaredNotLocked.push({ manifest: m.file, lockfile: lf.file, names });
  }
  return { checked: haveNpm || havePy, declaredNotImported, importedNotDeclared: { transitive, absent }, declaredNotLocked };
}

const _declaredIn = (dep) => `declared in an indexed ${_norm(dep.file).split('/').pop()} (\`${dep.name}\`)`;

/**
 * The class of a module imported by name (`@import X`, Swift `import X`) when X
 * is a declared pod or a library installed under Pods/ or Carthage/; else null.
 * Declared wins over installed, as a package.json entry does over node_modules.
 */
function _dependencyClass(facts, name, from) {
  const key = _pkgKey(name);
  const inst = facts.installed.get(key);
  if (from && from.key === key) return { cls: 'internal', source: `\`${name}\` is the library this file belongs to` };
  const dep = facts.podKeys.get(key);
  if (dep) return { cls: 'third-party', source: `${_declaredIn(dep)}${inst ? `; installed by ${inst.by} at \`${inst.root}/\`` : ''}` };
  if (inst) return { cls: 'vendored', source: `${inst.lib}, installed by ${inst.by} at \`${inst.root}/\`` };
  return null;
}

const _underPrefix = (mod, prefix) => mod === prefix || mod.startsWith(prefix.endsWith('.') ? prefix : prefix + '.');

/** Classify ONE import row against the corpus facts. Returns { cls, source }. */
export function classifyImportRow(row, facts) {
  const mod = String(row.module || row.target || '');
  const vendoredAt = (p) => {
    for (const subtree of facts.vendorSubtrees.keys()) if (p === subtree || p.startsWith(subtree + '/')) return subtree;
    return null;
  };
  if (row.lang === 'c') {
    if (row.linkLib) {
      const lib = mod.toLowerCase().replace(/\.lib$/, '');
      const built = facts.builtLibs && facts.builtLibs.get(_pkgKey(lib));
      if (built) return { cls: 'internal', source: `built by this corpus (\`${built}\`)${row.dynamic ? `; ${row.dynamic}` : ''}` };
      if (WINDOWS_SYSTEM_LIBS.has(lib)) return { cls: 'stdlib', source: `windows system library (${row.dynamic ? row.dynamic : '#pragma comment(lib)'})` };
      if (facts.depKeys.has(_pkgKey(lib))) return { cls: 'third-party', source: `declared in an indexed build file (\`${lib}\`)${row.dynamic ? `; ${row.dynamic}` : ''}` };
      return { cls: 'external', source: row.dynamic ? `${row.dynamic}; no build file names it` : 'linker input (#pragma comment(lib))' };
    }
    const from = _installedAt(_norm(row.file));
    if (row.objcModule) {
      const top = mod.split('.')[0];             // `@import UIKit.UIGestureRecognizerSubclass;`
      const dep = _dependencyClass(facts, top, from);
      if (dep) return dep;
      if (APPLE_FRAMEWORKS.has(top)) return { cls: 'stdlib', source: 'apple platform framework (@import)' };
      return { cls: 'external', source: 'ObjC @import module; not on the apple framework list' };
    }
    const base = _norm(mod).split('/').pop();
    // List lookups are case-insensitive: Windows filesystems are, and real
    // corpora write `Windows.h` and `windows.h` interchangeably (the capital
    // form was the top residue row on .WinAPI_Classic). Index RESOLUTION
    // keeps the raw spelling — path identity is the index's own.
    const baseLc = base.toLowerCase();
    // Resolve against indexed paths first: suffix match on the include text,
    // then bare basename — a vendored header classifies by where it LIVES.
    const normMod = _norm(mod);
    // The first directory of the include: a pod's name, or an Apple framework's.
    const head = normMod.includes('/') ? normMod.split('/')[0] : null;
    const headKey = head ? _pkgKey(head) : null;
    let apple = null;
    if (!row.relative && /\.h$/.test(base)) {
      if (APPLE_SDK_HEADERS.has(normMod) || (head && APPLE_SDK_DIRS.has(head))) apple = 'apple SDK system header (angle include)';
      else if (head && APPLE_FRAMEWORKS.has(head)) apple = 'apple platform framework (angle include)';
    }
    const named = facts.byBase.get(base) || [];
    let found = named.filter((p) => p === normMod || p.endsWith('/' + normMod));
    // By basename alone: not for an Apple header (an unrelated UIKit.h would take `<UIKit/UIKit.h>`), and for a
    // declared pod only among that pod's own installed files.
    if (!found.length && !apple) {
      found = headKey && facts.podKeys.has(headKey) ? named.filter((p) => _installedAt(p)?.key === headKey) : named;
    }
    // Several files may answer: the importer's own installed library first, then the project's own code.
    // A library's own directory before its header links under Pods/Headers.
    const ofLib = (key) => found.find((p) => _installedAt(p)?.key === key && !p.includes('Pods/Headers/'))
      || found.find((p) => _installedAt(p)?.key === key);
    const hit = (from && ofLib(from.key)) || (headKey && ofLib(headKey))
      || found.find((p) => !_installedAt(p))
      || found.find((p) => !p.includes('Pods/Headers/')) || found[0] || null;
    if (hit) {
      const inst = _installedAt(hit);
      if (inst) {
        if (from && from.key === inst.key) return { cls: 'internal', source: `resolves to \`${hit}\` in this index` };
        const dep = facts.podKeys.get(inst.key) || (headKey && facts.podKeys.get(headKey));
        const at = facts.installed.get(inst.key)?.root || inst.root;
        if (dep) return { cls: 'third-party', source: `${_declaredIn(dep)}; installed by ${inst.by} at \`${at}/\`` };
        return { cls: 'vendored', source: `resolves to \`${hit}\`: ${inst.lib}, installed by ${inst.by} at \`${at}/\`` };
      }
      const v = vendoredAt(hit);
      if (v) return { cls: 'vendored', source: `resolves to \`${hit}\` under vendored subtree \`${v}/\`` };
      return { cls: 'internal', source: `resolves to \`${hit}\` in this index` };
    }
    if (headKey && facts.podKeys.has(headKey)) return { cls: 'third-party', source: _declaredIn(facts.podKeys.get(headKey)) };
    if (row.relative) return { cls: 'internal', source: 'quoted #include (project-local convention); target file not in this index' };
    const normLc = normMod.toLowerCase();
    if (C_STD_HEADERS.has(baseLc) || C_STD_HEADERS.has(normLc)) return { cls: 'stdlib', source: 'ISO C/C++ standard header list' };
    if (COMPILER_HEADERS.has(baseLc)) return { cls: 'stdlib', source: 'compiler intrinsics header (shipped with the compiler, not a library)' };
    if (POSIX_HEADERS.has(normLc) || POSIX_HEADERS.has(baseLc)) return { cls: 'stdlib', source: 'POSIX header list' };
    if (WINDOWS_HEADERS.has(baseLc)) return { cls: 'stdlib', source: 'windows platform header list' };
    if (/^(afx|atl)[a-z0-9_]*\.h$/.test(baseLc)) return { cls: 'stdlib', source: 'windows platform header list (MFC/ATL)' };
    if (LEGACY_CXX_HEADERS.has(baseLc)) return { cls: 'stdlib', source: 'pre-standard C++ header list (legacy)' };
    // C++/WinRT projection headers: winrt/Windows.*.h is the Windows SDK
    // projection, winrt/Microsoft.*.h the Windows App SDK / WinUI one —
    // platform surface either way (.WinAPI_Classic's residue was full of
    // both, 16+10+8... sites a row).
    if (normLc.startsWith('winrt/')) {
      return { cls: 'stdlib', source: normLc.startsWith('winrt/microsoft.')
        ? 'C++/WinRT projection header (Windows App SDK)'
        : 'C++/WinRT projection header (Windows SDK)' };
    }
    if (apple) return { cls: 'stdlib', source: apple };
    // A build file naming the library corroborates an angle include:
    // `#include <curl/curl.h>` with `target_link_libraries(app curl)`.
    const libGuess = _pkgKey(normMod.split('/')[0].replace(/\.(?:h|hpp|hh)$/i, ''));
    if (libGuess && facts.depKeys.has(libGuess)) return { cls: 'third-party', source: `declared in an indexed build file (\`${normMod.split('/')[0]}\`)` };
    // An IDL import names a file by a quoted string and says nothing of where it lives.
    if (row.idl && row.typeLib) return { cls: 'external', source: 'IDL importlib (a type library); no index match' };
    if (row.idl && /\.idl$/i.test(normMod)) return { cls: 'external', source: 'IDL import; no standard-list or index match' };
    return { cls: 'external', source: 'angle include; no standard-list or index match' };
  }
  if (row.lang === 'go') {
    const first = mod.split('/')[0];
    if (facts.goModule && (mod === facts.goModule || mod.startsWith(facts.goModule + '/'))) {
      return { cls: 'internal', source: `under this corpus's go.mod module \`${facts.goModule}\`` };
    }
    if (!first.includes('.')) return { cls: 'stdlib', source: 'go standard library (import path without a host)' };
    for (const m of facts.manifests) {
      for (const d of m.deps) if (d.includes('/') && (mod === d || mod.startsWith(d + '/'))) return { cls: 'third-party', source: `declared in an indexed go.mod (\`${d}\`)${_lockNote(facts, d)}` };
    }
    const lockedIn = facts.lockedVersions.get(_pkgKey(mod.split('/').slice(0, 3).join('/')));
    if (lockedIn) return { cls: 'external', source: `not declared in any indexed go.mod; present in \`${lockedIn.file}\` (${lockedIn.version})` };
    return { cls: 'external', source: facts.goModule ? 'not declared in any indexed go.mod' : 'module path; no go.mod indexed' };
  }
  if (row.lang === 'rust') {
    const root = mod.split('::')[0];
    // Part B. Crate names are lower case: `use OwnedKind::{Dir, File};` brings an enum's variants into scope.
    if (/^[A-Z]/.test(root)) return { cls: 'internal', source: `\`${root}\` is a type in scope (crate names are lower case), not a crate` };
    const crate = facts.rustCrateOf ? facts.rustCrateOf(row.file) : null;
    const mods = facts.rustMods && facts.rustMods.get(crate ? crate.dir : '');
    const isOwnWord = root === 'crate' || root === 'self' || root === 'super';
    if (!isOwnWord && mods && mods.has(root) && !(row.name === null && row.module === root && !row.star)) return { cls: 'internal', source: `module \`${root}\` of this crate (declared with \`mod ${root}\`)` };
    if (row.relative) return { cls: 'internal', source: `\`${root}::\` path (this crate)` };
    if (['std', 'core', 'alloc', 'proc_macro', 'test'].includes(root)) return { cls: 'stdlib', source: 'rust standard library' };
    if (facts.crateNames.has(_pkgKey(root))) return { cls: 'internal', source: `this corpus declares crate \`${root}\`` };
    if (facts.depKeys.has(_pkgKey(root))) return { cls: 'third-party', source: `declared in an indexed Cargo.toml (\`${root}\`)${_lockNote(facts, root)}` };
    // Not done, on purpose: calling a lower-case name `internal` because the crate's Cargo.toml does not list it.
    // It was proposed (2026-12-27) and tried; a name the manifest does not declare may be a dependency declared
    // somewhere this reader does not look, and a bill of materials that hides a dependency is worse than one that
    // lists a module. Such a row stays external, with its reason.
    const lockedIn = facts.lockedVersions.get(_pkgKey(root));
    if (lockedIn) return { cls: 'external', source: `not declared in any indexed Cargo.toml; present in \`${lockedIn.file}\` as a transitive dependency${lockedIn.version ? ` (${lockedIn.version})` : ''}` };
    return { cls: 'external', source: facts.manifests.some((m) => /cargo\.toml$/i.test(m.file)) ? 'not declared in any indexed Cargo.toml' : 'crate; no Cargo.toml indexed' };
  }
  if (row.lang === 'html') {
    const kind = row.kind || 'tag';
    const where = `${kind} in \`${row.file}:${row.line}\`${row.templated ? ' (templated src)' : ''}`;
    if (row.url) {
      const lib = libFromUrl(row.templatedPath || mod);
      const host = lib ? lib.host : '?';
      if (lib && facts.depKeys.has(_pkgKey(lib.name.split('/').pop()))) {
        return { cls: 'third-party', source: `declared in an indexed manifest (\`${lib.name}\`)${_lockNote(facts, lib.name)}; loaded from \`${host}\` by ${where}` };
      }
      return { cls: 'external', source: `loaded from \`${host}\` by ${where}` };
    }
    if (row.templated && !row.templatedPath) {
      return { cls: 'external', source: `${where} has a template expression (\`${mod}\`) with no literal path to resolve` };
    }
    // A local path: site-root (/vendor/x.js), relative (./x.js, ../x.js) or
    // bare (x.js). Resolve against the indexed paths — as written, beside
    // the page, or by suffix — and classify by where the file lives; a
    // path that resolves nowhere is judged by its shape. Either way a
    // library the manifest declares (lib/lodash.min.js with lodash in
    // package.json) is third-party, with the copy's location in the why.
    const declared = row.libName && facts.depKeys.has(_pkgKey(String(row.libName).split('/').pop()));
    const path = _norm(row.templatedPath || mod).split(/[?#]/)[0];
    const rel = path.replace(/^\.?\//, '');
    const htmlDir = _norm(row.file).split('/').slice(0, -1);
    const candidates = [rel, [...htmlDir, rel].join('/')];
    if (path.startsWith('../')) {
      const segs = [...htmlDir]; let p = path;
      while (p.startsWith('../') && segs.length) { p = p.slice(3); segs.pop(); }
      candidates.push([...segs, p].join('/'));
    }
    let hit = candidates.find((c) => facts.paths.has(c)) || null;
    if (!hit) for (const p of facts.paths) { if (p.endsWith('/' + rel)) { hit = p; break; } }
    if (hit) {
      const v = vendoredAt(hit);
      if (v) return { cls: 'vendored', source: `resolves to \`${hit}\` under vendored subtree \`${v}/\` (${where})` };
      if (declared) return { cls: 'third-party', source: `declared in an indexed manifest (\`${row.libName}\`)${_lockNote(facts, row.libName)}; a copy at \`${hit}\` is loaded by ${where}` };
      return { cls: 'internal', source: `resolves to \`${hit}\` in this index (${kind}${row.templated ? ', templated src' : ''})` };
    }
    const vm = VENDOR_DIR_RE.exec(path);
    if (vm) {
      return { cls: 'vendored', source: `${where} loads \`${path}\` under a vendored directory (\`${vm[2]}/\`), which the index skips at build; version from the filename when it has one` };
    }
    if (declared) return { cls: 'third-party', source: `declared in an indexed manifest (\`${row.libName}\`)${_lockNote(facts, row.libName)}; loaded by ${where} from \`${path}\`, which is not in this index` };
    return { cls: 'external', source: `${where} loads \`${path}\`, which is not in this index` };
  }
  if (row.lang === 'swift') {
    // A declared dependency is asked before the platform list: `Charts` is Apple's framework and also a package.
    if (facts.swiftTargets.has(mod)) return { cls: 'internal', source: `module \`${mod}\` is a target of an indexed Package.swift` };
    const hasPkg = facts.manifests.some((m) => /(?:^|\/)package\.swift$/i.test(m.file));
    if (hasPkg && facts.manifests.some((m) => /(?:^|\/)package\.swift$/i.test(m.file) && [...m.deps].some((d) => _pkgKey(d) === _pkgKey(mod)))) {
      return { cls: 'third-party', source: `declared in an indexed Package.swift (\`${mod}\`)` };
    }
    const dep = _dependencyClass(facts, mod, _installedAt(_norm(row.file)));
    if (dep) return dep;
    if (SWIFT_PLATFORM.has(mod) || APPLE_FRAMEWORKS.has(mod)) return { cls: 'stdlib', source: 'swift toolchain / apple platform module list' };
    return { cls: 'external', source: hasPkg ? 'not declared in any indexed Package.swift; not on the platform module list' : 'not on the platform module list' };
  }
  if (row.lang === 'scala' && row.relative) return { cls: 'internal', source: 'import from a value or object in scope in the file, not from a library' };
  if (row.lang === 'js') {
    if (row.relative) return { cls: 'internal', source: 'relative specifier' };
    if (row.url) {
      const lib = libFromUrl(mod);
      return { cls: 'external', source: `URL import, loaded from \`${lib ? lib.host : '?'}\`` };
    }
    // `@/x` and `~/x` are project-root aliases (Vite/webpack/Next
    // convention), not npm scopes — 916 sites of `@/components` in the sweep.
    if (/^[@~]\//.test(mod)) return { cls: 'internal', source: 'path alias (project-root convention)' };
    const bare = mod.replace(/^node:/, '');
    if (mod.startsWith('node:') || NODE_BUILTINS.has(bare.split('/')[0])) {
      return { cls: 'stdlib', source: 'node builtin list' };
    }
    const pkg = bare.startsWith('@') ? bare.split('/').slice(0, 2).join('/') : bare.split('/')[0];
    if (facts.depKeys.has(_pkgKey(pkg.split('/').pop()))) {
      return { cls: 'third-party', source: `declared in an indexed manifest (\`${pkg}\`)${_lockNote(facts, pkg)}` };
    }
    // Manifest absence is a corroboration gap, not a per-row deficiency
    // (Andrew, 2026-09-04): with no manifest in the index, each row states
    // its POSITIVE evidence and --bom's Manifests section carries the
    // corroboration note once. With a manifest present, non-declaration IS
    // information (a typo, a transitive dep) and the row says so — and a
    // lockfile can say which: present there means transitive reliance.
    const lockedIn = facts.lockedVersions && facts.lockedVersions.get(_pkgKey(pkg));
    if (lockedIn) {
      return { cls: 'external', source: `not declared in any indexed manifest; present in \`${lockedIn.file}\` as a transitive dependency${lockedIn.version ? ` (${lockedIn.version})` : ''}` };
    }
    return { cls: 'external', source: facts.manifests.some((m) => !m.pod)
      ? 'not declared in any indexed manifest' : 'bare npm-style specifier' };
  }
  if (row.lang === 'py') {
    const root = mod.split('.')[0];
    if (row.relative) return { cls: 'internal', source: 'relative import' };
    if (facts.topLevel.has(root)) return { cls: 'internal', source: `top-level module \`${root}\` is in this index` };
    if (PY_STDLIB.has(root)) return { cls: 'stdlib', source: 'python standard library list' };
    if (facts.pyModules.has(root)) return { cls: 'internal', source: `module \`${root}.py\` is in this index` };
    // Part J: a folder with an __init__.py whose parent has none is a package importable by its bare name,
    // wherever in the index it sits (inside an archive, under train/, the project's own `src`). Until
    // 2026-12-28 only the first path segment of the index was looked at.
    if (facts.pyPackages && facts.pyPackages.has(root)) return { cls: 'internal', source: `package \`${root}\` is in this index (\`${facts.pyPackages.get(root)}/\`)` };
    if (facts.depKeys.has(_pkgKey(root))) return { cls: 'third-party', source: `declared in an indexed manifest (\`${root}\`)${_lockNote(facts, root)}` };
    const lockedIn = facts.lockedVersions && facts.lockedVersions.get(_pkgKey(root));
    if (lockedIn) {
      return { cls: 'external', source: `not declared in any indexed manifest; present in \`${lockedIn.file}\` as a transitive dependency${lockedIn.version ? ` (${lockedIn.version})` : ''}` };
    }
    if (_hasManifestFor(facts, 'py')) return { cls: 'external', source: 'not declared in any indexed manifest' };
    return { cls: 'external', source: 'not python stdlib; not an indexed module' };
  }
  // java / kotlin / scala / c#
  for (const pkg of facts.javaPackages) {
    if (_underPrefix(mod, pkg)) return { cls: 'internal', source: `corpus declares package \`${pkg}\`` };
  }
  // Scala resolves an import against the packages the file is in: `import sql.Row` inside org.apache.spark.
  if (row.lang === 'scala' && row.scope) {
    for (const outer of row.scope) {
      const full = `${outer}.${mod}`;
      for (const pkg of facts.javaPackages) {
        // The declared package must lie below `outer`: otherwise every import would be "under" the file's own package.
        if (pkg.startsWith(outer + '.') && _underPrefix(full, pkg)) return { cls: 'internal', source: `corpus declares package \`${pkg}\` (written relative to the file's package \`${outer}\`)` };
      }
    }
  }
  const prefixes = row.lang === 'cs' ? CS_PLATFORM_PREFIXES : JAVA_PLATFORM_PREFIXES;
  for (const [pre, label] of prefixes) {
    // `import android.Manifest;` has the bare package `android` as its module (Part E): the prefix without its dot is the same platform.
    if (pre.endsWith('.') ? (mod.startsWith(pre) || mod === pre.slice(0, -1)) : (mod === pre || mod.startsWith(pre + '.'))) {
      return { cls: 'stdlib', source: label };
    }
  }
  for (const dep of facts.depPrefixes) {
    if (_underPrefix(mod, dep)) return { cls: 'third-party', source: `declared in an indexed manifest (\`${dep}\`)${_lockNote(facts, dep.split('.').pop())}` };
  }
  // A wildcard import from a value some Scala class here declares (`import spark.implicits._`, where the file
  // inherits `spark`), when no package this index declares starts with that name. Asked last: a platform
  // or declared library of the same name wins.
  if (row.lang === 'scala' && row.star) {
    const first = mod.split('.')[0];
    if (facts.scalaValues.has(first) && ![...facts.javaPackages].some((p) => p === first || p.startsWith(first + '.'))) {
      return { cls: 'internal', source: `\`${first}\` is a value declared in this index's Scala: an import from a value, not from a library` };
    }
  }
  if (row.lang === 'cs' && COM_TLB_RE.test(mod.split('.')[0])) {
    return { cls: 'external', source: 'COM type-library interop namespace (tlbimp convention); component origin not determinable from the name' };
  }
  // Part G: "not declared" is said only when a manifest of this language's kind was there to be read.
  if (_hasManifestFor(facts, row.lang)) return { cls: 'external', source: 'not declared in any indexed manifest' };
  // No manifest of this language's kind: the row gives its own evidence and the report says once, at the end,
  // that there was nothing to check against (noManifestNotes), as decided for the no-manifest case on 2026-09-04.
  return { cls: 'external', source: `unrecognized package \`${mod.split('.').slice(0, 2).join('.')}\`` };
}

// Which manifest files can declare a dependency of each language (Part G). A
// package.json in the index says nothing about a Python or Java import, and
// until 2026-12-28 its presence alone made those rows read "not declared in
// any indexed manifest".
const MANIFEST_KINDS = {
  py: { re: /^(requirements[^/]*\.txt|constraints\.txt|pyproject\.toml)$/i, label: 'Python', none: 'No Python manifest (requirements*.txt, pyproject.toml)' },
  js: { re: /^package\.json$/i, label: 'JavaScript/TypeScript', none: 'No package.json' },
  java: { re: /^(pom\.xml|.*\.gradle(\.kts)?)$/i, label: 'Java/Kotlin', none: 'No Gradle or Maven file' },
  scala: { re: /^(pom\.xml|.*\.gradle(\.kts)?)$/i, label: 'Scala', none: 'No Maven or Gradle file (build.sbt is not read)' },
  cs: { re: /^(.*\.csproj|packages\.config)$/i, label: 'C#', none: 'No .csproj or packages.config' },
};
function _hasManifestFor(facts, lang) {
  const k = MANIFEST_KINDS[lang];
  if (!k) return facts.manifests.length > 0;
  if (!facts._manifestKinds) facts._manifestKinds = new Map();
  if (!facts._manifestKinds.has(lang)) facts._manifestKinds.set(lang, facts.manifests.some((m) => k.re.test(String(m.file).split('/').pop())));
  return facts._manifestKinds.get(lang);
}

/**
 * Languages whose external imports had no manifest of their kind in the index
 * to be checked against: `[{ lang, label, sites, note }]`. The bill of
 * materials prints the note once, as it does for HTML that was not indexed.
 */
export function noManifestNotes(rows, facts) {
  const out = [];
  for (const [lang, k] of Object.entries(MANIFEST_KINDS)) {
    if (_hasManifestFor(facts, lang)) continue;
    const sites = rows.filter((r) => r.lang === lang && r.cls === 'external' && !r.url).length;
    if (!sites) continue;
    out.push({ lang, label: k.label, sites, note: `${k.none} in this index: ${sites} external ${k.label} import site(s) were checked against no manifest, so "external" there means only "not this index's own and not on a built-in list". If the source has one, rebuild the index so it is taken in (an index built before 2026-12-26 left most build files out).` });
  }
  return out;
}

/**
 * The bill of materials as DATA (gui-bom-imports-section): what --bom prints,
 * for the GUI route and anything else that wants the facts without the
 * printing — the class rollup, the ranked external surface with sites,
 * vendored subtrees, manifests, lockfiles, the joins, and the coverage
 * notes. doBom keeps its own printing of the same facts; when tier 2 touches
 * it, unify the two on this.
 */
// The package a classified import row names: the npm package (scope kept), the
// Python top-level module, the C header, the first three segments of a dotted
// name elsewhere. Shared by the bill of materials and --why-depends.
const _rowPackage = (r) => {
  if (r.lang === 'html' || r.url) return r.libName || r.module;
  if (r.lang === 'js') { const b = String(r.module || '').replace(/^node:/, ''); return b.startsWith('@') ? b.split('/').slice(0, 2).join('/') : b.split('/')[0]; }
  if (r.lang === 'py') return String(r.module || '').split('.')[0];
  if (r.lang === 'c') return r.module;
  // Rust: the crate. `tauri::ipc` is a module of `tauri`, not a dependency of its own (until 2026-12-28 it had its own row).
  if (r.lang === 'rust') return String(r.module || '').split('::')[0];
  let segs = String(r.module || '').split('.');
  // Java/Kotlin (Part D): packages are lower case, so a capitalised segment is a class. `import static
  // org.junit.Assert.assertThrows;` and `import a.b.Outer.Inner;` are filed under the package, not the class.
  if (r.lang === 'java' || r.lang === 'scala') {
    const cap = segs.findIndex((s) => /^[A-Z]/.test(s));
    if (cap > 0) segs = segs.slice(0, cap);
  }
  return segs.slice(0, Math.min(3, segs.length)).join('.');
};

/**
 * The bill of materials' rows: one per dependency outside the index, rolled up
 * from import sites. A C/C++ include is one row whatever its letter case
 * (`MI.h` and `mi.h`), shown in the spelling used most; `spellings` counts the
 * others. Rows classed `platform` are returned apart from the external surface.
 */
export function bomSurface(rows, { sitesPerRow = 20 } = {}) {
  const surface = new Map();
  for (const r of rows) {
    if (r.cls !== 'third-party' && r.cls !== 'external' && r.cls !== 'vendored' && r.cls !== 'platform' && r.cls !== 'catalogued') continue;
    const pkg = _rowPackage(r);
    const ver = (r.lang === 'html' || r.url) ? (r.libVersion || null) : null;
    const key = `${r.cls}\u0000${r.lang === 'c' ? String(pkg).toLowerCase() : pkg}\u0000${ver || ''}`;
    let e = surface.get(key);
    if (!e) { e = { cls: r.cls, pkg, ver, lang: r.lang, count: 0, why: r.clsSource, sites: [], _spell: new Map(), ...(r.cls === 'platform' || r.cls === 'catalogued' ? { library: r.platformLibrary || null, from: r.platformIndex || null } : {}) }; surface.set(key, e); }
    e.count++;
    if (r.written) e.written = (e.written || 0) + 1;          // Part C: a Rust path written out in full, not a `use` line
    if (isTestPath(_norm(r.file))) e._test = (e._test || 0) + 1;
    e._spell.set(pkg, (e._spell.get(pkg) || 0) + 1);
    if (e.sites.length < sitesPerRow) e.sites.push({ filepath: r.file, line: r.line, name: r.target });
  }
  const out = [];
  for (const e of surface.values()) {
    // Part H: every site is under a test path. Test paths only (test/, tests/, *Test.java, ...): an example or
    // demo folder is not counted, since code there is often the product.
    e.testOnly = (e._test || 0) === e.count;
    delete e._test;
    if (e.lang === 'rust') e.written = e.written || 0;
    const sp = [...e._spell.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    e.pkg = sp[0][0]; e.label = e.ver ? `${e.pkg}@${e.ver}` : e.pkg;
    if (sp.length > 1) e.spellings = sp.length;
    delete e._spell;
    out.push(e);
  }
  return out.sort((a, b) => b.count - a.count || a.pkg.localeCompare(b.pkg));
}

/** How many external sites a catalog could be asked about: C/C++ angle includes and Java/Kotlin imports. */
export const platformAskable = (rows) => rows.filter((r) => r.cls === 'external' && ['c', 'java', 'py', 'js', 'go', 'rust', 'cs', 'swift', 'scala'].includes(r.lang) && !r.linkLib && !r.typeLib && !r.dynamic && !r.url && !r.objcModule).length;

/**
 * What the code reaches over the network and does not load: the hosts of extractServices, and the count of HTTP
 * calls to routes of a server this index does not hold. Never part of the package counts (bom-services-section).
 */
export function bomServices(index, { filter = null, max = 500 } = {}) {
  const s = extractServices(index);
  const match = filter ? makeFilterMatcher(filter) : null;
  const rows = match ? s.rows.filter((r) => match(r.host) || match(r.eg.file)) : s.rows;
  let ownServerCalls = 0;
  try { ownServerCalls = extractClientServer(index).unmatched.length; } catch { /* a count beside the rows; its absence changes no row */ }
  return { rows: rows.slice(0, max), total: rows.length, leftOut: s.leftOut, ownServerCalls };
}

/**
 * What a report about imports does not hold: the hosts --bom lists as services (a request is made by URL, with no
 * import statement). The count and the first three names; the rows are --bom's.
 * (bom-imports-exports-point-to-services-and-routes, 2026-12-31.)
 */
export function reachedWithoutImport(index) {
  try { const s = extractServices(index); return { hosts: s.rows.length, top: s.rows.slice(0, 3).map((r) => r.host) }; }
  catch { return { hosts: 0, top: [] }; }   // a line beside a report; its absence changes nothing in the report
}
/** The one line the import reports print for it, or null when there is no such host. */
export function reachedLine(r) {
  if (!r || !r.hosts) return null;
  const more = r.hosts - r.top.length;
  return `Reached with no import: ${r.hosts} host${r.hosts === 1 ? '' : 's'} where the code makes a request by URL (${r.top.join(', ')}${more > 0 ? ` and ${more} more` : ''}). --bom lists them under Services.`;
}
/** What a report about exports does not hold: the HTTP routes this code declares, which are called without an import. */
export function servedRoutes(index) {
  try { return countServerRoutes(index); } catch { return 0; }
}
export function routesLine(n) {
  if (!n) return null;
  return `Offered with no export: ${n} HTTP route${n === 1 ? '' : 's'} this code serves, which other code can call without importing anything. --client-server lists them.`;
}

export function bomReport(index, { filter = null, max = 500, sitesPerRow = 20, platform = null, catalogFile = null } = {}) {
  const { rows, facts, summary, filesByLang } = classifyImports(index, { platform });
  const match = filter ? makeFilterMatcher(filter) : null;
  const rolled = bomSurface(rows, { sitesPerRow }).filter((e) => !match || match(e.pkg) || match(e.why));
  const all = rolled.filter((e) => e.cls !== 'platform' && e.cls !== 'catalogued');
  const plat = rolled.filter((e) => e.cls === 'platform');
  const catd = rolled.filter((e) => e.cls === 'catalogued');
  const lockfiles = facts.lockfiles.map((lf) => ({
    file: lf.file, kind: lf.kind, read: lf.read, total: lf.total, direct: lf.directCount, transitive: lf.total - lf.directCount,
    directKnown: lf.direct.size > 0, directFrom: lf.directFrom || null,
    hosts: [...lf.hosts.entries()].sort((a, b) => b[1] - a[1]).map(([host, n]) => ({ host, n })),
    unsourced: lf.unsourced || 0, nonRegistry: lf.nonRegistry.slice(0, 50),
  }));
  return {
    summary, filesByLang, sites: rows.length,
    services: bomServices(index, { filter, max }),
    surface: all.slice(0, max), surfaceTotal: all.length,
    platform: platform ? { catalog: catalogFile, rows: plat.slice(0, max), total: plat.length } : null,
    catalogued: platform ? { catalog: catalogFile, rows: catd.slice(0, max), total: catd.length } : null,
    platformAskable: platform ? 0 : platformAskable(rows),
    vendorSubtrees: [...facts.vendorSubtrees.entries()].map(([subtree, files]) => ({ subtree, files })).sort((a, b) => b.files - a.files),
    manifests: facts.manifests.map((m) => ({ file: m.file, declared: m.deps.size })),
    manifestsNoLock: facts.manifestsNoLock, lockfiles,
    joins: bomJoins(rows, facts),
    htmlSites: rows.filter((r) => r.lang === 'html').length,
    htmlNote: htmlCoverageNote(index, filesByLang),
    noManifestFor: noManifestNotes(rows, facts),
    codeTagNote: codeStringTagNote(tagsInCodeStrings(index)),
    dynamic: (() => {
      const d = dynamicLoads(index, facts);
      return { total: d.total, literal: d.literal, rows: d.rows.slice(0, 50), computed: d.computed };
    })(),
  };
}

/**
 * The layer's public face: extract (relative imports INCLUDED — internal
 * wiring is exactly what the internal class counts) and classify every row.
 */
export function classifyImports(index, opts = {}) {
  const { rows, filesByLang } = extractImports(index, { includeRelative: true, ...opts });
  const facts = corpusFacts(index);
  const summary = { internal: 0, stdlib: 0, 'third-party': 0, vendored: 0, external: 0 };
  // bom-classify-from-platform-catalog: a catalog, when one is given, is asked
  // about what would otherwise be external. `platform` is counted apart, so the
  // other four counts are what they would be without the catalog, less the
  // sites that moved out of external.
  const platform = opts.platform || null;
  if (platform) { summary.platform = 0; summary.catalogued = 0; }
  // Part C: Rust paths written out in full (`tauri::Builder::default()`, `#[tauri::command]`) name a crate as
  // surely as a `use` does. Read only where the file's own Cargo.toml is indexed and lists the crate, which is
  // what the export reader's scan requires; one site per line per crate. Added here and not in extractImports,
  // so the import census and the catalog's who-uses data, which read `use` statements, are unchanged.
  summary.writtenOut = 0;
  if (opts.writtenOut !== false && (filesByLang || {}).rust) {
    try {
      const seen = new Set();
      for (const w of rustImportRows(index)) {
        if (!w.inline) continue;
        const head = w.module.split('::')[0];
        const crate = facts.rustCrateOf(w.file);
        if (crate && head === crate.ident) continue;                       // the crate's own name, written out
        const k = `${w.file}\u0000${w.line}\u0000${head}`;
        if (seen.has(k)) continue; seen.add(k);
        rows.push({ target: w.module, file: w.file, line: w.line, module: w.module, name: null, alias: null, relative: false, star: false, lang: 'rust', written: true });
        summary.writtenOut++;
      }
    } catch { /* the Rust reader could not read this index: `use` statements only, as before */ }
  }
  for (const r of rows) {
    let { cls, source } = classifyImportRow(r, facts);
    if (cls === 'external' && platform) {
      const p = platform(r);
      if (p) { cls = p.cls === 'catalogued' ? 'catalogued' : 'platform'; source = p.source; r.platformLibrary = p.library; r.platformIndex = p.index; }
    }
    r.cls = cls; r.clsSource = source;
    summary[cls] += 1;
  }
  return { rows, facts, summary, filesByLang };
}

// ---------------------------------------------------------------------------
// bom-why-package: --why-depends <package>. The chain from a package in a lockfile
// back to the direct dependency at the head of each chain, that dependency's
// import sites, the functions that use the imported binding, their callers to
// a depth, and the catalogued operations (CLI flags, routes, GUI actions,
// commands) above them. Static reading end to end: the caveat is part of the
// result, not a footnote.
// ---------------------------------------------------------------------------

export const WHY_CAVEAT = 'Installed and importable on the way to an operation is what this shows; it is not shown to execute. '
  + 'A build-time or install-time tool (a compiler driver, a binary fetcher) looks the same as a run-time library to a static '
  + 'reading, and the lockfile says nothing about runtime reach.';

const _whyEsc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const _bareFunc = (name) => String(name || '').split('::').pop().split('.').pop().split('@')[0];

/**
 * The local names an import line binds, so the functions that USE the
 * dependency can be told from the ones that merely sit in the same file.
 * JavaScript/TypeScript and Python forms; other languages return [] and the
 * caller falls back to the file.
 */
export function importBindings(line, lang) {
  const text = String(line || '').trim();
  const names = [];
  const namedList = (s) => {
    for (const part of String(s || '').split(',')) {
      const p = part.trim().replace(/^type\s+/, '');
      if (!p || p === '*') continue;
      const m = /^(?:[\w$.]+)\s+as\s+([A-Za-z_$][\w$]*)$/.exec(p);
      names.push(m ? m[1] : p.replace(/:\s*([A-Za-z_$][\w$]*)$/, '$1').split(/\s+/)[0]);
    }
  };
  if (lang === 'js') {
    let m;
    if ((m = /^import\s+\*\s+as\s+([A-Za-z_$][\w$]*)/.exec(text))) names.push(m[1]);
    else if ((m = /^import\s+(?:type\s+)?\{([^}]*)\}\s*from/.exec(text))) namedList(m[1]);
    else if ((m = /^import\s+(?:type\s+)?([A-Za-z_$][\w$]*)\s*(?:,\s*\{([^}]*)\})?\s*from/.exec(text))) { names.push(m[1]); if (m[2]) namedList(m[2]); }
    else if ((m = /^import\s+([A-Za-z_$][\w$]*)\s*,\s*\*\s+as\s+([A-Za-z_$][\w$]*)/.exec(text))) names.push(m[1], m[2]);
    else if ((m = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?(?:require|import)\s*\(/.exec(text))) names.push(m[1]);
    else if ((m = /(?:const|let|var)\s+\{([^}]*)\}\s*=\s*(?:await\s+)?(?:require|import)\s*\(/.exec(text))) namedList(m[1]);
  } else if (lang === 'py') {
    let m;
    if ((m = /^from\s+\S+\s+import\s+\(?\s*(.+?)\s*\)?\s*$/.exec(text))) namedList(m[1]);
    else if ((m = /^import\s+(.+)$/.exec(text))) {
      for (const part of m[1].split(',')) {
        const p = part.trim();
        const a = /^(\S+)\s+as\s+([A-Za-z_]\w*)$/.exec(p);
        if (a) names.push(a[2]); else if (p) names.push(p.split('.')[0]);
      }
    }
  }
  return [...new Set(names.filter((n) => /^[A-Za-z_$][\w$]*$/.test(n)))];
}

// Every catalogued operation as { kind, label, file, line, funcs }, from the
// command catalog's four lists; `funcs` are the handler names where the
// catalog resolved one.
function _catalogEntries(index) {
  let c;
  try { c = index.extractCommandCatalog(false); } catch { return null; }
  if (!c) return null;
  const entries = [];
  const funcsOf = (o) => [o.func, o.handlerFunc, o.handler && o.handler.func, o.handler && o.handler.handlerFunc].filter(Boolean);
  // A flag whose dispatch (`if (args.x)`) sits at file scope is a command;
  // one read inside a handler is a modifier of that handler's command.
  const dispatchOf = (o) => (o.handler ? (o.handler.func ? 'inner' : 'top') : null);
  for (const o of c.cliOptions || []) entries.push({ kind: 'CLI option', label: (o.flags || []).join(', ') || o.name, file: o.filepath, line: o.line, funcs: funcsOf(o), dispatch: dispatchOf(o) });
  for (const o of c.commands || []) entries.push({ kind: 'command', label: o.name, file: (o.handler && o.handler.filepath) || o.filepath, line: o.line, funcs: funcsOf(o) });
  for (const o of c.routes || []) entries.push({ kind: 'route', label: o.path, file: o.filepath, line: o.line, funcs: funcsOf(o) });
  for (const o of c.guiActions || []) entries.push({ kind: 'GUI action', label: o.name, file: (o.handler && o.handler.filepath) || o.filepath, line: o.line, funcs: funcsOf(o) });
  // A label that is a template literal (`${section}-list`) names nothing.
  return entries.filter((e) => e.label && !/\$\{/.test(String(e.label)));
}

// The attribute or decorator lines just above a function's start: `#[tauri::command]`,
// `@app.route('/x')`, `[HttpGet]`. A function with one and no in-tree caller is
// an entry point reached by name (IPC, a router, a test runner), not a dead end.
const _ATTR_RE = /^\s*(?:#\[[^\]]*\]|@[\w.]+(?:\([^)]*\))?|\[[A-Z]\w*(?:\([^)]*\))?\])\s*$/;
function _funcAttrs(index, file, funcName) {
  let bounds = [];
  try { bounds = index._getFuncBoundaries(file) || []; } catch { return []; }
  const b = bounds.find((x) => x[2] === funcName) || bounds.find((x) => _bareFunc(x[2]) === _bareFunc(funcName));
  if (!b) return [];
  const lines = (index.fileLines && index.fileLines.get(file)) || [];
  const attrs = [];
  for (let i = b[0] - 2; i >= 0 && i >= b[0] - 5; i--) {
    const l = String(lines[i] || '');
    if (!_ATTR_RE.test(l)) break;
    attrs.unshift(l.trim());
  }
  return attrs;
}

// Caller paths above `func` (defined in `file`), each a list of hops going UP,
// to `depth`. The file travels with each lookup as the callers API's file hint,
// so a same-named function elsewhere (a GUI renderer named like a server
// function) is not read as a caller (#343). `top` marks a path whose last
// function has no callers the index can find; a call from file scope (no
// enclosing function) ends a path with a "(top level)" hop rather than
// reading as "no callers".
function _callerPaths(index, func, file, depth, { maxPaths = 8, fanout = 5 } = {}) {
  const paths = [];
  const walk = (name, fromFile, hops, seen) => {
    if (paths.length >= maxPaths) return;
    if (hops.length >= depth) { paths.push({ hops, top: false }); return; }
    // A constructor is called by its class's name (`new Foo(`), never by
    // `constructor(`, which would match junk in every file.
    const lookup = _bareFunc(name) === 'constructor' && name.includes('::') ? name.split('::')[0] : name;
    let callers = [];
    try { callers = index.findCallers(lookup, 100, { fileHint: fromFile }) || []; } catch { callers = []; }
    const uniq = new Map();
    const fileScope = [];
    for (const c of callers) {
      if (!c.caller_function) { fileScope.push({ func: '(top level)', file: c.filepath, line: c.line_number }); continue; }
      const b = _bareFunc(c.caller_function);
      if (b === _bareFunc(name) || seen.has(b) || uniq.has(b)) continue;
      uniq.set(b, { func: c.caller_function, file: c.filepath, line: c.line_number });
    }
    if (!uniq.size) {
      if (fileScope.length) { for (const t of fileScope.slice(0, 2)) paths.push({ hops: [...hops, t], top: true }); }
      else {
        const last = hops[hops.length - 1];
        if (last) last.attrs = _funcAttrs(index, last.file, last.func);
        paths.push({ hops, top: true });
      }
      return;
    }
    for (const h of [...uniq.values()].slice(0, fanout)) walk(h.func, h.file, [...hops, h], new Set([...seen, _bareFunc(h.func)]));
  };
  walk(func, file, [], new Set([_bareFunc(func)]));
  return paths;
}

// The catalogued operations whose handler is one of the chain's functions:
// the flag whose `args.x` is read there, the route or GUI action or command
// whose handler the catalog resolved to it. A match by file alone is not
// offered: every tool in a dispatch file would qualify, which says nothing.
function _operationsFor(catalog, user) {
  const hops = [{ func: user.func, file: user.file }];
  for (const p of user.paths || []) for (const h of p.hops) hops.push(h);
  const found = new Map();
  for (const e of catalog) {
    if (!e.funcs.length) continue;
    if (!hops.some((h) => e.funcs.some((f) => _bareFunc(f) === _bareFunc(h.func)))) continue;
    const k = `${e.kind}\u0000${e.label}`;
    if (!found.has(k)) found.set(k, { kind: e.kind, label: e.label, file: e.file, line: e.line, via: 'handler', dispatch: e.dispatch || null });
  }
  return [...found.values()];
}

// The places a package is NAMED outside an import (a grammar table, a build
// script, a notices file): the fallback for a head that no indexed file
// imports. Manifests and lockfiles are skipped, since naming it there is the
// declaration, not a use. Word-bounded; `/` may follow (a path).
function _mentions(index, name, { max = 20 } = {}) {
  const out = { mentions: [], total: 0 };
  if (!index.fileLines) return out;
  const re = new RegExp(`(?<![\\w@/.-])${_whyEsc(name)}(?![\\w-])`);
  for (const [file, lines] of index.fileLines) {
    const base = String(file).split(/[\\/]/).pop();
    if (MANIFEST_BASENAME_RE.test(base) || LOCKFILE_BASENAME_RE.test(base) || UNREAD_LOCKFILE_RE.test(base)) continue;
    for (let i = 0; i < lines.length; i++) {
      const l = String(lines[i] || '');
      if (l.length > 2000 || !re.test(l)) continue;
      out.total++;
      if (out.mentions.length < max) out.mentions.push({ file, line: i + 1, text: l.trim().slice(0, 160), bindings: [], users: [], usersTotal: 0, mention: true });
    }
  }
  return out;
}

/**
 * --why-depends <package> as data. See the module comment above; the printer is
 * src/commands/why.js. `callGraph` is false when the index cannot give
 * function boundaries and callers (a bare fileLines object, an unbuilt
 * index), and the heads then carry sites only.
 */
export function whyPackage(index, target, { depth = 3, maxChains = 50, maxUsers = 10 } = {}) {
  const { rows, facts } = classifyImports(index);
  const key = _pkgKey(target);
  const lockfiles = facts.lockfiles.map((lf) => {
    const c = lockfileChains(lf, target, { max: maxChains });
    return { file: lf.file, kind: lf.kind, read: lf.read, total: lf.total, ...c };
  });
  const lastSeg = (d) => (d.includes(':') ? d.split(':').pop() : d);
  const declared = facts.manifests
    .filter((m) => [...m.deps].some((d) => _pkgKey(lastSeg(d)) === key))
    .map((m) => {
      const hit = m.kinds ? [...m.kinds.entries()].find(([n]) => _pkgKey(lastSeg(n)) === key) : null;
      return { file: m.file, kind: hit ? hit[1] : null };
    });
  const headNames = [...new Set(lockfiles.flatMap((l) => l.heads))];
  // The target itself is a head when the code imports it by name (a direct
  // dependency, or an import nothing declares), and when nothing else leads to
  // it: then its own sites, or the places that name it, are all there is.
  if (!headNames.some((h) => _pkgKey(h) === key) && (!headNames.length || rows.some((r) => _pkgKey(_rowPackage(r)) === key))) headNames.unshift(target);
  const callGraph = typeof index._getFuncBoundaries === 'function' && typeof index.findCallers === 'function';
  const catalog = callGraph && typeof index.extractCommandCatalog === 'function' ? _catalogEntries(index) : null;
  const heads = headNames.map((name) => {
    const hk = _pkgKey(name);
    // One site per file:line (an import line naming two bindings is one site).
    const byLoc = new Map();
    for (const r of rows) {
      if (_pkgKey(_rowPackage(r)) !== hk) continue;
      const k = `${r.file}\u0000${r.line}`;
      if (byLoc.has(k)) continue;
      const lines = (index.fileLines && index.fileLines.get(r.file)) || [];
      const text = String(lines[r.line - 1] || '');
      byLoc.set(k, { file: r.file, line: r.line, lang: r.lang, cls: r.cls, text: text.trim(), bindings: importBindings(text, r.lang), users: [], usersTotal: 0 });
    }
    const sites = [...byLoc.values()];
    const named = sites.length ? { mentions: [], total: 0 } : _mentions(index, name);
    // The functions that use a site's binding (or enclose the import or the
    // mention), then each distinct function ONCE per head with the lines it
    // covers, its caller paths and the operations above it.
    const users = new Map();
    if (callGraph) {
      for (const s of [...sites, ...named.mentions]) {
        const lines = (index.fileLines && index.fileLines.get(s.file)) || [];
        let bounds = [];
        try { bounds = index._getFuncBoundaries(s.file) || []; } catch { bounds = []; }
        let found = [];
        for (const [start, end, fname] of bounds) {
          if (s.line >= start && s.line <= end) { found.push({ func: fname, line: start, end, encloses: true }); continue; }
          if (!s.bindings.length) continue;
          const body = lines.slice(start - 1, Math.min(end, lines.length)).join('\n');
          if (s.bindings.some((b) => new RegExp(`(?<![\\w$.])${_whyEsc(b)}(?![\\w$])`).test(body))) found.push({ func: fname, line: start, end, encloses: false });
        }
        // A class whose body uses the binding is listed through its methods,
        // not beside them: drop any entry that strictly contains another.
        found = found.filter((a) => !found.some((b) => b !== a && a.line <= b.line && b.end <= a.end && (a.line < b.line || b.end < a.end)));
        s.usersTotal = found.length;
        s.users = found.slice(0, maxUsers);
        for (const u of s.users) {
          const k = `${s.file}\u0000${u.func}`;
          const e = users.get(k) || { func: u.func, file: s.file, line: u.line, encloses: false, sites: [] };
          e.encloses = e.encloses || u.encloses;
          e.sites.push(s.line);
          users.set(k, e);
        }
      }
      for (const u of users.values()) {
        u.attrs = _funcAttrs(index, u.file, u.func);
        u.paths = _callerPaths(index, u.func, u.file, depth);
        u.operations = catalog ? _operationsFor(catalog, u) : [];
      }
    }
    return { name, sites, mentions: named.mentions, mentionsTotal: named.total, users: [...users.values()] };
  });
  return { target, depth, lockfiles, declared, manifests: facts.manifests.length, heads, callGraph, catalog: !!catalog, caveat: WHY_CAVEAT };
}
