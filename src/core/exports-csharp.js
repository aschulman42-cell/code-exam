// exports-csharp.js — C# for the export catalog: projects from .csproj files, namespaces, public top-level types, and the join by using directive
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * C# (exports-catalog-go-rust-csharp, 2026-12-27).
 *
 * C# states its own exports per type: a top-level type written `public` is
 * visible outside its assembly; one written `internal`, or with no modifier,
 * is not. Types only are read here, not members: a public method of a public
 * class is not a row.
 *
 * A library is a project: a `.csproj` file, named by its `<AssemblyName>` or
 * else by the file's own name, holding the `.cs` files under its directory
 * that no deeper project claims. A unit is a namespace as the project declares
 * it; the same namespace is often declared by several projects, and each
 * library then has its own unit of that name.
 *
 * A `using` directive names a namespace, never a type (like a Go import). So
 * the types come from the file's own text: after `using Acme.Shapes;`, a type
 * of Acme.Shapes whose name appears in the file as a word is taken as used.
 * `using static Ns.Type;`, `using Alias = Ns.Type;` and a fully written
 * `Ns.Type` name the type themselves. A file also sees the types of its own
 * namespace and that namespace's parents with no `using`, and those are read
 * as if imported, for other libraries' types only.
 *
 * Where no .csproj is indexed, a library is a namespace, named by it.
 *
 * Read by line pattern over text with comments and string contents removed.
 * A type is top-level when it sits directly in a namespace block, or in the
 * file under a file-scoped `namespace X;` or under no namespace. Not read:
 * members, nested types, `InternalsVisibleTo` (an internal type is reported as
 * internal even to a friend assembly), `#if` conditions (every branch is
 * read), project and package references (a `using` is joined to whichever
 * library declares the namespace), `global using` as applying to the whole
 * project (it is read as a `using` of the file that holds it), and type
 * forwarding.
 */

const norm = (p) => String(p).replace(/\\/g, '/');
const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const baseOf = (p) => (p.includes('/') ? p.slice(p.lastIndexOf('/') + 1) : p);
const under = (dir, root) => root === '' || dir === root || dir.startsWith(root + '/');

export const isCSharpSource = (fp) => /\.cs$/i.test(fp);
const GLOBAL = '(global namespace)';
const NEVER = '[EditorBrowsable(Never)]';

/**
 * The lines of a C# file with comments removed and the text of string and
 * character literals emptied: regular, verbatim (`@"..."`, where `""` is a
 * quote), interpolated, and raw (`"""..."""`) strings, over several lines.
 */
export function csClean(lines) {
  const out = new Array(lines.length);
  let block = false, mode = null, rawQuotes = 0;      // mode: 'str' | 'verb' | 'raw'
  for (let n = 0; n < lines.length; n++) {
    const s = lines[n]; let o = '';
    if (mode === 'str') mode = null;                  // a regular string does not run past its line
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (block) { if (c === '*' && s[i + 1] === '/') { block = false; i++; } continue; }
      if (mode === 'str') { if (c === '\\') i++; else if (c === '"') { mode = null; o += '"'; } continue; }
      if (mode === 'verb') { if (c === '"') { if (s[i + 1] === '"') i++; else { mode = null; o += '"'; } } continue; }
      if (mode === 'raw') {
        if (c === '"') { let k = i; while (s[k] === '"') k++; if (k - i >= rawQuotes) { mode = null; o += '"'; i = k - 1; } else i = k - 1; }
        continue;
      }
      if (c === '/' && s[i + 1] === '/') break;
      if (c === '/' && s[i + 1] === '*') { block = true; i++; continue; }
      if (c === '"') {
        let k = i; while (s[k] === '"') k++;
        if (k - i >= 3) { mode = 'raw'; rawQuotes = k - i; i = k - 1; o += '"'; continue; }
        const before = s.slice(Math.max(0, i - 2), i);
        mode = /@\$?$|\$@$/.test(before) ? 'verb' : 'str'; o += '"'; continue;
      }
      if (c === "'") {
        const m = /^'(?:\\u[0-9a-fA-F]{4}|\\x[0-9a-fA-F]{1,4}|\\.|[^'\\])'/.exec(s.slice(i));
        if (m) { o += "''"; i += m[0].length - 1; continue; }
      }
      o += c;
    }
    out[n] = o;
  }
  return out;
}

