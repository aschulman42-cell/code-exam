// exports-scala.js — Scala for the export catalog: Maven modules, packages, top-level types, and the join by import, Java files' imports of Scala types included
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * Scala (exports-catalog-swift-scala, 2026-12-28).
 *
 * Scala is public by default: a top-level class, trait, object, enum or type
 * with no visibility word is visible everywhere. So what is listed is every
 * such type (decided 2026-12-28: public types, `private[x]` apart, types only):
 *
 *   no visibility word     exported
 *   private[pkg]           exported and listed apart as restricted (R): hidden
 *                          from Scala code outside `pkg`, and public to Java
 *                          code, because the JVM has no such access level
 *   private, protected,    not exported; kept, so that an import of one can
 *   private[this]          be told it is there and private
 *
 * A type annotated @Private, @InternalApi or @InternalStableApi is restricted
 * too. API annotations (@DeveloperApi, @Stable, @Evolving, @Experimental,
 * @Unstable, @ApiMayChange, @DoNotInherit, @deprecated, @experimental) are
 * shown beside the kind and decide nothing. These lists are Spark's and Akka's
 * conventions, written by hand; another codebase's own annotations are not known.
 *
 * A library is a Maven module: a `pom.xml`, named by its `<artifactId>` with
 * the Scala version suffix dropped (`spark-core_2.13` -> `spark-core`), holding
 * the `.scala` files under its directory that no deeper pom.xml claims. A unit
 * is a package. Where no pom.xml covers a file, a library is the directory
 * above `src/` (else the topmost directory holding Scala files directly), named
 * by it. `build.sbt` and Gradle files are not read: sbt names its modules in
 * code.
 *
 * The join reads Scala imports and, because Scala and Java share packages and
 * call each other freely, the imports of the index's Java and Kotlin files as
 * well: a Java file that imports a Scala class is a user of it. (The other
 * crossing, a Scala file importing a Java class, is made by the Java join,
 * which reads Scala imports too.) An import path is tried as written and then
 * against each package the file is in, as Scala resolves it. A wildcard import
 * of a package, and the file's own packages, are joined by the type names the
 * file writes as words. In a package that Java files of the same index also
 * declare, a name that is not a Scala type is taken to be a Java class and is
 * not reported as missing.
 *
 * Read by line pattern over text with comments and string contents removed.
 * A type is top-level when it sits directly in the file (at the left margin,
 * so that Scala 3 indented bodies are not mistaken for it), in a `package x {`
 * block, or in a `package object`. Not read: members, nested types, package
 * object values and methods, implicits and givens, `export` clauses, and
 * anything a macro or compiler plugin generates. No Scala 3 codebase was at
 * hand: its forms are tested on hand-written files only.
 */

import { extractScalaImports, extractJavaImports, isScalaFile, isJavaFile, scalaClean } from './imports.js';
import { isTestPath } from './test-paths.js';

const norm = (p) => String(p).replace(/\\/g, '/');
const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const under = (dir, root) => root === '' || dir === root || dir.startsWith(root + '/');

const RESTRICTING = new Set(['Private', 'InternalApi', 'InternalStableApi']);
const NOTED = new Set(['DeveloperApi', 'Stable', 'Evolving', 'Experimental', 'Unstable', 'ApiMayChange', 'DoNotInherit', 'deprecated', 'experimental']);

const WORDS = '(?:(?:private|protected)(?:\\[[\\w.]+\\])?|final|sealed|abstract|implicit|lazy|case|open|opaque|transparent|inline|infix|override)';
const TYPE = new RegExp(`^((?:@[\\w.]+(?:\\([^)]*\\))?\\s+)*)((?:${WORDS}\\s+)*)(class|trait|object|enum|type)\\s+(\`[^\`]+\`|[A-Za-z_$][\\w$]*)`);
const isTestSource = (fp) => /(?:^|\/)src\/(?:test|it)\//.test(fp) || isTestPath(fp);

/**
 * One Scala file: its packages with their top-level types, and its words.
 *   { packages: Map<pkg, [{ name, kind, line, vis, marker, notes }]>, scope: [pkg, ...innermost first], idents: Set }
 * `vis` is 'public', 'restricted' (with `marker`) or 'private'.
 */
