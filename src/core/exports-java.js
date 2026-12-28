// exports-java.js — reads what a Java or Kotlin codebase marks as its API, names its libraries, and joins imports to its types
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * exports-java.js — the export catalog's second language (exports-catalog-beyond-python,
 * 2026-12-26). The Python reader is src/core/exports.js; the records here have the same
 * shape, so the catalog, the import join and who-uses credits take both.
 *
 * What Java gives a reader, measured on the indexes at hand before this was written:
 *
 *   - No file lists the API. `module-info.java` was in none of 16 Java indexes.
 *   - The API is marked type by type. media3 puts @UnstableApi on 864 of 1,035 public
 *     types and @RestrictTo on 38; the Android framework writes `@hide` in the javadoc
 *     of 271; Spark uses @Evolving / @Private / @DeveloperApi / @Unstable and names its
 *     stable API with @Stable. Ten other Java codebases mark nothing.
 *
 * So the tiers, for a public top-level type outside test code:
 *
 *   restricted     the type carries a restricting marker (or sits in an `internal`
 *                  package). Not a tier of export: it is public, and its authors say
 *                  it is not the stable API. The marker is recorded and shown.
 *   declared  (A)  where the code names its stable API (@Stable ...): those types.
 *                  Otherwise, where the code marks its non-API (JAVA_MARKING_MIN types
 *                  or more): every public type it left unmarked. Both are the authors'
 *                  statement; which one applied is in the record's idiom.
 *   heuristic (C)  a public type in code with no such marker anywhere, or an unmarked
 *                  one in code that names its stable API. Public is all that is known.
 *   (no B)         Java has no re-export.
 *
 * A library is a Gradle module, the directory before `src/<sourceSet>/java|kotlin/`,
 * named by the packages it declares; a test source set provides nothing. Without that
 * layout a library is a package root (`java`, `android`, `com.android`).
 *
 * Read by regular expression over the indexed lines. Known limits: a top-level
 * declaration must start in column 0; the first declaration of a qualified name wins;
 * a nested type's own marker and visibility, and a member's, are not read; a Kotlin
 * file facade (`FooKt`) is not a type here.
 */

import { isJavaFile } from './imports.js';
import { extractScalaExports } from './exports-scala.js';

const norm = (fp) => String(fp).replace(/\\/g, '/');
const stripCr = (s) => (s || '').replace(/\r+$/, '');

/** How many marked types make a convention: one stray @Beta does not make the rest "declared". */
export const JAVA_MARKING_MIN = 3;

// Annotations that say "public, and not the stable API". In the order a type carrying
// several is reported. Calibrated on every Java index at hand, not on one.
const RESTRICTING = ['RestrictTo', 'UnstableApi', 'SystemApi', 'TestApi', 'Private', 'LimitedPrivate', 'Internal',
  'InternalApi', 'Unstable', 'Experimental', 'ExperimentalApi', 'Evolving', 'PublicEvolving', 'DeveloperApi',
  'Beta', 'Incubating', 'Alpha'];
// Restricts the type it is on; is not evidence that the code marks its API.
const WEAK = ['VisibleForTesting'];
// Annotations that say "this is the stable API".
const AFFIRMING = ['Stable', 'Public', 'PublicApi'];
export const JAVA_RESTRICTING_MARKERS = [...RESTRICTING.map((n) => '@' + n), 'javadoc @hide', ...WEAK.map((n) => '@' + n), 'internal package'];
export const JAVA_AFFIRMING_MARKERS = AFFIRMING.map((n) => '@' + n);

const TLD = new Set(['com', 'org', 'net', 'io', 'edu', 'gov', 'dev', 'me', 'co', 'app', 'uk', 'de', 'fr', 'jp', 'cn',
  'ru', 'us', 'ca', 'au', 'nl', 'se', 'ch', 'it', 'es', 'br', 'in', 'kr', 'tv', 'ai', 'info', 'biz']);

// Test code where no src/<sourceSet>/ layout says so: a directory named for tests.
// Not the shared test-path rule: that one counts a `spec` directory and a `Test*`
// file name, and `javax.crypto.spec` and `junit.framework.TestCase` are neither.
const JAVA_TEST_DIR = /(^|\/)(tests?|androidTest|javatests?|testsuite)(\/|$)/i;

