// exports-named.js — the export catalog and import join for languages that state their own exports (Go, Rust, C#, Swift, Scala, Objective-C) and for Windows binaries, in one shared shape
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * exports-catalog-go-rust-csharp (2026-12-27); Swift and Scala added by
 * exports-catalog-swift-scala (2026-12-28).
 *
 * Go, Rust and C# each say in the language what is exported (a capital
 * letter, `pub`, `public`) and each names its library in a manifest (go.mod,
 * Cargo.toml, a .csproj). What differs between them is how a file is read;
 * what is the same is everything after that. So each language supplies a small
 * reader, and this module holds the one shape they share:
 *
 *   library  { name, lang, manifest, dir, units }     a module, a crate, a project
 *   unit     { label, dir, alias, main, restricted, names }   a package, a module path, a namespace
 *   name     { kind, file, line, restricted?, private? }
 *
 * and the steps built on it: catalog entries, the join of one index's imports
 * to another's libraries (or to a catalog's), and who-uses credit.
 *
 * A language is a descriptor:
 *   id, title            'go', 'Go'
 *   words                { library: ['module', 'modules'], unit: ['package', 'packages'], manifest: 'go.mod' }
 *   read(index)          -> { files, manifests, libraries: Map, fileLibrary: Map, fallback }
 *   rows(index)          -> import rows that do not depend on what they resolve to (so they outlive the index)
 *   link(libraries)      -> lookups over a set of libraries
 *   resolve(ctx, row)    -> verdicts: [{ library, unit, name|null, verdict, ... }]
 *   join(unit, name)     -> how a qualified name is written ('pkg.Name', 'a::b::Name')
 *   show(lib, v)         -> the short form printed in a list
 *
 * Verdicts, shared: resolved; bound (the import names a package and no name of
 * it is judged); restricted (exported, and marked or placed as not for outside
 * use, with the marker); private (it exists and is not exported); notfound.
 */

import path from 'path';
import { extractGoImports } from './imports.js';
import { reTestExamplePath } from './ai-ml-detectors.js';
import { extractGoExports, goImportRows, linkGo, resolveGoImport } from './exports-go.js';
import { extractRustExports, rustImportRows, linkRust, resolveRustImport } from './exports-rust.js';
import { extractCSharpExports, csImportRows, linkCSharp, resolveCSharpImport } from './exports-csharp.js';
import { extractSwiftExports, swiftImportRows, linkSwift, resolveSwiftImport } from './exports-swift.js';
import { extractScalaExports, scalaImportRows, linkScala, resolveScalaImport } from './exports-scala.js';
import { extractObjcExports, objcImportRows, linkObjc, resolveObjcImport } from './exports-objc.js';
import { extractBinaryExports, binaryImportRows, linkBinaries, resolveBinaryImport } from './exports-binary.js';

const norm = (p) => String(p).replace(/\\/g, '/');

const GO = {
  id: 'go', title: 'Go',
  words: { library: ['module', 'modules'], unit: ['package', 'packages'], manifest: 'go.mod', fallbackUnit: 'package directory' },
  read: extractGoExports,
  rows: (index) => goImportRows(index, extractGoImports),
  link: linkGo,
  resolve: resolveGoImport,
  join: (unit, name) => (name ? `${unit}.${name}` : unit),
  show(libName, v) {
    const sub = v.unit === libName ? '' : v.unit.startsWith(libName + '/') ? v.unit.slice(libName.length + 1) : v.unit;
    if (!v.name) return sub || `${v.pkg || '(root package)'}`;
    // As a Go file writes it: the package's own name, then the name. -v gives the full import path.
    return `${v.pkg || sub.split('/').pop() || libName.split('/').pop()}.${v.name}`;
  },
  legend: 'Go: a name is exported when it starts with a capital letter; a package under a directory named internal/ is for the tree around that directory only (R).',
  joinNote: 'Go: an import names a package; the names are the ones the importing file selects from it (pkg.Name). ' +
    '"package level" (P) is an import from which no name is selected that way: a blank or dot import, or a package used only through a differently spelled local name. ' +
    '"restricted" (R) is a package under an internal/ directory. Methods, build constraints and files that are not in the index are not read, ' +
    'so "not found" (?) can be a name that a generated or platform-specific file declares.',
};

