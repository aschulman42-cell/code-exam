// exports-swift.js — Swift for the export catalog: modules from Package.swift targets, public and open top-level names, and the join by import statement
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * Swift (exports-catalog-swift-scala, 2026-12-28).
 *
 * Swift states its own exports per declaration: one written `public` or
 * `open` is visible outside its module; one with no access word (internal),
 * or written `package`, is not. Top-level declarations only are read: types
 * (class, struct, enum, protocol, actor, typealias), functions, variables and
 * macros. Members, nested types and extensions are not rows.
 *
 * A library is a module: a target of a `Package.swift` (`.target(name:`,
 * `.executableTarget`, `.testTarget`, `.macro`, `.plugin`), holding the
 * `.swift` files under the target's directory: its `path:` when it gives one,
 * else `Sources/<name>` (`Tests/<name>` for a test target). A module has one
 * flat namespace, so a library has one unit, named as the module is.
 *
 * `import M` names a module, never a name in it (like a C# `using`). So the
 * names come from the file's own text: a public name of M that appears in the
 * file as a word is taken as used. `import struct M.Name` names it outright.
 * Under `@testable import M` an internal name of M that appears in the file is
 * reported as internal, reached through the testable import.
 *
 * Where no Package.swift covers a file (an Xcode project), a library is a
 * directory: the topmost directory that holds Swift files directly. It is matched to an import by the
 * directory's own name, and said to be.
 *
 * Read by line pattern over text with comments and string contents removed.
 * Not read: members, nested types, extensions (a `public extension` adds
 * members to a type, often another module's), `@_exported import` (the names
 * a module passes on from another), `#if` conditions (every branch is read),
 * products (a product name that differs from its target's), and binary or
 * system-library targets (they have no Swift source here).
 */

import { isTestPath } from './test-paths.js';

const norm = (p) => String(p).replace(/\\/g, '/');
const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const baseOf = (p) => (p.includes('/') ? p.slice(p.lastIndexOf('/') + 1) : p);
const under = (dir, root) => root === '' || dir === root || dir.startsWith(root + '/');

export const isSwiftSource = (fp) => /\.swift$/i.test(fp);

/**
 * The lines of a Swift file with comments removed (block comments nest) and
 * the text of string literals emptied: regular, multi-line (`"""`) and raw
 * (`#"..."#`). An interpolation `\(...)` is skipped with its string, so a
 * quote inside one can end the string early: approximate there.
 */
export function swiftClean(lines) {
  const out = new Array(lines.length);
  let block = 0, triple = false;
  for (let n = 0; n < lines.length; n++) {
    const s = String(lines[n]); let o = ''; let str = false, hashes = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (block) { if (c === '/' && s[i + 1] === '*') { block++; i++; } else if (c === '*' && s[i + 1] === '/') { block--; i++; } continue; }
      if (triple) { if (s.startsWith('"""', i)) { triple = false; o += '"'; i += 2; } continue; }
      if (str) {
        if (c === '\\' && !hashes) i++;
        else if (c === '"' && s.slice(i + 1, i + 1 + hashes) === '#'.repeat(hashes)) { str = false; o += '"'; i += hashes; }
        continue;
      }
      if (c === '/' && s[i + 1] === '/') break;
      if (c === '/' && s[i + 1] === '*') { block = 1; i++; continue; }
      if (c === '"') {
        if (s.startsWith('"""', i)) { triple = true; i += 2; o += '"'; continue; }
        let h = 0; while (o.length - 1 - h >= 0 && o[o.length - 1 - h] === '#') h++;
        str = true; hashes = h; o += '"'; continue;
      }
      o += c;
    }
    out[n] = o;
  }
  return out;
}

const ACCESS = '(?:public|open|internal|fileprivate|private|package)(?:\\(set\\))?';
const MODS = `(?:${ACCESS}|final|static|indirect|nonisolated(?:\\(unsafe\\))?|distributed|dynamic|lazy|weak|unowned(?:\\((?:un)?safe\\))?|override|mutating|nonmutating|consuming|borrowing|isolated)`;
const ATTR = '@\\w+(?:\\([^)]*\\))?';
const DECL = new RegExp(`^((?:${ATTR}\\s*)*)((?:${MODS}\\s+)*)(class|struct|enum|protocol|actor|typealias|func|var|let|macro)\\s+\`?([A-Za-z_]\\w*)\`?`);
const IMPORT = new RegExp(`^((?:${ATTR}\\s+)*)import\\s+(?:(typealias|struct|class|enum|protocol|let|var|func)\\s+)?([A-Za-z_]\\w*(?:\\.[A-Za-z_]\\w*)*)\\s*;?\\s*$`);

/**
 * One Swift file: its top-level declarations, its imports, and its words.
 *   { names: [{ name, kind, line, vis, spi }], imports: [{ module, name, line, testable }], idents: Set }
 * `vis` is 'public' (public or open), 'package' or 'internal'. A private or
 * fileprivate declaration is not kept: nothing outside the file can name it.
 */
export function swiftDeclarations(lines) {
  const clean = swiftClean(lines);
  const names = []; const imports = []; const idents = new Set();
  let depth = 0, attrs = '';
  for (let i = 0; i < clean.length; i++) {
    const s = clean[i]; const t = s.trim();
    if (t && t[0] !== '#') {
      let m;
      if (depth === 0) {
        if ((m = IMPORT.exec(t))) {
          const segs = m[3].split('.');
          imports.push({ module: segs[0], name: m[2] ? segs[segs.length - 1] : null, line: i + 1, testable: /@testable\b/.test(m[1]) });
          attrs = '';
        } else if (new RegExp(`^(?:${ATTR}\\s*)+$`).test(t)) attrs += ' ' + t;      // attributes on a line of their own
        else {
          if ((m = DECL.exec(t))) {
            const mods = m[2]; const all = `${attrs} ${m[1]}`;
            if (!/\b(?:private|fileprivate)\b(?!\(set\))/.test(mods)) {
              const vis = /\b(?:public|open)\b/.test(mods) ? 'public' : /\bpackage\b(?!\(set\))/.test(mods) ? 'package' : 'internal';
              // `class func`/`class var` is a member word; at the top level `class` then a name is a type.
              const spi = /@_spi\(\s*(\w+)\s*\)/.exec(all);
              const prev = names.find((x) => x.name === m[4]);
              if (prev) { if (vis === 'public') prev.vis = 'public'; }       // overloads: one name
              else names.push({ name: m[4], kind: m[3], line: i + 1, vis, spi: spi ? `@_spi(${spi[1]})` : null });
            }
          }
          attrs = '';
        }
      }
      if (!/^(?:@\w+\s+)*import\s/.test(t)) {
        const re = /[A-Za-z_]\w*/g;
        while ((m = re.exec(s))) idents.add(m[0]);
      }
    }
    for (const c of s) { if (c === '{') depth++; else if (c === '}') depth = Math.max(0, depth - 1); }
  }
  return { names, imports, idents };
}

/** The targets a Package.swift declares: [{ name, kind, path }]. `path` is null where the target gives none. */
export function swiftPackageTargets(text) {
  const out = [];
  const re = /\.(target|executableTarget|testTarget|macro|plugin)\s*\(/g; let m;
  while ((m = re.exec(text))) {
    // The call's own text, to its closing parenthesis.
    let i = re.lastIndex, depth = 1, str = false;
    for (; i < text.length && depth > 0; i++) {
      const c = text[i];
      if (str) { if (c === '\\') i++; else if (c === '"') str = false; continue; }
      if (c === '"') str = true; else if (c === '(') depth++; else if (c === ')') depth--;
    }
    const call = text.slice(re.lastIndex, i);
    re.lastIndex = i;                       // a `.target(name:` inside the call is a dependency on a target, not a target
    const name = /^\s*name:\s*"([^"]+)"/.exec(call); if (!name) continue;
    // A path: of the target itself, not of something nested in its dependencies (those are written `.product(`, `.target(`).
    let top = '', d = 0;
    for (const c of call) { if (c === '(' || c === '[') d++; else if (c === ')' || c === ']') d--; else if (d === 0) top += c; if (d === 0 && (c === ')' || c === ']')) top += ' '; }
    const p = /\bpath:\s*"([^"]*)"/.exec(top);
    out.push({ name: name[1], kind: m[1], path: p ? p[1].replace(/^\.\//, '').replace(/\/+$/, '') : null });
  }
  return out;
}

const cache = new WeakMap();

/**
 * An index's Swift, as libraries. Returns
 *   { files, manifests, libraries: Map<name, lib>, fileLibrary: Map<file, name>, fallback, parsed: Map<file, declarations> }
 * lib  = { name, lang: 'swift', manifest: bool, dir, units: Map<module, unit> }   (one unit: a module has one namespace)
 * unit = { label (the module name), dir, alias: null, main, restricted: null, names: Map<name, { kind, file, line, private?, restricted? }> }
 * `fallback` counts the libraries named by directory because no Package.swift covers their files.
 */
export function extractSwiftExports(index) {
  const hit = cache.get(index); if (hit) return hit;
  const files = []; const packages = [];
  for (const [p0, lines] of index.fileLines || []) {
    const p = norm(p0);
    if (baseOf(p) === 'Package.swift' || /^Package@swift-[\d.]+\.swift$/.test(baseOf(p))) packages.push({ dir: dirOf(p), text: lines.map((l) => (/^\s*\/\//.test(l) ? '' : String(l))).join('\n') });   // a commented-out target is not a target
    else if (isSwiftSource(p)) files.push([p, lines]);
  }
  // Every target's directory. A target with no `path:` is under Sources/ (or Tests/); other spellings SwiftPM accepts are tried.
  const dirsWithSwift = new Set(); for (const [p] of files) { let d = dirOf(p); for (;;) { dirsWithSwift.add(d); if (!d) break; d = dirOf(d); } }
  const targets = [];
  let manifests = 0;
  for (const pk of packages) {
    manifests++;
    const join = (rel) => (pk.dir ? `${pk.dir}/${rel}` : rel);
    for (const t of swiftPackageTargets(pk.text)) {
      let dir = null;
      if (t.path != null) dir = t.path === '' || t.path === '.' ? pk.dir : join(t.path);
      else {
        const roots = t.kind === 'testTarget' ? ['Tests', 'Sources', 'Source', 'Src', 'Srcs'] : t.kind === 'plugin' ? ['Plugins', 'Sources'] : ['Sources', 'Source', 'Src', 'Srcs', 'Tests'];
        dir = roots.map((r) => join(`${r}/${t.name}`)).find((d) => dirsWithSwift.has(d)) || null;
      }
      if (dir != null && !targets.some((x) => x.dir === dir)) targets.push({ name: t.name, kind: t.kind, dir });
    }
  }
  targets.sort((a, b) => b.dir.length - a.dir.length);            // deepest first
  const libraries = new Map(); const fileLibrary = new Map(); const parsed = new Map();
  // Files no target covers: a library per `Sources/<X>`, else per topmost directory that holds Swift files directly.
  const loose = files.filter(([p]) => !targets.some((t) => under(dirOf(p), t.dir)));
  const looseDirs = [...new Set(loose.map(([p]) => dirOf(p)))].sort((a, b) => a.length - b.length);
  // (Not `Sources/<X>`: without a Package.swift that layout is an Xcode app's folders, one module, not one each. Measured on
  // an iOS app, 2026-12-28, where it made twenty libraries of one.)
  const fallbackDir = (p) => looseDirs.find((d) => under(dirOf(p), d));
  const libFor = (name, manifest, dir, main) => {
    let L = libraries.get(name);
    if (!L) {
      L = { name, lang: 'swift', manifest, dir, units: new Map() }; libraries.set(name, L);
      L.units.set('', { label: manifest ? name : (baseOf(dir) || name), dir, alias: null, main: !!main, restricted: null, names: new Map() });
    }
    return L;
  };
  for (const [p, lines] of files) {
    const d = swiftDeclarations(lines); parsed.set(p, d);
    const t = targets.find((x) => under(dirOf(p), x.dir)) || null;
    const L = t ? libFor(t.name, true, t.dir, t.kind === 'executableTarget') : libFor(fallbackDir(p), false, fallbackDir(p), false);
    fileLibrary.set(p, L.name);
    const U = L.units.get('');
    const test = (t && t.kind === 'testTarget');
    for (const x of d.names) {
      const prev = U.names.get(x.name);
      if (prev) { if (x.vis === 'public' && prev.private && !test) delete prev.private; continue; }
      const priv = test ? 'test target' : x.vis === 'public' ? null : x.vis;
      U.names.set(x.name, { kind: x.kind, file: p, line: x.line, ...(priv ? { private: priv } : {}), ...(x.spi && !priv ? { restricted: x.spi } : {}) });
    }
  }
  // The unit is keyed by its label, as the shared layer reads it.
  for (const L of libraries.values()) { const U = L.units.get(''); L.units.delete(''); L.units.set(U.label, U); }
  const out = {
    lang: 'swift', files: files.length, manifests, libraries, fileLibrary, parsed,
    fallback: [...libraries.values()].filter((L) => !L.manifest).length,
  };
  cache.set(index, out);
  return out;
}

/**
 * One row per import statement:
 *   { file, line, module, name (of `import struct M.Name`, else null), kind: 'import'|'named', testable, ids, from, test }
 * `ids` is the file's words (shared by the file's rows). Nothing here depends on what a row resolves to.
 */
export function swiftImportRows(index) {
  const x = extractSwiftExports(index);
  const rows = [];
  for (const [fp, d] of x.parsed) {
    if (!d.imports.length) continue;
    const from = x.fileLibrary.get(fp) || null;
    const ids = [...d.idents];
    const test = isTestPath(fp);
    for (const im of d.imports) rows.push({ file: fp, line: im.line, module: im.module, name: im.name, kind: im.name ? 'named' : 'import', testable: im.testable, ids, from, test });
  }
  return rows;
}

/** Lookups over a set of Swift libraries: every (library, unit) an import of each module name can mean. */
export function linkSwift(libraries) {
  const byModule = new Map();
  for (const L of libraries.values()) for (const U of L.units.values()) { if (!byModule.has(U.label)) byModule.set(U.label, []); byModule.get(U.label).push({ L, U }); }
  return { byModule };
}

function verdictOf(L, U, name, rec, { explicit, testable }) {
  const base = { library: L.name, unit: U.label, manifest: L.manifest, guessed: !L.manifest, name, kind: rec.kind, def: `${rec.file}:${rec.line}`, sites: 1 };
  if (rec.private) {
    if (rec.private === 'test target') return explicit ? { ...base, verdict: 'private', why: 'declared in a test target' } : null;
    if (testable && rec.private === 'internal') return { ...base, verdict: 'private', why: 'internal: reached through @testable import' };
    return explicit ? { ...base, verdict: 'private', why: rec.private === 'package' ? 'package: visible inside its package only' : 'internal: not visible outside its module' } : null;
  }
  return rec.restricted ? { ...base, verdict: 'restricted', marker: rec.restricted } : { ...base, verdict: 'resolved' };
}

/**
 * What one import lands on. `import M` gives one verdict per name of M that
 * the file writes, or one for the module when it writes none.
 * `import struct M.Name` gives that name's verdict. Empty when no library
 * here is the module.
 */
export function resolveSwiftImport(ctx, row) {
  const out = [];
  const hits = ctx.byModule.get(row.module); if (!hits) return out;
  if (row.kind === 'named') {
    let found = false;
    for (const { L, U } of hits) { const rec = U.names.get(row.name); if (!rec) continue; found = true; out.push(verdictOf(L, U, row.name, rec, { explicit: true, testable: row.testable })); }
    if (!found) { const { L, U } = hits[0]; out.push({ library: L.name, unit: U.label, manifest: L.manifest, guessed: !L.manifest, name: row.name, verdict: 'notfound', sites: 1, why: 'no top-level declaration of that name in the module as indexed' }); }
    return out;
  }
  for (const { L, U } of hits) {
    for (const id of row.ids || []) {
      const rec = U.names.get(id); if (!rec) continue;
      const v = verdictOf(L, U, id, rec, { explicit: false, testable: row.testable }); if (v) out.push(v);
    }
  }
  if (!out.length) {
    for (const { L, U } of hits) {
      out.push({ library: L.name, unit: U.label, manifest: L.manifest, guessed: !L.manifest, name: null, verdict: 'bound', sites: 1,
        why: 'no top-level name of the module appears in the file; members and extensions are not read' });
    }
  }
  return out;
}