const isKotlin = (fp) => /\.kts?$/i.test(fp);
const ANNO = '(?:@[\\w.:]+(?:\\([^)]*\\))?\\s+)*';
const MODS = '(?:(?:public|protected|private|abstract|final|static|sealed|non-sealed|strictfp|open|data|internal|value|inline|annotation|inner|expect|actual|external|fun|enum)\\s+)*';
const TOP_RE = new RegExp(`^(${ANNO})(${MODS})(class|interface|enum|@interface|record|object|typealias)\\s+([A-Za-z_$][\\w$]*)`);
const NESTED_RE = new RegExp(`^\\s+${ANNO}(?:(?:public|protected|private|abstract|final|static|sealed|non-sealed|strictfp|open|data|internal|value|inline|annotation|inner|fun|enum|companion)\\s+)*(?:class|interface|enum|@interface|record|object)\\s+([A-Za-z_$][\\w$]*)`);
const KT_FUN_RE = new RegExp(`^(${ANNO})((?:(?:public|private|internal|protected|inline|suspend|operator|infix|tailrec|external|const|lateinit|override|actual|expect|open|final)\\s+)*)(?:fun|val|var)\\s+(?:<[^>]*>\\s*)?(?:[\\w.<>?*, ]+\\.)?([A-Za-z_]\\w*)`);

/** `{ module, sourceSet }` for a file under `<module>/src/<sourceSet>/java|kotlin/`, else null. */
export function javaSourceLayout(fp) {
  const m = /^(?:(.*?)\/)?src\/([^/]+)\/(?:java|kotlin)\//.exec(norm(fp));
  return m ? { module: m[1] || '', sourceSet: m[2] } : null;
}

/** The package root a file belongs to when there is no module layout: `java`, `android`, `com.android`. */
function packageRoot(pkg) {
  if (!pkg) return '(default package)';
  const s = pkg.split('.');
  return (TLD.has(s[0]) && s.length > 1) ? s.slice(0, 2).join('.') : s[0];
}

function commonPrefix(pkgs) {
  let pre = null;
  for (const p of pkgs) {
    const s = p.split('.');
    if (pre === null) { pre = s; continue; }
    let i = 0; while (i < pre.length && i < s.length && pre[i] === s[i]) i++;
    pre = pre.slice(0, i);
  }
  return pre || [];
}

/**
 * The annotations and javadoc directly above line `i`, and those on the line itself
 * before the declaration. Walks up over comment lines (whatever they end in),
 * annotation lines, and the continuation lines of an annotation whose arguments wrap.
 */
function readHead(lines, i, leadingAnnotations) {
  const names = new Set(); let hide = false;
  const take = (s) => { for (const m of s.matchAll(/@([A-Za-z_][\w.]*)/g)) names.add(m[1].split('.').pop()); };
  if (leadingAnnotations) take(leadingAnnotations);
  let inBlock = false;
  for (let k = i - 1; k >= 0 && k >= i - 200; k--) {
    const t = stripCr(lines[k]).trim();
    if (!t) continue;
    if (inBlock) { if (/@hide\b/.test(t)) hide = true; if (t.includes('/*')) inBlock = false; continue; }
    if (/^(\/\*|\*\/|\*|\/\/)/.test(t)) { if (/@hide\b/.test(t)) hide = true; continue; }
    if (t.endsWith('*/') && !t.includes('/*')) { if (/@hide\b/.test(t)) hide = true; inBlock = true; continue; }
    if (/^(package|import)\b/.test(t)) break;
    if (t.startsWith('@')) { take(t); continue; }
    if (/[;{}]$/.test(t)) break;
    // otherwise: a wrapped argument line of an annotation above; keep walking
  }
  return { names, hide };
}