export function scalaDeclarations(lines) {
  const clean = scalaClean(lines);
  const packages = new Map(); const idents = new Set(); const scope = [];
  const stack = [];                 // package blocks: { ns, bodyDepth }
  let filePkg = '', depth = 0, pendingNs = null, annos = [];
  const current = () => (stack.length ? stack[stack.length - 1].ns : filePkg);
  const level = () => (stack.length ? stack[stack.length - 1].bodyDepth : 0);
  const open = (ns) => { if (!packages.has(ns)) packages.set(ns, []); };
  for (let i = 0; i < clean.length; i++) {
    const s = clean[i]; const t = s.trim();
    if (t) {
      let m;
      if ((m = /^package\s+object\s+(`[^`]+`|[A-Za-z_$][\w$]*)/.exec(t))) {
        const outer = current(); pendingNs = outer ? `${outer}.${m[1].replace(/`/g, '')}` : m[1].replace(/`/g, ''); annos = [];
      } else if ((m = /^package\s+([A-Za-z_][\w.]*)\s*(\{)?\s*$/.exec(t))) {
        const outer = current(); const ns = outer ? `${outer}.${m[1]}` : m[1];
        if (m[2]) pendingNs = ns; else { filePkg = ns; scope.unshift(ns); open(ns); }
        annos = [];
      } else if (depth === level() && !pendingNs && (stack.length > 0 || /^\S/.test(s))) {
        if (/^(?:@[\w.]+(?:\([^)]*\))?\s*)+$/.test(t)) annos.push(...t.replace(/\([^)]*\)/g, '').match(/@[\w.]+/g));
        else {
          if ((m = TYPE.exec(t)) && !/^case\s+[^co]/.test(t)) {
            const all = [...annos, ...(m[1].match(/@[\w.]+/g) || [])].map((a) => a.replace(/^@/, '').replace(/\(.*$/, '').split('.').pop());
            const v = /\b(private|protected)(?:\[([\w.]+)\])?/.exec(m[2]);
            let vis = 'public', marker = null;
            if (v) { if (v[2] && v[2] !== 'this') { vis = 'restricted'; marker = `${v[1]}[${v[2]}]`; } else vis = 'private'; }
            const r = all.find((a) => RESTRICTING.has(a));
            if (vis === 'public' && r) { vis = 'restricted'; marker = `@${r}`; }
            const ns = current(); open(ns);
            const list = packages.get(ns); const name = m[4].replace(/`/g, '');
            const notes = all.filter((a) => NOTED.has(a));
            const prev = list.find((x) => x.name === name);
            // A class and its companion object are one name: as visible as the more visible of the two.
            if (prev) { if (vis === 'public' && prev.vis !== 'public') { prev.vis = 'public'; prev.marker = null; } else if (vis === 'restricted' && prev.vis === 'private') { prev.vis = vis; prev.marker = marker; } }
            else list.push({ name, kind: m[3], line: i + 1, vis, marker, notes });
          }
          annos = [];
        }
      }
      if (!/^(?:import|package)\s/.test(t)) {
        const re = /(?<![\w.])[A-Z][\w$]*/g;
        while ((m = re.exec(s))) idents.add(m[0]);
      }
    }
    for (const c of s) {
      if (c === '{') { depth++; if (pendingNs) { stack.push({ ns: pendingNs, bodyDepth: depth }); open(pendingNs); pendingNs = null; } }
      else if (c === '}') { depth = Math.max(0, depth - 1); while (stack.length && depth < stack[stack.length - 1].bodyDepth) stack.pop(); }
    }
  }
  return { packages, scope, idents };
}

/** A pom.xml's own artifactId (not its parent's), with a Scala version suffix dropped. */
export function pomArtifact(text) {
  const own = String(text).replace(/<parent>[\s\S]*?<\/parent>/, '').replace(/<(dependencies|dependencyManagement|build|profiles|reporting)>[\s\S]*$/, '');
  const m = /<artifactId>\s*([^<\s]+)\s*<\/artifactId>/.exec(own);
  return m ? m[1].replace(/_(?:\$\{[^}]+\}|\d+(?:\.\d+)*)$/, '') : null;
}

const cache = new WeakMap();

/**
 * An index's Scala, as libraries. Returns
 *   { files, scalaFiles, manifests, libraries: Map<name, lib>, fileLibrary: Map<file, name>, fallback, parsed: Map<file, declarations>, jvmFiles: [[file, lines]] }
 * lib  = { name, lang: 'scala', manifest: bool, dir, units: Map<package, unit> }
 * unit = { label (the package), dir, alias: null, main: false, restricted: null, mixed?: true, names: Map<type, { kind, file, line, private?, restricted? }> }
 * `files` counts the Scala files and, when there are any or a join asks, the
 * Java and Kotlin files whose imports are read with them. `fallback` counts
 * the libraries named by directory because no pom.xml covers their files.
 */
