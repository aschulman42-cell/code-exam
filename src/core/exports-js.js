// exports-js.js — reads what a JavaScript/TypeScript package exports (package.json exports map, ESM and CommonJS forms) and joins imports to it
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * exports-js.js — the export catalog's third language (exports-catalog-javascript,
 * 2026-12-27). Python is src/core/exports.js, Java/Kotlin src/core/exports-java.js.
 *
 * What JavaScript gives a reader, measured on the indexes at hand before this was
 * written (417 packages in three provider indexes; 2,870 import sites of them in 22
 * projects):
 *
 *   - A library is a `package.json` with a `name`. Nothing else in the source says so.
 *   - 55% of import sites name a SUBPATH (`zod/v4`). The package's `exports` map says
 *     which subpaths it publishes and which file each one is; a subpath it does not
 *     list is a file the authors did not publish ("not exposed"). A package with no
 *     map publishes every file, and a subpath is a file path.
 *   - 13% of sites import a package whose entry file is not in the index (`dist/` was
 *     not indexed). That is "entry not in this index", not "not found".
 *   - 63% of sites bind the whole module (`import * as z`, `import chalk`, `require`)
 *     and name no export. Those are judged at PACKAGE level here. Which members are
 *     used is in later `z.object` accesses, and following them is not done.
 *   - 82% of packages are CommonJS only, and about half export one value
 *     (`module.exports = fn`). Its properties are not read, so a named import from
 *     such a package is not judged either way.
 *
 * Tiers: A (declared) a name the entry file itself exports; B (promoted) a name that
 * reaches the entry through a re-export from another file; C (heuristic) a name of a
 * file reached by path in a package with no exports map (live join only).
 *
 * Everything is read with regular expressions over the indexed lines, as the other
 * two readers do. A minified entry is read for what the expressions find and flagged.
 */

import { isJsFile } from './imports.js';

const norm = (fp) => String(fp).replace(/\\/g, '/');
const isDts = (p) => /\.d\.[cm]?ts$/.test(p);
const MAX_HOPS = 8;
const MAX_FILES = 400;
const MINIFIED_LINE = 2000;
const MAX_NS_DEPTH = 2;       // a namespace re-export inside a namespace re-export, and no further

/** `zod/v4` -> { pkg: 'zod', sub: './v4' }. null for a built-in, a relative path or a URL. */
export function splitJsSpecifier(spec) {
  const s = String(spec || '');
  if (!s || s.startsWith('.') || s.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(s)) return null;
  const seg = s.split('/');
  const n = s.startsWith('@') ? 2 : 1;
  if (seg.length < n || !seg[n - 1]) return null;
  const rest = seg.slice(n).join('/');
  return { pkg: seg.slice(0, n).join('/'), sub: rest ? './' + rest : '.' };
}

/** The key who-uses data is recorded under: a name of ".", `<subpath>:<name>` otherwise; `*` for the module as a whole. */
export const jsUsedKey = (sub, name) => `${sub === '.' ? '' : sub.replace(/^\.\//, '') + ':'}${name || '*'}`;

/** Comments blanked, line structure kept, so offsets still give line numbers. */
function blankComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/^[ \t]*\/\/[^\n]*/gm, (m) => ' '.repeat(m.length));
}

function lineStarts(text) {
  const s = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) s.push(i + 1);
  return s;
}
function lineAt(starts, off) {
  let lo = 0; let hi = starts.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= off) lo = mid; else hi = mid - 1; }
  return lo + 1;
}