function markerOf(head, pkg) {
  for (const n of RESTRICTING) if (head.names.has(n)) return { marker: '@' + n, strong: true };
  if (head.hide) return { marker: 'javadoc @hide', strong: true };
  for (const n of WEAK) if (head.names.has(n)) return { marker: '@' + n, strong: false };
  if (/(^|\.)internal(\.|$)/.test(pkg)) return { marker: 'internal package', strong: false };
  return { marker: null, strong: false };
}
const affirmOf = (head) => { for (const n of AFFIRMING) if (head.names.has(n)) return '@' + n; return null; };

/**
 * Everything the Java/Kotlin files of an index declare.
 * Returns {
 *   javaFiles, types: Map(qualified name -> type), functions: Map(qualified name -> Kotlin top-level fun/val),
 *   packages: Map(package -> Set(library name)), libraries: Map(name -> {name, module, files, packages}),
 *   fileLibrary: Map(file -> library name), convention: {kind, marked, affirmed, counts}, records
 * }
 * `records` are the catalog's language-neutral rows (see exports.js) for the exported
 * and the restricted names, each with `library`, `marker` and `kind` added.
 */
export function extractJavaExports(index) {
  const types = new Map(); const functions = new Map(); const fileInfo = new Map();
  let javaFiles = 0;

  for (const [fp, rawLines] of index.fileLines) {
    if (!isJavaFile(fp)) continue;
    const n = norm(fp); const base = n.split('/').pop();
    if (base === 'module-info.java') continue;
    // A package-info.java declares no type; it is still a file of its module, with imports of its own.
    const declares = base !== 'package-info.java';
    if (declares) javaFiles++;
    const kt = isKotlin(fp);
    const layout = javaSourceLayout(n);
    const test = layout ? /test/i.test(layout.sourceSet) : JAVA_TEST_DIR.test(n);
    let pkg = ''; let sawPkg = false; let inBlock = false; let current = null;
    for (let i = 0; i < rawLines.length; i++) {
      let l = stripCr(rawLines[i]); let t = l.trim();
      if (inBlock) { if (t.includes('*/')) inBlock = false; continue; }
      if (t.startsWith('/*')) {
        if (!t.includes('*/', 2)) { inBlock = true; continue; }
        // A comment that closes on its own line may be followed by code:
        // `/* package */ final class X` is how media3 writes a package-private class.
        const indent = l.length - l.trimStart().length;
        t = t.replace(/^(?:\/\*.*?\*\/\s*)+/, '');
        if (!t) continue;
        l = ' '.repeat(indent) + t;
      }
      if (!t || t.startsWith('*') || t.startsWith('//')) continue;
      if (!sawPkg) { const m = /^\s*package\s+([\w.]+)/.exec(l); if (m) { pkg = m[1]; sawPkg = true; continue; } }
      if (!declares) { if (sawPkg) break; continue; }
      let m = TOP_RE.exec(l);
      if (m) {
        const mods = m[2] || ''; const kw = m[3]; const name = m[4];
        const pub = kt ? !/\b(private|internal)\b/.test(mods) : /\bpublic\b/.test(mods);
        const kind = kw === '@interface' || /\bannotation\b/.test(mods) ? 'annotation'
          : (kw === 'enum' || /\benum\b/.test(mods)) ? 'enum' : kw;
        const head = readHead(rawLines, i, m[1]);
        const fq = (pkg ? pkg + '.' : '') + name;
        const T = { name, pkg, fq, file: fp, line: i + 1, kind, pub, test, kt, layout,
          ...markerOf(head, pkg), affirm: affirmOf(head), nested: new Set(), tier: null, library: null };
        current = T;
        const prev = types.get(fq);
        // First declaration wins, except that code outside tests takes the place of a test copy.
        if (!prev || (prev.test && !test)) types.set(fq, T);
        continue;
      }
      m = NESTED_RE.exec(l);
      if (m) { if (current) current.nested.add(m[1]); continue; }
      if (kt) {
        m = KT_FUN_RE.exec(l);
        if (m) {
          const name = m[3]; const fq = (pkg ? pkg + '.' : '') + name;
          if (!functions.has(fq) || (functions.get(fq).test && !test)) {
            const head = readHead(rawLines, i, m[1]);
            functions.set(fq, { name, pkg, fq, file: fp, line: i + 1, kind: 'function', pub: !/\b(private|internal)\b/.test(m[2] || ''),
              test, kt, layout, ...markerOf(head, pkg), affirm: affirmOf(head), nested: new Set(), tier: null, library: null });
          }
        }
      }
    }
    fileInfo.set(fp, { pkg, layout, test });
  }

  // --- Libraries: a module where the layout says so, else a package root.
  const groups = new Map();   // key -> { module, files: [], pkgs: Set (non-test), allPkgs: Set }
  const groupOf = new Map();  // file -> key
  for (const [fp, info] of fileInfo) {
    const key = info.layout ? 'm:' + info.layout.module : 'r:' + packageRoot(info.pkg);
    let g = groups.get(key);
    if (!g) { g = { key, module: info.layout ? info.layout.module : null, root: info.layout ? null : packageRoot(info.pkg), files: [], pkgs: new Set(), allPkgs: new Set() }; groups.set(key, g); }
    g.files.push(fp); if (info.pkg) { g.allPkgs.add(info.pkg); if (!info.test) g.pkgs.add(info.pkg); }
    groupOf.set(fp, key);
  }
  const wanted = new Map();   // name -> [group]
  for (const g of groups.values()) {
    let name;
    if (g.module === null) name = g.root;
    else {
      const pre = commonPrefix(g.pkgs.size ? g.pkgs : g.allPkgs);
      name = (pre.length > 1 || (pre.length === 1 && !TLD.has(pre[0]))) ? pre.join('.') : (g.module.split('/').filter(Boolean).pop() || '(default package)');
    }
    g.name = name;
    (wanted.get(name) || wanted.set(name, []).get(name)).push(g);
  }
  for (const [name, gs] of wanted) {
    if (gs.length < 2) continue;
    // The shortest trailing part of the module directory that tells them apart:
    // `[app]` and `[lib]`, or `[BasicSample/app]` and `[OtherSample/app]`.
    const segs = gs.map((g) => (g.module === null ? null : g.module.split(/[/!]/).filter(Boolean)));
    const tail = (i, d) => (segs[i] === null ? '(no module)' : (segs[i].slice(-d).join('/') || '(root)'));
    const deepest = Math.max(1, ...segs.map((x) => (x ? x.length : 1)));
    let d = 1;
    while (d < deepest && new Set(gs.map((_, i) => tail(i, d))).size < gs.length) d++;
    gs.forEach((g, i) => { g.name = `${name} [${tail(i, d)}]`; });
  }
  // What every module directory starts with (an archive name, a checkout folder) is
  // not said again on each line: `moduleShort` is the module without it.
  const mods = [...groups.values()].filter((g) => g.module).map((g) => g.module.split('/'));
  let shared = 0;
  if (mods.length > 1) {
    const shortest = Math.min(...mods.map((m) => m.length - 1));
    while (shared < shortest && mods.every((m) => m[shared] === mods[0][shared])) shared++;
  } else if (mods.length === 1) {
    shared = mods[0].reduce((at, seg, i) => (seg.includes('!') && i < mods[0].length - 1 ? i + 1 : at), 0);
  }
  const libraries = new Map(); const fileLibrary = new Map();
  for (const g of groups.values()) {
    const moduleShort = g.module ? g.module.split('/').slice(shared).join('/') : g.module;
    libraries.set(g.name, { name: g.name, module: g.module, moduleShort, files: g.files.length, packages: new Set(g.pkgs.size ? g.pkgs : g.allPkgs) });
    for (const fp of g.files) fileLibrary.set(fp, g.name);
  }
  // A Scala file of the same module (<module>/src/<set>/scala/) is that library's own file: its import of a Java
  // class beside it is not use from outside.
  for (const fp of index.fileLines.keys()) {
    if (!/\.scala$/i.test(fp)) continue;
    const m = /^(?:(.*?)\/)?src\/[^/]+\/scala\//.exec(norm(fp));
    const g = m && groups.get('m:' + (m[1] || ''));
    if (g) fileLibrary.set(fp, g.name);
  }

  // --- Convention: does this code mark its API, and which way.
  const counts = {}; let marked = 0; let affirmed = 0;
  for (const T of [...types.values(), ...functions.values()]) {
    T.library = fileLibrary.get(T.file) || null;
    if (!T.pub || T.test) continue;
    if (T.marker) { counts[T.marker] = (counts[T.marker] || 0) + 1; if (T.strong) marked++; }
    else if (T.affirm) { counts[T.affirm] = (counts[T.affirm] || 0) + 1; affirmed++; }
  }
  const kind = affirmed >= JAVA_MARKING_MIN ? 'affirming' : marked >= JAVA_MARKING_MIN ? 'restricting' : 'none';
  const convention = { kind, marked, affirmed, counts };

  // --- Tiers and records.
  const records = []; const packages = new Map();
  for (const T of [...types.values(), ...functions.values()]) {
    if (!T.pub || T.test) continue;
    let idiom;
    if (T.marker) { T.tier = 'restricted'; idiom = T.marker; }
    else if (kind === 'affirming') {
      if (T.affirm) { T.tier = 'declared'; idiom = T.affirm; }
      else { T.tier = 'heuristic'; idiom = 'public, unmarked (this code names its stable API)'; }
    } else if (kind === 'restricting') { T.tier = 'declared'; idiom = 'public, unmarked (this code marks the rest)'; }
    else { T.tier = 'heuristic'; idiom = 'public (no API markers in this index)'; }
    T.idiom = idiom;
    const dir = norm(T.file).includes('/') ? norm(T.file).slice(0, norm(T.file).lastIndexOf('/')) : '';
    records.push({ name: T.name, dottedPath: T.fq, tier: T.tier, idiom, package: T.pkg || '(default package)', pkgDir: dir,
      library: T.library, marker: T.marker || null, kind: T.kind,
      declSite: { file: T.file, line: T.line }, defSite: { file: T.file, line: T.line } });
    const key = T.pkg || '';
    (packages.get(key) || packages.set(key, new Set()).get(key)).add(T.library);
  }
  // Packages that hold only non-exported types still count as declared by this index.
  const packageSet = new Set(packages.keys());
  for (const T of [...types.values(), ...functions.values()]) packageSet.add(T.pkg || '');

  return { javaFiles, types, functions, packages, packageSet, libraries, fileLibrary, convention, records };
}