const MODS = '(?:public|internal|private|protected|static|sealed|abstract|partial|unsafe|readonly|ref|file|new)';
const TYPE = new RegExp(`^((?:${MODS}\\s+)*)(class|interface|struct|enum|record(?:\\s+(?:class|struct))?)\\s+@?([A-Za-z_]\\w*)`);
const DELEGATE = new RegExp(`^((?:${MODS}\\s+)*)delegate\\s+[^(=;]*?\\b([A-Za-z_]\\w*)\\s*(?:<[^>(]*>)?\\s*\\(`);
const USING = /^(global\s+)?using\s+(static\s+)?(?:(@?[A-Za-z_]\w*)\s*=\s*)?(?:global::)?([A-Za-z_][\w.]*)\s*(?:<[^;]*>)?\s*;/;

/**
 * One C# file: its namespaces with their top-level types, its `using`
 * directives, and the words in it that could be type names.
 *   { namespaces: Map<ns, [{ name, kind, line, vis, never }]>, usings: [{ ns, line, static, alias, global }], idents: Set, qualified: Set }
 * `vis` is 'public', or what makes the type invisible outside its assembly ('internal', 'file').
 */
export function csDeclarations(lines) {
  const clean = csClean(lines);
  const namespaces = new Map(); const usings = [];
  const idents = new Set(); const qualified = new Set();
  const stack = [];                 // namespace blocks: { ns, bodyDepth }
  let fileNs = null, depth = 0, pendingNs = null, attrs = [];
  const current = () => (stack.length ? stack[stack.length - 1].ns : fileNs) || GLOBAL;
  const level = () => (stack.length ? stack[stack.length - 1].bodyDepth : 0);
  const add = (name, kind, line, mods) => {
    const vis = /\bpublic\b/.test(mods) ? 'public' : /\bfile\b/.test(mods) ? 'file' : 'internal';
    const ns = current();
    if (!namespaces.has(ns)) namespaces.set(ns, []);
    const list = namespaces.get(ns);
    const never = attrs.some((a) => /EditorBrowsable\s*\(\s*(?:[\w.]+\.)?EditorBrowsableState\.Never\s*\)/.test(a));
    const prev = list.find((t) => t.name === name);
    // A partial type is one type: public if any part says so.
    if (prev) { if (vis === 'public') prev.vis = 'public'; return; }
    list.push({ name, kind, line, vis, never });
  };
  for (let i = 0; i < clean.length; i++) {
    const s = clean[i]; const t = s.trim();
    if (t && t[0] !== '#') {
      let m;
      if ((m = USING.exec(t)) && !/^using\s*\(/.test(t)) {
        usings.push({ ns: m[4], line: i + 1, static: !!m[2], alias: m[3] || null, global: !!m[1] });
      } else if ((m = /^namespace\s+([A-Za-z_][\w.]*)\s*(;)?/.exec(t))) {
        const outer = stack.length ? stack[stack.length - 1].ns : fileNs;
        const ns = outer ? `${outer}.${m[1]}` : m[1];
        if (m[2]) { fileNs = ns; if (!namespaces.has(ns)) namespaces.set(ns, []); }
        else pendingNs = ns;
        attrs = [];
      } else if (depth === level() && !pendingNs) {
        if (/^\[/.test(t) && !TYPE.test(t.replace(/^(?:\[[^\]]*\]\s*)+/, ''))) attrs.push(lines[i]);
        else {
          const body = t.replace(/^(?:\[[^\]]*\]\s*)+/, '');
          if (body !== t) attrs.push(lines[i]);
          if ((m = TYPE.exec(body))) add(m[3], m[2].split(/\s+/)[0], i + 1, m[1]);
          else if ((m = DELEGATE.exec(body))) add(m[2], 'delegate', i + 1, m[1]);
          attrs = [];
        }
      }
      // Words that could name a type, and dotted names that could be a namespace and a type.
      if (!/^(?:global\s+)?using\s/.test(t) && !/^namespace\s/.test(t)) {
        const re = /(?<![\w.])(?:global::)?([A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*)*)/g;
        while ((m = re.exec(s))) {
          const parts = m[1].split('.').map((x) => x.trim());
          if (/^[A-Z]/.test(parts[0])) idents.add(parts[0]);
          if (parts.length >= 2 && /^[A-Z]/.test(parts[0])) qualified.add(parts.join('.'));
        }
      }
    }
    for (const c of s) {
      if (c === '{') {
        depth++;
        if (pendingNs) { stack.push({ ns: pendingNs, bodyDepth: depth }); if (!namespaces.has(pendingNs)) namespaces.set(pendingNs, []); pendingNs = null; }
      } else if (c === '}') {
        depth--;
        while (stack.length && depth < stack[stack.length - 1].bodyDepth) stack.pop();
      }
    }
  }
  return { namespaces, usings, idents, qualified };
}

