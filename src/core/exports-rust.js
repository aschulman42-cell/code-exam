// exports-rust.js — Rust for the export catalog: crates from Cargo.toml, the module tree from lib.rs, pub items, and re-exports followed inside the crate
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * Rust (exports-catalog-go-rust-csharp, 2026-12-27).
 *
 * Rust states its own exports, in two steps. An item is public when it is
 * written `pub`; it is part of the crate's surface when the path to it is
 * public too. Most crates keep their modules private and publish through
 * `pub use` in lib.rs, so `pub` alone says little: on the codebase this was
 * measured on, private `mod x;` lines outnumber `pub mod x;` twelve to one.
 *
 * So the reader walks the module tree from the crate root (`src/lib.rs`, or
 * the `[lib] path` of Cargo.toml), following `mod x;` to `x.rs` or `x/mod.rs`
 * (and `#[path]`), and inline `mod x { ... }`. A module reached through `pub
 * mod` all the way from the root is a unit, labelled `crate_name::a::b`. Its
 * names are its own `pub` items plus what it re-exports with `pub use`:
 *   - of the crate's own items (`pub use self::imp::Thing`, `crate::x::Y`,
 *     a child module's item, `super::`), resolved to where the item is
 *     declared, through further re-exports;
 *   - of a whole own module (`pub use x::*`), every public name of it;
 *   - of another crate's item (`pub use other::Thing`), listed as a
 *     re-export at the line that makes it, and not followed;
 *   - of another crate's module whole (`pub use other::x::*`), noted on the
 *     unit and not expanded.
 *
 * A library is a crate, named by the `[package] name` of its Cargo.toml; code
 * names it by its library name (`[lib] name`, else the package name with `-`
 * as `_`). Where no Cargo.toml is indexed, a library is a directory that
 * holds `src/lib.rs`, named by that directory, and a `use` is matched to it
 * by the directory's name. The result says so.
 *
 * An import is a `use` path: `use other_crate::a::b::Name`. Unlike Go, it
 * names the item, so the join is by path. A path that ends at a module, or in
 * `*`, is joined at module level. A path written out in full where it is used
 * (`other_crate::Builder::default()`, `#[other_crate::command]`) is read the
 * same way, for the dependencies the importing crate's Cargo.toml declares:
 * one application measured names its framework in a `use` on 5 lines and in
 * full on 743.
 *
 * Read by line pattern over text with comments and string literals removed,
 * on rustfmt's layout (an item starts its line). Not read: items a macro
 * generates, `#[cfg]` conditions other than `#[cfg(test)]` (everything else
 * is taken as present), methods and associated items, trait implementations,
 * and dependencies renamed in Cargo.toml.
 */

const norm = (p) => String(p).replace(/\\/g, '/');
const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const baseOf = (p) => (p.includes('/') ? p.slice(p.lastIndexOf('/') + 1) : p);
const under = (dir, root) => root === '' || dir === root || dir.startsWith(root + '/');
const joinPath = (dir, relPath) => {
  const out = dir ? dir.split('/') : [];
  for (const s of relPath.split('/')) { if (s === '..') out.pop(); else if (s && s !== '.') out.push(s); }
  return out.join('/');
};

export const isRustSource = (fp) => /\.rs$/i.test(fp);
const TEST_DIR = /(^|\/)(tests|benches|examples)\//;
const HIDDEN = '#[doc(hidden)]';

/**
 * The lines of a Rust file with comments removed and the text of string and
 * character literals emptied, so that braces and keywords can be counted.
 * Handles nested block comments, strings that run over lines, raw strings,
 * and tells a character literal from a lifetime.
 */