/** One line saying what the markers of an index are and what that makes an unmarked public type. */
export function conventionNote(convention) {
  const list = Object.entries(convention.counts).sort((a, b) => b[1] - a[1]).map(([m, n]) => `${m} ${n}`).join(', ');
  if (convention.kind === 'affirming') return `API markers found: ${list}. This code names its stable API, so those types are tier A and an unmarked public type is tier C.`;
  if (convention.kind === 'restricting') return `API markers found: ${list}. This code marks what is not its stable API, so a public type it left unmarked is tier A.`;
  return list
    ? `API markers found: ${list}, fewer than ${JAVA_MARKING_MIN} types' worth of a convention. A public type is tier C: public is all that is known.`
    : 'No API markers found (none of ' + [...JAVA_RESTRICTING_MARKERS.slice(0, 4), '...'].join(', ') + '). A public type is tier C: public is all that is known.';
}

// ---------------------------------------------------------------------------
// The join
// ---------------------------------------------------------------------------

/** Split an import target into the longest package a provider declares and what follows it. */
function resolveTarget(row, hasPackage) {
  const raw = String((row && row.target) || '');
  const star = raw.endsWith('.*');
  const parts = (star ? raw.slice(0, -2) : raw).split('.').filter(Boolean);
  for (let n = star ? parts.length : parts.length - 1; n >= 1; n--) {
    const pkg = parts.slice(0, n).join('.');
    if (hasPackage(pkg)) return { pkg, rest: parts.slice(n), star };
  }
  return null;
}