const RUST = {
  id: 'rust', title: 'Rust',
  words: { library: ['crate', 'crates'], unit: ['module', 'modules'], manifest: 'Cargo.toml', fallbackUnit: 'crate directory' },
  read: extractRustExports,
  rows: rustImportRows,
  link: linkRust,
  resolve: resolveRustImport,
  join: (unit, name) => (name ? `${unit}::${name}` : unit),
  show: (libName, v) => (v.name ? `${v.unit}::${v.name}` : `${v.unit}${v.star ? '::*' : ''}`),
  legend: 'Rust: a name is exported when it is pub and the path to it is public: declared in a module reached through pub mod from the crate root, or re-exported there with pub use. ' +
    'A name or module marked #[doc(hidden)] is listed apart (R).',
  joinNote: 'Rust: a use path names the item, and is joined by that path; so is a path written out in full where it is used (tauri::Builder::default()), ' +
    'when the importing crate\'s Cargo.toml is in the index to say what its dependencies are. "package level" (P) is a path that stops at a module or the crate, or ends in *: no item is named. ' +
    '"restricted" (R) is #[doc(hidden)]. "private-or-internal" (!) is an item or module that is there and is pub(crate) or private. ' +
    'Items made by macros, #[cfg] conditions, methods and dependencies renamed in Cargo.toml are not read, ' +
    'so "not found" (?) can be a name a macro declares or another crate\'s module re-exported whole.',
};

const CSHARP = {
  id: 'cs', title: 'C#',
  words: { library: ['project', 'projects'], unit: ['namespace', 'namespaces'], manifest: '.csproj', fallbackUnit: 'namespace', fallbackBy: 'the namespace' },
  read: extractCSharpExports,
  rows: csImportRows,
  link: linkCSharp,
  resolve: resolveCSharpImport,
  join: (unit, name) => (name ? `${unit}.${name}` : unit),
  show: (libName, v) => (!v.name ? v.unit : v.unit.startsWith('(') ? v.name : `${v.unit}.${v.name}`),
  legend: 'C#: a top-level type is exported when it is written public; one written internal, or with no modifier, is visible only inside its project and is not listed. ' +
    'Types only: members and nested types are not read. A type marked [EditorBrowsable(Never)] is listed apart (R).',
  joinNote: 'C#: a using directive names a namespace, so the types are the ones of that namespace whose names appear in the file as words; ' +
    'a file\'s own namespace and its parents are read as if imported. "package level" (P) is a using from which no type is named (extension methods, or nothing). ' +
    '"private-or-internal" (!) is an internal type named outright (using static, an alias, Namespace.Type); InternalsVisibleTo is not read. ' +
    'A namespace is joined to every library that declares it, whether or not the project references that library: project and package references are not read. ' +
    'Members, nested types and #if conditions are not read.',
};

// exports-catalog-swift-scala (2026-12-28).
const SWIFT = {
  id: 'swift', title: 'Swift',
  words: { library: ['target', 'targets'], unit: ['module', 'modules'], manifest: 'Package.swift', fallbackUnit: 'directory' },
  read: extractSwiftExports,
  rows: swiftImportRows,
  link: linkSwift,
  resolve: resolveSwiftImport,
  join: (unit, name) => (name ? `${unit}.${name}` : unit),
  show: (libName, v) => (v.name ? `${v.unit}.${v.name}` : v.unit),
  legend: 'Swift: a top-level declaration is exported when it is written public or open; one with no access word (internal), or written package, is visible inside its module or package only and is not listed. ' +
    'Top-level names only: members, nested types and extensions are not read. A name marked @_spi(...) is listed apart (R).',
  joinNote: 'Swift: an import names a module, so the names are the ones of that module that appear in the file as words; `import struct M.Name` names one outright. ' +
    '"package level" (P) is an import from which no top-level name is written (members and extensions only, or nothing). ' +
    '"restricted" (R) is @_spi. "private-or-internal" (!) is an internal name reached through @testable import, or one named outright. ' +
    'A word in the file that is also a name of the module is counted as a use of it, whatever else of that name is in scope. ' +
    'Members, extensions, @_exported re-exports and #if conditions are not read.',
};

