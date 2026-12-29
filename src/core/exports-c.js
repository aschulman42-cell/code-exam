// Copyright (c) 2026 Andrew Schulman. All rights reserved.
// exports-c.js — reads what a C or C++ codebase offers through its headers, names its libraries by directory, and joins #include to them

/**
 * exports-c.js — C/C++ exports and the include join (exports-catalog-c-cpp).
 *
 * C has no library manifest and no export keyword, so nothing here is declared
 * the way a Python `__all__` or a package.json `exports` map is. What the code
 * does carry is evidence, of three strengths, and every row says which:
 *
 *   A (declared)   a name in the header carries an export marker:
 *                  `__declspec(dllexport|dllimport)`, a visibility attribute,
 *                  or a macro that expands to one (LLAMA_API, ZEXTERN). Those
 *                  names are listed; unmarked prototypes are not.
 *   B (promoted)   the header is published: it sits under an `include/`
 *                  directory, or a build file names it in a header list
 *                  (`HEADERS = a.h b.h`, automake `_HEADERS`) or an install rule
 *                  (CMake `install(FILES ...)`, `PUBLIC_HEADER`).
 *   C (heuristic)  the header is included from outside its own directory.
 *
 * A header with none of these is internal and is not an export. A `.def`
 * file's EXPORTS list gives names of its own, at tier A, for its directory.
 *
 * A LIBRARY is the directory a header lives in, labelled by a build file where
 * one names it (a CMake `add_library` target in the nearest CMakeLists.txt at
 * or above the directory, or the `LIBRARY` line of a `.def` in it).
 *
 * An #include is joined to a HEADER, never to a function of it. A quoted
 * include is tried relative to the including file; otherwise the header is the
 * one file whose path ends with the included name. Several such files is the
 * verdict "ambiguous", with the candidates; nothing is guessed. Include paths
 * from build files (-I, target_include_directories) are not read, so "one
 * file" means one candidate, not proof that the compiler picks it. An
 * angle-bracket include of a system header name is left to the system.
 *
 * Measured before building, on 25 indexes (2026-12-27): of 226,034 include
 * sites 65% match one file of their own index, 2% several, 33% none; an export
 * macro marks names in 13 indexes, an include/ directory exists in 12.
 */

import { extractCImports, isCFile, isObjcSourceFile, isSystemHeaderName, dynamicLoads, corpusFacts } from './imports.js';
import { objcHeaderPaths, headerLinkStubs } from './exports-objc.js';

const norm = (p) => String(p).replace(/\\/g, '/');
const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const baseOf = (p) => p.slice(p.lastIndexOf('/') + 1);
const tidy = (p) => { const s = []; for (const x of p.split('/')) { if (x === '..') s.pop(); else if (x !== '.' && x !== '') s.push(x); } return s.join('/'); };

export const isCHeader = (p) => /\.(?:h|hh|hpp|hxx|h\+\+|inl|ipp|tcc)$/i.test(p);
const RAW_MARKER = /__declspec\s*\(\s*dll(?:export|import)\s*\)|__attribute__\s*\(\s*\(\s*(?:visibility\s*\(\s*"default"\s*\)|dll(?:export|import))\s*\)\s*\)/;
const RAW_MARKER_G = new RegExp(RAW_MARKER.source, 'g');
// Makefile variables that list headers a build installs: `HEADERS`, an install-ish
// prefix, or automake's `<dir>include_HEADERS`. A list of headers that are NOT
// installed (`noinst_HEADERS`, `SKIPHEADERS`, `EXTRA_HEADERS`, `check_HEADERS`,
// generated-table lists) is not evidence that a header is public and is not read.
const PUBLISHING_VAR = /^(?:(?:nobase_|dist_|nodist_)*[a-z0-9]*include_|PUBLIC_|INSTALL_|INST_|ARCH_|BUILT_)?HEADERS(?:-\$\([\w-]+\))?$/;
// Words that can stand where a name is expected and are not one.
const NOT_A_NAME = new Set(('extern static inline const volatile unsigned signed struct class union enum typedef void int char short long float double ' +
  'bool auto register restrict noexcept constexpr virtual explicit friend template typename operator sizeof return if while for switch').split(' '));

/** Logical lines: a `\` continuation is joined; each carries the number of its first physical line. */
function logicalLines(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    let s = String(lines[i] || '').replace(/\r+$/, ''); const at = i + 1;
    let guard = 0;
    // A Makefile header list runs to a hundred continued lines (ffmpeg's libavutil); the bound only stops a runaway.
    while (s.endsWith('\\') && i + 1 < lines.length && guard++ < 5000) s = s.slice(0, -1) + ' ' + String(lines[++i] || '').replace(/\r+$/, '');
    out.push([s, at]);
  }
  return out;
}