/** Walk what follows the outer type: nested types, then at most one member. */
function walkRest(rest, hasNested) {
  const nested = []; let member = null;
  for (let j = 1; j < rest.length; j++) {
    const seg = rest[j];
    if (!member && hasNested(seg)) { nested.push(seg); continue; }
    // A nested type is CamelCase; a constant is capitals, or has an underscore (C.CENC_TYPE_cenc).
    const looksNested = /^[A-Z][A-Za-z0-9]*$/.test(seg) && /[a-z]/.test(seg);
    if (j === rest.length - 1 && !looksNested) { member = seg; continue; }
    return { nested, member, missingNested: seg };
  }
  return { nested, member, missingNested: null };
}

/**
 * What follows the declared package starts with lower-case segments and then a
 * type: the import is from a SUBPACKAGE the provider does not declare
 * (`android.media.metrics.LogSessionId` against a framework with `android.media`
 * and no `android.media.metrics`). Returns { subpackage, name } or null.
 */
function undeclaredSubpackage(pkg, rest) {
  let k = 0;
  while (k < rest.length - 1 && /^[a-z_][a-z0-9_]*$/.test(rest[k])) k++;
  return k > 0 ? { subpackage: [pkg, ...rest.slice(0, k)].join('.'), name: rest.slice(k).join('.') } : null;
}

