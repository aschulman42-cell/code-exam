// exports-go.js — Go for the export catalog: modules from go.mod, packages by directory, capitalised names, internal/ packages
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * Go (exports-catalog-go-rust-csharp, 2026-12-27).
 *
 * Go states its own exports: a top-level name that starts with a capital
 * letter is exported from its package, and a package under a directory named
 * `internal` may be imported only from the tree around that directory. A
 * library is a module, named by its `go.mod`; a package is a directory of it,
 * and its import path is the module path plus the directory.
 *
 * An import names a package, never a name. The names come from the file's own
 * text: after `import "x/y/pkg"`, the uses are `pkg.Name`. So the reader looks
 * for `<local name>.<Capitalised>` in the importing file, where the local name
 * is the import's alias or the name the package declares.
 *
 * Where no go.mod is indexed (an index built before go.mod was a default
 * file), a library is one package directory and an import is matched to it by
 * the last two segments of its path. The result says so.
 *
 * Read by line pattern, on gofmt's layout: a top-level declaration starts in
 * the first column, and a member of a `const (`, `var (` or `type (` group is
 * indented once. Not read: methods (they are reached through a value, not
 * through the package name), build constraints, generated files that are not
 * in the index, and `_test.go` files as a source of exports.
 */

const norm = (p) => String(p).replace(/\\/g, '/');
const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const under = (dir, root) => root === '' || dir === root || dir.startsWith(root + '/');

export const isGoSource = (fp) => /\.go$/i.test(fp);
const isGoTest = (fp) => /_test\.go$/i.test(fp);
const INTERNAL = /(^|\/)internal(\/|$)/;