/** The top-level keys of an object literal that opens at `open` ('{'). null when it does not close or holds a spread. */
function literalKeys(text, open) {
  let depth = 0; let i = open; let q = null; const keys = []; let pieceStart = open + 1; let spread = false;
  const take = (end) => {
    const piece = text.slice(pieceStart, end).trim();
    if (!piece) return;
    if (piece.startsWith('...')) { spread = true; return; }
    const m = /^(?:async\s+|get\s+|set\s+|\*\s*)?(?:(['"])([\w$-]+)\1|([A-Za-z_$][\w$]*))\s*(?:[:(,]|$)/.exec(piece);
    if (m) keys.push({ name: m[2] || m[3], off: pieceStart + text.slice(pieceStart, end).search(/\S/) });
  };
  for (; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'" || c === '`') { q = c; continue; }
    if (c === '{' || c === '(' || c === '[') { depth++; continue; }
    if (c === '}' || c === ')' || c === ']') {
      depth--;
      if (depth === 0) { take(i); return spread ? { keys, spread: true } : { keys, spread: false }; }
      continue;
    }
    if (c === ',' && depth === 1) { take(i); pieceStart = i + 1; }
  }
  return null;
}

/**
 * One file's own export statements. No file is followed here.
 * { names: Map(name -> { line, idiom }), stars: [spec], named: [{ spec, orig, as, line }],
 *   wholeFrom: spec|null, opaque, cjs, esm, minified, external: [spec] }
 */
function readFileExports(lines) {
  const raw = lines.map((l) => String(l || '').replace(/\r+$/, '')).join('\n');
  const minified = lines.some((l) => (l || '').length > MINIFIED_LINE);
  const text = blankComments(raw);
  const starts = lineStarts(text);
  const out = { names: new Map(), stars: [], named: [], nsFrom: new Map(), wholeFrom: null, opaque: false, cjs: false, esm: false, minified, external: [] };
  const add = (name, off, idiom) => { if (!out.names.has(name)) out.names.set(name, { line: lineAt(starts, off), idiom }); };
  let m;
  // An exported name that is a whole module of this package, not a value: name -> { spec, orig }, orig '*' for the
  // module itself, else the name of that module to look under. Written `export * as z from`, or as an import of
  // the module followed by an export of the bound name, or as what a compiler makes of either in CommonJS.
  const ns = (name, spec, orig) => { if (spec.startsWith('.') && !out.nsFrom.has(name)) out.nsFrom.set(name, { spec, orig }); };
  let nsLocals = null;
  const moduleLocals = () => {
    if (nsLocals) return nsLocals;
    nsLocals = new Map();
    if (minified) return nsLocals;
    let q;
    const im = /^[ \t]*import\s*\*\s*as\s+([A-Za-z_$][\w$]*)\s+from\s*(['"])(\.[^'"]*)\2/gm;
    while ((q = im.exec(text))) nsLocals.set(q[1], { spec: q[3], orig: '*' });
    const rq = /^[ \t]*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:(__importStar|_interopRequireWildcard|__importDefault|_interopRequireDefault|__toESM)\s*\(\s*)?require\(\s*(['"])(\.[^'"]*)\3\s*\)/gm;
    while ((q = rq.exec(text))) nsLocals.set(q[1], { spec: q[4], orig: '*', boxed: /Default$/.test(q[2] || '') });
    return nsLocals;
  };
  // Local names bound by a relative import, read on first need: name -> { spec, orig }.
  let imported = null;
  const localImports = () => {
    if (imported) return imported;
    imported = new Map();
    if (minified) return imported;
    const re = /^[ \t]*import\s+(?:type\s+)?([^;'"]*?)\s+from\s*(['"])(\.[^'"]*)\2/gm;
    let im;
    while ((im = re.exec(text))) {
      const clause = im[1];
      const braces = /\{([^}]*)\}/.exec(clause);
      if (braces) for (const piece of braces[1].split(',')) {
        const q = /^(?:type\s+)?([A-Za-z_$][\w$]*|default)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(piece.trim());
        if (q) imported.set(q[2] || q[1], { spec: im[3], orig: q[1] });
      }
      const head = clause.replace(/\{[^}]*\}/, '').replace(/[,\s]+/g, ' ').trim();
      if (/^[A-Za-z_$][\w$]*$/.test(head)) imported.set(head, { spec: im[3], orig: 'default' });
    }
    return imported;
  };

  // ESM declarations.
  const decl = /^[ \t]*export\s+(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(function\*?|class|const|let|var|interface|type|enum|namespace)\s+([A-Za-z_$][\w$]*)/gm;
  while ((m = decl.exec(text))) { out.esm = true; add(m[2], m.index, `export ${m[1].replace('*', '')}`); }
  // export const { a, b: c } = x;   (commander's esm.mjs is nothing else)
  const destr = /^[ \t]*export\s+(?:const|let|var)\s*\{([^}]*)\}\s*=/gm;
  while ((m = destr.exec(text))) {
    out.esm = true;
    for (const piece of m[1].split(',')) {
      const q = /^(?:[A-Za-z_$][\w$]*\s*:\s*)?([A-Za-z_$][\w$]*)(?:\s*=.*)?$/.exec(piece.trim());
      if (q) add(q[1], m.index, 'export const { }');
    }
  }
  const dflt = /^[ \t]*export\s+default\b[ \t]*([A-Za-z_$][\w$]*)?[ \t]*;?[ \t]*(?=\n|$)/gm;
  while ((m = dflt.exec(text))) {
    out.esm = true; add('default', m.index, 'export default');
    if (m[1]) { const l = moduleLocals().get(m[1]) || localImports().get(m[1]); if (l) ns('default', l.spec, l.orig); }
  }
  const dflt2 = /^[ \t]*export\s+default\b/gm;
  while ((m = dflt2.exec(text))) { out.esm = true; add('default', m.index, 'export default'); }
  // export { a, b as c } [from 'x'], export type { ... }
  const list = /^[ \t]*export\s*(?:type\s*)?\{([^}]*)\}\s*(?:from\s*(['"])([^'"]+)\2)?/gm;
  while ((m = list.exec(text))) {
    out.esm = true;
    for (const piece of m[1].split(',')) {
      const q = /^(?:type\s+)?([A-Za-z_$][\w$]*|default)(?:\s+as\s+([A-Za-z_$][\w$]*|default))?$/.exec(piece.trim());
      if (!q) continue;
      const as = q[2] || q[1];
      if (m[3]) { out.named.push({ spec: m[3], orig: q[1], as, line: lineAt(starts, m.index) }); continue; }
      const def = localDefinition(text, q[1]);
      // The barrel form: `import { a } from './x'; export { a };` is a re-export of x's `a`.
      const via = def == null ? localImports().get(q[1]) : null;
      if (via) out.named.push({ spec: via.spec, orig: via.orig, as, line: lineAt(starts, m.index) });
      else {
        add(as, def ?? m.index, 'export { }');
        const l = moduleLocals().get(q[1]);   // import * as z from "./x"; export { z };
        if (l) ns(as, l.spec, l.orig);
      }
    }
  }
  const star = /^[ \t]*export\s*\*\s*(?:as\s+([A-Za-z_$][\w$]*)\s*)?from\s*(['"])([^'"]+)\2/gm;
  while ((m = star.exec(text))) {
    out.esm = true;
    // `export * as z from "./x"`: one name, with the exports of x under it (read by readEntry).
    if (m[1]) { add(m[1], m.index, 'export * as'); ns(m[1], m[3], '*'); } else out.stars.push(m[3]);
  }

  // CommonJS.
  const cx = /(?:^|[^\w$.])(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=(?!=)/g;
  const voided = new Map();
  while ((m = cx.exec(text))) {
    out.cjs = true;
    const off = m.index + m[0].indexOf('exports');
    // `exports.a = exports.b = void 0;` declares the names; the assignment of a value comes later.
    // A bounded look ahead: a minified bundle is one line of megabytes.
    const rest = text.slice(cx.lastIndex, cx.lastIndex + 400).split('\n')[0];
    if (/^\s*(?:(?:module\.)?exports\.[\w$]+\s*=\s*)*void 0\s*;?\s*$/.test(rest)) { if (!voided.has(m[1])) voided.set(m[1], off); continue; }
    if (m[1] !== '__esModule') add(m[1], off, 'exports.x =');
    // exports.z = z;  exports.z = require("./x");  exports.z = __importStar(require("./x"));  exports.default = x_1.default;
    let q;
    if ((q = /^\s*(?:(?:__importStar|_interopRequireWildcard|__toESM)\s*\(\s*)?require\(\s*(['"])(\.[^'"]*)\1\s*\)\s*\)?\s*;?\s*$/.exec(rest))) ns(m[1], q[2], '*');
    else if ((q = /^\s*([A-Za-z_$][\w$]*)(\.default)?\s*;?\s*$/.exec(rest))) {
      const l = moduleLocals().get(q[1]);
      if (l && !!l.boxed === !!q[2]) ns(m[1], l.spec, q[2] ? 'default' : '*');
    }
  }
  for (const [name, off] of voided) if (name !== '__esModule') add(name, off, 'exports.x =');
  const dp = /Object\.defineProperty\(\s*(?:module\.)?exports\s*,\s*(['"])([\w$]+)\1/g;
  while ((m = dp.exec(text))) { out.cjs = true; if (m[2] !== '__esModule') add(m[2], m.index, 'Object.defineProperty(exports'); }
  const es = /__exportStar\(\s*require\(\s*(['"])([^'"]+)\1\s*\)/g;
  while ((m = es.exec(text))) { out.cjs = true; out.stars.push(m[2]); }
  // esbuild / tsup: __export(target, { a: () => a, ... })
  const eb = /\b__export\(\s*[\w$]+\s*,\s*\{/g;
  while ((m = eb.exec(text))) {
    const got = literalKeys(text, eb.lastIndex - 1);
    if (got) { out.cjs = true; for (const k of got.keys) add(k.name, k.off, '__export({ })'); }
  }
  const me = /(?:^|[^\w$.])module\.exports\s*=(?!=)\s*/g;
  while ((m = me.exec(text))) {
    out.cjs = true;
    const at = me.lastIndex; const off = m.index + m[0].indexOf('module');
    const req = /^require\(\s*(['"])([^'"]+)\1\s*\)\s*;?\s*(?:\n|$)/.exec(text.slice(at, at + 300));
    if (req) { out.wholeFrom = req[2]; add('default', off, 'module.exports = require()'); continue; }
    if (text[at] === '{') {
      const got = literalKeys(text, at);
      if (got) {
        for (const k of got.keys) add(k.name, k.off, 'module.exports = { }');
        if (got.spread) out.opaque = true;
        add('default', off, 'module.exports = { }');
        continue;
      }
    }
    // One value: a function, a class, an instance. What hangs off it is not read.
    out.opaque = true;
    add('default', off, 'module.exports =');
  }
  return out;
}

/** Offset of a top-level definition of `name` in the file, for `export { name }`. */
function localDefinition(text, name) {
  const re = new RegExp(`^[ \\t]*(?:export\\s+)?(?:async\\s+)?(?:function\\*?|class|const|let|var|interface|type|enum)\\s+${name.replace(/\$/g, '\\$')}\\b`, 'm');
  const m = re.exec(text);
  return m ? m.index : null;
}

/** Shared by the extractor and the live join: the index as a path map, with file resolution. */
function fileAccess(index) {
  const F = new Map();
  for (const k of index.fileLines.keys()) F.set(norm(k), k);
  const tidy = (p) => { const seg = []; for (const s of p.split('/')) { if (s === '..') seg.pop(); else if (s !== '.' && s !== '') seg.push(s); } return seg.join('/'); };
  /** A path as written in a package.json or an import, to a file of the index, or null. */
  const resolve = (p0) => {
    const p = tidy(p0);
    for (const c of [p, p + '.js', p + '.mjs', p + '.cjs', p + '.ts', p + '.tsx', p + '.jsx', p + '.mts', p + '.cts',
      p + '/index.js', p + '/index.mjs', p + '/index.cjs', p + '/index.ts', p + '/index.tsx', p + '/index.mts', p + '/index.cts']) {
      if (F.has(c) && !isDts(c) && !c.endsWith('.json')) return c;
    }
    // `./x.js` written, `x.ts` indexed (a TypeScript source tree).
    if (/\.[cm]?js$/.test(p)) for (const t of [p.replace(/\.([cm]?)js$/, '.$1ts'), p.replace(/\.js$/, '.tsx')]) if (F.has(t) && !isDts(t)) return t;
    return null;
  };
  return { F, resolve, has: (p) => F.has(tidy(p)), lines: (p) => index.fileLines.get(F.get(p)) || [] };
}

/**
 * Everything a set of entry files exports, re-exports followed inside the index.
 * names: Map(name -> { tier, file, line, idiom }); a name of an entry file itself is
 * 'declared', one that arrives from another file 'promoted'.
 */
function readEntry(io, files, cache, nsDepth = 0) {
  const names = new Map();
  const agg = { names, opaque: false, cjs: false, esm: false, minified: false, left: 0, external: new Set(), filesRead: 0 };
  const seen = new Set();
  const own = (p) => { if (!cache.has(p)) cache.set(p, readFileExports(io.lines(p))); return cache.get(p); };
  const dir = (p) => p.split('/').slice(0, -1).join('/');
  // The names under an exported name that is a whole module of this package (readFileExports' nsFrom).
  // The module is read as an entry of its own, so that a file this walk has already been through is
  // read whole. A module of another package is left unread: its names are that package's.
  const moduleNames = (p, a, hops) => {
    if (!a || nsDepth >= MAX_NS_DEPTH || hops > MAX_NS_DEPTH) return null;
    const r = io.resolve(dir(p) + '/' + a.spec);
    if (!r) return null;
    if (a.orig !== '*') {
      const next = own(r).nsFrom.get(a.orig);
      // `x_1.default` of a CommonJS module that sets no default of its own is the module.
      if (!next) return a.orig === 'default' && own(r).cjs && !own(r).names.has('default') ? moduleNames(p, { spec: a.spec, orig: '*' }, hops + 1) : null;
      return moduleNames(r, next, hops + 1);
    }
    const got = readEntry(io, [r], cache, nsDepth + 1);
    const members = new Map();
    for (const [mn, md] of got.names) if (mn !== 'default') members.set(mn, { file: md.file, line: md.line });
    return { members, partial: !!(got.left || got.external.size || got.opaque || got.minified) };
  };
  const under = (p, f, got) => {
    for (const [n, a] of f.nsFrom) {
      const d = got.get(n);
      if (!d || d.file !== p || d.members) continue;
      const mn = moduleNames(p, a, 0);
      if (!mn) continue;
      d.members = mn.members;
      if (mn.partial) d.membersPartial = true;
    }
  };
  /** The names file `p` provides, as Map(name -> { file, line, idiom }). */
  const surface = (p, depth) => {
    const got = new Map();
    if (seen.has(p) || depth > MAX_HOPS || seen.size >= MAX_FILES) return got;
    seen.add(p); agg.filesRead++;
    const f = own(p);
    if (f.opaque) agg.opaque = true;
    if (f.minified) agg.minified = true;
    if (f.cjs) agg.cjs = true;
    if (f.esm) agg.esm = true;
    for (const [n, d] of f.names) got.set(n, { file: p, line: d.line, idiom: d.idiom });
    under(p, f, got);
    const target = (spec) => {
      if (!spec.startsWith('.')) { agg.external.add(spec); return null; }
      const r = io.resolve(dir(p) + '/' + spec);
      if (!r) agg.left++;
      return r;
    };
    for (const spec of f.stars) {
      const r = target(spec); if (!r) continue;
      for (const [n, d] of surface(r, depth + 1)) if (n !== 'default' && !got.has(n)) got.set(n, d);
    }
    for (const x of f.named) {
      const r = x.spec.startsWith('.') ? io.resolve(dir(p) + '/' + x.spec) : null;
      if (!x.spec.startsWith('.')) agg.external.add(x.spec); else if (!r) agg.left++;
      const from = r ? surface2(r, depth + 1).get(x.orig) : null;
      if (!got.has(x.as)) got.set(x.as, from || { file: p, line: x.line, idiom: 'export { } from' });
    }
    if (f.wholeFrom) {
      const r = target(f.wholeFrom);
      if (r) for (const [n, d] of surface2(r, depth + 1)) if (n === 'default' || !got.has(n)) got.set(n, d);
    }
    return got;
  };
  // A named re-export may ask a file already walked by a star: read it again without the seen-guard on that one file.
  const memo = new Map();
  const surface2 = (p, depth) => {
    if (memo.has(p)) return memo.get(p);
    if (seen.has(p)) {
      const f = own(p); const got = new Map();
      for (const [n, d] of f.names) got.set(n, { file: p, line: d.line, idiom: d.idiom });
      under(p, f, got);
      memo.set(p, got); return got;
    }
    const got = surface(p, depth); memo.set(p, got); return got;
  };
  for (const entry of files) {
    for (const [n, d] of surface2(entry, 0)) {
      if (!names.has(n)) names.set(n, { ...d, tier: files.includes(d.file) ? 'declared' : 'promoted' });
    }
  }
  return agg;
}

/** Every string a (conditional) exports target leads to, with the conditions on the way. `types` last. */
function targetLeaves(v, cond = []) {
  if (typeof v === 'string') return [{ file: v, cond }];
  if (Array.isArray(v)) return v.flatMap((x) => targetLeaves(x, cond));
  if (v && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => targetLeaves(x, [...cond, k]));
  return [];
}

/**
 * Walk an index for JavaScript/TypeScript packages.
 * Returns { jsFiles, packages: [pkg], byName: Map(name -> pkg), fileLibrary: Map(file -> name),
 *           records: [{ name, package, library, sub, tier, defSite, dottedPath, idiom }], io }.
 * pkg: { name, version, root, pj, type, private, hasMap, depth, files, otherCopies,
 *        subpaths: Map(sub -> { sub, declared: [path], files: [path], pattern, closed,
 *                               names: Map, opaque, cjs, esm, minified, left, external: [spec] }) }
 */
export function extractJsExports(index) {
  const io = fileAccess(index);
  let jsFiles = 0;
  const pjs = [];
  for (const p of io.F.keys()) {
    if (isJsFile(p) && !isDts(p)) jsFiles++;
    if (p === 'package.json' || p.endsWith('/package.json')) pjs.push(p);
  }
  const all = [];
  for (const p of pjs) {
    let j;
    try { j = JSON.parse(io.lines(p).map((l) => String(l || '').replace(/\r+$/, '')).join('\n')); } catch { continue; }
    if (!j || typeof j !== 'object' || typeof j.name !== 'string' || !j.name) continue;
    const root = p.slice(0, -'package.json'.length);   // '' or 'a/b/'
    all.push({ name: j.name, version: typeof j.version === 'string' ? j.version : null, root, pj: p, type: j.type || null,
      private: j.private === true, hasMap: j.exports != null, depth: root.split('/').length - 1, files: 0, otherCopies: 0, json: j, subpaths: new Map() });
  }
  // A file belongs to the nearest package.json that has a name.
  const byRoot = new Map(all.map((p) => [p.root, p]));
  const fileLibrary = new Map();
  for (const [p, key] of io.F) {
    const seg = p.split('/');
    for (let i = seg.length - 1; i >= 0; i--) {
      const root = i ? seg.slice(0, i).join('/') + '/' : '';
      const pk = byRoot.get(root);
      if (pk) { pk.files++; fileLibrary.set(key, pk.name); if (key !== p) fileLibrary.set(p, pk.name); break; }
    }
  }
  // One library per name: the shallowest copy, then the one with most files.
  const byName = new Map();
  for (const p of all.sort((a, b) => a.depth - b.depth || b.files - a.files || a.root.localeCompare(b.root))) {
    const prev = byName.get(p.name);
    if (prev) prev.otherCopies++; else byName.set(p.name, p);
  }
  const packages = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
  const cache = new Map();
  const records = [];
  for (const P of packages) {
    const j = P.json; delete P.json;
    const ex = j.exports;
    const decl = new Map();   // sub -> target value
    if (ex != null) {
      const subKeys = ex && typeof ex === 'object' && !Array.isArray(ex) ? Object.keys(ex).filter((k) => k.startsWith('.')) : [];
      if (subKeys.length) for (const k of subKeys) decl.set(k, ex[k]); else decl.set('.', ex);
    } else {
      decl.set('.', [j.module, j.main, './index.js'].filter((x) => typeof x === 'string' && x));
    }
    for (const [sub, target] of decl) {
      const S = { sub, declared: [], files: [], pattern: sub.includes('*'), closed: target === null, names: new Map(), opaque: false, cjs: false, esm: false, minified: false, left: 0, external: [] };
      P.subpaths.set(sub, S);
      const leaves = targetLeaves(target).sort((a, b) => Number(a.cond.includes('types')) - Number(b.cond.includes('types')));
      S.declared = [...new Set(leaves.map((l) => l.file))].filter((f) => !isDts(f));
      if (!S.declared.length) S.declared = [...new Set(leaves.map((l) => l.file))];
      // A subpath that publishes a data file (./package.json, a stylesheet): nothing to read, and not a missing entry.
      S.data = S.declared.length > 0 && S.declared.every((f) => /\.(json|css|scss|wasm|node|md|txt|svg|html)$/i.test(f));
      if (S.pattern || S.closed) continue;
      for (const l of leaves) {
        const r = io.resolve(P.root + l.file.replace(/^\.\//, ''));
        if (r && !S.files.includes(r)) S.files.push(r);
        if (ex == null && S.files.length) break;      // no map: main, else index.js — the first that is there
      }
      if (ex == null && !j.module && !j.main) S.declared = ['./index.js'];
      else if (ex == null) S.declared = [j.module, j.main].filter((x) => typeof x === 'string' && x);
      if (!S.files.length) continue;
      const got = readEntry(io, S.files, cache);
      Object.assign(S, { names: got.names, opaque: got.opaque, cjs: got.cjs, esm: got.esm, minified: got.minified, left: got.left, external: [...got.external] });
      for (const [name, d] of S.names) {
        records.push({ name, library: P.name, package: sub === '.' ? P.name : `${P.name}/${sub.slice(2)}`, sub,
          tier: d.tier, defSite: { file: d.file, line: d.line }, declSite: null, dottedPath: jsUsedKey(sub, name), idiom: d.idiom });
      }
    }
  }
  return { jsFiles, packages, byName, fileLibrary, records, io, cache };
}

/** The join context for a provider index. */
export function buildJsJoinContext(B) {
  const x = extractJsExports(B);
  return { B, x, io: x.io, cache: x.cache, live: new Map() };
}

const isJsRow = (r) => r && r.lang === 'js' && !r.relative && !r.url;

// ---------------------------------------------------------------------------
// Member access (exports-catalog-javascript-member-access). An import that binds a
// module whole (`import * as z`, `const c = require()`, a default import) names no
// export; what the file then uses through the bound name does. These rows are made
// for the joins only: the import census and the bill of materials count import
// statements, and are not given them.
// ---------------------------------------------------------------------------

/** Comments and the insides of strings blanked, offsets and newlines kept; `${ }` in a template stays code. */
function blankForScan(text) {
  const a = text.split('');
  const n = a.length;
  const blank = (i) => { if (a[i] !== '\n') a[i] = ' '; };
  const stack = [];   // 't' inside a template's text, a number = brace depth inside ${ }
  let i = 0;
  const str = (q) => { i++; while (i < n && text[i] !== q && text[i] !== '\n') { if (text[i] === '\\') { blank(i); i++; } if (i < n) blank(i); i++; } i++; };
  const tmpl = () => {
    while (i < n && text[i] !== '`') {
      if (text[i] === '\\') { blank(i); i++; if (i < n) blank(i); i++; continue; }
      if (text[i] === '$' && text[i + 1] === '{') { i += 2; stack.push(0); return; }
      blank(i); i++;
    }
    i++;
  };
  while (i < n) {
    const c = text[i]; const d = text[i + 1];
    if (c === '/' && d === '/') { while (i < n && text[i] !== '\n') { blank(i); i++; } continue; }
    if (c === '/' && d === '*') { const e = text.indexOf('*/', i + 2); const end = e < 0 ? n : e + 2; while (i < end) { blank(i); i++; } continue; }
    if (c === '"' || c === "'") { str(c); continue; }
    if (c === '`') { i++; tmpl(); continue; }
    if (stack.length) {
      if (c === '{') stack[stack.length - 1]++;
      else if (c === '}') { if (stack[stack.length - 1] === 0) { stack.pop(); i++; tmpl(); continue; } stack[stack.length - 1]--; }
    }
    i++;
  }
  return a.join('');
}

const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const IDENT = /^[A-Za-z_$][\w$]*$/;

/** Is `local` declared again, taken as a parameter, or assigned anywhere in the file other than at its own binding? */
function reboundElsewhere(text, starts, local, ownLine) {
  const e = reEsc(local);
  let m;
  const decl = new RegExp(`\\b(?:const|let|var|function\\*?|class)\\s+${e}(?![\\w$])`, 'g');
  while ((m = decl.exec(text))) if (lineAt(starts, m.index) !== ownLine) return true;
  const assign = new RegExp(`(?<![\\w$.])${e}\\s*(?:=(?![=>])|\\+\\+|--|[-+*/|&?]{1,2}=)`, 'g');
  while ((m = assign.exec(text))) if (lineAt(starts, m.index) !== ownLine) return true;
  if (new RegExp(`(?<![\\w$.])${e}\\s*=>`).test(text)) return true;
  const isParam = (list) => list.split(',').some((p) => new RegExp(`^\\s*(?:\\.\\.\\.)?${e}(?![\\w$])`).test(p) || new RegExp(`[{,:\\[]\\s*${e}\\s*[},\\]=]`).test(p));
  const lists = /(?:\bfunction\*?\s*[\w$]*\s*|\bcatch\s*|(?<![\w$.])(?!(?:if|for|while|switch|return|await|typeof|new|in|of|do|else|void|delete|yield|throw|case|with)\b)[\w$]+\s*(?=\([^()]*\)\s*\{))\(([^()]*)\)|\(([^()]*)\)\s*(?::[^=;{}()]*)?=>/g;
  while ((m = lists.exec(text))) if ((m[1] ?? m[2]).includes(local) && isParam(m[1] ?? m[2])) return true;
  return false;
}

/**
 * The members used through each bound module name of an index's JS import rows.
 * { rows: one row per (file, bound name, member) at its first use, with `member: true`,
 *         `via` (the bound name), `viaKind` ('namespace' | 'require' | 'default' | 'named'),
 *         `viaName` (the imported name, for 'named') and `uses`;
 *   replaced: the whole-module rows every use of which was followed (namespace and require only);
 *   kept: the other whole-module rows -> why each stays ('partly' | 'only' | 'unused' | 'shadowed');
 *   stats: { bindings, followed, partly, wholeOnly, unused, shadowed } over namespace and require bindings }.
 * The rows given are not changed.
 */
export function jsMemberRows(index, rows) {
  const out = []; const replaced = new Set(); const kept = new Map();
  const stats = { bindings: 0, followed: 0, partly: 0, wholeOnly: 0, unused: 0, shadowed: 0, memberRows: 0 };
  const byFile = new Map();
  for (const r of rows || []) {
    if (!isJsRow(r) || r.typeOnly || r.reexport || r.member) continue;
    let kind = null;
    if (r.star && r.alias) kind = 'namespace';
    else if (r.star) continue;
    else if (r.name === 'default' && r.alias) kind = 'default';
    else if (!r.name && r.alias) kind = 'require';
    else if (r.name && r.name !== 'default') kind = 'named';
    if (!kind) continue;
    const local = r.alias || r.name;
    if (!IDENT.test(local)) continue;
    if (!byFile.has(r.file)) byFile.set(r.file, []);
    byFile.get(r.file).push({ r, kind, local });
  }
  for (const [file, binds] of byFile) {
    const lines = index.fileLines && index.fileLines.get(file);
    if (!lines) continue;
    const raw = lines.map((l) => String(l || '').replace(/\r+$/, '')).join('\n');
    if (lines.some((l) => (l || '').length > MINIFIED_LINE)) continue;   // a bundle: one-letter names, nothing to follow
    const text = blankForScan(raw);
    const starts = lineStarts(text);
    // Import and re-export statements: a name inside one is its binding, not a use.
    const stmts = [];
    const st = /^[ \t]*(?:import|export)\b[^;]*?\bfrom\s*(['"])\s*\1|^[ \t]*import\s*(['"])\s*\2/gm;
    let sm;
    while ((sm = st.exec(text))) stmts.push([sm.index, sm.index + sm[0].length]);
    const inStmt = (off) => stmts.some(([a, b]) => off >= a && off < b);
    const seen = new Set();
    for (const { r, kind, local } of binds) {
      const key = `${local}\n${r.module}\n${kind}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const whole = kind === 'namespace' || kind === 'require';
      if (whole) stats.bindings++;
      if (reboundElsewhere(text, starts, local, r.line)) { if (whole) { stats.shadowed++; kept.set(r, 'shadowed'); } continue; }
      const members = new Map();   // name -> { line, uses }
      const take = (name, off) => { const e = members.get(name); if (e) e.uses++; else members.set(name, { line: lineAt(starts, off), uses: 1 }); };
      let wholeUses = 0;
      const re = new RegExp(`(?<![\\w$])${reEsc(local)}(?![\\w$])`, 'g');
      let m;
      while ((m = re.exec(text))) {
        const at = m.index;
        if (text[at - 1] === '.') { if (text.slice(at - 3, at) === '...') wholeUses++; continue; }   // a.z is another thing's property; ...z spreads it
        if (inStmt(at)) continue;
        if (kind === 'require' && lineAt(starts, at) === r.line && /(?:const|let|var)\s+$/.test(text.slice(Math.max(0, at - 12), at))) continue;
        const after = text.slice(at + local.length, at + local.length + 120);
        const before = text.slice(Math.max(0, at - 300), at);
        let mm;
        if ((mm = /^\s*(?:\?\.|\.)\s*([A-Za-z_$][\w$]*)/.exec(after))) { take(mm[1], at); continue; }
        if ((mm = /^\s*\[\s*(['"])/.exec(after))) {
          const open = at + local.length + mm[0].length;
          const close = raw.indexOf(mm[1], open);
          const name = close > open ? raw.slice(open, close) : '';
          if (IDENT.test(name) && /^\s*\]/.test(text.slice(close + 1, close + 8))) { take(name, at); continue; }
          wholeUses++; continue;
        }
        if ((mm = /(?:const|let|var)\s*\{([^{}]*)\}\s*=\s*$/.exec(before)) && !/^\s*[.[(]/.test(after)) {
          for (const piece of mm[1].split(',')) {
            const p = piece.trim();
            if (!p) continue;
            const q = /^([A-Za-z_$][\w$]*)/.exec(p);
            if (p.startsWith('...') || !q) { wholeUses++; continue; }
            take(q[1], at);
          }
          continue;
        }
        if (/^\s*:(?!:)/.test(after) && /[{,]\s*$/.test(before)) continue;   // { z: 1 } — a key that happens to be the same word
        wholeUses++;
      }
      if (whole) {
        if (!members.size && !wholeUses) { stats.unused++; kept.set(r, 'unused'); }
        else if (!members.size) { stats.wholeOnly++; kept.set(r, 'only'); }
        else if (wholeUses) { stats.partly++; kept.set(r, 'partly'); }
        else { stats.followed++; replaced.add(r); }
      }
      for (const [name, e] of members) {
        out.push({ target: `${r.module}.${name}`, file, line: e.line, module: r.module, name, alias: null, relative: false, star: false, lang: 'js',
          member: true, via: local, viaKind: kind, uses: e.uses, ...(kind === 'named' ? { viaName: r.name } : {}) });
      }
    }
  }
  stats.memberRows = out.length;
  return { rows: out, replaced, kept, stats };
}

/** The rows a join reads: the import rows, less the whole-module rows that were followed in full, plus the member rows. */
export function withJsMembers(index, rows) {
  const got = jsMemberRows(index, rows);
  const stay = (rows || []).filter((r) => !got.replaced.has(r)).map((r) => (got.kept.has(r) ? { ...r, wholeUse: got.kept.get(r) } : r));
  return { rows: [...stay, ...got.rows], stats: got.stats };
}

/** Said under a join: what was followed through bound names, in numbers. '' when the index binds no module whole. */
/** What is true of every run about members; in the guide since 2026-12-31, and no longer printed with the counts. */
export const JS_MEMBER_RULES = 'A member is one site per file that uses it. A member that is not among the exports is listed at package level: it may be a property of an exported value ' +
  '(chalk.red, program.option), and those are not read. A name is followed within its file only.';
export function jsMemberNote(stats) {
  if (!stats || !stats.bindings) return '';
  const n = (k) => stats[k] || 0;
  const parts = [
    n('followed') ? `${n('followed')} followed to the members used` : '',
    n('partly') ? `${n('partly')} followed in part (the name is also passed, called or re-exported whole: its package-level row stays)` : '',
    n('wholeOnly') ? `${n('wholeOnly')} only used whole (called, passed, constructed)` : '',
    n('unused') ? `${n('unused')} never used in the file` : '',
    n('shadowed') ? `${n('shadowed')} not followed because the name is declared again, taken as a parameter or assigned in the file` : '',
  ].filter(Boolean);
  return `Members: of ${stats.bindings} name(s) bound to a whole module (import * as x, const x = require()), ${parts.join('; ')}.`;
}

/** Which form an import row is, for the package-level verdict's wording. */
function bindingReason(row) {
  if (row.wholeUse) return `whole-${row.wholeUse}`;   // a row that has been through withJsMembers says why it stays
  if (row.star && row.alias) return 'namespace';
  if (row.star) return 'star';
  return 'module';
}

/**
 * Judge a name against one readable subpath.
 * S: { has(name) -> { tier, defSite }|null, opaque, cjs, esm, minified, left, external }.
 */
function judgeName(S, row, base) {
  if (row.member) return judgeMember(S, row, base);
  if (!row.name) return { ...base, verdict: 'bound', reason: bindingReason(row) };
  const hit = S.get(row.name);
  if (hit) return { ...base, verdict: 'resolved', name: row.name, tier: hit.tier, defSite: hit.defSite };
  // A type lives in declarations (.d.ts), which are not read: not judged, never "not found".
  if (row.typeOnly) return { ...base, verdict: 'bound', reason: 'type', name: row.name };
  if (row.name === 'default') {
    // A default import of a CommonJS module is its module.exports, whatever it assigned.
    if (S.cjs || !S.esm) return { ...base, verdict: 'resolved', name: 'default', tier: 'declared', defSite: S.entrySite, interop: true };
    return { ...base, verdict: 'notfound', reason: 'default', name: 'default' };
  }
  // Not listed. Say "not found" only where the listing can be complete.
  if (S.opaque) return { ...base, verdict: 'bound', reason: 'opaque', name: row.name };
  if (S.minified) return { ...base, verdict: 'bound', reason: 'minified', name: row.name };
  if (S.left || S.external) return { ...base, verdict: 'bound', reason: 'incomplete', name: row.name };
  if (!S.cjs && !S.esm) return { ...base, verdict: 'bound', reason: 'unread', name: row.name };
  // TypeScript lets a type be imported without the word `type`; from a .ts file a
  // missing name may be one. From JavaScript it cannot be.
  if (/\.[cm]?tsx?$/i.test(row.file || '') && !S.tsSource) return { ...base, verdict: 'bound', reason: 'maybe-type', name: row.name };
  return { ...base, verdict: 'notfound', reason: 'name', name: row.name };
}

/**
 * Judge a member used through a bound name (a row of jsMemberRows). null = no row to report:
 * the member hangs off a value, not off a module, and the properties of a value are not read.
 * A member that is not among the exports is never "not found": it may be such a property.
 */
function judgeMember(S, row, base) {
  const b = { ...base, member: true, via: row.via };
  const dflt = row.viaKind === 'default' ? S.get('default') : null;
  if (row.viaKind === 'named' || (dflt && dflt.members)) {
    // `import { z } from "p"; z.object`: followed only where the exported `z` is a whole module of p.
    const viaName = row.viaKind === 'named' ? row.viaName : 'default';
    const ns = S.get(viaName);
    if (!ns || !ns.members) return null;
    const nb = { ...b, name: `${viaName}.${row.name}`, under: viaName };
    const site = ns.members(row.name);
    if (site) return { ...nb, verdict: 'resolved', tier: ns.tier, defSite: site };
    if (/\.[cm]?tsx?$/i.test(row.file || '') && !S.tsSource) return { ...nb, verdict: 'bound', reason: 'maybe-type' };
    return { ...nb, verdict: 'bound', reason: ns.membersPartial ? 'incomplete' : 'member' };
  }
  // A default import is the module itself only for a CommonJS module; the default export of
  // an ES module is one value, and what hangs off it is not an export.
  if (row.viaKind === 'default' && S.esm && !S.cjs) return null;
  const v = judgeName(S, { ...row, member: false }, b);
  return v.verdict === 'notfound' ? { ...v, verdict: 'bound', reason: 'member' } : v;
}

/** Match a subpath against the keys of an exports map. { key, star } or null. */
function matchSubpath(keys, sub) {
  if (keys.includes(sub)) return { key: sub, star: null };
  let best = null;
  for (const k of keys) {
    const at = k.indexOf('*'); if (at < 0) continue;
    const pre = k.slice(0, at); const post = k.slice(at + 1);
    if (sub.startsWith(pre) && sub.endsWith(post) && sub.length >= pre.length + post.length) {
      if (!best || pre.length > best.pre.length) best = { key: k, star: sub.slice(pre.length, sub.length - post.length), pre };
    }
  }
  return best && { key: best.key, star: best.star };
}

const siteOf = (d) => `${d.file}:${d.line}`;
const liveSubpath = (ctx, key, files, tierOverride) => {
  if (ctx.live.has(key)) return ctx.live.get(key);
  const got = readEntry(ctx.io, files, ctx.cache);
  if (tierOverride) for (const d of got.names.values()) d.tier = tierOverride;
  ctx.live.set(key, got);
  return got;
};
const readable = (agg, files) => ({
  get: (n) => {
    const d = agg.names.get(n);
    return d ? { tier: d.tier, defSite: siteOf(d), ...(d.members ? { members: (m) => (d.members.has(m) ? siteOf(d.members.get(m)) : null), membersPartial: !!d.membersPartial } : {}) } : null;
  },
  opaque: agg.opaque, cjs: agg.cjs, esm: agg.esm, minified: agg.minified, left: agg.left,
  external: Array.isArray(agg.external) ? agg.external.length : agg.external.size, entrySite: `${files[0]}:1`,
  tsSource: /\.[cm]?tsx?$/i.test(files[0]),   // TypeScript source declares its types where it exports them
});

/**
 * Judge one import row of A against provider index B (live: files are read).
 * null = not a package B declares. Otherwise
 * { verdict: 'resolved'|'bound'|'unexposed'|'noentry'|'notfound', package, subpath, name?, tier?, defSite?, reason?, ... }.
 */
export function classifyJsImport(ctx, row) {
  if (!isJsRow(row)) return null;
  const sp = splitJsSpecifier(row.module);
  if (!sp) return null;
  const P = ctx.x.byName.get(sp.pkg);
  if (!P) return null;
  const base = { package: P.name, version: P.version, subpath: sp.sub, spec: row.module, name: row.name || null };
  if (P.hasMap) {
    const m = matchSubpath([...P.subpaths.keys()], sp.sub);
    const S = m && P.subpaths.get(m.key);
    if (!S || S.closed) {
      return { ...base, verdict: 'unexposed', fileInIndex: !!ctx.io.resolve(P.root + sp.sub.slice(2)), closed: !!(S && S.closed) };
    }
    if (S.pattern) {
      const files = [];
      for (const d of S.declared) { const r = ctx.io.resolve(P.root + d.replace(/^\.\//, '').replace('*', m.star)); if (r && !files.includes(r)) files.push(r); }
      if (!files.length) return { ...base, verdict: 'noentry', declared: S.declared.map((d) => d.replace('*', m.star)), pattern: m.key };
      return judgeName(readable(liveSubpath(ctx, `${P.name}\n${sp.sub}`, files), files), row, { ...base, pattern: m.key });
    }
    if (S.data) return { ...base, verdict: 'bound', reason: 'data' };
    if (!S.files.length) return { ...base, verdict: 'noentry', declared: S.declared };
    return judgeName(readable(S, S.files), row, base);
  }
  if (sp.sub === '.') {
    const S = P.subpaths.get('.');
    if (!S.files.length) return { ...base, verdict: 'noentry', declared: S.declared };
    return judgeName(readable(S, S.files), row, { ...base, noMap: true });
  }
  // No exports map: every file of the package is importable, and the subpath is a path.
  const r = ctx.io.resolve(P.root + sp.sub.slice(2));
  if (!r) return { ...base, verdict: 'noentry', declared: [sp.sub], noMap: true, reason: 'file' };
  return judgeName(readable(liveSubpath(ctx, `${P.name}\n${sp.sub}`, [r], 'heuristic'), [r]), row, { ...base, noMap: true });
}

/** The verdicts of a JS join, in the order they are printed, with glyph and heading. */
export const JS_VERDICTS = [
  ['resolved', ' ', 'resolved'],
  ['bound', 'P', 'package level'],
  ['unexposed', 'U', 'not exposed'],
  ['noentry', 'N', 'entry not in the index'],
  ['notfound', '?', 'not found'],
];

/** Said once under a join: what "entry not in the index" means, and the usual cause. */
export const JS_NOENTRY_NOTE = '"entry not in the index" (N): the package is declared and the file its package.json names is not in that index. ' +
  'It is not "not found". The usual cause: the indexer leaves out dist/, build/, vendor/ and node_modules/ directories, and published packages keep their code in dist/. ' +
  'No build option includes them (--include-vendored is for --candidates only); to read that code, build an index from inside the directory (--build-index <pkg>/dist).';

/** One joined row's key and the text of its name column: a name, or the specifier when no name is judged. */
export function jsRowIdentity(v) {
  const whole = v.verdict === 'unexposed' || v.verdict === 'noentry' || !v.name;
  // A member that was not judged (the package exports one value, the entry is minified, ...) keeps its name: it is what was used.
  const named = v.member && v.name;
  return { key: [v.package, v.spec, whole && !named ? '*' : v.name, v.verdict, v.reason || ''].join(' '), display: whole && !named ? v.spec : v.name };
}

/** What a verdict says after the name, in words a reader can act on. */
/**
 * What the short reason on a row stands for, in full: the text the rows carried until 2026-12-31, word for word.
 * The guide (docs/CODEEXAM_IMPORTS_EXPORTS_BOM.md, "Reading the marks of --imports and --imports-from") carries
 * each, and test_imports_rows_short_reasons.js holds it to this table.
 */
export const JS_REASON_FULL = {
  pattern: 'exposed by a pattern of the exports map; a catalog holds no names for it (--imports-from reads the file)',
  path: 'a file path into a package with no exports map; not catalogued (--imports-from reads the file)',
  'whole-partly': 'the module is bound to a name that is also passed, called or re-exported whole; the members it uses are listed by name',
  'whole-only': 'the module is bound to a name that is only used whole: called, passed, constructed or re-exported',
  'whole-unused': 'the module is bound to a name that the file never uses',
  'whole-shadowed': 'the module is bound to a name that the file declares again, takes as a parameter or assigns; its members are not followed',
  member: 'not among the exports of the package; it may be a property of an exported value, and those are not read',
  'maybe-type': 'not among the exported values; in TypeScript it may be a type, and declarations (.d.ts) are not read',
  incomplete: 'not judged: the entry re-exports files or packages that are not in the index',
  opaque: 'not judged: the package exports one value, and its properties are not read',
};

/** Said once under the rows of --imports <catalog>: the rows a catalog cannot judge by name, and what can. null when none. */
export function jsCatalogBlindNote(rows) {
  const n = (rows || []).filter((j) => j.js && (j.reason === 'pattern' || j.reason === 'path')).length;
  return n ? `${n} row(s) name a file a catalog holds no names for (a pattern, or a path into a package with no exports map): --imports-from <library index> reads the file.` : null;
}

export function describeJsVerdict(v) {
  const used = !v.member ? '' : v.under ? (v.via !== v.under ? `  (used as ${v.via}.${v.name.slice(v.under.length + 1)})` : '') : `  (used as ${v.via}.${v.name})`;
  const from = (v.subpath !== '.' ? `  (from ${v.spec})` : '') + used;
  const tier = { declared: 'A', promoted: 'B', heuristic: 'C' }[v.tier] || '?';
  switch (v.verdict) {
    case 'resolved':
      return `->  ${v.defSite} (tier ${tier})${v.interop ? '  (the module.exports value, as default)' : ''}${v.noMap && v.tier === 'heuristic' ? '  (a file reached by path; the package has no exports map)' : ''}${from}`;
    case 'unexposed':
      return `(not exposed by ${v.package}'s exports map${v.closed ? ': mapped to null' : ''}` +
        `${v.fileInIndex === true ? '; the file is in the index' : v.fileInIndex === false ? '; no such file in the index' : ''})`;
    case 'noentry':
      return v.reason === 'file' ? `(no file ${v.subpath} of ${v.package} in this index)`
        : `(entry not in this index: ${(v.declared || [])[0] || 'none named'}${(v.declared || []).length > 1 ? `, +${v.declared.length - 1}` : ''})`;
    case 'notfound':
      return v.reason === 'default' ? `(${v.spec} is an ES module with no default export)` : `(not exported by ${v.spec})`;
    default: {
      const why = {
        namespace: 'the whole module is bound to a name',
        module: 'the whole module is bound',
        // A few words on the row (imports-rows-short-reasons, 2026-12-31); the sentence each stands for is
        // JS_REASON_FULL below, carried by the guide.
        'whole-partly': 'bound whole, also used whole; members listed by name',
        'whole-only': 'bound whole, only used whole',
        'whole-unused': 'bound whole, never used',
        'whole-shadowed': 'bound whole, name declared again; members not followed',
        star: 're-exported whole',
        member: v.under ? `not among the names under ${v.under}` : `not an export of ${v.spec}; may be a property of one`,
        opaque: `not judged: ${v.package} exports one value`,
        type: 'a type: declarations (.d.ts) are not read',
        'maybe-type': 'not an exported value; may be a type',
        minified: 'not judged: the entry is minified',
        incomplete: 'not judged: the entry re-exports what is not in the index',
        data: 'a data file, not code',
        unread: 'not judged: the entry has no export statement the reader knows',
        pattern: `pattern ${v.pattern}: no names in a catalog`,
        path: 'file path; the package has no exports map',
      }[v.reason] || 'package level';
      return `(${why})${v.name ? from : ''}`;
    }
  }
}

// ---------------------------------------------------------------------------
// Catalog: the entries a JS index contributes, and the join against baked data.
// ---------------------------------------------------------------------------

export const JS_KEY = 'js:';
export const isJsEntry = (entry) => !!entry && entry.language === 'js';

/**
 * `js:<name>` -> { language: 'js', name, version, index, module, hasExportsMap, exportCount,
 *   subpaths: { <sub>: { declared, inIndex, pattern?, closed?, opaque?, cjs?, esm?, minified?, incomplete? } },
 *   packages: { <sub>: { <name>: { tier, defSite, dottedPath, idiom } } } }.
 * `packages` is keyed by subpath so the catalog's shared bookkeeping (export names,
 * carrying who-uses data across emits) reads it as it reads the other languages.
 */
export function jsCatalogEntries(index, { indexName = null, importsReader = null, extracted = null } = {}) {
  const x = extracted || extractJsExports(index);
  const idx = indexName || index.indexPath;
  const libs = {};
  for (const P of x.packages) {
    const e = (libs[JS_KEY + P.name] = {
      language: 'js', name: P.name, version: P.version, index: idx, module: P.root.replace(/\/$/, ''),
      ...(importsReader ? { importsReader } : {}),
      hasExportsMap: P.hasMap, ...(P.private ? { private: true } : {}), ...(P.otherCopies ? { otherCopies: P.otherCopies } : {}),
      exportCount: 0, subpaths: {}, packages: {},
    });
    for (const [sub, S] of P.subpaths) {
      e.subpaths[sub] = {
        declared: S.declared, inIndex: S.files.length > 0,
        ...(S.pattern ? { pattern: true } : {}), ...(S.closed ? { closed: true } : {}), ...(S.data ? { data: true } : {}),
        ...(S.opaque ? { opaque: true } : {}), ...(S.cjs ? { cjs: true } : {}), ...(S.esm ? { esm: true } : {}),
        ...(S.minified ? { minified: true } : {}), ...(S.left || S.external.length ? { incomplete: true } : {}),
        ...(S.files.length ? { entry: S.files[0] } : {}),
      };
      if (!S.names.size) continue;
      const pk = (e.packages[sub] = {});
      for (const [name, d] of S.names) {
        pk[name] = { tier: d.tier, defSite: siteOf(d), dottedPath: jsUsedKey(sub, name), idiom: d.idiom,
          // The names under `export * as name from`: what `name.member` in an importing file is judged against.
          ...(d.members ? { members: Object.fromEntries([...d.members].map(([mn, md]) => [mn, siteOf(md)])), ...(d.membersPartial ? { membersPartial: true } : {}) } : {}) };
        e.exportCount++;
      }
    }
  }
  return libs;
}

/** Every key who-uses data can be recorded under for a JS entry: its names, and each subpath as a whole. */
export function jsExportKeys(entry) {
  const keys = new Set();
  for (const sub of Object.keys((entry && entry.subpaths) || {})) keys.add(jsUsedKey(sub, null));
  for (const [sub, pk] of Object.entries((entry && entry.packages) || {})) {
    for (const [n, d] of Object.entries(pk)) {
      keys.add(jsUsedKey(sub, n));
      // The names under an exported name that is a whole module: `z.object` is credited as such.
      for (const m of Object.keys((d && d.members) || {})) keys.add(jsUsedKey(sub, `${n}.${m}`));
    }
  }
  return keys;
}

/** Judge one import row against a catalog's JS entries. null = no catalogued package of that name. */
export function classifyJsAgainstCatalog(catalog, row) {
  if (!isJsRow(row)) return null;
  const sp = splitJsSpecifier(row.module);
  if (!sp) return null;
  const key = JS_KEY + sp.pkg;
  const e = catalog && catalog.libraries && catalog.libraries[key];
  if (!isJsEntry(e)) return null;
  const base = { library: key, package: e.name, version: e.version, subpath: sp.sub, spec: row.module, name: row.name || null };
  const subs = e.subpaths || {};
  let meta;
  if (e.hasExportsMap) {
    const m = matchSubpath(Object.keys(subs), sp.sub);
    meta = m && subs[m.key];
    if (!meta || meta.closed) return { ...base, verdict: 'unexposed', closed: !!(meta && meta.closed) };
    // A pattern is exposed; a catalog holds no file to read the names from.
    if (meta.pattern) return { ...base, verdict: 'bound', reason: 'pattern', pattern: m.key };
  } else {
    if (sp.sub !== '.') return { ...base, verdict: 'bound', reason: 'path', noMap: true };
    meta = subs['.'];
    base.noMap = true;
  }
  if (meta && meta.data) return { ...base, verdict: 'bound', reason: 'data' };
  if (!meta || !meta.inIndex) return { ...base, verdict: 'noentry', declared: (meta && meta.declared) || [] };
  const pk = (e.packages && e.packages[sp.sub]) || {};
  return judgeName({
    get: (n) => (pk[n] ? { tier: pk[n].tier, defSite: pk[n].defSite,
      ...(pk[n].members ? { members: (m) => (Object.prototype.hasOwnProperty.call(pk[n].members, m) ? pk[n].members[m] : null), membersPartial: !!pk[n].membersPartial } : {}) } : null),
    opaque: !!meta.opaque, cjs: !!meta.cjs, esm: !!meta.esm, minified: !!meta.minified, left: meta.incomplete ? 1 : 0, external: 0,
    entrySite: `${meta.entry || ''}:1`, tsSource: /\.[cm]?tsx?$/i.test(meta.entry || ''),
  }, row, base);
}

/**
 * Credit an index's JS imports to the catalogued packages they name: a resolved name
 * under its own key, anything judged at package level (and a package whose entry is not
 * in the index) under the subpath as a whole. Not found and not exposed are not credited.
 * A package's own files are not its users; another package of the SAME index is, as
 * `<index> :: <its package>`. Files under node_modules of an index that does not provide
 * the package are a dependency's imports, not the project's, and are left out.
 */
export function annotateUsedByJs(catalog, indexName, importRows, fileLibrary = null) {
  const libs = (catalog && catalog.libraries) || {};
  for (const row of importRows) {
    if (!isJsRow(row)) continue;
    const v = classifyJsAgainstCatalog(catalog, row);
    if (!v || v.verdict === 'notfound' || v.verdict === 'unexposed') continue;
    const entry = libs[v.library];
    const copy = entry.index === indexName || (entry.alsoProvidedBy || []).includes(indexName);
    const userLib = fileLibrary ? fileLibrary.get(row.file) || fileLibrary.get(norm(row.file)) || null : null;
    if (copy && (!userLib || userLib === entry.name)) continue;
    if (!copy && /(^|\/)node_modules\//.test(norm(row.file))) continue;
    const who = copy ? `${indexName} :: ${userLib}` : indexName;
    const key = jsUsedKey(v.subpath, v.verdict === 'resolved' ? v.name : null);
    entry.usedBy ||= {};
    const m = (entry.usedBy[key] ||= {});
    m[who] = (m[who] || 0) + 1;
  }
  return catalog;
}