// Scala imports are read here too (exports-catalog-swift-scala, 2026-12-28): Scala code uses Java classes by the same
// import path. A Scala import that names no Java type of the package is not reported as missing: a package is often
// declared in both languages, and whether a Scala type of that name exists is the Scala join's to say.
const isJavaRow = (r) => r && (r.lang === 'java' || r.lang === 'kotlin' || (r.lang === 'scala' && !r.relative));
export const isJvmImportRow = isJavaRow;
const notScalaMiss = (row, v) => (v && row.lang === 'scala' && v.verdict === 'notfound' ? null : v);

// A Java file's import that names a Scala type is not a missing Java type: the Scala join has it. Measured on Spark,
// whose Java tests import Scala classes of packages that only Scala files declare (org.apache.spark.mllib.linalg.Vector).
const scalaNames = new WeakMap();
function scalaTypeNames(key, units) {
  let set = scalaNames.get(key);
  if (!set) { set = new Set(); for (const [pkg, names] of units()) for (const n of names) set.add(`${pkg}.${n}`); scalaNames.set(key, set); }
  return set;
}
function namesScalaType(set, row) {
  if (!set.size) return false;
  const segs = String((row && row.target) || '').replace(/\.\*$/, '').split('.');
  for (let n = segs.length; n >= 2; n--) if (set.has(segs.slice(0, n).join('.'))) return true;
  return false;
}
const scalaInIndex = (B) => scalaTypeNames(B, function* () { for (const L of extractScalaExports(B).libraries.values()) for (const U of L.units.values()) yield [U.label, U.names.keys()]; });
const scalaInCatalog = (catalog) => scalaTypeNames(catalog, function* () { for (const e of Object.values(catalog.libraries || {})) if (e && e.language === 'scala') for (const [pkg, u] of Object.entries(e.units || {})) yield [pkg, Object.keys(u.names || {})]; });
const notScalaType = (v, set, row) => (v && v.verdict === 'notfound' && namesScalaType(set, row) ? null : v);

/** The join context of a live provider index: what it declares, and its lines for member checks. */
export function buildJavaJoinContext(B) {
  const x = extractJavaExports(B);
  return { ...x, B };
}