export function rustClean(lines) {
  const out = new Array(lines.length);
  let block = 0, inStr = false, raw = -1;
  for (let n = 0; n < lines.length; n++) {
    const s = lines[n]; let o = '';
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (block) {
        if (c === '/' && s[i + 1] === '*') { block++; i++; } else if (c === '*' && s[i + 1] === '/') { block--; i++; }
        continue;
      }
      if (inStr) { if (c === '\\') i++; else if (c === '"') { inStr = false; o += '"'; } continue; }
      if (raw >= 0) {
        if (c === '"' && s.slice(i + 1, i + 1 + raw) === '#'.repeat(raw)) { i += raw; raw = -1; o += '"'; }
        continue;
      }
      if (c === '/' && s[i + 1] === '/') break;
      if (c === '/' && s[i + 1] === '*') { block = 1; i++; continue; }
      if (c === '"') { inStr = true; o += '"'; continue; }
      if (c === 'r' && (s[i + 1] === '"' || s[i + 1] === '#') && !/\w/.test(s[i - 1] === 'b' ? (s[i - 2] || ' ') : (s[i - 1] || ' '))) {
        let k = i + 1, h = 0; while (s[k] === '#') { h++; k++; }
        if (s[k] === '"') { raw = h; i = k; o += '"'; continue; }
      }
      if (c === "'") {
        const m = /^'(?:\\u\{[^}]*\}|\\x[0-9a-fA-F]{2}|\\.|[^'\\])'/.exec(s.slice(i));
        if (m) { o += "''"; i += m[0].length - 1; continue; }
      }
      o += c;
    }
    out[n] = o;
  }
  return out;
}

/**
 * A `use` tree as flat paths: `a::{b, c::{d as e, self}, f::*}` ->
 *   [{ segs: ['a','b'] }, { segs: ['a','c','d'], alias: 'e' }, { segs: ['a','c'], self: true }, { segs: ['a','f'], star: true }]
 */
export function flattenUse(text) {
  const out = [];
  const walk = (prefix, str) => {
    const s = str.trim(); if (!s) return;
    // Split at top-level commas.
    const parts = []; let depth = 0, start = 0;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '{') depth++; else if (s[i] === '}') depth--;
      else if (s[i] === ',' && depth === 0) { parts.push(s.slice(start, i)); start = i + 1; }
    }
    parts.push(s.slice(start));
    for (let part of parts) {
      part = part.trim(); if (!part) continue;
      const brace = part.indexOf('{');
      if (brace >= 0) {
        const head = part.slice(0, brace).replace(/::\s*$/, '').trim();
        const inner = part.slice(brace + 1, part.lastIndexOf('}'));
        walk(head ? [...prefix, ...head.split('::').map((x) => x.trim()).filter(Boolean)] : prefix, inner);
        continue;
      }
      const m = /^(.*?)(?:\s+as\s+(\w+))?$/.exec(part);
      const segs = [...prefix, ...m[1].split('::').map((x) => x.trim()).filter(Boolean)];
      if (!segs.length || segs.some((x) => !/^(\*|[A-Za-z_]\w*|r#\w+)$/.test(x))) continue;
      const last = segs[segs.length - 1];
      if (last === '*') out.push({ segs: segs.slice(0, -1), star: true });
      else if (last === 'self' && segs.length > 1) out.push({ segs: segs.slice(0, -1), self: true, alias: m[2] || null });
      else out.push({ segs, alias: m[2] || null });
    }
  };
  walk([], text.replace(/^\s*::/, ''));
  return out.filter((p) => p.segs.length);
}

const ITEM = /^(fn|struct|enum|trait|type|const|static|union|mod|macro)\s+(?:mut\s+)?(r#)?([A-Za-z_]\w*)/;

/** The visibility, kind and name an item line starts with, or null. `t` is a cleaned, trimmed line. */
function parseItem(t) {
  let vis = '', rest = t;
  let m = /^pub\s*(\([^)]*\))?\s+/.exec(rest);
  if (m) { vis = m[1] ? `pub${m[1].replace(/\s+/g, ' ')}` : 'pub'; rest = rest.slice(m[0].length); }
  for (;;) {
    const q = /^(?:async|unsafe|default|auto|extern(?:\s+"")?)\s+/.exec(rest) || /^const\s+(?=(?:fn|unsafe|async|extern)\b)/.exec(rest);
    if (!q) break; rest = rest.slice(q[0].length);
  }
  if ((m = /^macro_rules!\s*([A-Za-z_]\w*)/.exec(rest))) return { vis, kind: 'macro_rules', name: m[1], rest };
  if ((m = /^use\s+(.*)$/.exec(rest))) return { vis, kind: 'use', name: null, rest: m[1] };
  if ((m = /^extern\s+crate\s+([A-Za-z_]\w*)/.exec(t.replace(/^pub\s*(\([^)]*\))?\s+/, '')))) return { vis, kind: 'extern crate', name: m[1], rest };
  m = ITEM.exec(rest);
  if (!m || m[3] === '_') return null;
  return { vis, kind: m[1], name: m[3], rest: rest.slice(m[0].length) };
}