const SCALA = {
  id: 'scala', title: 'Scala',
  words: { library: ['Maven module', 'Maven modules'], unit: ['package', 'packages'], manifest: 'pom.xml', fallbackUnit: 'directory' },
  read: extractScalaExports,
  rows: scalaImportRows,
  link: linkScala,
  resolve: resolveScalaImport,
  join: (unit, name) => (name ? `${unit}.${name}` : unit),
  show: (libName, v) => (v.name ? `${v.unit}.${v.name}${v.member ? `.${v.member}` : ''}` : `${v.unit}${v.star ? '._' : ''}`),
  legend: 'Scala: a top-level class, trait, object, enum or type is exported unless it is written private or protected (Scala is public by default). ' +
    'One written private[pkg] is listed apart (R): hidden from Scala code outside pkg, and public to Java code. So is one annotated @Private or @InternalApi. ' +
    'Types only: members, nested types and package object members are not read. An API annotation (@DeveloperApi, @Experimental, ...) is shown beside the kind.',
  joinNote: 'Scala: an import path names a type (or a member through it), and is joined by that path, tried as written and then under each package the file is in. ' +
    'The imports of Java and Kotlin files are read too: a Java file that imports a Scala type is a user of it. ' +
    '"package level" (P) is a wildcard import of a package from which no type is named, or an import of a package or of a package object member. ' +
    '"restricted" (R) is private[pkg] or @Private. "private-or-internal" (!) is a private type or one in a test source set. ' +
    'A wildcard import and the file\'s own packages are joined by the type names the file writes as words. ' +
    'In a package that Java files also declare, a name that is not a Scala type is left to the Java join and not reported as missing. ' +
    'Members, implicits, givens, export clauses and build.sbt are not read.',
};

// exports-catalog-objective-c (2026-12-29). Objective-C has no word for "exported": a name is public when the
// header that declares it is, and the build files say which headers are (src/core/exports-objc.js).
const OBJC = {
  id: 'objc', title: 'Objective-C',
  words: { library: ['framework', 'frameworks'], unit: ['header', 'headers'], manifest: 'podspec, Xcode project or module map', fallbackUnit: 'directory' },
  read: extractObjcExports,
  rows: objcImportRows,
  link: linkObjc,
  resolve: resolveObjcImport,
  join: (unit, name) => (name ? `${unit}:${name}` : unit),
  show: (libName, v) => (v.name ? v.name : v.unit),
  legend: 'Objective-C: a class, protocol, category, enum, typedef, extern constant or extern function is exported when the header that declares it is public, ' +
    'and the build says which headers are: the Xcode project\'s Public / Private setting, a podspec\'s source and private header globs, a module map. ' +
    'A name in a private header is listed apart (R). A category is a row of the library that declares it, written Class (Category), whoever\'s class it extends. ' +
    'Methods, properties and macros are not read.',
  joinNote: 'Objective-C: #import <Lib/Header.h> names a library and a header, a quoted import a header (matched by file name when exactly one library has it), @import Lib; a library. ' +
    'None names a declaration, so the names are the ones of that header that the importing file writes as words; an umbrella header (one that declares nothing itself and imports the library\'s other headers) and @import stand for all of the library\'s public headers. ' +
    'A category has no name a file writes: it is counted where its own header is imported directly. ' +
    '"package level" (P) is an import from which no class, protocol or other name is written (methods and macros only, or nothing). ' +
    '"restricted" (R) is a private header. "private-or-internal" (!) is a project header an Xcode target does not ship. "not found" (?) is a header the library as indexed does not have: often another version\'s. ' +
    'A word in the file that is also a name of the header is counted as a use of it. The imports of files under Pods/ and Carthage/ are a dependency\'s own and are left out. Methods, properties, macros, prefix headers (.pch) and names a header passes on from the headers it imports are not read.',
};

// Windows binaries (exports-catalog-binaries-op, 2026-12-29): read from the table block a build writes into a .op.
const PE = {
  id: 'pe', title: 'Windows binaries',
  words: { library: ['binary', 'binaries'], unit: ['export table', 'export tables'], manifest: 'export table', fallbackUnit: 'directory' },
  read: extractBinaryExports,
  rows: binaryImportRows,
  link: linkBinaries,
  resolve: resolveBinaryImport,
  join: (unit, name) => (name ? `${unit}!${name}` : unit),
  show: (libName, v) => (v.name ? v.name : v.unit),
  legend: 'Windows binaries: a DLL or EXE exports what its export table states, read when the index was built and kept in its .op: each name with its ordinal. ' +
    'A forwarder names the DLL and function it passes to. An export with no name is listed as #<ordinal>. ' +
    'An index built before 2026-12-29 has no tables in its .op files and lists no binary until it is rebuilt. ELF and Mach-O files are not read.',
  joinNote: 'Windows binaries: an import table names a DLL and, for each function, a name or an ordinal; delay-load imports are counted with the rest. ' +
    'A DLL is matched by file name, and only a copy built for the importer\'s machine (x64, x86, arm64); of several such copies, the one in the importer\'s directory, else none. ' +
    'An import by ordinal takes its name from the exporter\'s table and is marked [imported by ordinal N]. ' +
    'An api-ms-win-* or ext-ms-* name is an API set, not a DLL: such an import is matched by function name alone, only when exactly one indexed binary exports that name itself, and is marked [matched by name]; otherwise it is left out. ' +
    '"not found" (?) is a name or ordinal the DLL as indexed does not export: often another version\'s. ' +
    'What a program loads at run time (LoadLibrary, GetProcAddress) is in no table and is not joined.',
};