export function extractScalaExports(index) {
  const hit = cache.get(index); if (hit) return hit;
  const files = []; const poms = []; const jvmFiles = []; const javaPkgs = new Set();
  for (const [p0, lines] of index.fileLines || []) {
    const p = norm(p0);
    if (isScalaFile(p) && /\.scala$/i.test(p)) files.push([p, lines]);
    else if (/(?:^|\/)pom\.xml$/i.test(p)) { const a = pomArtifact(lines.join('\n')); if (a) poms.push({ dir: dirOf(p), name: a }); }
    else if (isJavaFile(p)) {
      jvmFiles.push([p, lines]);
      for (let i = 0; i < Math.min(lines.length, 80); i++) { const m = /^\s*package\s+([\w.]+)/.exec(lines[i]); if (m) { javaPkgs.add(m[1]); break; } }
    }
  }
  poms.sort((a, b) => b.dir.length - a.dir.length);              // deepest first: a nested module owns its own files
  const libraries = new Map(); const fileLibrary = new Map(); const parsed = new Map();
  const looseDirs = [...new Set(files.filter(([p]) => !poms.some((k) => under(dirOf(p), k.dir))).map(([p]) => dirOf(p)))].sort((a, b) => a.length - b.length);
  const fallbackDir = (p) => {
    const m = /^(.*?)(?:^|\/)src\/(?:main|test|it)\//.exec(p);
    if (m) return m[1] || '.';
    return looseDirs.find((d) => under(dirOf(p), d)) || '.';
  };
  const libFor = (name, manifest, dir) => {
    let L = libraries.get(name);
    if (!L) { L = { name, lang: 'scala', manifest, dir, units: new Map() }; libraries.set(name, L); }
    return L;
  };
  const libOf = (p) => { const k = poms.find((x) => under(dirOf(p), x.dir)); return k ? { name: k.name, manifest: true, dir: k.dir } : null; };
  for (const [p, lines] of files) {
    const d = scalaDeclarations(lines); parsed.set(p, d);
    const own = libOf(p) || { name: fallbackDir(p), manifest: false, dir: fallbackDir(p) };
    fileLibrary.set(p, own.name);
    const test = isTestSource(p);
    for (const [pkg, types] of d.packages) {
      if (!types.length) continue;
      const L = libFor(own.name, own.manifest, own.dir);
      const label = pkg || '(no package)';
      let U = L.units.get(label);
      if (!U) { U = { label, dir: dirOf(p), alias: null, main: false, restricted: null, names: new Map(), ...(javaPkgs.has(pkg) ? { mixed: true } : {}) }; L.units.set(label, U); }
      for (const t of types) {
        if (U.names.has(t.name)) continue;
        const kind = t.notes.length ? `${t.kind} ${t.notes.map((n) => '@' + n).join(' ')}` : t.kind;
        U.names.set(t.name, {
          kind, file: p, line: t.line,
          ...(test ? { private: 'test source set' } : t.vis === 'private' ? { private: 'private' } : {}),
          ...(!test && t.vis === 'restricted' ? { restricted: t.marker } : {}),
        });
      }
    }
  }
  for (const [p] of jvmFiles) { const k = libOf(p); if (k) fileLibrary.set(p, k.name); }
  const out = {
    lang: 'scala', files: files.length + jvmFiles.length, scalaFiles: files.length, manifests: poms.length, libraries, fileLibrary, parsed, jvmFiles,
    fallback: [...libraries.values()].filter((L) => !L.manifest).length,
  };
  cache.set(index, out);
  return out;
}

/**
 * Import rows: one per name a Scala import names, one per wildcard, one per
 * package a Scala file is in (its names are in scope with no import), and one
 * per import of a Java or Kotlin file.
 *   { file, line, module (the dotted path), star, kind: 'name'|'star'|'own', scope, ids, jvm: 'scala'|'java', from, test }
 * `ids` is the file's capitalised words, on the rows that are joined by them.
 */
export function scalaImportRows(index) {
  const x = extractScalaExports(index);
  const rows = [];
  for (const [fp, lines] of index.fileLines || []) {
    const p = norm(fp);
    const d = x.parsed.get(p); if (!d) continue;
    const from = x.fileLibrary.get(p) || null; const test = isTestSource(p);
    const ids = [...d.idents];
    const named = new Set();
    for (const r of extractScalaImports(lines, p)) {
      const path = r.name ? `${r.module}.${r.name}` : r.module;
      if (r.star) named.add(r.module);
      rows.push({ file: p, line: r.line, module: path, star: !!r.star, kind: r.star ? 'star' : 'name', scope: r.scope || [], ids: r.star ? ids : null, jvm: 'scala', from, test });
    }
    for (const pkg of d.scope) { if (named.has(pkg)) continue; rows.push({ file: p, line: 1, module: pkg, star: true, kind: 'own', scope: [], ids, jvm: 'scala', from, test }); }
  }
  for (const [p, lines] of x.jvmFiles) {
    const got = extractJavaImports(lines, p); if (!got.length) continue;
    const from = x.fileLibrary.get(p) || null; const test = isTestSource(p);
    let ids = null;
    for (const r of got) {
      const t = String(r.target || ''); const star = t.endsWith('.*');
      if (star && !ids) { ids = new Set(); const re = /(?<![\w.])[A-Z][\w$]*/g; for (const l of lines) { if (/^\s*(?:\/\/|\*|\/\*|import\s)/.test(l)) continue; let m; while ((m = re.exec(l))) ids.add(m[0]); } ids = [...ids]; }
      rows.push({ file: p, line: r.line, module: star ? t.slice(0, -2) : t, star, kind: star ? 'star' : 'name', scope: [], ids: star ? ids : null, jvm: 'java', from, test });
    }
  }
  return rows;
}