const newNode = (name, parent, o = {}) => ({
  name, parent, vis: '', hidden: false, test: false, file: null, line: 0, childDir: '',
  items: new Map(), uses: [], children: new Map(), exp: new Map(), extGlobs: [], modAlias: new Map(), ...o,
});

/**
 * Read one file into `node`: its items, its `mod` declarations (inline ones
 * in place, `mod x;` ones returned to be loaded), and its `use` statements.
 * Returns { pending: [{ node, attrPath, fromInline, dir }], uses: [{ line, paths, test }] }.
 */
function parseRustFile(node, file, lines) {
  const clean = rustClean(lines);
  const stack = [{ node, bodyDepth: 0 }];
  const pending = []; const allUses = [];
  let depth = 0; let attrs = [];
  for (let i = 0; i < clean.length; i++) {
    const t = clean[i].trim();
    const top = stack[stack.length - 1]; const cur = top.node;
    const atModule = depth === top.bodyDepth;
    let opened = null;
    if (t) {
      if (atModule && /^#!?\[/.test(t)) {
        const rawLine = lines[i].trim();
        if (/^#!\[/.test(t)) {
          if (/^#!\[doc\(hidden\)\]/.test(t)) cur.hidden = true;
          if (/^#!\[cfg\(test\)\]/.test(t)) cur.test = true;
        } else attrs.push(rawLine);
      } else {
        const it = (atModule || /^(?:pub\s*(?:\([^)]*\))?\s+)?use\s/.test(t)) ? parseItem(t) : null;
        if (it && (it.kind === 'use' || it.kind === 'extern crate')) {
          let text = it.rest; let k = i;
          if (it.kind === 'use') { while (!text.includes(';') && k + 1 < clean.length && k - i < 400) { k++; text += ' ' + clean[k].trim(); } }
          const paths = it.kind === 'use' ? flattenUse(text.split(';')[0]) : [{ segs: [it.name], self: true }];
          const inTest = stack.some((s) => s.node.test) || attrs.some((a) => /^#\[cfg\(test\)\]/.test(a));
          if (paths.length) {
            allUses.push({ line: i + 1, paths, test: inTest });
            if (atModule && it.kind === 'use') cur.uses.push({ vis: it.vis, line: i + 1, file, paths, hidden: attrs.some((a) => a.startsWith(HIDDEN)), cfgTest: inTest });
          }
        } else if (it && atModule) {
          const hidden = attrs.some((a) => a.startsWith(HIDDEN));
          const cfgTest = attrs.some((a) => /^#\[cfg\((?:all\()?test\b/.test(a));
          if (it.kind === 'mod') {
            const child = newNode(it.name, cur, { vis: it.vis, hidden, test: cfgTest || cur.test, file, line: i + 1 });
            const inline = /^\s*\{/.test(it.rest);
            const pathAttr = attrs.map((a) => /^#\[path\s*=\s*"([^"]+)"\s*\]/.exec(a)).find(Boolean);
            if (!cur.children.has(it.name)) cur.children.set(it.name, child);
            if (inline) { child.childDir = joinPath(cur.childDir, it.name); opened = child; }
            else if (/^\s*;/.test(it.rest)) pending.push({ node: child, attrPath: pathAttr ? pathAttr[1] : null, inInline: stack.length > 1, fileDir: dirOf(file), parentDir: cur.childDir });
          } else if (it.kind === 'macro_rules') {
            // Exported to the crate root by #[macro_export], wherever it is written.
            if (attrs.some((a) => /^#\[macro_export\b/.test(a))) { let r = cur; while (r.parent) r = r.parent; (r.macros ||= []).push({ name: it.name, file, line: i + 1, hidden, test: stack.some((s) => s.node.test) }); }
          } else if (!cfgTest && !cur.items.has(it.name)) {
            cur.items.set(it.name, { kind: it.kind, file, line: i + 1, vis: it.vis, hidden });
            // A derive macro is exported under the name its attribute gives, not the function's.
            const derive = it.kind === 'fn' ? attrs.map((a) => /^#\[proc_macro_derive\(\s*([A-Za-z_]\w*)/.exec(a)).find(Boolean) : null;
            if (derive && !cur.items.has(derive[1])) cur.items.set(derive[1], { kind: 'derive', file, line: i + 1, vis: 'pub', hidden });
          }
        } else if (atModule && /^(?:[A-Za-z_]\w*::)*[A-Za-z_]\w*!\s*\{\s*$/.test(t)) {
          // `some_macro! {` at module level: items written directly in its body are taken as this module's,
          // which is what such macros (bitflags!, a crate's own definition macros) nearly always make of them.
          opened = cur;
        }
        if (atModule) attrs = [];
      }
    }
    for (const c of clean[i]) { if (c === '{') depth++; else if (c === '}') depth--; }
    if (opened && depth > top.bodyDepth) stack.push({ node: opened, bodyDepth: top.bodyDepth + 1 });
    while (stack.length > 1 && depth < stack[stack.length - 1].bodyDepth) stack.pop();
  }
  return { pending, uses: allUses };
}

/** Name and library target of a Cargo.toml, or null when it declares no package (a workspace root). */
export function readCargoToml(lines) {
  let section = ''; const out = { package: null, libName: null, libPath: null, hasLib: false, deps: new Set() };
  const dep = (name) => out.deps.add(String(name).replace(/^"|"$/g, '').replace(/-/g, '_'));
  for (const raw of lines) {
    const s = raw.replace(/#.*$/, '').trim(); if (!s) continue;
    const h = /^\[+\s*([^\]]+?)\s*\]+$/.exec(s);
    if (h) {
      section = h[1]; if (section === 'lib') out.hasLib = true;
      // [dependencies.foo], [target.'cfg(unix)'.dev-dependencies.foo]: the dependency is named in the header.
      const t = /(?:^|\.)(?:dev-|build-)?dependencies\.([\w-]+|"[^"]+")$/.exec(section); if (t) dep(t[1]);
      continue;
    }
    // What the crate may name in a `use`: the key of each dependency line, which is the name code writes.
    if (/(?:^|\.)(?:dev-|build-)?dependencies$/.test(section)) { const d = /^([\w-]+|"[^"]+")\s*(?:\.[\w-]+\s*)*=/.exec(s); if (d) dep(d[1]); }
    const kv = /^([\w-]+)\s*=\s*"([^"]*)"/.exec(s); if (!kv) continue;
    if (section === 'package' && kv[1] === 'name') out.package = kv[2];
    if (section === 'lib' && kv[1] === 'name') out.libName = kv[2];
    if (section === 'lib' && kv[1] === 'path') out.libPath = kv[2];
  }
  return out.package ? out : null;
}

/** Build a crate's module tree from its root file. Returns { root, fileUses: Map<file, uses[]> }. */
function buildTree(rootFile, files, fileUses, testFiles) {
  const root = newNode('', null, { vis: 'pub', file: rootFile, line: 1, childDir: dirOf(rootFile) });
  const queue = [{ node: root, file: rootFile }]; const seen = new Set();
  while (queue.length) {
    const { node, file } = queue.shift();
    if (seen.has(file)) continue; seen.add(file);
    const lines = files.get(file); if (!lines) continue;
    const { pending, uses } = parseRustFile(node, file, lines);
    fileUses.set(file, uses);
    if (node.test) testFiles.add(file);
    for (const p of pending) {
      let target = null;
      if (p.attrPath) target = joinPath(p.inInline ? p.parentDir : p.fileDir, p.attrPath);
      else for (const c of [`${p.parentDir}/${p.node.name}.rs`, `${p.parentDir}/${p.node.name}/mod.rs`]) if (files.has(c)) { target = c; break; }
      if (!target || !files.has(target)) { p.node.missing = true; continue; }
      p.node.file = target; p.node.line = 1;
      const b = baseOf(target);
      p.node.childDir = (b === 'mod.rs' || b === 'lib.rs' || b === 'main.rs') ? dirOf(target) : `${dirOf(target)}/${b.replace(/\.rs$/, '')}`;
      queue.push({ node: p.node, file: target });
    }
  }
  return root;
}

/** Fill each module's `exp` (its public names): own pub items, then `pub use` followed to a fixed point. */
function computeExports(root, ident) {
  const nodes = []; (function all(n) { nodes.push(n); for (const c of n.children.values()) all(c); })(root);
  for (const n of nodes) for (const [name, it] of n.items) if (it.vis === 'pub') n.exp.set(name, { kind: it.kind, file: it.file, line: it.line, restricted: it.hidden ? HIDDEN : null });
  for (const m of root.macros || []) if (!m.test && !root.exp.has(m.name)) root.exp.set(m.name, { kind: 'macro', file: m.file, line: m.line, restricted: m.hidden ? HIDDEN : null });

  const target = (M, segs) => {
    let cur = null, i = 0; const s = segs[0];
    if (s === 'crate') { cur = root; i = 1; }
    else if (s === 'self') { cur = M; i = 1; }
    else if (s === 'super') { cur = M.parent; i = 1; while (cur && segs[i] === 'super') { cur = cur.parent; i++; } }
    else if (M.children.has(s)) { cur = M; }
    else if (s === ident) { cur = root; i = 1; }
    else if (M.items.has(s) || M.exp.has(s)) return { mod: M, name: s, rest: segs.length - 1 };
    else return { ext: true };
    if (!cur) return { ext: true };
    while (i < segs.length && cur.children.has(segs[i])) { cur = cur.children.get(segs[i]); i++; }
    if (i >= segs.length) return { mod: cur };
    return { mod: cur, name: segs[i], rest: segs.length - i - 1 };
  };
  const pubUses = [];
  for (const n of nodes) for (const u of n.uses) if (u.vis === 'pub' && !u.cfgTest) for (const p of u.paths) pubUses.push({ n, u, p });
  for (let round = 0; round < 8; round++) {
    let changed = false; const last = round === 7;
    for (const { n, u, p } of pubUses) {
      const t = target(n, p.segs);
      const bind = p.star ? null : (p.alias || p.segs[p.segs.length - 1]);
      const mark = u.hidden ? HIDDEN : null;
      if (t.ext) {
        if (p.star) { const g = `${p.segs.join('::')}::*`; if (!n.extGlobs.includes(g)) { n.extGlobs.push(g); changed = true; } }
        else if (bind !== '_' && !n.exp.has(bind)) { n.exp.set(bind, { kind: 're-export', file: u.file, line: u.line, restricted: mark, via: p.segs.join('::') }); changed = true; }
        continue;
      }
      if (!t.name) {
        if (p.star) {
          for (const [name, rec] of t.mod.exp) if (!n.exp.has(name)) { n.exp.set(name, { ...rec, restricted: rec.restricted || mark }); changed = true; }
          for (const g of t.mod.extGlobs) if (!n.extGlobs.includes(g)) { n.extGlobs.push(g); changed = true; }
        } else if (bind !== '_' && t.mod !== n && !n.modAlias.has(bind) && !(n.children.has(bind) && n.children.get(bind) === t.mod && t.mod.vis === 'pub')) { n.modAlias.set(bind, t.mod); changed = true; }
        continue;
      }
      if (bind === '_' || n.exp.has(bind)) continue;
      const item = t.mod.exp.get(t.name) || t.mod.items.get(t.name);
      if (item) {
        // A path that goes on past the item (an enum's variant, an associated item) is listed at the item.
        n.exp.set(bind, { kind: t.rest ? 're-export' : item.kind, file: item.file, line: item.line, restricted: item.restricted || (item.hidden ? HIDDEN : null) || mark }); changed = true;
      } else if (last || round >= 2) {
        // Said to be exported, and not found where it is said to come from: a macro made it, or a glob brought it in.
        n.exp.set(bind, { kind: 're-export', file: u.file, line: u.line, restricted: mark }); changed = true;
      }
    }
    if (!changed) break;
  }
}

/** The units of a crate: every module reachable from the root through `pub mod` or a public module re-export. */
function emitUnits(L, root, ident) {
  const emit = (node, label, restricted, depth) => {
    if (depth > 12 || L.units.has(label) || node.test) return;
    const mark = restricted || (node.hidden ? HIDDEN : null);
    const names = new Map();
    for (const [name, rec] of node.exp) names.set(name, { kind: rec.kind, file: rec.file, line: rec.line, ...(rec.restricted ? { restricted: rec.restricted } : {}), ...(rec.via ? { via: rec.via } : {}) });
    // What exists here and is not exported, so that a use of it can be told from a name that is not there.
    for (const [name, it] of node.items) if (!names.has(name) && it.vis.startsWith('pub(')) names.set(name, { kind: it.kind, file: it.file, line: it.line, private: it.vis });
    for (const [name, c] of node.children) if (!names.has(name) && c.vis !== 'pub' && !c.test && !node.modAlias.has(name)) names.set(name, { kind: 'mod', file: c.file, line: c.line, private: c.vis ? `${c.vis} module` : 'private module' });
    // A public module is a path a `use` can name even when nothing in it is exported, so it is a unit either way.
    L.units.set(label, { label, dir: node.childDir, alias: null, main: false, restricted: mark, names, ...(node.extGlobs.length ? { globs: [...node.extGlobs] } : {}) });
    for (const [name, c] of node.children) if (c.vis === 'pub') emit(c, `${label}::${name}`, mark, depth + 1);
    for (const [name, c] of node.modAlias) emit(c, `${label}::${name}`, mark, depth + 1);
  };
  emit(root, ident, null, 0);
}

const cache = new WeakMap();

/**
 * An index's Rust, as libraries. Returns
 *   { files, manifests, libraries: Map<name, lib>, fileLibrary: Map<file, name>, fallback, fileUses, testFiles }
 * lib  = { name (the package name), lang: 'rust', manifest: bool, dir, ident (the name code uses), units }
 * unit = { label ('ident::a::b'), dir, alias: null, main, restricted, names, globs? }
 */
export function extractRustExports(index) {
  const hit = cache.get(index); if (hit) return hit;
  const files = new Map(); const tomls = [];
  for (const [p0, lines] of index.fileLines || []) {
    const p = norm(p0);
    if (isRustSource(p)) files.set(p, lines);
    else if (/(^|\/)Cargo\.toml$/.test(p)) { const t = readCargoToml(lines); if (t) tomls.push({ dir: dirOf(p), ...t }); }
  }
  const crates = [];
  for (const t of tomls) {
    const lib = joinPath(t.dir, t.libPath || 'src/lib.rs'); const main = joinPath(t.dir, 'src/main.rs');
    crates.push({ name: t.package, manifest: true, dir: t.dir, deps: t.deps, ident: (t.libName || t.package).replace(/-/g, '_'), rootFile: files.has(lib) ? lib : files.has(main) ? main : null, isLib: files.has(lib) });
  }
  const covered = (dir) => crates.some((c) => c.manifest && under(dir, c.dir));
  // No Cargo.toml above it: a directory that holds src/lib.rs (or only src/main.rs) is taken as a crate.
  const looseDirs = new Map();
  for (const p of files.keys()) {
    const m = /^(.*?)\/?src\/(lib|main)\.rs$/.exec(p); if (!m) continue;
    const dir = m[1]; if (covered(dir)) continue;
    const e = looseDirs.get(dir) || { lib: null, main: null }; e[m[2]] = p; looseDirs.set(dir, e);
  }
  if (looseDirs.size) {
    const dirs = [...looseDirs.keys()];
    const first = dirs[0].split('/'); let n = first.length;
    for (const d of dirs) { const s = d.split('/'); let k = 0; while (k < n && k < s.length && s[k] === first[k]) k++; n = k; }
    if (dirs.length === 1 || n === first.length) n = Math.max(0, n - 1);
    const root = first.slice(0, n).join('/');
    for (const [dir, e] of looseDirs) {
      const rel = root && dir.startsWith(root + '/') ? dir.slice(root.length + 1) : dir;
      crates.push({ name: rel || baseOf(dir) || '.', manifest: false, dir, ident: (baseOf(dir) || 'crate').replace(/[^A-Za-z0-9_]/g, '_'), rootFile: e.lib || e.main, isLib: !!e.lib });
    }
  }
  crates.sort((a, b) => b.dir.length - a.dir.length);       // deepest first: a nested crate owns its own files

  const libraries = new Map(); const fileLibrary = new Map(); const fileUses = new Map(); const testFiles = new Set();
  const fileCrate = new Map();
  for (const p of files.keys()) { const c = crates.find((k) => under(dirOf(p), k.dir)); if (c) { fileLibrary.set(p, c.name); fileCrate.set(p, c); } }
  for (const c of crates) {
    if (!c.rootFile || libraries.has(c.name)) continue;
    const L = { name: c.name, lang: 'rust', manifest: c.manifest, dir: c.dir, ident: c.ident, units: new Map() };
    if (c.isLib) {
      const root = buildTree(c.rootFile, files, fileUses, testFiles);
      computeExports(root, c.ident);
      emitUnits(L, root, c.ident);
    } else {
      L.units.set(c.ident, { label: c.ident, dir: dirOf(c.rootFile), alias: null, main: true, restricted: null, names: new Map() });
    }
    libraries.set(c.name, L);
  }
  const out = {
    lang: 'rust', files: files.size, manifests: tomls.length, libraries, fileLibrary, fileCrate, fileUses, testFiles, rsFiles: files,
    fallback: [...libraries.values()].filter((L) => !L.manifest).length,
  };
  cache.set(index, out);
  return out;
}

const OWN = new Set(['crate', 'self', 'super']);
const BUILT_IN = new Set(['std', 'core', 'alloc', 'proc_macro', 'test']);

/**
 * One row per path a `use` statement names outside its own crate:
 *   { file, line, module ('a::b::Name'), alias, star, whole (a `{self}` or `extern crate`), from, test }
 * Nothing here depends on what the path resolves to.
 */
export function rustImportRows(index) {
  const x = extractRustExports(index);
  const rows = [];
  for (const [fp, lines] of x.rsFiles) {
    // Files the module walk read already carry their uses; a file outside any module tree (a test, an example, a binary's module) is read here.
    let uses = x.fileUses.get(fp);
    if (!uses) uses = parseRustFile(newNode('', null), fp, lines).uses;
    const from = x.fileLibrary.get(fp) || null;
    const test = TEST_DIR.test(fp) || x.testFiles.has(fp);
    const crate = x.fileCrate.get(fp);
    // With its Cargo.toml in the index, a crate can name only itself and what the manifest lists as a dependency;
    // any other first segment is a module of its own or one of Rust's built-in crates.
    const may = crate && crate.manifest ? (head) => head === crate.ident || crate.deps.has(head) : () => true;
    for (const u of uses) for (const p of u.paths) {
      const head = p.segs[0];
      if (OWN.has(head) || /^[A-Z]/.test(head) || !may(head)) continue;       // its own crate, a local enum's variants, or not a dependency
      rows.push({ file: fp, line: u.line, module: p.segs.join('::'), alias: p.alias || null, star: !!p.star, whole: !!p.self, from, test: test || !!u.test });
    }
    // A path written out in full where it is used (`tauri::Builder::default()`, `#[tauri::command]`) names a
    // crate as surely as a `use` does, and some code uses a library mostly this way. Read only where the
    // crate's Cargo.toml says what its dependencies are: without that, `a::b` could be anything.
    if (crate && crate.manifest && crate.deps.size) {
      const clean = rustClean(lines);
      const re = /(^|[^\w:])([a-z_]\w*)((?:::[A-Za-z_]\w*)+)/g;
      for (let i = 0; i < clean.length; i++) {
        const s = clean[i];
        if (!s.includes('::') || /^\s*(?:pub\s*(?:\([^)]*\))?\s+)?use\s/.test(s)) continue;
        let m; re.lastIndex = 0; let seen = null;
        while ((m = re.exec(s))) {
          const head = m[2];
          if (!crate.deps.has(head) && head !== crate.ident) continue;
          const module = head + m[3];
          if (seen && seen.has(module)) continue; (seen ||= new Set()).add(module);
          rows.push({ file: fp, line: i + 1, module, alias: null, star: false, whole: false, inline: true, from, test });
        }
      }
    }
  }
  return rows;
}

/** Lookups over a set of Rust libraries (an index's, or a catalog's): the crate each first path segment names. */
export function linkRust(libraries) {
  const byIdent = new Map();
  for (const L of libraries.values()) {
    const first = L.units.keys().next().value; if (!first) continue;
    const ident = first.split('::')[0];
    // A directory called core or std is not Rust's own crate of that name, which is what `use core::...` means.
    if (!L.manifest && BUILT_IN.has(ident)) continue;
    // A crate named by its Cargo.toml is preferred to one guessed from a directory name.
    if (!byIdent.has(ident) || (L.manifest && !byIdent.get(ident).manifest)) byIdent.set(ident, L);
  }
  return { byIdent };
}

/** The library, unit and position a path reaches: the longest run of its segments that is a module. */
function reach(ctx, segs) {
  const L = ctx.byIdent.get(segs[0]); if (!L) return null;
  for (let k = segs.length; k >= 1; k--) { const U = L.units.get(segs.slice(0, k).join('::')); if (U) return { L, U, k }; }
  return null;
}

/**
 * A name looked up in a unit, and then through what the unit re-exports from
 * other crates, when those crates are among the libraries: a named re-export
 * (`pub use other::Thing`) to where Thing is declared, and a whole-module one
 * (`pub use other::x::*`) to the module's names.
 */
function findName(ctx, U, name, depth = 0) {
  const rec = U.names.get(name);
  if (rec && !(rec.via && depth < 4)) return rec;
  if (rec) {
    const t = reach(ctx, rec.via.split('::'));
    if (t && t.k < rec.via.split('::').length) { const far = findName(ctx, t.U, rec.via.split('::')[t.k], depth + 1); if (far && !far.private) return { ...far, restricted: rec.restricted || far.restricted || t.U.restricted || null, through: rec.via }; }
    return rec;
  }
  if (depth < 4) for (const g of U.globs || []) {
    const gs = g.replace(/::\*$/, '').split('::'); const t = reach(ctx, gs);
    if (!t || t.k !== gs.length) continue;
    const far = findName(ctx, t.U, name, depth + 1);
    if (far && !far.private) return { ...far, restricted: far.restricted || t.U.restricted || null, through: g };
  }
  return null;
}

/** What one `use` path lands on: one verdict, or none when no library here is the crate it names. */
export function resolveRustImport(ctx, row) {
  const segs = row.module.split('::');
  const hit = reach(ctx, segs); if (!hit) return [];
  const { L, U, k } = hit;
  const base = { library: L.name, unit: U.label, manifest: L.manifest, guessed: !L.manifest };
  // A crate known only by its directory's name may not be the crate the path means (`image` is more often the
  // published crate than a local folder). Such a match is reported only when the name is found in it.
  if (!L.manifest && (k === segs.length || U.main || !findName(ctx, U, segs[k]))) return [];
  if (U.main) return [{ ...base, name: null, verdict: 'notfound', sites: 1, why: 'the crate is a program: it has no library to import from' }];
  if (k === segs.length) {
    return [{ ...base, name: null, star: row.star, verdict: U.restricted ? 'restricted' : 'bound', marker: U.restricted, sites: 1,
      why: row.star ? 'glob import: every public name of the module is brought in' : k === 1 ? 'the crate is named, and no item of it' : 'a module is imported; its items are used through it' }];
  }
  const name = segs[k];
  const rec = findName(ctx, U, name);
  if (!rec) {
    const why = U.globs && U.globs.length
      ? `not declared here; the module also re-exports ${U.globs.slice(0, 2).join(', ')}${U.globs.length > 2 ? ', ...' : ''}, which is not among these libraries or does not hold it`
      : 'no public name of that spelling in the module as indexed';
    return [{ ...base, name, verdict: 'notfound', sites: 1, why }];
  }
  const def = `${rec.file}:${rec.line}`;
  if (rec.private) return [{ ...base, name, verdict: 'private', kind: rec.kind, def, sites: 1, why: rec.private }];
  const marker = rec.restricted || U.restricted || null;
  return [{ ...base, name, verdict: marker ? 'restricted' : 'resolved', marker, kind: rec.kind, def, sites: 1 }];
}