/** The languages read this way, in the order they are listed. */
export const NAMED = [GO, RUST, CSHARP, SWIFT, SCALA, OBJC, PE];

/** Whether a name is exported: it is listed and counted. One that exists and is not (pub(crate), internal) is kept only to say so of an import. */
export const isExported = (rec) => !rec.private;
export const namedById = (id) => NAMED.find((d) => d.id === id) || null;

export const NAMED_VERDICTS = [
  ['resolved', ' ', 'resolved'],
  ['bound', 'P', 'package level'],
  ['restricted', 'R', 'restricted'],
  ['private', '!', 'private-or-internal'],
  ['notfound', '?', 'not found'],
];

/** What a library is called when its manifest is not in the index, for a count: 'package directory' / 'package directories', 'namespace' / 'namespaces'. */
export const fallbackWord = (d, n) => (n === 1 ? d.words.fallbackUnit : /y$/.test(d.words.fallbackUnit) ? d.words.fallbackUnit.replace(/y$/, 'ies') : `${d.words.fallbackUnit}s`);

/** Said where a library is named by directory because its manifest is not in the index. */
export function namedFallbackNote(d, x) {
  if (!x.fallback) return null;
  const n = x.fallback; const many = d.words.library[1];
  const dirs = fallbackWord(d, n);
  return `No ${d.words.manifest} in this index covers ${n} ${dirs}, so ${n === 1 ? 'it is' : 'each is'} listed as a library of its own, named by ${d.words.fallbackBy || 'its directory'}. ` +
    `An index built before ${d.words.manifest} was a default file lacks it; rebuilt, these are grouped into ${many} as their authors named them.`;
}

/** The languages an index holds, each with what was read: [{ d, x }]. */
export function namedModels(index) {
  const out = [];
  for (const d of NAMED) { const x = d.read(index); if (x.files > 0 && x.libraries.size) out.push({ d, x }); }
  return out;
}

export const countNames = (L) => { let n = 0; for (const U of L.units.values()) for (const r of U.names.values()) if (isExported(r)) n++; return n; };

/**
 * An index's exported names in these languages as flat rows, the shape the
 * GUI's Exports list takes from every language: a "package" per unit, a row
 * per name. The language says these are exported, so the tier is `declared`;
 * a name or unit marked as not for outside use is `restricted`, with the marker.
 */