/** A line with its `//` comment and the text of its string literals removed. */
function bare(line) {
  return line.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/`[^`]*`/g, '""').replace(/'(?:[^'\\]|\\.)*'/g, "''").replace(/\/\/.*$/, '');
}

/** The package clause and the top-level names of one Go file. */
export function goDeclarations(lines) {
  let pkg = null, inBlockComment = false, group = null, methods = 0;
  const names = [];
  const add = (name, kind, line) => { if (name && name !== '_') names.push({ name, kind, line, exported: /^[A-Z]/.test(name) }); };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (inBlockComment) { if (raw.includes('*/')) inBlockComment = false; continue; }
    if (/^\s*\/\*/.test(raw) && !raw.includes('*/')) { inBlockComment = true; continue; }
    if (group) {
      if (/^\)/.test(raw)) { group = null; continue; }
      const m = /^(?:\t| {2,4})([A-Za-z_]\w*)((?:\s*,\s*[A-Za-z_]\w*)*)/.exec(raw);
      if (m && !/^(?:\t| {2,4})(?:\/\/|\})/.test(raw)) {
        add(m[1], group, i + 1);
        for (const extra of m[2].split(',').map((s) => s.trim()).filter(Boolean)) add(extra, group, i + 1);
      }
      continue;
    }
    let m;
    if (!pkg && (m = /^package\s+([A-Za-z_]\w*)/.exec(raw))) { pkg = m[1]; continue; }
    if ((m = /^(const|var|type)\s*\(\s*(?:\/\/.*)?$/.exec(raw))) { group = m[1]; continue; }
    if ((m = /^func\s+([A-Za-z_]\w*)\s*[[(]/.exec(raw))) { add(m[1], 'func', i + 1); continue; }
    if (/^func\s*\(/.test(raw)) { methods++; continue; }
    if ((m = /^type\s+([A-Za-z_]\w*)/.exec(raw))) { add(m[1], 'type', i + 1); continue; }
    if ((m = /^(var|const)\s+([A-Za-z_]\w*)((?:\s*,\s*[A-Za-z_]\w*)*)/.exec(raw))) {
      add(m[2], m[1], i + 1);
      for (const extra of m[3].split(',').map((s) => s.trim()).filter(Boolean)) add(extra, m[1], i + 1);
    }
  }
  return { pkg, names, methods };
}

/** The names a package may go by in a file that imports it with no alias, most likely first. */
export function goLocalNames(importPath) {
  const segs = importPath.split('/').filter(Boolean);
  let last = segs[segs.length - 1] || '';
  if (/^v\d+$/.test(last) && segs.length > 1) last = segs[segs.length - 2];
  const out = [];
  const push = (s) => { if (s && /^[A-Za-z_]\w*$/.test(s) && !out.includes(s)) out.push(s); };
  const noVer = last.replace(/\.v\d+$/, '');
  push(noVer); push(noVer.replace(/-/g, '_')); push(noVer.replace(/-/g, ''));
  push(noVer.replace(/^go[-_.]/, '').replace(/[-_.]go$/, '').replace(/-/g, '_'));
  push(noVer.replace(/^go[-_.]/, '').replace(/[-_.]go$/, '').replace(/-/g, ''));
  return out;
}

/**
 * Which of the wanted names a function redeclares: as a parameter or result
 * (`cmd *Command`, `a, cmd T`), with `:=` (also in `for ... := range`), or
 * with `var`. `start` is the function's first line; it ends at the next line
 * that closes a brace in the first column, or on its own line when it is
 * written on one.
 */
function goShadowed(lines, start, want) {
  let end = start;
  if (!/\}\s*$/.test(bare(lines[start])) || !lines[start].includes('{')) {
    end = lines.length - 1;
    for (let k = start + 1; k < lines.length; k++) if (/^\}/.test(lines[k])) { end = k; break; }
  }
  let header = '';
  for (let k = start; k <= end; k++) { header += ' ' + bare(lines[k]); if (lines[k].includes('{')) break; }
  let body = '';
  for (let k = start; k <= end; k++) body += '\n' + bare(lines[k]);
  const out = new Set();
  for (const id of want.keys()) {
    const param = new RegExp(`[(,]\\s*${id}\\s*(?:,\\s*[A-Za-z_]\\w*\\s*)*[\\s*\\[.]`);
    const local = new RegExp(`(?:^|[^\\w.])(?:[A-Za-z_]\\w*\\s*,\\s*)*${id}\\s*(?:,\\s*[A-Za-z_]\\w*\\s*)*:=|\\bvar\\s+${id}\\b`, 'm');
    if (param.test(header) || local.test(body)) out.add(id);
  }
  return out.size ? out : null;
}

const cache = new WeakMap();

/**
 * An index's Go, as libraries. Returns
 *   { files, manifests, libraries: Map<name, lib>, fileLibrary: Map<file, name>, fallback: n }
 * lib  = { name, lang: 'go', manifest: bool, dir, units: Map<label, unit> }
 * unit = { label, dir, alias (the package's declared name), main, restricted, names: Map<name, { kind, file, line }> }
 * `fallback` counts the libraries named by directory because no go.mod covers them.
 */
export function extractGoExports(index) {
  const hit = cache.get(index); if (hit) return hit;
  const all = [...(index.fileLines || new Map()).entries()].map(([p, l]) => [norm(p), l]);
  const goFiles = all.filter(([p]) => isGoSource(p));
  const mods = [];
  for (const [p, lines] of all) {
    if (!/(^|\/)go\.mod$/.test(p)) continue;
    const m = lines.map((x) => /^\s*module\s+"?([^\s"]+)"?/.exec(x)).find(Boolean);
    if (m) mods.push({ dir: dirOf(p), path: m[1] });
  }
  mods.sort((a, b) => b.dir.length - a.dir.length);          // deepest first: a nested module owns its own files
  const moduleOf = (dir) => mods.find((m) => under(dir, m.dir)) || null;

  // The directory all Go without a module shares is not part of a fallback library's name.
  const loose = [...new Set(goFiles.filter(([p]) => !moduleOf(dirOf(p))).map(([p]) => dirOf(p)))];
  let root = '';
  if (loose.length) {
    const first = loose[0].split('/'); let n = first.length;
    for (const d of loose) { const s = d.split('/'); let k = 0; while (k < n && k < s.length && s[k] === first[k]) k++; n = k; }
    if (loose.length === 1) n = Math.max(0, first.length - 1);
    root = first.slice(0, n).join('/');
  }
  const rel = (dir) => (root && dir.startsWith(root + '/') ? dir.slice(root.length + 1) : dir === root ? '' : dir);

  const libraries = new Map(); const fileLibrary = new Map();
  const libFor = (name, manifest, dir) => {
    let L = libraries.get(name);
    if (!L) { L = { name, lang: 'go', manifest, dir, units: new Map() }; libraries.set(name, L); }
    return L;
  };
  for (const m of mods) libFor(m.path, true, m.dir);
  for (const [p, lines] of goFiles) {
    const dir = dirOf(p); const mod = moduleOf(dir);
    let L, label;
    if (mod) {
      L = libFor(mod.path, true, mod.dir);
      const sub = dir === mod.dir ? '' : dir.slice(mod.dir ? mod.dir.length + 1 : 0);
      label = sub ? `${mod.path}/${sub}` : mod.path;
    } else {
      label = rel(dir) || '.';
      L = libFor(label, false, dir);
    }
    fileLibrary.set(p, L.name);
    if (isGoTest(p)) continue;
    const d = goDeclarations(lines);
    if (d.pkg && /_test$/.test(d.pkg)) continue;
    let U = L.units.get(label);
    if (!U) { U = { label, dir, alias: d.pkg || null, main: d.pkg === 'main', restricted: INTERNAL.test(label) ? 'internal/ directory' : null, names: new Map() }; L.units.set(label, U); }
    if (!U.alias && d.pkg) { U.alias = d.pkg; U.main = d.pkg === 'main'; }
    for (const n of d.names) if (n.exported && !U.names.has(n.name)) U.names.set(n.name, { kind: n.kind, file: p, line: n.line });
  }
  for (const [name, L] of libraries) if (!L.units.size) libraries.delete(name);
  const out = {
    lang: 'go', files: goFiles.length, manifests: mods.length, libraries, fileLibrary,
    fallback: [...libraries.values()].filter((L) => !L.manifest).length,
  };
  cache.set(index, out);
  return out;
}

/**
 * One row per Go import, with the names the file takes from it:
 *   { file, line, module, alias, blank, dot, sel: { <local name>: { <Name>: sites } }, from, test }
 * `sel` holds, for each name the package might go by in this file, the
 * capitalised names selected from it. `from` is the importing file's own
 * library. Nothing here depends on what the import resolves to, so the rows of
 * an index can be kept after the index is let go.
 */
export function goImportRows(index, importReader) {
  const x = extractGoExports(index);
  const rows = [];
  for (const [fpRaw, lines] of index.fileLines || []) {
    const fp = norm(fpRaw); if (!isGoSource(fp)) continue;
    const imports = importReader(lines, fp); if (!imports.length) continue;
    const want = new Map();                     // local name -> the rows that may go by it
    const mine = [];
    for (const r of imports) {
      if (r.module === 'C') continue;           // cgo
      const row = { file: fp, line: r.line, module: r.module, alias: r.alias || null, blank: false, dot: !!r.star, sel: {}, from: x.fileLibrary.get(fp) || null, test: isGoTest(fp) };
      for (const n of (row.alias ? [row.alias] : goLocalNames(r.module))) { if (!want.has(n)) want.set(n, []); want.get(n).push(row); }
      mine.push(row);
    }
    // `import _ "x"`: the reader gives no alias and no star for a blank import; tell it from a plain one by the text.
    for (const row of mine) if (!row.alias && !row.dot && /^\s*(?:import\s+)?_\s+"/.test(lines[row.line - 1] || '')) row.blank = true;
    if (want.size) {
      const re = /(^|[^\w.])([A-Za-z_]\w*)\.([A-Z]\w*)/g;
      let inBlock = false, shadowed = null;
      for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (inBlock) { if (raw.includes('*/')) inBlock = false; continue; }
        if (/^\s*\/\*/.test(raw) && !raw.includes('*/')) { inBlock = true; continue; }
        // Inside one function a parameter or a local may carry the package's name; there the name is that value.
        if (/^func\b/.test(raw)) shadowed = goShadowed(lines, i, want);
        else if (/^\}/.test(raw)) shadowed = null;
        const s = bare(raw); let m; re.lastIndex = 0;
        while ((m = re.exec(s))) {
          if (shadowed && shadowed.has(m[2])) continue;
          const targets = want.get(m[2]); if (!targets) continue;
          for (const row of targets) { const o = (row.sel[m[2]] ||= {}); o[m[3]] = (o[m[3]] || 0) + 1; }
        }
      }
    }
    rows.push(...mine);
  }
  return rows;
}

/** Lookups over a set of Go libraries (an index's, or a catalog's). */
export function linkGo(libraries) {
  const byPath = new Map(); const loose = [];
  for (const L of libraries.values()) for (const U of L.units.values()) {
    if (L.manifest) byPath.set(U.label, { L, U });
    else loose.push({ L, U, tail: U.dir.split('/').filter(Boolean) });
  }
  const modules = [...libraries.values()].filter((L) => L.manifest).sort((a, b) => b.name.length - a.name.length);
  return { byPath, loose, modules };
}

/**
 * What one import row lands on: a list of verdicts, one per name the file
 * takes from the package, or one for the package when it takes none by name.
 * Empty when no library here provides the package.
 */
export function resolveGoImport(ctx, row) {
  let L = null, U = null, guessed = false;
  const hit = ctx.byPath.get(row.module);
  if (hit) ({ L, U } = hit);
  else {
    L = ctx.modules.find((m) => row.module === m.name || row.module.startsWith(m.name + '/')) || null;
    if (!L) {
      // No go.mod: the package directory whose last two segments end the import path, if there is exactly one.
      const segs = row.module.split('/');
      if (segs.length >= 2) {
        const c = ctx.loose.filter((x) => x.tail.length >= 2 && x.tail[x.tail.length - 1] === segs[segs.length - 1] && x.tail[x.tail.length - 2] === segs[segs.length - 2]);
        if (c.length === 1) { L = c[0].L; U = c[0].U; guessed = true; }
      }
    }
  }
  if (!L) return [];
  const base = { library: L.name, unit: U ? U.label : row.module, pkg: U ? U.alias : null, manifest: L.manifest, guessed };
  if (!U) return [{ ...base, name: null, verdict: 'notfound', why: 'no package at that path in the index' }];
  const local = row.alias || (U.alias && row.sel[U.alias] ? U.alias : Object.keys(row.sel)[0]) || null;
  const taken = (local && row.sel[local]) || {};
  const names = Object.keys(taken);
  if (row.blank || row.dot || !names.length) {
    return [{ ...base, name: null, verdict: U.restricted ? 'restricted' : 'bound', marker: U.restricted, sites: 1,
      why: row.blank ? 'imported for its side effects' : row.dot ? 'dot import: its names are used unqualified' : 'no name is taken from it by the package name' }];
  }
  return names.map((name) => {
    const rec = U.names.get(name);
    if (!rec) return { ...base, name, verdict: 'notfound', sites: taken[name], why: 'no exported name of that spelling in the package as indexed' };
    return { ...base, name, verdict: U.restricted ? 'restricted' : 'resolved', marker: U.restricted, kind: rec.kind, def: `${rec.file}:${rec.line}`, sites: taken[name] };
  });
}