/** Lookups over a set of Scala libraries: every (library, unit) that declares each package. */
export function linkScala(libraries) {
  const byPkg = new Map();
  for (const L of libraries.values()) for (const U of L.units.values()) { if (!byPkg.has(U.label)) byPkg.set(U.label, []); byPkg.get(U.label).push({ L, U }); }
  return { byPkg };
}

function typeVerdict(L, U, name, rec, explicit, member) {
  const base = { library: L.name, unit: U.label, manifest: L.manifest, guessed: false, name, kind: rec.kind, def: `${rec.file}:${rec.line}`, sites: 1, ...(member ? { member } : {}) };
  if (rec.private) return explicit ? { ...base, verdict: 'private', why: rec.private === 'private' ? 'private: not visible outside its file or package' : `in the ${rec.private}` } : null;
  return rec.restricted ? { ...base, verdict: 'restricted', marker: rec.restricted } : { ...base, verdict: 'resolved' };
}

/**
 * What one row lands on. The path is tried as written, then under each
 * package the file is in. A wildcard of a package gives one verdict per type
 * of it the file writes, or one for the package; a path to a type (or through
 * a type to a member of it) gives the type's verdict. Empty when no library
 * here declares a package the path lies in.
 */
export function resolveScalaImport(ctx, row) {
  const tries = [row.module, ...(row.scope || []).map((o) => `${o}.${row.module}`)];
  for (const full of tries) {
    const out = [];
    const asPkg = ctx.byPkg.get(full);
    if (asPkg) {
      if (row.star) {
        for (const { L, U } of asPkg) for (const id of row.ids || []) {
          const rec = U.names.get(id); if (!rec) continue;
          const v = typeVerdict(L, U, id, rec, false); if (v) out.push(v);
        }
      }
      // No type named: the import (not a file's mere membership of the package) is joined to the package alone.
      if (!out.length && row.kind !== 'own') {
        for (const { L, U } of asPkg) {
          if (![...U.names.values()].some((r) => !r.private)) continue;
          out.push({ library: L.name, unit: U.label, manifest: L.manifest, guessed: false, name: null, star: row.star, verdict: 'bound', sites: 1,
            why: row.star ? 'no type of the package is named in the file; package object members and implicits are not read' : 'the import names a package' });
        }
      }
      return out;
    }
    const segs = full.split('.');
    for (let k = segs.length - 1; k >= 1; k--) {
      const hits = ctx.byPkg.get(segs.slice(0, k).join('.')); if (!hits) continue;
      const name = segs[k]; const member = row.star ? '_' : segs.slice(k + 1).join('.') || null;
      let found = false;
      for (const { L, U } of hits) {
        const rec = U.names.get(name); if (!rec) continue;
        found = true; out.push(typeVerdict(L, U, name, rec, true, member));
      }
      if (!found && k === segs.length - 1 && !row.star && full === row.module) {
        const { L, U } = hits[0];
        const base = { library: L.name, unit: U.label, manifest: L.manifest, guessed: false, sites: 1 };
        // A Java file's import is the Java join's to judge; so is a name in a package Java files share.
        if (row.jvm === 'scala' && !hits.some((h) => h.U.mixed)) {
          // ALL_CAPS is a constant by convention (a package object's val), not a type: measured on Spark's
          // org.apache.spark.internal.config, where it was most of the false "not found".
          if (/^[A-Z]/.test(name) && !/^[A-Z][A-Z0-9_]*$/.test(name)) out.push({ ...base, name, verdict: 'notfound', why: 'no top-level Scala type of that name in the package as indexed' });
          else out.push({ ...base, name: null, verdict: 'bound', why: `\`${name}\` is not a type: a package object member or a subpackage with no types, neither of which is read` });
        }
      }
      // A longer path under a package of the file's own that names no type there is not this path: try the next reading.
      if (out.length || found) return out;
      break;
    }
  }
  return [];
}