export function namedRecords(index) {
  const out = [];
  for (const { d, x } of namedModels(index)) for (const L of x.libraries.values()) for (const U of L.units.values()) for (const [name, r] of U.names) {
    if (!isExported(r)) continue;
    const marker = r.restricted || U.restricted || null;
    out.push({ name, package: U.label, tier: marker ? 'restricted' : 'declared', library: L.name, manifest: L.manifest, named: d.id, marker, kind: r.kind, defSite: { file: r.file, line: r.line } });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------

export const namedKey = (d) => `${d.id}:`;
export const isNamedEntry = (entry) => !!entry && NAMED.some((d) => d.id === entry.language);

/** The export names of an entry, as `usedBy` keys them. */
export function namedExportKeys(entry) {
  const d = namedById(entry.language); const out = [];
  for (const [label, U] of Object.entries((entry && entry.units) || {})) for (const [n, r] of Object.entries(U.names || {})) if (isExported(r)) out.push(d.join(label, n));
  return out.sort();
}

/**
 * The entries an index contributes for these languages. A library named by
 * its manifest is keyed `<lang>:<name>`: the name is the author's and means
 * the same in every index. One named by directory is keyed
 * `<lang>:<index>/<dir>`, because a directory name says nothing by itself.
 */
export function namedCatalogEntries(index, { indexName = null, importsReader = null } = {}) {
  const idx = indexName || String(index.indexPath || '');
  const out = {};
  for (const { d, x } of namedModels(index)) {
    for (const L of x.libraries.values()) {
      const units = {}; let count = 0;
      for (const U of L.units.values()) {
        const names = {};
        for (const [n, r] of U.names) { names[n] = { kind: r.kind, at: `${r.file}:${r.line}`, ...(r.restricted ? { restricted: r.restricted } : {}), ...(r.private ? { private: r.private } : {}), ...(r.via ? { via: r.via } : {}) }; if (isExported(r)) count++; }
        units[U.label] = { dir: U.dir, ...(U.alias ? { alias: U.alias } : {}), ...(U.main ? { main: true } : {}), ...(U.restricted ? { restricted: U.restricted } : {}), ...(U.globs ? { globs: U.globs } : {}), ...(U.mixed ? { mixed: true } : {}), names };
      }
      out[L.manifest ? `${namedKey(d)}${L.name}` : `${namedKey(d)}${idx}/${L.name}`] = {
        language: d.id, name: L.name, index: idx, manifest: !!L.manifest, dir: L.dir, exportCount: count, units,
        ...(importsReader ? { importsReader } : {}),
      };
    }
  }
  return out;
}

const catCache = new WeakMap();
/** A catalog's libraries of one language, in the shape a reader makes: Map<name, lib>, each with its catalog key. */
export function librariesFromCatalog(d, catalog) {
  let per = catCache.get(catalog);
  const libs = (catalog && catalog.libraries) || {};
  const n = Object.keys(libs).length;
  if (!per || per.n !== n) { per = { n, by: new Map() }; catCache.set(catalog, per); }
  if (per.by.has(d.id)) return per.by.get(d.id);
  const out = new Map();
  for (const [key, e] of Object.entries(libs)) {
    if (!e || e.language !== d.id) continue;
    const L = { name: e.name, lang: d.id, manifest: !!e.manifest, dir: e.dir || '', units: new Map(), key, entry: e };
    for (const [label, u] of Object.entries(e.units || {})) {
      const names = new Map();
      for (const [nm, r] of Object.entries(u.names || {})) {
        const at = String(r.at || ''); const c = at.lastIndexOf(':');
        names.set(nm, { kind: r.kind, file: c > 0 ? at.slice(0, c) : at, line: c > 0 ? Number(at.slice(c + 1)) : 0, restricted: r.restricted || null, private: r.private || null, ...(r.via ? { via: r.via } : {}) });
      }
      L.units.set(label, { label, dir: u.dir || '', alias: u.alias || null, main: !!u.main, restricted: u.restricted || null, names, ...(u.globs ? { globs: u.globs } : {}), ...(u.mixed ? { mixed: true } : {}) });
    }
    // Two indexes can each name a library by the same directory; the key tells them apart, the name does not.
    out.set(out.has(L.name) ? key : L.name, L);
  }
  per.by.set(d.id, out);
  return out;
}

/** An index's import rows for these languages, kept apart from the index: { go: [...], ... }. */
export function namedUses(index) {
  const out = {};
  for (const d of NAMED) { if (d.read(index).files > 0) { const rows = d.rows(index); if (rows.length) out[d.id] = rows; } }
  return out;
}

/**
 * Credit an index's imports to the catalog's libraries of these languages.
 * Another library of the providing index is credited as "<index> :: <library>";
 * a library is not its own user. `indexOrUses` is the index, or what
 * namedUses(index) returned for it.
 */
export function annotateUsedByNamed(catalog, indexName, indexOrUses) {
  const libs = (catalog && catalog.libraries) || {};
  if (!indexOrUses || !Object.values(libs).some(isNamedEntry)) return catalog;
  const uses = indexOrUses.fileLines ? namedUses(indexOrUses) : indexOrUses;
  for (const d of NAMED) {
    const rows = uses[d.id]; if (!rows || !rows.length) continue;
    const fromCat = librariesFromCatalog(d, catalog); if (!fromCat.size) continue;
    const ctx = d.link(fromCat);
    for (const row of rows) {
      for (const v of d.resolve(ctx, row)) {
        if (!v.name || (v.verdict !== 'resolved' && v.verdict !== 'restricted')) continue;
        const L = fromCat.get(v.library); const e = L && L.entry; if (!e) continue;
        const sameIndex = e.index === indexName || (e.alsoProvidedBy || []).includes(indexName);
        if (sameIndex && row.from === L.name) continue;
        const who = sameIndex ? `${indexName} :: ${row.from || '(no library)'}` : indexName;
        e.usedBy ||= {}; const m = (e.usedBy[d.join(v.unit, v.name)] ||= {}); m[who] = (m[who] || 0) + 1;
      }
    }
  }
  return catalog;
}

// ---------------------------------------------------------------------------
// The join
// ---------------------------------------------------------------------------

/**
 * Join import rows to a set of libraries. `ownLibrary(row, v)` says whether a
 * verdict is a library's use of itself, which is left out and counted.
 * Returns { joined: Map, byUser: Map, totalSites, ownSites, verdicts: { resolved: [...], ... } }.
 * A "site" is one import statement from which the name is taken.
 */
export function joinNamed(d, libraries, rows, { ownLibrary = () => false } = {}) {
  const ctx = d.link(libraries);
  const joined = new Map(); const byUser = new Map();
  let totalSites = 0, ownSites = 0;
  for (const row of rows) {
    const vs = d.resolve(ctx, row); if (!vs.length) continue;
    let counted = false, own = false;
    for (const v of vs) {
      if (ownLibrary(row, v)) { own = true; continue; }
      if (!counted) { totalSites++; counted = true; }
      const key = `${v.library}\u0001${v.unit}\u0001${v.name || (v.star ? '*' : '')}\u0001${v.verdict}`;
      let j = joined.get(key);
      if (!j) { j = { ...v, lang: d.id, named: true, sites: [], siteCount: 0, testSites: 0, uses: 0 }; joined.set(key, j); }
      if (j.sites.length < 3) j.sites.push(`${row.file}:${row.line}`);
      j.siteCount++; j.uses += v.sites || 1;
      if (row.test || reTestExamplePath.test(norm(row.file))) j.testSites++;
      const user = row.from || '(no library)';
      const u = byUser.get(user) || { resolved: 0, bound: 0, restricted: 0, private: 0, notfound: 0 };
      u[v.verdict]++; byUser.set(user, u);
    }
    if (own && !counted) ownSites++;
  }
  const verdicts = Object.fromEntries(NAMED_VERDICTS.map(([k]) => [k, []]));
  for (const j of joined.values()) verdicts[j.verdict].push(j);
  for (const k of Object.keys(verdicts)) verdicts[k].sort((a, b) => b.siteCount - a.siteCount || String(a.unit + a.name).localeCompare(String(b.unit + b.name)));
  return { joined, byUser, totalSites, ownSites, verdicts };
}

/** What follows a joined name in a list, in words. */
export function describeNamedVerdict(j) {
  // `guessed` is true for a library matched by its directory name, or the words for another kind of indirect match.
  const guess = j.guessed ? `  [${j.guessed === true ? 'matched by directory' : j.guessed}]` : '';
  if (j.verdict === 'resolved') return `->  ${j.def}${j.kind ? ` (${j.kind})` : ''}${guess}`;
  if (j.verdict === 'restricted') return `${j.def ? `->  ${j.def}  ` : ''}[${j.marker}]${guess}`;
  if (j.verdict === 'private') return `${j.def ? `->  ${j.def}  ` : ''}(${j.why || 'not exported'})${guess}`;
  return `(${j.why})${guess}`;
}

/** Whether a catalog entry was written from this very index (so its libraries are this index's own). */
export function entryIsFrom(entry, index) {
  const here = path.resolve(String(index.indexPath || ''));
  return [entry.index, ...(entry.alsoProvidedBy || [])].some((x) => path.resolve(String(x)) === here);
}

/**
 * One index against a catalog, for every language here that both hold:
 *   [{ d, sites, own, items: [joined rows, each with .library = its catalog key and .label for display] }]
 */
export function joinNamedToCatalog(index, catalog) {
  const out = [];
  for (const d of NAMED) {
    const fromCat = librariesFromCatalog(d, catalog); if (!fromCat.size) continue;
    if (!(d.read(index).files > 0)) continue;
    const rows = d.rows(index); if (!rows.length) continue;
    const r = joinNamed(d, fromCat, rows, {
      ownLibrary: (row, v) => { const L = fromCat.get(v.library); return !!L && entryIsFrom(L.entry, index) && row.from === L.name; },
    });
    const items = [];
    for (const j of r.joined.values()) {
      const L = fromCat.get(j.library);
      items.push({ ...j, libraryName: L.name, library: L.key, name: d.show(L.name, j), module: j.unit });
    }
    out.push({ d, sites: r.totalSites, own: r.ownSites, items });
  }
  return out;
}