function hasMember(ctx, T, member) {
  const lines = ctx.B.fileLines.get(T.file) || [];
  const re = new RegExp(`^[^/*]*\\b${member.replace(/[$]/g, '\\$')}\\b\\s*(\\(|=|;|,|\\{|\\}|:|$)`);
  // An inline comment before the name is not a reason to miss it: `/* package */ static final String X =`.
  return lines.some((l) => re.test(stripCr(l).replace(/\/\*.*?\*\//g, ' ')));
}

/**
 * Judge one Java/Kotlin import row against a live provider.
 * null = the import names no package the provider declares. Otherwise
 * { verdict: 'resolved' | 'restricted' | 'private' | 'notfound' | 'star', pkg, name, fq, ... }:
 *   restricted  carries `marker`
 *   private     `reason`: 'not public' | 'test source set'
 *   notfound    `reason`: 'type' | 'nested' | 'member'
 *   star        an import of a whole package: counted, not judged
 */
export function classifyJavaImport(ctx, row) {
  const v = notScalaMiss(row, classifyJavaImport0(ctx, row));
  return v && v.verdict === 'notfound' && ctx.B ? notScalaType(v, scalaInIndex(ctx.B), row) : v;
}
function classifyJavaImport0(ctx, row) {
  const r = resolveTarget(row, (p) => ctx.packageSet.has(p));
  if (!r) return null;
  const { pkg, rest, star } = r;
  if (!rest.length) return { verdict: 'star', pkg, name: '*' };
  const fq = pkg + '.' + rest[0];
  const name = rest.join('.');
  const base = { pkg, name, fq, outer: rest[0] };
  let T = ctx.types.get(fq); let kind = 'type';
  if (!T && rest.length === 1 && ctx.functions.has(fq)) { T = ctx.functions.get(fq); kind = 'function'; }
  if (!T) {
    const sub = undeclaredSubpackage(pkg, rest);
    if (sub) return { ...base, ...sub, pkg: sub.subpackage, parent: pkg, fq: `${sub.subpackage}.${sub.name.split('.')[0]}`, verdict: 'notfound', reason: 'package' };
    return { ...base, verdict: 'notfound', reason: 'type' };
  }
  const at = { defSite: { file: T.file, line: T.line }, library: T.library, kind, typeKind: T.kind };
  if (T.test) return { ...base, ...at, verdict: 'private', reason: 'test source set' };
  if (!T.pub) return { ...base, ...at, verdict: 'private', reason: 'not public' };
  const w = walkRest(rest, (s) => T.nested.has(s));
  if (w.missingNested) return { ...base, ...at, verdict: 'notfound', reason: 'nested', missing: w.missingNested };
  if (w.member && !star && !hasMember(ctx, T, w.member)) return { ...base, ...at, verdict: 'notfound', reason: 'member', missing: w.member };
  const more = { ...base, ...at, member: w.member || null, tier: T.tier, idiom: T.idiom };
  return T.tier === 'restricted' ? { ...more, verdict: 'restricted', marker: T.marker } : { ...more, verdict: 'resolved' };
}

// ---------------------------------------------------------------------------
// The catalog
// ---------------------------------------------------------------------------

export const JAVA_KEY = 'java:';
export const isJavaEntry = (entry) => !!entry && entry.language === 'java';

/**
 * The library entries a Java/Kotlin index contributes to a catalog:
 * `java:<library>` -> { language: 'java', name, index, module, apiMarkers, exportCount, packages }.
 * `packages[pkg][Name]` = { tier, defSite, dottedPath, idiom, marker?, nested?, kind? }.
 * Restricted types are baked (an import of one must be judged) and are not counted in
 * `exportCount`. Non-public and test types are not baked.
 */
export function javaCatalogEntries(index, { indexName = null, importsReader = null, extracted = null } = {}) {
  const x = extracted || extractJavaExports(index);
  const idx = indexName || index.indexPath;
  const libs = {};
  for (const T of [...x.types.values(), ...x.functions.values()]) {
    if (!T.tier || !T.library) continue;
    const lib = x.libraries.get(T.library);
    const e = (libs[JAVA_KEY + T.library] ||= {
      language: 'java', name: T.library, index: idx, module: lib ? lib.module : null,
      ...(importsReader ? { importsReader } : {}),
      apiMarkers: { kind: x.convention.kind, counts: x.convention.counts },
      exportCount: 0, packages: {},
    });
    const pkg = (e.packages[T.pkg || '(default package)'] ||= {});
    if (pkg[T.name]) continue;
    pkg[T.name] = {
      tier: T.tier, defSite: `${norm(T.file)}:${T.line}`, dottedPath: T.fq, idiom: T.idiom,
      ...(T.marker ? { marker: T.marker } : {}),
      ...(T.nested.size ? { nested: [...T.nested].sort() } : {}),
      ...(T.kind !== 'class' ? { kind: T.kind } : {}),
    };
    if (T.tier !== 'restricted') e.exportCount++;
  }
  return libs;
}

/** package -> the keys of the Java libraries in a catalog that declare it. */
export function javaCatalogIndex(catalog) {
  const px = new Map();
  for (const [key, entry] of Object.entries((catalog && catalog.libraries) || {})) {
    if (!isJavaEntry(entry)) continue;
    for (const pkg of Object.keys(entry.packages || {})) (px.get(pkg) || px.set(pkg, []).get(pkg)).push(key);
  }
  return px;
}

/**
 * Judge one Java/Kotlin import row against a catalog. null = no catalogued Java library
 * declares the package. Otherwise { verdict, library, name, fq, rec?, marker?, member?, reason? }.
 * A nested type is checked against the baked list. A statically imported member is NOT
 * checked (`memberUnchecked`): a catalog holds types, and --imports-from reads the live index.
 */
export function classifyJavaAgainstCatalog(catalog, px, row) {
  const v = notScalaMiss(row, classifyJavaAgainstCatalog0(catalog, px, row));
  return v && v.verdict === 'notfound' ? notScalaType(v, scalaInCatalog(catalog), row) : v;
}
function classifyJavaAgainstCatalog0(catalog, px, row) {
  if (!isJavaRow(row)) return null;
  const r = resolveTarget(row, (p) => px.has(p));
  if (!r) return null;
  const { pkg, rest, star } = r;
  const keys = px.get(pkg);
  if (!rest.length) return { verdict: 'star', library: keys[0], pkg, name: '*' };
  const fq = pkg + '.' + rest[0]; const name = rest.join('.');
  let library = null; let rec = null;
  for (const k of keys) { const got = catalog.libraries[k].packages[pkg][rest[0]]; if (got) { library = k; rec = got; break; } }
  if (!rec) {
    const sub = undeclaredSubpackage(pkg, rest);
    return sub ? { verdict: 'notfound', reason: 'package', library: keys[0], pkg: sub.subpackage, parent: pkg, fq: `${sub.subpackage}.${sub.name.split('.')[0]}`, ...sub }
      : { verdict: 'notfound', reason: 'type', library: keys[0], pkg, name, fq };
  }
  const nestedSet = new Set(rec.nested || []);
  const w = walkRest(rest, (s) => nestedSet.has(s));
  if (rec.kind === 'function' && rest.length > 1) return { verdict: 'notfound', reason: 'nested', library, pkg, name, fq, rec };
  if (w.missingNested) return { verdict: 'notfound', reason: 'nested', missing: w.missingNested, library, pkg, name, fq, rec };
  const more = { library, pkg, name, fq, rec, member: w.member || null, memberUnchecked: !!(w.member && !star) };
  return rec.tier === 'restricted' ? { ...more, verdict: 'restricted', marker: rec.marker } : { ...more, verdict: 'resolved' };
}

/**
 * Credit an index's Java/Kotlin imports to the catalogued types they name. Keyed by the
 * QUALIFIED type name (two packages of one library can hold the same simple name); a
 * nested type or a member credits its outer type. A restricted type is credited too:
 * who reaches the unstable API is the point. A library's own files are not its users;
 * another library of the SAME index is, as `<index> :: <its library>`.
 * `fileLibrary` maps the importing index's files to its own libraries (extractJavaExports).
 */
export function annotateUsedByJava(catalog, indexName, importRows, fileLibrary = null) {
  const px = javaCatalogIndex(catalog);
  if (!px.size) return catalog;
  for (const row of importRows) {
    if (!isJavaRow(row)) continue;
    const v = classifyJavaAgainstCatalog(catalog, px, row);
    if (!v || !v.rec) continue;
    const entry = catalog.libraries[v.library];
    const copy = entry.index === indexName || (entry.alsoProvidedBy || []).includes(indexName);
    const userLib = fileLibrary ? fileLibrary.get(row.file) || null : null;
    if (copy && (!userLib || userLib === entry.name)) continue;
    const key = copy ? `${indexName} :: ${userLib}` : indexName;
    entry.usedBy ||= {};
    const m = (entry.usedBy[v.fq] ||= {});
    m[key] = (m[key] || 0) + 1;
  }
  return catalog;
}
