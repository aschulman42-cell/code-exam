// import-join.js — joins one index's imports to another's export catalog, verdicting resolved / private / not-found; tells an index's own use from others' (isOwnUser) and takes it out of a catalog as read (stripOwnUse)
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * import-join.js — shared cross-index import<->export join core (#162).
 *
 * Extracted from src/commands/imports-from.js (#154) with NO behavior change,
 * so the live `--imports-from` join, the `--imports <catalog>` consumer
 * (issue-162-imports-consumer), and `--exports --emit-catalog` all share ONE
 * root-alias derivation + verdict classifier.
 *
 * Two halves:
 *   buildJoinContext(B)        — derive B's export catalog + root aliases +
 *                                lazy-registry map from a live library index.
 *   classifyOne(ctx, sub, name) — the per-import verdict (resolved /
 *                                private-or-internal / not-found), incl.
 *                                ancestor re-export, submodule, module-__all__,
 *                                and lazy-registry rescue. Pure w.r.t. ctx.
 *
 * Plus buildCatalogEntry(index) — the serializable, library-keyed export
 * catalog for one index, partitioned by root alias, for `--emit-catalog`.
 */

import path from 'path';
import { extractImports, extractPythonImports } from './imports.js';
import { extractExports, resolveModuleFile, findDefLine, extractDunderAll, buildFileMap as pythonFileMap } from './exports.js';
import { extractJavaExports, javaCatalogEntries, annotateUsedByJava, isJavaEntry } from './exports-java.js';
import { extractJsExports, jsCatalogEntries, annotateUsedByJs, isJsEntry, jsExportKeys, withJsMembers } from './exports-js.js';
import { cCatalogEntries, annotateUsedByC, isCEntry, cExportKeys, classifyCAgainstCatalog } from './exports-c.js';
import { namedCatalogEntries, annotateUsedByNamed, isNamedEntry, namedExportKeys } from './exports-named.js';

export const norm = (fp) => fp.replace(/\\/g, '/');

export function buildFileMap(index) {
  return pythonFileMap(index);      // one map for both modules: paths as stored, and as imported (exports.js importDirs)
}

/**
 * B's root aliases — the first segments under which OTHER codebases import B.
 * Structural signal: a root-level __init__.py means B was built INSIDE its
 * package (.scikit-learn: `sklearn.base` resolves only after dropping the
 * first segment); no root __init__ means a collection of packages
 * (site-packages), whose top-level labels are genuine roots.
 */
export function deriveRootAliases(bFileMap, bPkgLabels, bImportRows, rootIsPackage) {
  if (!rootIsPackage) {
    const aliases = new Set();
    for (const label of bPkgLabels) {
      if (label !== '(root)') aliases.add(label.split('.')[0]);
    }
    return { aliases, insidePackage: false };
  }
  const SUFFIXES = ['.py', '.pyi', '/__init__.py', '/__init__.pyi'];
  const counts = new Map();
  for (const r of bImportRows) {
    if (r.relative) continue;
    const segs = r.module.split('.');
    if (segs.length < 2) continue;
    const full = segs.join('/');
    if (SUFFIXES.some(s => bFileMap.has((full + s).toLowerCase()))) continue;
    const rest = segs.slice(1).join('/');
    if (SUFFIXES.some(s => bFileMap.has((rest + s).toLowerCase()))) {
      counts.set(segs[0], (counts.get(segs[0]) || 0) + 1);
    }
  }
  // Dominance filter: coincidental collisions (scipy.cluster matching
  // sklearn's cluster/) score a handful of hits; the real package scores
  // hundreds. Without it, scipy imports joined to a .scikit-learn B.
  const top = Math.max(0, ...counts.values());
  const selfAliases = new Set(
    [...counts.entries()].filter(([, c]) => c >= 3 && c >= top * 0.5).map(([seg]) => seg));
  return { aliases: selfAliases, insidePackage: true };
}

/** Does an import module target B? Returns the module path INSIDE B
 *  ('' = B's root) or null. */
export function subPathInB(module, bPkgLabels, roots) {
  if (!roots.insidePackage && bPkgLabels.has(module)) return module;
  const segs = module.split('.');
  if (roots.aliases.has(segs[0])) {
    if (roots.insidePackage) return segs.slice(1).join('.');
    return module;   // site-packages-style: B paths keep the root segment
  }
  return null;
}

const TIER_RANK = { declared: 0, promoted: 1, heuristic: 2 };

/**
 * Build the join context from a live library index B: its tiered export
 * catalog (exportsByPkg), package labels, root aliases, file map, and the
 * lazy-registry (_import_structure/_LazyModule) package map. Everything
 * classifyOne needs.
 */
export function buildJoinContext(B) {
  const { records: bRecords, packages: bPackages } = extractExports(B);
  const rootIsPackage = Boolean(bPackages.get('') && bPackages.get('').initFile);
  const bFileMap = buildFileMap(B);
  const bImports = extractImports(B);
  const bPkgLabels = new Set(bRecords.map(r => r.package));
  const exportsByPkg = new Map();
  for (const r of bRecords) {
    let m = exportsByPkg.get(r.package);
    if (!m) { m = new Map(); exportsByPkg.set(r.package, m); }
    const prev = m.get(r.name);
    if (!prev || TIER_RANK[r.tier] < TIER_RANK[prev.tier]) m.set(r.name, r);
  }
  const roots = deriveRootAliases(bFileMap, bPkgLabels, bImports.rows, rootIsPackage);

  const lazyPkgs = new Map();   // label -> { initLines, dir }
  for (const p of bPackages.values()) {
    if (p.notes && p.notes.some(n => n.includes('_import_structure'))) {
      lazyPkgs.set(p.dotted || '(root)', {
        initLines: (p.initFile && B.fileLines.get(p.initFile)) || [],
        dir: p.dir,
      });
    }
  }
  return { B, bRecords, bPackages, bFileMap, bPkgLabels, exportsByPkg, roots, lazyPkgs };
}

export function lazyOwnerOf(ctx, sub) {
  const parts = sub ? sub.split('.') : [];
  for (let k = parts.length; k >= 0; k--) {
    const label = parts.slice(0, k).join('.') || '(root)';
    if (ctx.lazyPkgs.has(label)) return label;
  }
  return null;
}

/**
 * Classify one imported name against B. `sub` is the module path inside B
 * (from subPathInB), `name` the imported symbol. Returns
 * { verdict, rec?, defSite?, isModule?, lazyOwner?, fromFile? }.
 * Verbatim port of imports-from.js's verdict logic (#154).
 */
export function classifyOne(ctx, sub, name) {
  const { exportsByPkg, bFileMap, bPackages, B } = ctx;
  const label = sub || '(root)';
  const rec = exportsByPkg.get(label) && exportsByPkg.get(label).get(name);
  if (rec && rec.tier !== 'heuristic') return { verdict: 'resolved', rec };

  // Ancestor packages: `from b.metrics.pairwise import cosine_similarity`
  // where metrics/__init__ re-exports the name — public via the parent.
  {
    const parts = sub ? sub.split('.') : [];
    for (let k = parts.length - 1; k >= 0; k--) {
      const ancLabel = parts.slice(0, k).join('.') || '(root)';
      const r2 = exportsByPkg.get(ancLabel) && exportsByPkg.get(ancLabel).get(name);
      if (r2 && r2.tier !== 'heuristic') return { verdict: 'resolved', rec: r2 };
    }
  }

  // `from b.pkg import submodule` — the imported name is itself a module.
  const subModFile = resolveModuleFile(bFileMap, '', (sub ? sub + '.' : '') + name);
  if (subModFile) {
    return { verdict: 'resolved', rec: rec || null, defSite: { file: subModFile, line: 1 }, isModule: true };
  }

  if (rec) return { verdict: 'private', rec };   // heuristic-tier hit

  // sub '' = B's root package: the "module" is the root __init__ itself.
  const fromFile = sub
    ? resolveModuleFile(bFileMap, '', sub)
    : (bPackages.get('') && bPackages.get('').initFile) || null;
  if (fromFile) {
    const modLines = B.fileLines.get(fromFile) || [];
    const modAll = extractDunderAll(modLines);
    const declaredHere = modAll.names.some(n => n.name === name);
    let defLine = findDefLine(modLines, name);
    let defSite = defLine ? { file: fromFile, line: defLine } : null;
    if (!defSite) {
      const modDir = norm(fromFile).includes('/') ? norm(fromFile).slice(0, norm(fromFile).lastIndexOf('/')) : '';
      const reexp = extractPythonImports(modLines, fromFile, { includeRelative: true })
        .find(r => (r.alias || r.name) === name);
      if (reexp) {
        const srcFile = resolveModuleFile(bFileMap, modDir, reexp.module);
        if (srcFile) {
          const srcLine = findDefLine(B.fileLines.get(srcFile) || [], reexp.name);
          defSite = { file: srcFile, line: srcLine || 1 };
        }
      }
    }
    if (declaredHere && defSite) {
      return { verdict: 'resolved', rec: { tier: 'declared', idiom: 'module __all__', defSite, dottedPath: null } };
    }
    if (defSite) return { verdict: 'private', defSite, lazyOwner: lazyOwnerOf(ctx, sub) };
  }

  // Lazy-registry rescue (#153 fast-follow gap).
  const lazyLabel = lazyOwnerOf(ctx, sub);
  if (lazyLabel) {
    const lazy = ctx.lazyPkgs.get(lazyLabel);
    const reLit = new RegExp(`["']${name}["']`);
    if (lazy.initLines.some(l => reLit.test(l))) {
      return { verdict: 'resolved', rec: { tier: 'declared', idiom: 'lazy registry (literal)', defSite: null, dottedPath: null } };
    }
    let childHit = null;
    for (const fp of B.fileLines.keys()) {
      const n = norm(fp);
      const dir = n.includes('/') ? n.slice(0, n.lastIndexOf('/')) : '';
      if (dir !== lazy.dir || !/\.pyi?$/i.test(n) || /(^|\/)__init__\.pyi?$/i.test(n)) continue;
      const childLines = B.fileLines.get(fp);
      if (extractDunderAll(childLines).names.some(x => x.name === name)) {
        childHit = { file: fp, line: findDefLine(childLines, name) || 1 };
        break;
      }
    }
    if (childHit) {
      return { verdict: 'resolved', rec: { tier: 'declared', idiom: 'module __all__ (lazy auto-discovery)', defSite: childHit, dottedPath: null } };
    }
    return { verdict: 'notfound', fromFile: fromFile || null, lazyOwner: lazyLabel };
  }
  return { verdict: 'notfound', fromFile: fromFile || null };
}

// ---------------------------------------------------------------------------
// Catalog emit (#162 issue-162-imports-catalog) — library-keyed, de-duped.
// ---------------------------------------------------------------------------

// v2 adds per-library `usedBy` provenance (#162b who-uses): library.usedBy =
// { exportName -> { importingIndex -> count } }, the de facto API. v1 catalogs
// (export-only) are refused by readers that need provenance.
export const CATALOG_VERSION = 2;

/**
 * Which import reader wrote a library entry or an index's who-uses data.
 * 2 = long import lists read in full (long-import-lists-cut-at-50-lines,
 * 2026-12-26). Before that a parenthesized list was read for 50 lines, so a
 * library whose API is one long re-export list (numpy/__init__.py: 323 lines)
 * was catalogued short. Not a CATALOG_VERSION bump: that would refuse every
 * existing catalog for a defect touching a few libraries. The mark is per
 * library and per index because a catalog is refreshed piecemeal.
 * 3 = a re-exported name's definition is followed through further re-exports
 * (export-definition-follows-reexport-chain, 2026-12-26). A library entry
 * marked 2 has all its names and is short of definition sites only.
 */
export const IMPORTS_READER = 3;
const NAMES_COMPLETE_SINCE = 2;

/** What a listing prints where an export has no definition site in the index. */
export const NO_DEFINITION = 'no definition in this index';

/** The libraries and crediting indexes of a catalog recorded by an older import reader. */
export function recordedByOldReader(catalog) {
  const old = (x) => !x || !(x.importsReader >= NAMES_COMPLETE_SINCE);
  const libraries = Object.keys(catalog.libraries || {}).filter((l) => old(catalog.libraries[l])).sort();
  // Names complete, definitions not followed: only a library entry holds definition sites.
  const sitesOnly = Object.keys(catalog.libraries || {}).filter((l) => !old(catalog.libraries[l]) && !(catalog.libraries[l].importsReader >= IMPORTS_READER)).sort();
  const credited = new Set();
  for (const l of Object.values(catalog.libraries || {})) for (const by of Object.values(l.usedBy || {})) for (const ix of Object.keys(by || {})) credited.add(creditIndex(ix));
  for (const ix of Object.keys(catalog.users || {})) credited.add(ix);
  const users = [...credited].filter((ix) => old((catalog.users || {})[ix])).sort();
  const indexes = [...new Set([...libraries.map((l) => catalog.libraries[l].index).filter(Boolean), ...users])].sort();
  const sitesOnlyIndexes = [...new Set(sitesOnly.map((l) => catalog.libraries[l].index).filter(Boolean))].sort();
  return { libraries, users, indexes, sitesOnly, sitesOnlyIndexes };
}

/**
 * The Python libraries of a catalog that are named after an archive: every package of theirs has the archive in
 * its label (`pytorch-with-gpu.zip!pytorch-main.torch`). Written before 2026-12-31, when a library was named by
 * where its files were found; nothing imports such a name, so it shows no user. Some are right to be so named
 * still (a repository's loose scripts), which is why this is said only of libraries holding a package that
 * has its own `__init__` (tier A or B names: declared or promoted need one).
 */
export function archiveNamedLibraries(catalog) {
  const out = [];
  for (const [key, e] of Object.entries((catalog && catalog.libraries) || {})) {
    if (!e || (e.language && e.language !== 'python') || e.namedAsImported) continue;
    const labels = Object.keys(e.packages || {});
    if (!labels.length || !labels.every((l) => l.includes('!'))) continue;
    const real = labels.some((l) => Object.values(e.packages[l] || {}).some((r) => r && (r.tier === 'declared' || r.tier === 'promoted')));
    if (real) out.push(key);
  }
  return out.sort();
}

/** One line for a reader of such a catalog, or null when all of it is current. */
export function oldReaderNote(catalog, opts = {}) {
  const lines = [oldReaderNoteOnly(catalog, opts)];
  const arch = archiveNamedLibraries(catalog);
  if (arch.length) {
    const indexes = [...new Set(arch.map((l) => catalog.libraries[l].index).filter(Boolean))].sort();
    const few = (a, n = 6) => a.slice(0, n).join(', ') + (a.length > n ? ', and ' + (a.length - n) + ' more' : '');
    lines.push('note: ' + arch.length + ' Python librar' + (arch.length === 1 ? 'y' : 'ies') + ' in ' + (opts.file || 'the catalog') + ' ' + (arch.length === 1 ? 'is' : 'are') +
      ' named after the archive ' + (arch.length === 1 ? 'it was' : 'they were') + ' found in (' + few(arch, 3) + '), as catalogs were written before 2026-12-31.' +
      ' Nothing imports such a name, so ' + (arch.length === 1 ? 'it shows' : 'they show') + ' no user. Emit again to name them as imported: ' + few(indexes));
  }
  const said = lines.filter(Boolean);
  return said.length ? said.join('\n') : null;
}

function oldReaderNoteOnly(catalog, { file = 'the catalog' } = {}) {
  const { libraries, users, indexes, sitesOnly, sitesOnlyIndexes } = recordedByOldReader(catalog);
  const total = Object.keys(catalog.libraries || {}).length;
  const few = (a, n = 6) => a.slice(0, n).join(', ') + (a.length > n ? ', and ' + (a.length - n) + ' more' : '');
  if (!libraries.length && !users.length) {
    if (!sitesOnly.length) return null;
    return 'note: ' + sitesOnly.length + ' of ' + total + ' librar' + (total === 1 ? 'y' : 'ies') + ' in ' + file + ' ' +
      (sitesOnly.length === 1 ? 'was' : 'were') + ' recorded before definitions were followed through re-exports; a name' +
      ' defined behind a second __init__ shows no definition there (numpy is one such library). Its names are complete.' +
      ' Emit again to correct it: ' + few(sitesOnlyIndexes);
  }
  const parts = [];
  if (libraries.length) parts.push(libraries.length + ' of ' + total + ' librar' + (total === 1 ? 'y' : 'ies'));
  if (users.length) parts.push('the who-uses data of ' + users.length + ' index' + (users.length === 1 ? '' : 'es'));
  return 'note: ' + parts.join(' and ') + ' in ' + file + ' ' + (libraries.length + users.length === 1 ? 'was' : 'were') +
    ' recorded before long import lists were read in full; a library whose public names are one long re-export list' +
    ' (numpy is one) is missing names there. Emit again to correct it: ' + few(indexes);
}

/**
 * Build the serializable catalog contribution of one index: a map of
 * libraryName -> { language, index, insidePackage, exportCount, packages }.
 * An inside-package index contributes ONE library (its derived root alias),
 * owning all packages. A site-packages-style index contributes one library
 * per top-level package. `packages` is name -> {tier, defSite, dottedPath}
 * keyed by the package label, exactly the --exports tiered records.
 */
export function buildCatalogEntry(index, { language = 'python', indexName = null, allHeaders = false } = {}) {
  const ctx = buildJoinContext(index);
  const idx = indexName || index.indexPath;
  const libs = {};

  // Partition packages into libraries by root alias.
  // insidePackage: all packages belong to the single derived root alias, and
  // their labels are already root-relative (decomposition, cluster, ...).
  // not insidePackage: a package label's first segment IS its library.
  const ensure = (lib) => (libs[lib] ||= {
    language, index: idx, insidePackage: ctx.roots.insidePackage,
    importsReader: IMPORTS_READER,
    namedAsImported: true,           // since 2026-12-31 (exports.js importDirs); an entry without it may be named after an archive
    exportCount: 0, packages: {},
  });

  for (const [label, nameMap] of ctx.exportsByPkg) {
    let lib, pkgKey;
    if (ctx.roots.insidePackage) {
      lib = [...ctx.roots.aliases][0] || '(unknown)';
      pkgKey = label;                                  // root-relative already
    } else {
      lib = (label === '(root)') ? '(root)' : label.split('.')[0];
      pkgKey = label;
    }
    const entry = ensure(lib);
    const pkg = (entry.packages[pkgKey] ||= {});
    for (const [name, rec] of nameMap) {
      pkg[name] = {
        tier: rec.tier,
        defSite: rec.defSite ? `${norm(rec.defSite.file)}:${rec.defSite.line}` : null,
        dottedPath: rec.dottedPath || null,
        idiom: rec.idiom || null,
        // How many re-exporting files lie between the import and the definition.
        ...(rec.defSite && rec.defSite.via ? { defVia: rec.defSite.via } : {}),
      };
      entry.exportCount++;
    }
  }

  // lazyPackages provenance (consumer caveats, doesn't mislabel skew).
  for (const lib of Object.keys(libs)) {
    const lazy = [];
    for (const lbl of ctx.lazyPkgs.keys()) {
      const owner = ctx.roots.insidePackage ? lib : (lbl === '(root)' ? '(root)' : lbl.split('.')[0]);
      if (owner === lib) lazy.push(lbl);
    }
    if (lazy.length) libs[lib].lazyPackages = lazy;
  }
  // Java/Kotlin libraries of the same index, keyed `java:<name>` so a Python
  // library of the same name is a different entry (exports-java.js).
  Object.assign(libs, javaCatalogEntries(index, { indexName: idx, importsReader: IMPORTS_READER }));
  // JavaScript/TypeScript packages, keyed `js:<name>` (exports-js.js).
  Object.assign(libs, jsCatalogEntries(index, { indexName: idx, importsReader: IMPORTS_READER }));
  // C/C++ header libraries, one per directory, keyed `c:<index>/<dir>` (exports-c.js).
  Object.assign(libs, cCatalogEntries(index, { indexName: idx, importsReader: IMPORTS_READER, allHeaders }));
  // Go, Rust, C#: the languages that state their own exports, keyed `<lang>:<library>` (exports-named.js).
  Object.assign(libs, namedCatalogEntries(index, { indexName: idx, importsReader: IMPORTS_READER }));
  return libs;
}

// ---------------------------------------------------------------------------
// bom-classify-from-platform-catalog: what a catalog says about an import the
// bill of materials could not place. Asked only of rows classed `external`.
// The answer is "a catalogued library provides this", at the level a bill of
// materials works at: a header for C/C++, a package for Java/Kotlin. Whether
// the particular type or function exists there is --imports' question.
// ---------------------------------------------------------------------------

/** A catalogued library that was catalogued as a platform: a whole header tree (--all-headers), or marked at emit (--as-platform). */
export const isPlatformEntry = (entry) => !!entry && (entry.wholeTree === true || entry.platform === true);

/**
 * A function from an import row to `{ cls, library, index, source }` or null.
 * `cls` is 'platform' when the answering library was catalogued as a platform
 * (isPlatformEntry) and 'catalogued' otherwise. The answer is at library level
 * in every language: a C/C++ header, a Java/Kotlin package, a Python top-level
 * package, a JavaScript package, a Go module, a Rust crate, a C# namespace,
 * a Swift module, a Scala package (which Java imports are asked about too),
 * an Objective-C framework (`<Lib/Header.h>` and `@import Lib`, since 2026-12-29).
 * (bom-catalog-class-more-languages, 2026-12-28; C/C++ and Java/Kotlin since 2026-12-27.)
 */
export function catalogPlatformClassifier(catalog) {
  const libs = (catalog && catalog.libraries) || {};
  const add = (map, k, v) => { if (!map.has(k)) map.set(k, []); map.get(k).push(v); };
  const javaPkgs = new Map(); const py = new Map(); const js = new Map(); const goMods = []; const rust = new Map(); const csNs = new Map(); const swift = new Map(); const objc = new Map();
  let hasC = false;
  for (const [key, entry] of Object.entries(libs)) {
    if (!entry) continue;
    if (isCEntry(entry)) { hasC = true; continue; }
    if (isJavaEntry(entry)) { for (const p of Object.keys(entry.packages || {})) add(javaPkgs, p, { key, entry }); continue; }
    if (isJsEntry(entry)) { add(js, entry.name || key.replace(/^js:/, ''), { key, entry }); continue; }
    if (isNamedEntry(entry)) {
      // A library named by its directory because no manifest was indexed has no name an import could match, except in C#, where it is named by its namespace.
      if (entry.language === 'go' && entry.manifest) goMods.push({ key, entry, path: entry.name });
      else if (entry.language === 'rust' && entry.manifest) {
        add(rust, String(entry.name).replace(/-/g, '_'), { key, entry });
        for (const u of Object.keys(entry.units || {})) { const id = u.split('::')[0]; if (id !== String(entry.name).replace(/-/g, '_')) add(rust, id, { key, entry }); }
      } else if (entry.language === 'cs') { for (const ns of Object.keys(entry.units || {})) if (!ns.startsWith('(')) add(csNs, ns, { key, entry }); }
      // Swift: a target is imported by its name. Scala: a package, asked the way a Java package is, by Scala and Java imports alike.
      else if (entry.language === 'swift' && entry.manifest) add(swift, entry.name, { key, entry });
      // Objective-C: a framework is imported by its name; one named by its directory, by the directory's own name.
      else if (entry.language === 'objc') add(objc, entry.manifest ? entry.name : String(entry.dir || entry.name).split('/').pop(), { key, entry });
      else if (entry.language === 'scala') { for (const p of Object.keys(entry.units || {})) if (!p.startsWith('(')) add(javaPkgs, p, { key, entry }); }
      continue;
    }
    // Python: the entry's key is the top-level package name.
    if (!entry.language || entry.language === 'python') add(py, key, { key, entry });
  }
  goMods.sort((a, b) => b.path.length - a.path.length);
  const answer = (hits, what) => {
    const names = [...new Set(hits.map((h) => h.entry.name || h.key))];
    const from = [...new Set(hits.map((h) => h.entry.index))];
    return { cls: hits.some((h) => isPlatformEntry(h.entry)) ? 'platform' : 'catalogued', library: names[0], index: from.join(', '),
      // "package `torch` of `torch`" says the name twice: the library is named only when it differs from what was matched.
      source: (names.length === 1 && what.includes('`' + names[0] + '`') ? what : `${what} of \`${names.join('`, `')}\``) + `, catalogued from ${from.join(', ')}` };
  };
  // `<Lib/Header.h>` or `@import Lib`. A library its author named answers before a directory of the same name;
  // of several directories, the only one holding the header, else none.
  const objcAnswer = (row, mod) => {
    if (!objc.size || row.relative) return null;
    const top = row.objcModule ? mod.split('.')[0] : (mod.includes('/') ? mod.split('/')[0] : null);
    let hits = top && objc.get(top); if (!hits) return null;
    const header = row.objcModule ? null : mod.split('/').pop();
    const named = hits.filter((h) => h.entry.manifest);
    if (named.length) hits = named;
    else {
      if (header) hits = hits.filter((h) => Object.keys(h.entry.units || {}).some((u) => u.split('/').pop() === header));
      if (hits.length !== 1) return null;
    }
    return answer(hits, `framework \`${top}\``);
  };
  return (row) => {
    if (!row) return null;
    const mod = String(row.module || '');
    if (row.lang === 'c') {
      const o = objcAnswer(row, mod);
      if (o) return o;
      if (!hasC) return null;
      const v = classifyCAgainstCatalog(catalog, row);
      if (!v) return null;
      if (v.verdict === 'ambiguous') {
        const from = [...new Set(v.candidates.map((c) => c.split(': ')[0]))];
        const plat = Object.values(libs).some((e) => isCEntry(e) && isPlatformEntry(e) && from.includes(e.index));
        return { cls: plat ? 'platform' : 'catalogued', library: null, index: from.join(', '), source: `a header of this name is in ${v.candidates.length} catalogued libraries (from ${from.join(', ')})` };
      }
      const e = libs[v.library];
      const lib = v.label || v.name;
      return { cls: isPlatformEntry(e) ? 'platform' : 'catalogued', library: lib, index: e.index, source: `\`${v.header}\` of \`${lib}\`, catalogued from ${e.index}` };
    }
    if (row.lang === 'swift') {
      const hit = swift.get(mod.split('.')[0]);
      return hit ? answer(hit, `module \`${mod.split('.')[0]}\``) : null;
    }
    if (row.lang === 'java' || row.lang === 'kotlin' || row.lang === 'scala') {
      if (row.relative) return null;
      // The longest leading part of the import that the catalog lists as a package.
      const segs = mod.split('.');
      for (let n = segs.length; n >= 1; n--) {
        const hit = javaPkgs.get(segs.slice(0, n).join('.'));
        if (hit) return answer(hit, `package \`${segs.slice(0, n).join('.')}\``);
      }
      return null;
    }
    if (row.lang === 'py') {
      if (row.relative) return null;
      const top = mod.split('.')[0];
      const hit = top && py.get(top);
      return hit ? answer(hit, `package \`${top}\``) : null;
    }
    if (row.lang === 'js') {
      if (row.relative || row.url) return null;
      const b = mod.replace(/^node:/, '');
      const name = b.startsWith('@') ? b.split('/').slice(0, 2).join('/') : b.split('/')[0];
      const hit = name && js.get(name);
      return hit ? answer(hit, `package \`${name}\`${hit[0].entry.version ? ` ${hit[0].entry.version}` : ''}`) : null;
    }
    if (row.lang === 'go') {
      const m = goMods.find((g) => mod === g.path || mod.startsWith(g.path + '/'));
      return m ? answer([m], `module \`${m.path}\``) : null;
    }
    if (row.lang === 'rust') {
      if (row.relative) return null;
      const crate = mod.split('::')[0];
      const hit = crate && rust.get(crate);
      return hit ? answer(hit, `crate \`${crate}\``) : null;
    }
    if (row.lang === 'cs') {
      const segs = mod.split('.');
      for (let n = segs.length; n >= 1; n--) {
        const ns = segs.slice(0, n).join('.');
        const hit = csNs.get(ns);
        // A shorter namespace answers only for a type named in full (Ns.Type); a using of a deeper namespace nobody declares is not that library's.
        if (hit && (n === segs.length || n === segs.length - 1)) return answer(hit, `namespace \`${ns}\``);
      }
      return null;
    }
    return null;
  };
}

// ---------------------------------------------------------------------------
// Static consumer (#162 issue-162-imports-consumer): classify an import
// against a SERIALIZED catalog entry — pure lookup, no live B files. This is
// the subset of classifyOne that works on baked data: tiered-record lookup +
// ancestor walk + lazy-package caveat. The file-read rescues (module-level
// __all__, lazy literal/auto-discovery) that LIVE --imports-from applies are
// NOT baked into the v1 catalog, so a name reachable only through those reads
// as not-found here, caveated when its package is lazy.
// ---------------------------------------------------------------------------

/** The catalog package-key for an import module, honoring how the entry was
 *  built: an inside-package library stores root-relative labels (strip the
 *  library root segment); a site-packages library stores full dotted labels. */
export function catalogPkgKey(entry, module) {
  if (!entry.insidePackage) return module;
  const segs = module.split('.');
  return segs.slice(1).join('.');   // drop the root alias; '' => root package
}

/** Classify `name` imported from `module` against a serialized catalog
 *  `entry`. Returns { verdict, rec?, lazyOwner? } where rec carries the
 *  baked {tier, defSite, dottedPath, idiom}. */
export function classifyAgainstCatalogEntry(entry, module, name) {
  const pkgs = entry.packages || {};
  const lookup = (label) => {
    const key = label === '' ? '(root)' : label;
    return pkgs[key] && pkgs[key][name];
  };
  const baseKey = catalogPkgKey(entry, module);

  // Exact package, then ancestor packages (re-export through a parent).
  const parts = baseKey ? baseKey.split('.') : [];
  for (let k = parts.length; k >= 0; k--) {
    const rec = lookup(parts.slice(0, k).join('.'));
    if (rec && rec.tier !== 'heuristic') return { verdict: 'resolved', rec };
  }
  // Heuristic-tier hit: present but the floor found it, not declared public.
  for (let k = parts.length; k >= 0; k--) {
    const rec = lookup(parts.slice(0, k).join('.'));
    if (rec) return { verdict: 'private', rec };
  }
  // Lazy-registry package whose names aren't baked into the v1 catalog.
  const lazy = entry.lazyPackages || [];
  if (lazy.length) {
    const owner = lazy.find(lbl => {
      const l = lbl === '(root)' ? '' : lbl;
      return baseKey === l || baseKey.startsWith(l + '.') || l === '';
    });
    if (owner) return { verdict: 'notfound', lazyOwner: owner };
  }
  return { verdict: 'notfound' };
}

/**
 * Merge a per-index library map into an accumulating catalog, de-duping by
 * library name: the entry with the most exports wins; the loser's index is
 * recorded in `alsoProvidedBy` (the overlap audit the user asked for, given a
 * haphazard collection of indexes). Appendable: re-emitting an index replaces
 * its own contributions and re-evaluates the winner.
 */
/**
 * Credit one index's NAMED imports as who-uses provenance on the catalog
 * (#162b). For each `from lib[.sub] import Name` whose Name resolves as an
 * export of catalogued library `lib`, record the importing index under
 * `catalog.libraries[lib].usedBy[Name]`. The providing index is excluded
 * (self-import is not external use). Keyed by BARE export name so it matches
 * regardless of which copy of the library de-dupe kept (label structures
 * differ across inside-package vs site-packages copies). Mutates `catalog`.
 *
 * Named imports only in v2 — qualified attribute access (`import lib;
 * lib.Name()`) provenance is a refinement (it needs a per-file scan of every
 * index at emit time).
 */
export function annotateUsedBy(catalog, indexName, importRows, opts = {}) {
  const libs = catalog.libraries || {};
  for (const row of importRows) {
    if (!row.name || row.star) continue;            // named imports only
    if (row.lang === 'java' || row.lang === 'kotlin' || row.lang === 'scala') continue;   // credited below, by qualified type
    if (row.lang === 'swift') continue;              // credited with the named languages, by module
    if (row.lang === 'js') continue;                 // credited below, by package; never to a Python library of the same name
    const lib = row.module.split('.')[0];
    const entry = libs[lib];
    if (!entry || isJavaEntry(entry) || isJsEntry(entry) || isCEntry(entry) || isNamedEntry(entry)) continue;      // uncatalogued
    // Self-use exclusion: the providing index AND every alsoProvidedBy index
    // are COPIES of this library, so their imports of it are internal, not
    // external use. (De-dupe can make a non-winning copy — e.g. .scikit-learn
    // when .Py314_site_pkg wins sklearn — land in alsoProvidedBy; its
    // self-imports must not count as who-uses.)
    if (entry.index === indexName || (entry.alsoProvidedBy || []).includes(indexName)) continue;
    const v = classifyAgainstCatalogEntry(entry, row.module, row.name);
    if (v.verdict !== 'resolved') continue;          // only real exports get provenance
    entry.usedBy ||= {};
    const m = (entry.usedBy[row.name] ||= {});
    m[indexName] = (m[indexName] || 0) + 1;
  }
  // Java/Kotlin imports, against the catalog's Java libraries. `opts.index` is the
  // importing index, read once for which of its own libraries each file belongs to
  // (so a module is not its own user and another module of the same index is).
  if (Object.values(libs).some(isJavaEntry) && importRows.some((r) => r.lang === 'java' || r.lang === 'kotlin' || r.lang === 'scala')) {
    const fileLibrary = opts.javaFileLibrary || (opts.index ? extractJavaExports(opts.index).fileLibrary : null);
    annotateUsedByJava(catalog, indexName, importRows, fileLibrary);
  }
  // JavaScript/TypeScript imports, against the catalog's packages.
  if (Object.values(libs).some(isJsEntry) && importRows.some((r) => r.lang === 'js')) {
    const fileLibrary = opts.jsFileLibrary || (opts.index ? extractJsExports(opts.index).fileLibrary : null);
    // What a file uses through a name bound to a whole module is credited by member (exports-catalog-javascript-member-access).
    // `opts.jsMembersDone`: the caller has let the index go and added those rows itself.
    const jsRows = opts.index && !opts.jsMembersDone ? withJsMembers(opts.index, importRows.filter((r) => r.lang === 'js')).rows : importRows;
    annotateUsedByJs(catalog, indexName, jsRows, fileLibrary);
  }
  // C/C++ includes, against the catalog's header libraries. They are read from
  // the index (quoted includes too), or from `opts.cUses` when it has been let go.
  if (opts.cUses || opts.index) annotateUsedByC(catalog, indexName, opts.cUses || opts.index);
  // Go, Rust, C#: likewise from the index, or from `opts.namedUses` when it has been let go.
  if (opts.namedUses || opts.index) annotateUsedByNamed(catalog, indexName, opts.namedUses || opts.index);
  return catalog;
}

/**
 * The index a who-uses credit belongs to. A credit key is an index name, or, for
 * use of one Java library by another of the SAME index, `<index> :: <library>`.
 */
export const creditIndex = (key) => String(key).split(' :: ')[0];

/**
 * Who-uses data as it stands: library -> the indexes credited anywhere in its
 * `usedBy`, sorted.
 */
export function whoUsesSnapshot(catalog) {
  const out = {};
  for (const [lib, entry] of Object.entries((catalog && catalog.libraries) || {})) {
    const names = new Set();
    for (const m of Object.values(entry.usedBy || {})) for (const k of Object.keys(m)) names.add(creditIndex(k));
    if (names.size) out[lib] = [...names].sort();
  }
  return out;
}

// ---------------------------------------------------------------------------
// Who-uses data across emits (catalog-who-uses-carries-across-emits, 2026-12-26).
// A credit is library.usedBy[exportName][creditingIndex] = count, so it is
// already recorded per crediting index. An emit REPLACES the credits of the
// indexes in that run (forgetUser, then annotateUsedBy) and leaves every other
// index's credits in place. `catalog.users[index]` says when an index's credits
// were recorded and what its index looked like then, so a kept credit can be
// checked against the index as it is now. Additive: CATALOG_VERSION stays 2,
// and a catalog written before this has credits with no `users` entry
// (carriedUsers reports those with no date).
//
// What carrying cannot do: an index's credits are as of ITS last emit. A name a
// library gained since then, or a library added since then, is not credited to
// an index that has not been emitted again (the emit says so).
// ---------------------------------------------------------------------------

/** The export names of a library entry (all its packages): bare for Python, qualified for Java, as `usedBy` keys them. */
/** exportNames as a Set. It returns a sorted list for C/C++, Go, Rust and C# entries and a Set for the
 *  others; asking `.has` of the list made a second emit of such a library into the same file throw. */
const nameSet = (entry) => new Set(exportNames(entry));

export function exportNames(entry) {
  if (isJsEntry(entry)) return jsExportKeys(entry);
  if (isCEntry(entry)) return cExportKeys(entry);
  if (isNamedEntry(entry)) return namedExportKeys(entry);
  const names = new Set();
  const java = isJavaEntry(entry);
  for (const [label, pkg] of Object.entries((entry && entry.packages) || {})) {
    for (const [n, rec] of Object.entries(pkg)) names.add(java ? (rec.dottedPath || `${label}.${n}`) : n);
  }
  return names;
}

/** Remove one index's credits from every library, and its `users` record. Returns the credits removed. */
export function forgetUser(catalog, indexName) {
  let removed = 0;
  for (const entry of Object.values((catalog && catalog.libraries) || {})) {
    if (!entry.usedBy) continue;
    for (const [name, m] of Object.entries(entry.usedBy)) {
      for (const key of Object.keys(m)) if (creditIndex(key) === indexName) { delete m[key]; removed++; }
      if (!Object.keys(m).length) delete entry.usedBy[name];
    }
    if (!Object.keys(entry.usedBy).length) delete entry.usedBy;
  }
  if (catalog && catalog.users) delete catalog.users[indexName];
  return removed;
}

/** Record when an index's credits were taken and from what state of its index. */
export function recordUser(catalog, indexName, stamp) {
  (catalog.users ||= {})[indexName] = { ...stamp, importsReader: IMPORTS_READER };
  return catalog;
}

/**
 * The crediting indexes that were NOT in a run, so whose credits are carried:
 * [{index, recordedAt, files, indexFile}], undated first, then oldest first.
 */
export function carriedUsers(catalog, ran) {
  const credited = new Set();
  for (const list of Object.values(whoUsesSnapshot(catalog))) for (const n of list) credited.add(n);
  const users = (catalog && catalog.users) || {};
  return [...credited].filter((n) => !ran.has(n))
    .map((n) => ({ index: n, recordedAt: null, ...(users[n] || {}) }))
    .sort((x, y) => String(x.recordedAt || '').localeCompare(String(y.recordedAt || '')) || x.index.localeCompare(y.index));
}

/** The index of a who-uses credit: a user is named by its index alone, or as "index :: one of its libraries". */
export function userIndexOf(key) {
  const s = String(key); const at = s.indexOf(' :: ');
  return at < 0 ? s : s.slice(0, at);
}

/** Whether a credit's user is this index, however the two paths are written (.x, ./.x, an absolute path). */
export function isOwnUser(key, indexPath) {
  return path.resolve(userIndexOf(key)) === path.resolve(String(indexPath || ''));
}

/**
 * Own use, hidden by default since 2026-12-31 (--show-own-use, and a checkbox in the GUI, bring it back): take
 * out of a loaded catalog every who-uses credit whose user is `indexPath` itself, so that "used by" on that
 * index's exports names other indexes only. An index of many libraries (a node_modules, an SDK) is otherwise
 * mostly its own user. Changes the catalog object given (a fresh read; nothing is written). Returns how many
 * credits were taken out.
 */
export function stripOwnUse(catalog, indexPath) {
  let n = 0;
  const walk = (o) => {
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (typeof v === 'number') { if (isOwnUser(k, indexPath)) { delete o[k]; n++; } }
      else if (v && typeof v === 'object') { walk(v); if (!Object.keys(v).length) delete o[k]; }
    }
  };
  for (const lib of Object.values((catalog && catalog.libraries) || {})) {
    if (lib && lib.usedBy && typeof lib.usedBy === 'object') walk(lib.usedBy);
  }
  return n;
}

/**
 * Credits that survive a library entry being rewritten: those to names the new
 * entry still exports, less any from an index that is now a copy of the library
 * (self-use). Sets `to.usedBy`; returns the names whose credits were dropped.
 */
function carryUsedBy(from, to) {
  const had = (from && from.usedBy) || null;
  if (!had) return [];
  const names = nameSet(to);
  const self = new Set([to.index, ...(to.alsoProvidedBy || [])]);
  const kept = {}; const dropped = [];
  for (const [name, m] of Object.entries(had)) {
    if (!names.has(name)) { dropped.push(name); continue; }
    const mm = {};
    // A Java library's credits from another library of its own index (`<index> :: <library>`)
    // are real use and stay; the same from an index that is a copy would count that use twice.
    for (const [ix, n] of Object.entries(m)) {
      const own = ix !== creditIndex(ix) && creditIndex(ix) === to.index;
      if (own || !self.has(creditIndex(ix))) mm[ix] = n;
    }
    if (Object.keys(mm).length) kept[name] = mm;
  }
  if (Object.keys(kept).length) to.usedBy = kept; else delete to.usedBy;
  return dropped.sort();
}

/**
 * Merge one index's library entries into a catalog. `report`, when given,
 * receives one {library, added, newNames, droppedNames} per library whose
 * entry this call wrote: `droppedNames` are exports that had who-uses credits
 * and are gone, `newNames` are exports no earlier emit could have credited.
 */
export function mergeCatalog(catalog, libMap, report = null) {
  catalog.libraries ||= {};
  for (const [lib, entry] of Object.entries(libMap)) {
    const prev = catalog.libraries[lib];
    if (!prev) {
      catalog.libraries[lib] = entry;
      if (report) report.push({ library: lib, added: true, newNames: [...exportNames(entry)].sort(), droppedNames: [] });
      continue;
    }
    const before = nameSet(prev);
    let winner;
    // Same index re-emitted → replace outright (appendable refresh).
    if (prev.index === entry.index) {
      entry.alsoProvidedBy = prev.alsoProvidedBy || [];
      winner = entry;
    } else {
      // Different index also provides this library → keep the richer, note the other.
      let loser;
      [winner, loser] = entry.exportCount > prev.exportCount ? [entry, prev] : [prev, entry];
      const also = new Set(winner.alsoProvidedBy || []);
      for (const x of (loser.alsoProvidedBy || [])) also.add(x);
      also.add(loser.index);
      also.delete(winner.index);
      winner.alsoProvidedBy = [...also].sort();
    }
    const droppedNames = carryUsedBy(prev, winner);
    catalog.libraries[lib] = winner;
    if (report && winner === entry) {
      report.push({ library: lib, added: false, newNames: [...exportNames(entry)].filter((n) => !before.has(n)).sort(), droppedNames });
    }
  }
  return catalog;
}

// ---------------------------------------------------------------------------
// catalog-merge-files: several catalog files as one. Emitting grows a catalog
// from indexes; this grows one from catalogs already written, for a person who
// has the files and not, any longer or on this machine, the indexes.
//
// Rules, each the emit path's own rule applied to files:
// - A library only one file holds is taken as it is.
// - The same library from the same index in two files is two emits of that
//   index. The later emit wins, by the date the file recorded for that index;
//   with no date on either side, the file named later wins.
// - The same library from different indexes: the richer entry wins and the
//   other index is noted (mergeCatalog's rule).
// - Who-uses data is per user index and per library. An index's credits to a
//   library are taken from the file with the latest emit of that index among
//   the files that hold the library: a file without the library says nothing
//   about who uses it. A credit to a name the winning entry no longer has is
//   dropped, as on any merge.
// ---------------------------------------------------------------------------

/**
 * The top-level JSON values in a text, as texts. One catalog gives one; files
 * joined end to end (`copy a.json+b.json`, `cat a.json b.json`) give several.
 */
export function splitJsonDocuments(text) {
  const out = []; let depth = 0; let start = -1; let inStr = false; let esc = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{' || ch === '[') { if (depth === 0) start = i; depth++; }
    else if (ch === '}' || ch === ']') { depth--; if (depth === 0 && start >= 0) { out.push(text.slice(start, i + 1)); start = -1; } if (depth < 0) return out; }
  }
  return out;
}

const stampOf = (catalog, index) => String((((catalog && catalog.users) || {})[index] || {}).recordedAt || '');

/**
 * Merge catalogs. `parts` is [{ file, catalog }] in the order given. Returns
 * { catalog, report } where report has one row per part:
 * { file, libraries, added, merged: [{ library, kept, why }], users }.
 * The parts are not modified.
 */
export function mergeCatalogFiles(parts) {
  const out = { version: CATALOG_VERSION, libraries: {}, users: {} };
  const from = new Map();      // library key -> index of the part its entry came from
  const report = [];
  parts.forEach((part, pi) => {
    const row = { file: part.file, libraries: 0, added: 0, merged: [], users: 0 };
    for (const [key, raw] of Object.entries((part.catalog && part.catalog.libraries) || {})) {
      row.libraries++;
      const entry = JSON.parse(JSON.stringify(raw)); delete entry.usedBy;
      const prev = out.libraries[key];
      if (!prev) { out.libraries[key] = entry; from.set(key, pi); row.added++; continue; }
      const prevPart = parts[from.get(key)];
      if (prev.index === entry.index) {
        const a = stampOf(prevPart.catalog, prev.index); const b = stampOf(part.catalog, entry.index);
        const takeNew = b >= a;      // a later emit, or no date to go by and named later
        const why = a && b && a !== b ? `the later emit of ${entry.index} (${(takeNew ? b : a).slice(0, 10)} against ${(takeNew ? a : b).slice(0, 10)})`
          : a === b && a ? `both record the same emit of ${entry.index}` : `no emit date for ${entry.index} in ${!a && !b ? 'either file' : !a ? prevPart.file : part.file}, so the file named later`;
        if (takeNew) { entry.alsoProvidedBy = [...new Set([...(prev.alsoProvidedBy || []), ...(entry.alsoProvidedBy || [])])].sort(); if (!entry.alsoProvidedBy.length) delete entry.alsoProvidedBy; out.libraries[key] = entry; from.set(key, pi); }
        row.merged.push({ library: key, kept: takeNew ? part.file : prevPart.file, why, same: JSON.stringify({ ...prev, alsoProvidedBy: 0 }) === JSON.stringify({ ...entry, alsoProvidedBy: 0 }) });
      } else {
        const takeNew = entry.exportCount > prev.exportCount;
        const [winner, loser] = takeNew ? [entry, prev] : [prev, entry];
        const also = new Set([...(winner.alsoProvidedBy || []), ...(loser.alsoProvidedBy || []), loser.index]); also.delete(winner.index);
        winner.alsoProvidedBy = [...also].sort();
        if (takeNew) { out.libraries[key] = entry; from.set(key, pi); }
        row.merged.push({ library: key, kept: takeNew ? part.file : prevPart.file, why: `two indexes provide it (${prev.index}, ${entry.index}); the entry with more exports is kept (${winner.exportCount} against ${loser.exportCount}) and the other index noted`, same: false });
      }
    }
    report.push(row);
  });

  // Who uses what: per (user index, library), from the latest emit of that index among the files holding the library.
  const pick = new Map();      // `${user}\u0000${library}` -> part index
  const usedStamps = new Map(); // user -> [stamp, ...] of the parts credits were taken from
  parts.forEach((part, pi) => {
    const libs = (part.catalog && part.catalog.libraries) || {};
    const users = new Set(Object.keys((part.catalog && part.catalog.users) || {}));
    for (const e of Object.values(libs)) for (const m of Object.values(e.usedBy || {})) for (const k of Object.keys(m)) users.add(creditIndex(k));
    report[pi].users = users.size;
    for (const u of users) for (const key of Object.keys(libs)) {
      const id = `${u}\u0000${key}`; const had = pick.get(id);
      if (had === undefined || stampOf(part.catalog, u) >= stampOf(parts[had].catalog, u)) pick.set(id, pi);
    }
  });
  for (const [id, pi] of pick) {
    const [u, key] = id.split('\u0000');
    const part = parts[pi]; const src = part.catalog.libraries[key]; const dst = out.libraries[key];
    if (!src || !dst || !src.usedBy) continue;
    const names = nameSet(dst);
    const self = new Set([dst.index, ...(dst.alsoProvidedBy || [])]);
    for (const [name, m] of Object.entries(src.usedBy)) {
      if (!names.has(name)) continue;
      for (const [k, n] of Object.entries(m)) {
        if (creditIndex(k) !== u) continue;
        const own = k !== creditIndex(k) && creditIndex(k) === dst.index;
        if (!own && self.has(creditIndex(k))) continue;
        ((dst.usedBy ||= {})[name] ||= {})[k] = n;
        if (!usedStamps.has(u)) usedStamps.set(u, new Set());
        usedStamps.get(u).add(pi);
      }
    }
  }
  // An index's record: of the files its credits came from, the oldest emit, so that
  // "changed on disk since" is said too often and not too seldom. An index with no
  // credits taken keeps its latest record.
  const allUsers = new Set(); parts.forEach((p) => Object.keys((p.catalog && p.catalog.users) || {}).forEach((u) => allUsers.add(u)));
  for (const u of allUsers) {
    const cands = (usedStamps.has(u) ? [...usedStamps.get(u)] : parts.map((_, i) => i)).filter((i) => ((parts[i].catalog.users || {})[u]));
    if (!cands.length) continue;
    cands.sort((i, j) => stampOf(parts[i].catalog, u).localeCompare(stampOf(parts[j].catalog, u)));
    const chosen = usedStamps.has(u) ? cands[0] : cands[cands.length - 1];
    out.users[u] = JSON.parse(JSON.stringify(parts[chosen].catalog.users[u]));
  }
  if (!Object.keys(out.users).length) delete out.users;
  return { catalog: out, report };
}