const cache = new WeakMap();

/**
 * An index's C#, as libraries. Returns
 *   { files, manifests, libraries: Map<name, lib>, fileLibrary: Map<file, name>, fallback, parsed: Map<file, declarations> }
 * lib  = { name, lang: 'cs', manifest: bool, dir, units: Map<namespace, unit> }
 * unit = { label (the namespace), dir, alias: null, main: false, restricted: null, names: Map<type, { kind, file, line, private?, restricted? }> }
 * `fallback` counts the libraries named by namespace because no .csproj covers their files.
 */
export function extractCSharpExports(index) {
  const hit = cache.get(index); if (hit) return hit;
  const files = []; const projects = [];
  for (const [p0, lines] of index.fileLines || []) {
    const p = norm(p0);
    if (isCSharpSource(p)) files.push([p, lines]);
    else if (/\.csproj$/i.test(p)) {
      const text = lines.join('\n');
      const asm = /<AssemblyName>\s*([^<$\s][^<$]*?)\s*<\/AssemblyName>/.exec(text);
      projects.push({ dir: dirOf(p), name: asm ? asm[1] : baseOf(p).replace(/\.csproj$/i, '') });
    }
  }
  projects.sort((a, b) => b.dir.length - a.dir.length);       // deepest first: a nested project owns its own files
  const libraries = new Map(); const fileLibrary = new Map(); const parsed = new Map();
  const libFor = (name, manifest, dir) => {
    let L = libraries.get(name);
    if (!L) { L = { name, lang: 'cs', manifest, dir, units: new Map() }; libraries.set(name, L); }
    return L;
  };
  for (const [p, lines] of files) {
    const d = csDeclarations(lines); parsed.set(p, d);
    const proj = projects.find((k) => under(dirOf(p), k.dir)) || null;
    if (proj) fileLibrary.set(p, proj.name);
    for (const [ns, types] of d.namespaces) {
      if (!types.length) continue;
      // With no project above the file, the namespace is the only name the code gives its library.
      const L = proj ? libFor(proj.name, true, proj.dir) : libFor(ns, false, dirOf(p));
      if (!proj && !fileLibrary.has(p)) fileLibrary.set(p, ns);
      let U = L.units.get(ns);
      if (!U) { U = { label: ns, dir: dirOf(p), alias: null, main: false, restricted: null, names: new Map() }; L.units.set(ns, U); }
      for (const t of types) {
        const prev = U.names.get(t.name);
        if (prev) { if (t.vis === 'public' && prev.private) delete prev.private; continue; }   // a partial type's other part, in another file
        U.names.set(t.name, { kind: t.kind, file: p, line: t.line, ...(t.vis === 'public' ? {} : { private: t.vis }), ...(t.never && t.vis === 'public' ? { restricted: NEVER } : {}) });
      }
    }
  }
  const out = {
    lang: 'cs', files: files.length, manifests: projects.length, libraries, fileLibrary, parsed,
    fallback: [...libraries.values()].filter((L) => !L.manifest).length,
  };
  cache.set(index, out);
  return out;
}

/**
 * One row per `using` directive, plus one per namespace a file is in without
 * saying so (its own, and that namespace's parents), plus one per file for the
 * dotted names it writes out:
 *   { file, line, module (the namespace or the dotted name), kind: 'using'|'static'|'alias'|'own'|'qualified', ids, from, test }
 * `ids` is the file's set of words that could be type names (shared by the
 * file's rows). Nothing here depends on what a row resolves to.
 */