/** The name a marked declaration declares, or null. */
function declaredName(stmt, macros) {
  let s = stmt.replace(/\/\*.*?\*\//g, ' ').replace(/\/\/.*$/, ' ').replace(RAW_MARKER_G, ' ');
  s = s.replace(/__attribute__\s*\(\(.*?\)\)/g, ' ').replace(/\[\[.*?\]\]/g, ' ');
  // An export macro may take arguments: FOO_API(int) name(...). Drop the macro word, keep what follows.
  const isMacro = (w) => macros.has(w);
  // class / struct / enum / union NAME
  const agg = /\b(?:class|struct|union|enum(?:\s+class)?)\s+((?:[A-Za-z_]\w*\s+)*)([A-Za-z_]\w*)\s*(?:final\s*)?[:;{]/.exec(s);
  if (agg) {
    const words = (agg[1] + agg[2]).trim().split(/\s+/).filter((w) => !isMacro(w));
    if (words.length) return words[words.length - 1];
  }
  // A function: the identifier before the first '('; a K&R wrapper macro (OF, P, ARGS) is stepped over.
  const paren = s.indexOf('(');
  const head = paren >= 0 ? s.slice(0, paren) : s.replace(/[=;\[{].*$/, '');
  const all = head.match(/[A-Za-z_~][\w:~]*/g) || [];
  const ids = all.filter((w) => !isMacro(w) && !NOT_A_NAME.has(w));
  if (!ids.length) return null;
  let name = ids[ids.length - 1];
  if (paren >= 0 && /^(?:OF|P|PARAMS|ARGS|_ANSI_ARGS_|__P)$/.test(name) && ids.length > 1) name = ids[ids.length - 2];
  if (name === 'operator' || /^\d/.test(name)) return null;
  // `NAME(` with nothing before it but the marker is a macro call, not a declaration.
  return all.length >= 3 || (all.length === 2 && !all.some(isMacro)) || paren < 0 ? name.replace(/^.*::/, '') : null;
}

const cache = new WeakMap();

/** Every #include of the index's C files, quoted ones too, with file paths normalized. */
export function cIncludeRows(index) {
  let c = cache.get(index); if (!c) { c = {}; cache.set(index, c); }
  if (c.rows) return c.rows;
  const rows = [];
  for (const [fpRaw, lines] of index.fileLines) {
    const fp = norm(fpRaw);
    // An Objective-C implementation file or prefix header includes C libraries too. (An include of an
    // Objective-C header is no row of this join: those headers are not in `headers`.)
    if (!isCFile(fp) && !isObjcSourceFile(fp)) continue;
    for (const r of extractCImports(lines || [], fp, { includeRelative: true })) {
      if (r.linkLib || r.objcModule) continue;
      rows.push({ ...r, file: fp, module: norm(r.module) });
    }
  }
  c.rows = rows;
  return rows;
}

/**
 * What an index offers through its headers.
 * Returns { cFiles, headers: Map(path -> { path, dir, base, tier, why, names:[{name,line,via}] }),
 *           libraries: Map(dir -> { dir, label, labelFrom, headers:[path], defExports:[{name,line,file,private}] }),
 *           fileLibrary: Map(file -> dir), macros: Set, byBase: Map(basename -> [path]), records }.
 */
export function extractCExports(index) {
  let c = cache.get(index); if (!c) { c = {}; cache.set(index, c); }
  if (c.x) return c.x;
  const files = [...index.fileLines.keys()].map((k) => [norm(k), index.fileLines.get(k) || []]);
  const cFiles = files.filter(([p]) => isCFile(p));
  const headers = new Map(); const byBase = new Map(); const fileLibrary = new Map(); const fileSet = new Set();
  // A header that is Objective-C (an @interface, a #import) is read by exports-objc.js and is not listed here as well.
  // Nor is a link to a header (a symbolic link an archive stored as a one-line file) a header.
  const objcOwn = new Set([...objcHeaderPaths(index), ...headerLinkStubs(index)]);
  for (const [p] of cFiles) {
    fileSet.add(p); fileLibrary.set(p, dirOf(p));
    const b = baseOf(p).toLowerCase(); if (!byBase.has(b)) byBase.set(b, []); byBase.get(b).push(p);
    if (isCHeader(p) && !objcOwn.has(p)) headers.set(p, { path: p, dir: dirOf(p), base: baseOf(p), tier: null, why: null, names: [] });
  }

  // --- Export macros: a #define whose body holds a marker, then any #define whose body is such a macro.
  const macros = new Set(); const defines = [];
  for (const [p, lines] of cFiles) {
    for (const [s] of logicalLines(lines)) {
      if (s.length > 800) continue;
      const d = /^\s*#\s*define\s+([A-Za-z_]\w*)(\([^)]*\))?\s+(.+)$/.exec(s);
      if (!d) continue;
      if (RAW_MARKER.test(d[3])) macros.add(d[1]); else if (d[3].length <= 160) defines.push([d[1], d[3]]);
    }
    void p;
  }
  for (let round = 0; round < 4; round++) {
    let grew = false;
    for (const [name, body] of defines) {
      if (macros.has(name)) continue;
      // The body is the macro itself, with at most storage words around it: `#define FOO_API FOO_EXPORT`, `extern FOO_EXPORT`.
      const words = body.replace(/\/\*.*?\*\/|\/\/.*$/g, ' ').trim().split(/\s+/);
      if (words.length <= 3 && words.some((w) => macros.has(w)) && words.every((w) => macros.has(w) || /^(?:extern|"C")$/.test(w))) { macros.add(name); grew = true; }
    }
    if (!grew) break;
  }

  // --- Tier A: names in a header that carry a marker or an export macro.
  const macroRe = macros.size ? new RegExp('\\b(?:' + [...macros].map((m) => m.replace(/[$]/g, '\\$')).join('|') + ')\\b') : null;
  for (const [p, lines] of cFiles) {
    const h = headers.get(p); if (!h) continue;
    const seen = new Set();
    for (let i = 0; i < lines.length; i++) {
      const l = String(lines[i] || '');
      if (l.length > 800 || /^\s*#/.test(l) || /^\s*(?:\/\/|\*|\/\*)/.test(l)) continue;
      const via = RAW_MARKER.test(l) ? 'marker' : (macroRe && macroRe.exec(l)) ? macroRe.exec(l)[0] : null;
      if (!via) continue;
      let stmt = l; let j = i;
      while (!/[;{]/.test(stmt) && j + 1 < lines.length && j - i < 8) stmt += ' ' + String(lines[++j] || '').trim();
      const name = declaredName(stmt, macros);
      if (!name || seen.has(name)) continue;
      seen.add(name);
      h.names.push({ name, line: i + 1, via });
    }
    if (h.names.length) { h.tier = 'declared'; h.why = `${h.names.length} ${h.names.length === 1 ? 'name carries' : 'names carry'} an export marker (${[...new Set(h.names.map((n) => (n.via === 'marker' ? 'written out' : n.via)))].slice(0, 3).join(', ')})`; }
  }

  // --- Tier B: published headers. Under include/, or named by a build file.
  const publish = (p, why) => { const h = headers.get(p); if (h && !h.tier) { h.tier = 'promoted'; h.why = why; } else if (h && h.tier === 'declared' && !h.published) h.published = why; };
  for (const h of headers.values()) if (/(^|\/)include\//i.test(h.path)) publish(h.path, 'under an include/ directory');
  const libLabel = new Map();        // dir -> { label, from }
  const cmakeDirs = new Map();       // dir -> [targets]
  const defByDir = new Map();
  for (const [p, lines] of files) {
    const base = baseOf(p); const lb = base.toLowerCase(); const dir = dirOf(p);
    const named = [];
    if (/^(?:makefile|gnumakefile)(?:\.am|\.in)?$/.test(lb) || /\.mk$/.test(lb)) {
      for (const [s] of logicalLines(lines)) {
        const m = /^\s*([A-Za-z_][\w-]*?(?:-\$\([\w-]+\))?)\s*[+:?]?=\s*(.*)$/.exec(s.replace(/#.*$/, ''));
        if (m && PUBLISHING_VAR.test(m[1])) for (const t of m[2].split(/\s+/)) if (/\.(?:h|hh|hpp|hxx)$/i.test(t)) named.push(t);
      }
    } else if (lb === 'cmakelists.txt' || /\.cmake$/.test(lb)) {
      const text = lines.join('\n').replace(/#[^\n]*/g, '');
      let m; const inst = /\binstall\s*\(([^)]*)\)/g;
      while ((m = inst.exec(text))) if (/\b(?:FILES|PUBLIC_HEADER)\b/.test(m[1])) for (const t of m[1].split(/[\s;"]+/)) if (/\.(?:h|hh|hpp|hxx)$/i.test(t)) named.push(t);
      const pub = /PUBLIC_HEADER\s+"?([^")\n]+)/g;
      while ((m = pub.exec(text))) for (const t of m[1].split(/[\s;"]+/)) if (/\.(?:h|hh|hpp|hxx)$/i.test(t)) named.push(t);
      // An ALIAS (ZLIB::ZLIB) or IMPORTED target names somebody's library a second time, or somebody else's: not counted.
      // A target named by a variable (${TARGET}) is a library whose name is not read: it is
      // kept as itself, so a file that has one beside a named target names nothing.
      const targets = []; const al = /\badd_library\s*\(\s*([^\s()]+)([^()]*)/g;
      while ((m = al.exec(text))) if (!m[1].includes('::') && !/\b(?:ALIAS|IMPORTED)\b/.test(m[2])) targets.push(m[1]);
      if (lb === 'cmakelists.txt' && targets.length) cmakeDirs.set(dir, targets);
    } else if (/\.def$/i.test(lb)) {
      const exp = []; let inExports = false; let library = null;
      lines.forEach((raw, i) => {
        const s = String(raw || '').replace(/;.*$/, '').trim();
        if (!s) return;
        const lm = /^LIBRARY\s+"?([A-Za-z0-9_.+-]+)"?/i.exec(s);
        if (lm) { library = lm[1].replace(/\.(?:dll|ocx|ax|cpl|drv)$/i, ''); inExports = false; return; }
        if (/^EXPORTS\b/i.test(s)) { inExports = true; const rest = s.replace(/^EXPORTS\s*/i, ''); if (!rest) return; }
        else if (/^(?:IMPORTS|SECTIONS|SEGMENTS|NAME|DESCRIPTION|STACKSIZE|HEAPSIZE|VERSION|STUB|EXETYPE|CODE|DATA)\b/i.test(s)) { inExports = false; return; }
        if (!inExports) return;
        const em = /^(?:EXPORTS\s+)?([A-Za-z_?@$][\w?@$.]*)/.exec(s);
        if (em) exp.push({ name: em[1], line: i + 1, file: p, private: /\bPRIVATE\b/i.test(s) });
      });
      if (exp.length || library) defByDir.set(dir, { file: p, library, exports: exp });
    }
    for (const t of named) {
      const rel = tidy((dir ? dir + '/' : '') + t.replace(/^\$\([^)]*\)\/?/, ''));
      if (headers.has(rel)) publish(rel, `named in ${p}`);
    }
  }

  // --- Tier C: included from outside its own directory. Resolution is the join's own.
  const ctx = { headers, byBase, fileSet, fileLibrary };
  const crossUsers = new Map();      // header -> Set(dir)
  for (const r of cIncludeRows(index)) {
    const hit = resolveInclude(ctx, r);
    if (!hit || !hit.file || !headers.has(hit.file)) continue;
    if (dirOf(hit.file) === dirOf(r.file)) continue;
    if (!crossUsers.has(hit.file)) crossUsers.set(hit.file, new Set());
    crossUsers.get(hit.file).add(dirOf(r.file));
  }
  for (const [p, dirs] of crossUsers) {
    const h = headers.get(p);
    h.crossDirs = dirs.size;
    if (!h.tier) { h.tier = 'heuristic'; h.why = `included from ${dirs.size} other director${dirs.size === 1 ? 'y' : 'ies'}`; }
  }

  // --- Libraries: a directory, labelled by a build file where one names it.
  const labelFor = (dir) => {
    if (libLabel.has(dir)) return libLabel.get(dir);
    let out = { label: null, from: null };
    const d = defByDir.get(dir);
    if (d && d.library) out = { label: d.library, from: d.file };
    else {
      // The build file of the directory itself; or, for a directory that is or is under
      // include/ (or is a src/ folder), the one of the directory that holds it. No
      // further: a build file three levels up does not say this directory is its library.
      const tries = [dir];
      const segs = dir ? dir.split('/') : [];
      const inc = segs.findLastIndex((s) => /^(?:include|inc|public|headers)$/i.test(s));
      if (inc >= 0) tries.push(segs.slice(0, inc).join('/'));
      else if (/^(?:src|source|lib)$/i.test(segs[segs.length - 1] || '')) tries.push(segs.slice(0, -1).join('/'));
      for (const at of tries) {
        const raw = cmakeDirs.get(at);
        // A CMake file names the library only when it is unambiguous: one target, counting a
        // shared/static pair (zlib, zlibstatic) as one. Several different targets name nothing.
        const t = raw && [...new Set(raw.map((n) => n.replace(/[-_]?(?:static|shared)$/i, '') || n))];
        if (t && t.length === 1 && /^[A-Za-z0-9_.+-]+$/.test(t[0])) { out = { label: t[0], from: (at ? at + '/' : '') + 'CMakeLists.txt' }; break; }
        if (t) break;
      }
    }
    libLabel.set(dir, out);
    return out;
  };
  const libraries = new Map();
  const lib = (dir) => {
    let L = libraries.get(dir);
    if (!L) { const lab = labelFor(dir); L = { dir, label: lab.label, labelFrom: lab.from, headers: [], internal: 0, defExports: [] }; libraries.set(dir, L); }
    return L;
  };
  for (const h of headers.values()) { const L = lib(h.dir); if (h.tier) L.headers.push(h.path); else L.internal++; }
  for (const [dir, d] of defByDir) lib(dir).defExports = d.exports;
  for (const L of libraries.values()) L.headers.sort();

  // A library is named by its directory without the part every exporting
  // directory shares (an archive name, a top folder): `libavcodec`, not
  // `ffmpeg.tar.gz!ffmpeg-1.2/libavcodec`. When headers sit in the shared
  // directory itself, its own name is kept so that it has one.
  const exporting = [...libraries.values()].filter((L) => L.headers.length || L.defExports.length).map((L) => L.dir);
  let root = '';
  if (exporting.length) {
    const segs = exporting.map((d) => (d ? d.split('/') : []));
    let n = 0;
    while (segs.every((s) => s.length > n && s[n] === segs[0][n])) n++;
    const common = segs[0].slice(0, n).join('/');
    root = exporting.includes(common) ? dirOf(common) : common;
  }
  const rel = (d) => (!root ? (d || '.') : d === root ? '.' : d.startsWith(root + '/') ? d.slice(root.length + 1) : (d || '.'));
  for (const L of libraries.values()) L.name = rel(L.dir);

  const records = [];
  for (const L of libraries.values()) {
    for (const p of L.headers) {
      const h = headers.get(p);
      records.push({ name: h.base, dottedPath: h.path, tier: h.tier, idiom: h.why, package: L.name, library: L.name, defSite: { file: h.path, line: 1 } });
    }
  }
  const x = { cFiles: cFiles.length, headers, libraries, fileLibrary, macros, byBase, fileSet, records, root, rel };
  c.x = x;
  return x;
}

/** Where an include lands inside one index: { file }, { ambiguous: [paths] }, or null. */
function resolveInclude(ctx, row) {
  const mod = row.module;
  if (row.relative) {
    const from = dirOf(row.file);
    const p = tidy((from ? from + '/' : '') + mod);
    if (ctx.fileSet.has(p)) return { file: p, how: 'relative' };
  } else if (isSystemHeaderName(mod)) return null;
  const m = mod.toLowerCase(); const b = baseOf(m);
  let cands = (ctx.byBase.get(b) || []).filter((p) => { const q = p.toLowerCase(); return q === m || q.endsWith('/' + m); });
  // <name.h> with no directory asks the include path for a name. A file of that name
  // somewhere in the tree answers it only if it is marked or published: an unmarked
  // memory.h in one program is not the <memory.h> another program includes.
  if (!row.relative && !m.includes('/') && cands.length) {
    cands = cands.filter((p) => strong(ctx.headers.get(p)));
    if (!cands.length) return { weakAngle: true };
  }
  if (cands.length === 1) return { file: cands[0], how: 'suffix' };
  if (cands.length > 1) {
    // Nearest first: the longest directory prefix shared with the including file.
    const shared = (p) => { const a = p.split('/'); const f = row.file.split('/'); let n = 0; while (n < a.length - 1 && n < f.length - 1 && a[n] === f[n]) n++; return n; };
    return { ambiguous: cands.sort((p, q) => shared(q) - shared(p) || p.localeCompare(q)) };
  }
  return null;
}

/** What the join needs of a library index. */
export function buildCJoinContext(B) {
  const x = extractCExports(B);
  return { x, headers: x.headers, byBase: x.byBase, fileSet: x.fileSet, fileLibrary: x.fileLibrary };
}

/**
 * One include against a library index. `row.file` is a file of that same index
 * (a self-join) unless `foreign` is set, in which case the relative lookup is
 * skipped and a weakly evidenced header needs a path to be claimed.
 * Returns null when the include is not this index's: a system header, or no match.
 */
export function classifyCInclude(ctx, row, { foreign = false, stats = null } = {}) {
  if (!row) return null;
  // Another codebase's quoted include is not relative to any file of this one; it keeps
  // its quotes all the same, which say "a project header" and not "the include path".
  const r = foreign ? { ...row, file: '\u0001elsewhere/x' } : row;
  if (foreign && isSystemHeaderName(row.module)) return null;
  const hit = resolveInclude(ctx, r);
  if (!hit) return null;
  if (hit.weakAngle) { if (stats) stats.weakAngle = (stats.weakAngle || 0) + 1; return null; }
  const base = { module: row.module, spec: row.module };
  if (hit.ambiguous) {
    if (foreign && !row.module.includes('/') && !hit.ambiguous.some((p) => strong(ctx.headers.get(p)))) return null;
    return { ...base, verdict: 'ambiguous', candidates: hit.ambiguous };
  }
  const h = ctx.headers.get(hit.file);
  if (!h) return null;                                   // an included .c or .def: not a header
  if (foreign && !row.module.includes('/') && !strong(h)) return null;
  const L = ctx.x.libraries.get(h.dir);
  const out = { ...base, header: h.path, library: L.name, label: L.label, tier: h.tier, why: h.why, names: h.names.length };
  if (!foreign) out.sameLibrary = dirOf(row.file) === h.dir;
  out.verdict = h.tier ? 'resolved' : 'private';
  return out;
}
const strong = (h) => !!h && (h.tier === 'declared' || h.tier === 'promoted');

/** The verdicts of a C join, in print order, with glyph and heading. */
export const C_VERDICTS = [
  ['resolved', ' ', 'resolved'],
  ['private', '!', 'internal header'],
  ['ambiguous', 'M', 'ambiguous'],
];
const TIER = { declared: 'A', promoted: 'B', heuristic: 'C' };

/** What a verdict says after the include, in words. */
export function describeCVerdict(v) {
  if (v.verdict === 'ambiguous') {
    const c = v.candidates; const show = c.slice(0, 3).join(', ');
    return `(${c.length} headers of that name: ${show}${c.length > 3 ? `, +${c.length - 3}` : ''})`;
  }
  if (v.verdict === 'private') return `->  ${v.header}  (no sign it is public: not marked, not published, used only in its own directory)`;
  return `->  ${v.header} (tier ${TIER[v.tier] || '?'}: ${v.why})`;
}

/** Said once under a C join. */
export const C_JOIN_NOTE = 'C/C++: an #include is joined to a header, by the file whose path ends with the included name; which functions of the header are used is not followed. ' +
  'Tiers are evidence, not declarations: A a name in the header carries an export marker, B the header is published (an include/ directory, a build file\'s header list), ' +
  'C it is included from outside its own directory. "ambiguous" (M): several headers carry that name and include paths from build files are not read, so none is chosen. ' +
  'An angle-bracket include of a system header name is left to the system.';

/** What a join says of the angle-bracket includes it left alone. */
export const cWeakAngleNote = (n) => `${n} angle-bracket include${n === 1 ? '' : 's'} of a bare name (<name.h>) match${n === 1 ? 'es' : ''} only a header of B that is neither marked nor published; ` +
  `${n === 1 ? 'it is' : 'they are'} left to the system or to an include path, which is not read. Written with quotes or with a directory, such an include is joined.`;

/** Run-time loading in an index's C/C++ files only (LoadLibrary, GetProcAddress, dlopen, dlsym ...). */
export function cDynamicLoads(index) {
  const only = new Map();
  for (const [fp, lines] of index.fileLines) if (isCFile(norm(fp))) only.set(fp, lines);
  if (!only.size) return { total: 0, rows: [], computed: [] };
  return dynamicLoads({ fileLines: only }, corpusFacts(index));
}

/**
 * One line on run-time loading for a C join, or null when A's C code has none.
 * `labels` are the names build files give the joined libraries: a load whose
 * literal target is one of them is said so, since that is a use of the library
 * the include join cannot see.
 */
export function cDynamicNote(dyn, labels = []) {
  if (!dyn || !dyn.total) return null;
  const want = new Set([...labels].filter(Boolean).map((l) => String(l).toLowerCase().replace(/^lib(?=[a-z])/, '')));
  const hits = (dyn.rows || []).filter((r) => {
    const b = String(r.target).split(/[\\/]/).pop().toLowerCase().replace(/\.(?:dll|dylib|so(?:\.\d+)*|ocx)$/, '').replace(/^lib(?=[a-z])/, '');
    return want.has(b);
  });
  const named = hits.length
    ? ` ${hits.reduce((a, r) => a + r.count, 0)} of them name${hits.reduce((a, r) => a + r.count, 0) === 1 ? 's' : ''} a library listed here: ` +
      hits.slice(0, 4).map((r) => `${r.target} (${r.api}${r.sites && r.sites[0] ? `, ${norm(r.sites[0].filepath)}:${r.sites[0].line}` : ''})`).join(', ') + (hits.length > 4 ? ', ...' : '') + '.'
    : '';
  return `${dyn.total} run-time loading site${dyn.total === 1 ? '' : 's'} (LoadLibrary, GetProcAddress, dlopen, dlsym ...) in A's C/C++ code ${dyn.total === 1 ? 'is' : 'are'} not part of this join: ` +
    `what a program loads by name at run time is not an #include.${named} --bom lists them all.`;
}

/** The names build files give an index's C libraries. */
export const cLibraryLabels = (x) => [...x.libraries.values()].map((L) => L.label).filter(Boolean);

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------

export const C_KEY = 'c:';
export const isCEntry = (entry) => !!entry && entry.language === 'c';
export const cExportKeys = (entry) => Object.keys((entry && entry.headers) || {}).sort();

/**
 * The entries a C index contributes: one per directory that exports a header,
 * keyed `c:<index>/<dir>`. The index is part of the key because a directory
 * name (`include`, `src`) says nothing by itself.
 */
export const WHOLE_TREE_WHY = 'the whole tree was catalogued as published (--all-headers)';

export function cCatalogEntries(index, { indexName = null, importsReader = null, allHeaders = false } = {}) {
  const x = extractCExports(index);
  const idx = indexName || String(index.indexPath || '');
  const out = {};
  // --all-headers: the person cataloguing says the whole tree is published (a
  // platform SDK's include folder). Every header is listed; one with no export
  // marker is listed as published on that say-so, and the entry records it.
  const byDir = new Map();
  if (allHeaders) for (const h of x.headers.values()) { if (!byDir.has(h.dir)) byDir.set(h.dir, []); byDir.get(h.dir).push(h.path); }
  for (const L of x.libraries.values()) {
    const paths = allHeaders ? (byDir.get(L.dir) || []).slice().sort() : L.headers;
    if (!paths.length && !L.defExports.length) continue;
    const headers = {};
    for (const p of paths) {
      const h = x.headers.get(p);
      const names = {}; for (const n of h.names) names[n.name] = n.line;
      const marked = h.tier === 'declared';
      headers[h.base] = { tier: marked ? h.tier : allHeaders ? 'promoted' : h.tier, why: marked ? h.why : allHeaders ? WHOLE_TREE_WHY : h.why, path: h.path, ...(h.names.length ? { names } : {}) };
    }
    // The name is relative to what the exporting directories share; in a whole tree every directory with a header exports.
    const name = allHeaders ? wholeRel(x, byDir, L.dir) : L.name;
    out[`${C_KEY}${idx}/${name}`] = {
      language: 'c', name, index: idx, label: L.label || null,
      ...(allHeaders ? { wholeTree: true } : {}),
      exportCount: paths.length, headers,
      ...(L.defExports.length ? { defExports: L.defExports.map((e) => ({ name: e.name, line: e.line, file: e.file, ...(e.private ? { private: true } : {}) })) } : {}),
      ...(importsReader ? { importsReader } : {}),
    };
  }
  return out;
}

/** A directory's name within a whole tree: its path below what every header directory shares. */
const wholeCache = new WeakMap();
function wholeRel(x, byDir, dir) {
  let root = wholeCache.get(byDir);
  if (root === undefined) {
    const segs = [...byDir.keys()].map((d) => (d ? d.split('/') : []));
    let n = 0;
    while (segs.length && segs.every((s) => s.length > n && s[n] === segs[0][n])) n++;
    const common = segs.length ? segs[0].slice(0, n).join('/') : '';
    root = byDir.has(common) ? dirOf(common) : common;
    wholeCache.set(byDir, root);
  }
  return !root ? (dir || '.') : dir === root ? '.' : dir.startsWith(root + '/') ? dir.slice(root.length + 1) : (dir || '.');
}

const catCache = new WeakMap();
function catalogHeaders(catalog) {
  let c = catCache.get(catalog);
  const libs = (catalog && catalog.libraries) || {};
  const n = Object.keys(libs).length;
  if (c && c.n === n) return c;
  const byBase = new Map();
  for (const [key, e] of Object.entries(libs)) {
    if (!isCEntry(e)) continue;
    for (const [base, h] of Object.entries(e.headers || {})) {
      const b = base.toLowerCase(); if (!byBase.has(b)) byBase.set(b, []);
      byBase.get(b).push({ key, entry: e, base, h, path: h.path || ((e.name === '.' ? '' : e.name + '/') + base) });
    }
  }
  c = { n, byBase }; catCache.set(catalog, c);
  return c;
}

/**
 * One include of another codebase against the catalog's C libraries. A bare
 * name (`api.h`) is matched only to a header that is marked or published; a
 * tier-C header is matched when the include names its directory too. That
 * keeps `utils.h` in one codebase from being credited to another's.
 */
export function classifyCAgainstCatalog(catalog, row) {
  if (!row || row.lang !== 'c' || row.linkLib || row.objcModule) return null;
  const mod = norm(row.module);
  const m = mod.toLowerCase(); const hasDir = m.includes('/');
  let cands = (catalogHeaders(catalog).byBase.get(baseOf(m)) || []).filter((c) => { const q = c.path.toLowerCase(); return q === m || q.endsWith('/' + m); });
  // A name on the built-in system list (windows.h, stdio.h) is answered only by a
  // tree that was catalogued whole: there the person said "this is the platform".
  // An ordinary codebase's header of that name is its own copy and answers nothing.
  if (isSystemHeaderName(mod)) cands = cands.filter((c) => c.entry.wholeTree);
  if (!hasDir) cands = cands.filter((c) => c.h.tier === 'declared' || c.h.tier === 'promoted');
  if (!cands.length) return null;
  const base = { module: mod, spec: mod };
  // The same library carried by two indexes (a copy) is one answer.
  const keys = [...new Set(cands.map((c) => `${c.entry.name}/${c.base}`))];
  if (keys.length > 1) return { ...base, verdict: 'ambiguous', candidates: cands.map((c) => `${c.entry.index}: ${c.path}`), library: null };
  const c = cands[0];
  return { ...base, verdict: 'resolved', library: c.key, name: c.entry.name, label: c.entry.label, header: c.path, base: c.base, tier: c.h.tier, why: c.h.why };
}

/**
 * Credit an index's includes to the catalog's C libraries. Inside the index
 * that provides a library, another directory's include is credited as
 * "<index> :: <dir>" and the library's own directory is not a user. An include
 * the index satisfies from its own files is not credited to anyone else.
 */
export function annotateUsedByC(catalog, indexName, indexOrUses) {
  const libs = (catalog && catalog.libraries) || {};
  if (!Object.values(libs).some(isCEntry) || !indexOrUses) return catalog;
  const uses = Array.isArray(indexOrUses) ? indexOrUses : cUses(indexOrUses);
  const credit = (key, base, who) => {
    const e = libs[key]; if (!e) return;
    e.usedBy ||= {}; const m = (e.usedBy[base] ||= {}); m[who] = (m[who] || 0) + 1;
  };
  for (const u of uses) {
    if (u.own) { credit(`${C_KEY}${indexName}/${u.own[0]}`, u.own[1], `${indexName} :: ${u.dir || '.'}`); continue; }
    const v = classifyCAgainstCatalog(catalog, { lang: 'c', module: u.module, relative: u.relative });
    if (!v || v.verdict !== 'resolved' || libs[v.library].index === indexName) continue;
    credit(v.library, v.base, indexName);
  }
  return catalog;
}

/**
 * An index's includes, reduced to what the who-uses step needs, so a
 * multi-index run can let the index go: for each include, either the header of
 * its own that it lands on in another directory (`own: [library, base]`), or
 * the included name to try against the rest of the catalog. An include the
 * index satisfies in the same directory, ambiguously, or from an internal
 * header is its own business and is left out.
 */
export function cUses(index) {
  const ctx = buildCJoinContext(index);
  const out = [];
  for (const row of cIncludeRows(index)) {
    const own = classifyCInclude(ctx, row);
    if (!own) { out.push({ module: row.module, relative: !!row.relative }); continue; }
    if (own.verdict !== 'resolved' || own.sameLibrary) continue;
    out.push({ own: [own.library, baseOf(own.header)], dir: ctx.x.rel(dirOf(row.file)) });
  }
  return out;
}