export function csImportRows(index) {
  const x = extractCSharpExports(index);
  const rows = [];
  for (const [fp, d] of x.parsed) {
    const from = x.fileLibrary.get(fp) || null;
    const ids = [...d.idents];
    const named = new Set();
    for (const u of d.usings) {
      const kind = u.static ? 'static' : u.alias ? 'alias' : 'using';
      rows.push({ file: fp, line: u.line, module: u.ns, kind, ids, from, test: false });
      if (kind === 'using') named.add(u.ns);
    }
    // The file's own namespaces and their parents are in scope with no using.
    for (const ns of d.namespaces.keys()) {
      if (ns === GLOBAL) continue;
      const segs = ns.split('.');
      for (let k = segs.length; k >= 1; k--) {
        const own = segs.slice(0, k).join('.');
        if (named.has(own)) continue; named.add(own);
        rows.push({ file: fp, line: 1, module: own, kind: 'own', ids, from, test: false });
      }
    }
    for (const q of d.qualified) rows.push({ file: fp, line: 1, module: q, kind: 'qualified', ids: null, from, test: false });
  }
  return rows;
}

/** Lookups over a set of C# libraries: every (library, unit) that declares each namespace. */
export function linkCSharp(libraries) {
  const byNs = new Map();
  for (const L of libraries.values()) for (const U of L.units.values()) { if (!byNs.has(U.label)) byNs.set(U.label, []); byNs.get(U.label).push({ L, U }); }
  return { byNs };
}

function typeVerdict(L, U, name, rec, explicit) {
  const base = { library: L.name, unit: U.label, manifest: L.manifest, guessed: false, name, kind: rec.kind, def: `${rec.file}:${rec.line}`, sites: 1 };
  if (rec.private) return explicit ? { ...base, verdict: 'private', why: rec.private === 'file' ? 'a file-local type' : 'internal: not visible outside its assembly' } : null;
  return rec.restricted ? { ...base, verdict: 'restricted', marker: rec.restricted } : { ...base, verdict: 'resolved' };
}

/**
 * What one row lands on. A `using Ns;` gives one verdict per type of Ns that
 * the file names, in each library that declares Ns, or one for the namespace
 * when the file names none. A row that names a type itself gives that type's
 * verdict. Empty when no library here declares the namespace.
 */
export function resolveCSharpImport(ctx, row) {
  const out = [];
  if (row.kind === 'using' || row.kind === 'own') {
    const hits = ctx.byNs.get(row.module); if (!hits) return out;
    for (const { L, U } of hits) {
      for (const id of row.ids || []) {
        const rec = U.names.get(id); if (!rec) continue;
        // A word that matches an internal type is more likely another namespace's type of that name: not reported.
        const v = typeVerdict(L, U, id, rec, false); if (v) out.push(v);
      }
    }
    // No type named from any library that declares the namespace: the using is joined to the namespace alone.
    // (A namespace the file is merely in, with no using, says nothing then.)
    if (!out.length && row.kind === 'using') {
      for (const { L, U } of hits) {
        if (![...U.names.values()].some((r) => !r.private)) continue;
        out.push({ library: L.name, unit: U.label, manifest: L.manifest, guessed: false, name: null, verdict: 'bound', sites: 1,
          why: 'no type of the namespace is named in the file; extension methods and members are not read' });
      }
    }
    return out;
  }
  // The row names a type itself: `using static Ns.Type;`, `using A = Ns.Type;`, or `Ns.Type` written out.
  const segs = row.module.split('.');
  for (let k = segs.length - 1; k >= 1; k--) {
    const hits = ctx.byNs.get(segs.slice(0, k).join('.')); if (!hits) continue;
    const name = segs[k]; let found = false;
    for (const { L, U } of hits) {
      const rec = U.names.get(name); if (!rec) continue;
      found = true; out.push(typeVerdict(L, U, name, rec, true));
    }
    // A written-out dotted name that matches no type is far more often a member access than a missing type.
    if (!found && row.kind !== 'qualified' && k === segs.length - 1) {
      const { L, U } = hits[0];
      out.push({ library: L.name, unit: U.label, manifest: L.manifest, guessed: false, name, verdict: 'notfound', sites: 1, why: 'no top-level type of that name in the namespace as indexed' });
    }
    return out;
  }
  // `using A = Ns.Sub;` can name a namespace.
  if (row.kind === 'alias') {
    const hits = ctx.byNs.get(row.module);
    for (const { L, U } of hits || []) out.push({ library: L.name, unit: U.label, manifest: L.manifest, guessed: false, name: null, verdict: 'bound', sites: 1, why: 'the namespace is given another name' });
  }
  return out;
}
