// imports-from.js — --imports-from: joins this index's imports against a second index's exports (resolved/private/not-found)
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * imports-from.js — --imports-from <lib-index> (#154): cross-index
 * import <-> export resolution.
 *
 * Joins A's imports (the loaded index, via #156's extractImports) against
 * B's export catalog (a second index, via #153's extractExports), so the
 * examiner sees which of a dependency's public API a codebase ACTUALLY
 * uses — and, higher-signal, where it reaches past the public surface:
 *
 *   resolved             name is a Tier-A/B export of B (tier + defSite)
 *   private-or-internal  name exists in B but is NOT publicly exported —
 *                        fragile coupling to the dependency's internals
 *   not-found-in-B       the import names B's namespace but nothing in
 *                        B's index matches (moved API / version skew /
 *                        compiled extension module)
 *
 * Never silently assume a bare name resolves (#154; cf. #85).
 */

import fs from 'fs';
import { CodeSearchIndex } from '../core/CodeSearchIndex.js';
import { effectiveMaxResults, capNotice } from '../argparse.js';
import { extractImports, isCFile, isObjcSourceFile, reachedWithoutImport, reachedLine } from '../core/imports.js';
import { buildCJoinContext, classifyCInclude, cIncludeRows, cDynamicLoads, cDynamicNote, cLibraryLabels, cWeakAngleNote, describeCVerdict, C_VERDICTS, C_JOIN_NOTE } from '../core/exports-c.js';
import { reTestExamplePath } from '../core/ai-ml-detectors.js';
import { makeFilterMatcher } from '../core/filter-match.js';
import { buildJoinContext, subPathInB, classifyOne, norm, NO_DEFINITION } from '../core/import-join.js';
import { buildJavaJoinContext, classifyJavaImport, extractJavaExports, conventionNote, isJvmImportRow } from '../core/exports-java.js';
import { namedModels } from '../core/exports-named.js';
import { joinNamedIndexes, renderNamedJoin, printUnfollowedTip, holdBeforeTips, sayBeforeTips } from './exports-named.js';
import { buildJsJoinContext, classifyJsImport, describeJsVerdict, jsRowIdentity, JS_VERDICTS, JS_NOENTRY_NOTE, withJsMembers, jsMemberNote } from '../core/exports-js.js';
import path from 'path';

const CAP = 50;  // census/exports cap convention: explicit --max-results raises

// ---------------------------------------------------------------------------
// Java/Kotlin (exports-catalog-beyond-python). The same join by other means:
// an import names a qualified type, so it is matched to the package B declares
// and then to the type, a nested type, or a statically imported member of it.
// One more verdict than Python has: "restricted", a public type whose authors
// marked it as not their stable API (@UnstableApi, @RestrictTo, javadoc @hide),
// with the marker named. Joining an index to itself compares its libraries
// (Gradle modules) with each other; a library's own imports are left out.
// ---------------------------------------------------------------------------

function joinJava(index, B, bPath, jctx, aRows) {
  const self = path.resolve(String(index.indexPath)) === path.resolve(String(bPath));
  const aLibrary = self ? jctx.fileLibrary : extractJavaExports(index).fileLibrary;
  const joined = new Map();
  const byUser = new Map();   // importing library -> { resolved, restricted, private, notfound }
  let totalSites = 0, starImports = 0, ownSites = 0;
  for (const row of aRows) {
    if (!isJvmImportRow(row)) continue;       // Java, Kotlin, and Scala imports of Java classes
    const v = classifyJavaImport(jctx, row);
    if (!v) continue;
    const user = aLibrary.get(row.file) || '(no library)';
    if (self && v.library && v.library === user) { ownSites++; continue; }
    totalSites++;
    if (v.verdict === 'star') { starImports++; continue; }
    const key = `${v.pkg} ${v.name}`;
    let j = joined.get(key);
    if (!j) { j = { ...v, sites: [], siteCount: 0, testSites: 0 }; joined.set(key, j); }
    if (j.sites.length < 3) j.sites.push(`${row.file}:${row.line}`);
    j.siteCount++;
    if (reTestExamplePath.test(norm(row.file))) j.testSites++;
    const u = byUser.get(user) || { resolved: 0, restricted: 0, private: 0, notfound: 0 };
    u[v.verdict]++; byUser.set(user, u);
  }
  return { self, joined, byUser, totalSites, starImports, ownSites };
}

function renderJavaJoin(index, bPath, jctx, jj, args) {
  const match = makeFilterMatcher(args.filter);
  const verdicts = { resolved: [], restricted: [], private: [], notfound: [] };
  for (const j of jj.joined.values()) if (match(j.name, j.pkg, j.fq)) verdicts[j.verdict].push(j);
  for (const k of Object.keys(verdicts)) verdicts[k].sort((x, y) => y.siteCount - x.siteCount || x.name.localeCompare(y.name));
  const cap = effectiveMaxResults(args, CAP);
  const filterNote = args.filter ? ` — filter: '${args.filter}'` : '';
  const nNames = verdicts.resolved.length + verdicts.restricted.length + verdicts.private.length + verdicts.notfound.length;

  console.log(`Imports-from join — A: ${index.indexPath}  ->  B: ${bPath}  ` +
    `(Java/Kotlin; B declares ${jctx.packageSet.size} packages in ${jctx.libraries.size} librar${jctx.libraries.size === 1 ? 'y' : 'ies'})${filterNote}\n`);
  console.log(`  ${conventionNote(jctx.convention)}`);
  console.log(`  A import sites targeting B: ${jj.totalSites} (${jj.joined.size} distinct names` +
    `${jj.starImports ? `, ${jj.starImports} star imports of a whole package, not judged` : ''}` +
    `${jj.ownSites ? `; ${jj.ownSites} sites of a library importing its own types left out` : ''})`);
  console.log(`  verdicts: ${verdicts.resolved.length} resolved, ${verdicts.restricted.length} restricted, ` +
    `${verdicts.private.length} private-or-internal, ${verdicts.notfound.length} not-found-in-B\n`);

  if (nNames === 0) {
    console.log(args.filter ? `  No joined names match --filter '${args.filter}'.`
      : jj.self ? '  No library of this index imports a type of another.'
        : '  A has no Java or Kotlin import of a package B declares.');
    return;
  }

  // Which of A's libraries do the importing, by import site. Printed when there is more than one.
  if (jj.byUser.size > 1 && !args.filter) {
    const users = [...jj.byUser].sort((x, y) => (y[1].resolved + y[1].restricted + y[1].private + y[1].notfound) - (x[1].resolved + x[1].restricted + x[1].private + x[1].notfound) || x[0].localeCompare(y[0]));
    const show = args.verbose ? users : users.slice(0, 20);
    console.log(`by importing library of A, in import sites (${users.length}):`);
    for (const [name, u] of show) {
      console.log(`  ${name.padEnd(44)} ${u.resolved} resolved  ${u.restricted} restricted  ${u.private} private-or-internal  ${u.notfound} not found`);
    }
    if (show.length < users.length) console.log(`  ... +${users.length - show.length} more libraries (-v lists all)`);
    console.log('');
  }

  const site = (s) => (s ? `${s.file}:${s.line}` : NO_DEFINITION);
  const tag = (j) => (j.testSites && j.testSites === j.siteCount ? '  [test-only]' : '');
  const DETAIL = {
    resolved: (j) => `->  ${site(j.defSite)} (tier ${{ declared: 'A', heuristic: 'C' }[j.tier] || '?'})${j.kind === 'function' ? '  (Kotlin top-level)' : ''}`,
    restricted: (j) => `->  ${site(j.defSite)}  [${j.marker}]`,
    private: (j) => `->  ${site(j.defSite)}  (${j.reason === 'test source set' ? 'declared in test code' : 'not public'})`,
    notfound: (j) => (j.reason === 'nested' ? `->  ${site(j.defSite)}  (the type is in B; no nested type ${j.missing} in it)`
      : j.reason === 'member' ? `->  ${site(j.defSite)}  (the type is in B; no member ${j.missing} in its file)`
        : j.reason === 'package' ? `(B declares ${j.parent} and not its subpackage ${j.subpackage} — added later?)`
          : `(B declares package ${j.pkg}; no type ${j.outer} in it — added later, removed, or generated?)`),
  };
  const SECTIONS = [['resolved', ' '], ['restricted', 'R'], ['private', '!'], ['notfound', '?']];
  const TITLE = { resolved: 'resolved', restricted: 'restricted', private: 'private-or-internal', notfound: 'not-found-in-B' };
  let printed = 0, truncated = false;
  for (const [k, glyph] of SECTIONS) {
    const list = verdicts[k];
    if (!list.length) continue;
    console.log(`${TITLE[k]} (${list.length}):`);
    for (const j of list) {
      if (printed >= cap) { truncated = true; break; }
      console.log(`  ${glyph}  ${j.name.padEnd(34)} ${DETAIL[k](j)}  | ${j.siteCount} site(s)${tag(j)}`);
      if (args.verbose) {
        console.log(`        import ${j.pkg}.${j.name} @ ${j.sites.join(', ')}` + (j.testSites ? `  (${j.testSites}/${j.siteCount} sites in tests)` : ''));
      }
      printed++;
    }
    console.log('');
    if (truncated) break;
  }
  if (truncated) {
    const note = capNotice(nNames, printed, 'names');
    if (note) console.log('  ' + note + '  (or narrow with --filter)\n');
  }
  console.log('  "restricted" (R) is a public type whose authors marked it as not their stable API; the marker is in brackets.');
  console.log('  A type is judged from the annotations and javadoc directly above it; a nested type and a statically imported');
  console.log('  member are looked for in the type\'s file, and their own markers and visibility are not read.');

  if (args.verbose) {
    const used = new Set([...verdicts.resolved, ...verdicts.restricted].map((j) => j.fq));
    const unused = jctx.records.filter((r) => r.tier !== 'restricted' && !used.has(r.dottedPath)).map((r) => r.dottedPath).sort();
    console.log(`\nunused exports of B (public, unrestricted names A never imports): ${unused.length}`);
    if (unused.length) console.log(`  ${unused.slice(0, 20).join(', ')}${unused.length > 20 ? `, ... (${unused.length} total)` : ''}`);
  } else {
    sayBeforeTips();
    console.log('\n  Tip: -v adds per-name use sites, every importing library, and the exports of B that A never imports.');
  }
}

export function doImportsFrom(index, args) {
  const bPath = args.imports_from;
  // A file where an index folder belongs: say what it is. A catalog is the likely one, since --imports takes one.
  let asFile = null;
  try { if (fs.statSync(bPath).isFile()) asFile = bPath; } catch { /* not there: the message below covers it */ }
  if (asFile) {
    let isCatalog = false;
    try { isCatalog = /^\uFEFF?\s*\{\s*"(?:version|libraries|users)"/.test(fs.readFileSync(asFile, 'utf8').slice(0, 400)); } catch { /* unreadable */ }
    console.log(isCatalog
      ? `${bPath} is an export catalog, not an index. --imports-from takes a built library index (a folder); a catalog goes to --imports:  --index-path ${index.indexPath} --imports ${bPath}`
      : `${bPath} is a file, not an index. --imports-from takes a built library index (a folder, as --build-index writes); for a catalog file use --imports <file>.`);
    return;
  }
  process.stderr.write(`[imports-from] loading library index: ${bPath}\n`);
  const B = new CodeSearchIndex({ indexPath: bPath });
  if (B.files.size === 0) {
    console.log(`No index found at: ${bPath} — --imports-from needs a built library index (B).`);
    return;
  }

  // --- B side: shared join context (export catalog, root aliases, lazy map).
  const ctx = buildJoinContext(B);
  const { bPkgLabels, roots } = ctx;
  // B's Java/Kotlin side, if it has one: joined by qualified type (exports-java.js).
  const jctx = buildJavaJoinContext(B);
  const { rows: aRows } = extractImports(index);
  const javaJoin = jctx.javaFiles > 0 ? joinJava(index, B, bPath, jctx, aRows) : null;
  // B's JavaScript/TypeScript packages, if it has any: joined by package name (exports-js.js).
  const jsctx = buildJsJoinContext(B);
  const jsJoin = jsctx.x.packages.length ? joinJs(index, B, jsctx, aRows) : null;
  // B's C/C++ headers, if any is an export: joined by included name (exports-c.js).
  const cctx = buildCJoinContext(B);
  const cJoin = cctx.x.records.length ? joinC(index, B, cctx) : null;
  const others = [
    javaJoin && { sites: javaJoin.totalSites, render: () => renderJavaJoin(index, bPath, jctx, javaJoin, args) },
    jsJoin && { sites: jsJoin.totalSites, render: () => renderJsJoin(index, bPath, jsctx, jsJoin, args) },
    cJoin && { sites: cJoin.totalSites, render: () => renderCJoin(index, bPath, cctx, cJoin, args) },
    // B's Go, Rust, C#, Swift, Scala or Objective-C, if any: joined by the name the language says is exported (exports-named.js).
    ...namedModels(B).map(({ d }) => { const nj = joinNamedIndexes(index, B, d); return { sites: nj.totalSites, render: () => renderNamedJoin(index, bPath, d, nj, args) }; }),
  ].filter(Boolean);
  if (roots.aliases.size === 0) {
    // No Python library in B: the joins B does support, those with something to show first.
    const withSites = others.filter((o) => o.sites > 0);
    const show = withSites.length ? withSites : others.slice(0, 1);
    if (show.length) {
      show.forEach((o, i) => { if (i) console.log(''); if (i === show.length - 1) holdReached(index, args); o.render(); });
      sayBeforeTips();
      return;
    }
    console.log(`Could not determine a root package name for ${bPath} — no top-level`);
    console.log('packages and no self-imports to derive one from. Nothing to join.');
    return;
  }
  // A Python library that also holds Java or JavaScript: those joins are printed when A imports any of it.
  const after = others.filter((o) => o.sites > 0);
  if (!after.length) holdReached(index, args);
  doPythonImportsFrom(index, bPath, ctx, aRows, args);
  after.forEach((o, i) => { console.log(''); if (i === after.length - 1) holdReached(index, args); o.render(); });
  sayBeforeTips();
}

/**
 * Not an import, so not judged by this report: the services A reaches by URL. One line, about this index, so it
 * goes ahead of the closing Tips of the last listing (sayBeforeTips, where each listing's Tips start), or at the
 * end of the report when that listing printed no Tip.
 */
function holdReached(index, args) {
  holdBeforeTips(args.filter ? null : reachedLine(reachedWithoutImport(index)));
}

// ---------------------------------------------------------------------------
// JavaScript/TypeScript (exports-catalog-javascript). An import names a package
// and often a subpath (`zod/v4`): it is taken to the package B declares, through
// the package's exports map to a file, then to a name. Three verdicts Python and
// Java do not have: "package level" (the whole module is bound, or the name
// cannot be checked), "not exposed" (a subpath the exports map does not
// publish), and "entry not in the index" (declared, without its entry file).
// ---------------------------------------------------------------------------

function joinJs(index, B, jsctx, aRows) {
  const same = path.resolve(String(index.indexPath)) === path.resolve(String(B.indexPath));
  const own = same ? jsctx.x.fileLibrary : null;
  const jj = new Map();
  let totalSites = 0; let ownSites = 0; let depSites = 0; let memberSites = 0;
  // What is used through a name bound to a whole module (import * as z; z.object) is a row for that member.
  const followed = withJsMembers(index, aRows.filter((r) => r.lang === 'js'));
  for (const row of followed.rows) {
    const v = classifyJsImport(jsctx, row);
    if (!v) continue;
    if (same && (own.get(row.file) || null) === v.package) { if (!row.member) ownSites++; continue; }
    if (!same && /(^|\/)node_modules\//.test(norm(row.file))) { if (!row.member) depSites++; continue; }
    totalSites++;
    if (row.member) memberSites++;
    const id = jsRowIdentity(v);
    let j = jj.get(id.key);
    if (!j) { j = { ...v, display: id.display, sites: [], siteCount: 0, testSites: 0 }; jj.set(id.key, j); }
    if (j.sites.length < 3) j.sites.push(`${row.file}:${row.line}`);
    j.siteCount++;
    if (reTestExamplePath.test(norm(row.file))) j.testSites++;
  }
  return { rows: [...jj.values()], totalSites, ownSites, depSites, same, memberSites, memberStats: followed.stats };
}

function renderJsJoin(index, bPath, jsctx, jsj, args) {
  const match = makeFilterMatcher(args.filter);
  const rows = jsj.rows.filter((j) => match(j.display, j.spec, j.package));
  const cap = effectiveMaxResults(args, CAP);
  const filterNote = args.filter ? ` — filter: '${args.filter}'` : '';
  const nPk = jsctx.x.packages.length;
  console.log(`Imports-from join — A: ${index.indexPath}  ->  B: ${bPath}  (JavaScript/TypeScript; B declares ${nPk} package${nPk === 1 ? '' : 's'})${filterNote}\n`);
  const left = [jsj.ownSites ? `${jsj.ownSites} sites of a package importing its own files left out` : '', jsj.depSites ? `${jsj.depSites} sites inside node_modules left out` : ''].filter(Boolean).join('; ');
  console.log(`  A import sites targeting B's packages: ${jsj.totalSites} (${rows.length} distinct${left ? `; ${left}` : ''})${jsj.memberSites ? `, of which ${jsj.memberSites} are members used through a bound module name` : ''}`);
  const by = (v) => rows.filter((j) => j.verdict === v);
  console.log(`  verdicts: ${JS_VERDICTS.map(([v, , label]) => `${by(v).length} ${label}`).join(', ')}`);
  const pkgs = new Map();
  for (const j of rows) pkgs.set(j.package, (pkgs.get(j.package) || 0) + j.siteCount);
  const top = [...pkgs].sort((a, b) => b[1] - a[1]);
  if (top.length) console.log(`  packages imported (${top.length}): ${top.slice(0, 8).map(([p, n]) => `${p} ${n}`).join(', ')}${top.length > 8 ? ', ...' : ''}`);
  console.log('');
  if (!rows.length) {
    console.log(args.filter ? `  No joined imports match --filter '${args.filter}'.` : '  A imports nothing from the packages B declares.');
    return;
  }
  const tag = (j) => (j.testSites && j.testSites === j.siteCount ? '  [test-only]' : '');
  let printed = 0; let truncated = false;
  for (const [verdict, glyph, label] of JS_VERDICTS) {
    const items = by(verdict).sort((a, b) => b.siteCount - a.siteCount || a.display.localeCompare(b.display));
    if (!items.length) continue;
    if (printed >= cap) { truncated = true; console.log(`${label} (${items.length}): not shown`); continue; }
    console.log(`${label} (${items.length}):`);
    for (const j of items) {
      if (printed >= cap) { truncated = true; break; }
      console.log(`  ${glyph}  ${j.display.padEnd(34)} ${describeJsVerdict(j)}  | ${j.siteCount} site(s)${tag(j)}`);
      if (args.verbose) console.log(`        import of ${j.spec} @ ${j.sites.join(', ')}`);
      printed++;
    }
    console.log('');
  }
  if (truncated) {
    const note = capNotice(rows.length, printed, 'rows');
    if (note) console.log('  ' + note + '  (or narrow with --filter)\n');
  }
  console.log('  "package level" (P): the import names no export (import * as x, import x, require), or names one that cannot be');
  console.log('  checked (a type, or a property of a single exported value).');
  { const mn = jsMemberNote(jsj.memberStats); if (mn) console.log('  ' + mn); }
  console.log('  "not exposed" (U): a subpath the package\'s exports map does not publish.');
  console.log(`  ${JS_NOENTRY_NOTE}`);
  sayBeforeTips();
  if (!args.verbose) console.log('\n  Tip: -v adds the import statement and use sites of each row.');
  printUnfollowedTip(by('bound').length + by('noentry').length, rows.length);
}

// ---------------------------------------------------------------------------
// C/C++ (exports-catalog-c-cpp). An #include is joined to a header of B: the
// file whose path ends with the included name. The verdict carries the header's
// tier, which is evidence that it is public, not a declaration. An include that
// several of B's headers match is "ambiguous". Which functions of a header A
// calls is not followed, and neither is run-time loading; the note says so.
// ---------------------------------------------------------------------------

function joinC(index, B, cctx) {
  const same = path.resolve(String(index.indexPath)) === path.resolve(String(B.indexPath));
  const actx = same ? cctx : buildCJoinContext(index);
  const jj = new Map();
  let totalSites = 0; let ownSites = 0; let cFiles = 0;
  const stats = {};
  // The files the include rows are read from (cIncludeRows): C/C++, and Objective-C implementation files and prefix headers.
  for (const fp of index.fileLines.keys()) if (isCFile(norm(fp)) || isObjcSourceFile(norm(fp))) cFiles++;
  for (const row of cIncludeRows(index)) {
    const own = classifyCInclude(actx, row, same ? { stats } : {});
    let v;
    if (same) {
      if (!own) continue;
      if (own.sameLibrary) { ownSites++; continue; }     // a directory including its own header
      v = own;
    } else {
      if (own) { ownSites++; continue; }                 // A has a header of that name itself
      v = classifyCInclude(cctx, row, { foreign: true, stats });
      if (!v) continue;
    }
    totalSites++;
    const key = `${v.verdict}\u0000${v.header || v.module}`;
    let j = jj.get(key);
    // Shown without the leading ../ of one including file; -v lists every spelling.
    if (!j) { j = { ...v, display: v.module.replace(/^(?:\.\.?\/)+/, ''), sites: [], siteCount: 0, testSites: 0, spellings: new Set() }; jj.set(key, j); }
    j.spellings.add(row.module);
    if (j.sites.length < 3) j.sites.push(`${row.file}:${row.line}`);
    j.siteCount++;
    if (reTestExamplePath.test(norm(row.file))) j.testSites++;
  }
  return { rows: [...jj.values()], totalSites, ownSites, same, cFiles, weakAngle: stats.weakAngle || 0, dyn: cFiles ? cDynamicLoads(index) : null };
}

function renderCJoin(index, bPath, cctx, cj, args) {
  const match = makeFilterMatcher(args.filter);
  const rows = cj.rows.filter((j) => match(j.display, j.header || '', j.library || '', j.label || ''));
  const cap = effectiveMaxResults(args, CAP);
  const filterNote = args.filter ? ` — filter: '${args.filter}'` : '';
  const nLib = [...cctx.x.libraries.values()].filter((L) => L.headers.length).length;
  console.log(`Imports-from join — A: ${index.indexPath}  ->  B: ${bPath}  (C/C++; B has ${cctx.x.records.length} exported header${cctx.x.records.length === 1 ? '' : 's'} in ${nLib} director${nLib === 1 ? 'y' : 'ies'})${filterNote}\n`);
  const left = cj.ownSites ? (cj.same ? `${cj.ownSites} includes of a header in the including file's own directory left out` : `${cj.ownSites} includes that A satisfies from its own files left out`) : '';
  console.log(`  A include sites landing on B's headers: ${cj.totalSites} (${rows.length} distinct${left ? `; ${left}` : ''})`);
  const by = (v) => rows.filter((j) => j.verdict === v);
  const tiers = { declared: 0, promoted: 0, heuristic: 0 };
  for (const j of by('resolved')) tiers[j.tier] = (tiers[j.tier] || 0) + 1;
  console.log(`  verdicts: ${C_VERDICTS.map(([v, , label]) => `${by(v).length} ${label}`).join(', ')}   (resolved by tier: A ${tiers.declared}, B ${tiers.promoted}, C ${tiers.heuristic})`);
  const libs = new Map();
  for (const j of rows) if (j.library) libs.set(j.library, (libs.get(j.library) || 0) + j.siteCount);
  const top = [...libs].sort((a, b) => b[1] - a[1]);
  if (top.length) console.log(`  directories included from (${top.length}): ${top.slice(0, 8).map(([p, n]) => `${p} ${n}`).join(', ')}${top.length > 8 ? ', ...' : ''}`);
  console.log('');
  const dynNote = cDynamicNote(cj.dyn, cLibraryLabels(cctx.x));
  if (!rows.length) {
    console.log(args.filter ? `  No joined includes match --filter '${args.filter}'.` : '  No #include in A lands on a header of B.');
    if (cj.weakAngle && !args.filter) console.log(`  ${cWeakAngleNote(cj.weakAngle)}`);
    if (dynNote) console.log(`  ${dynNote}`);
    return;
  }
  const tag = (j) => (j.testSites && j.testSites === j.siteCount ? '  [test-only]' : '');
  let printed = 0; let truncated = false;
  for (const [verdict, glyph, label] of C_VERDICTS) {
    const items = by(verdict).sort((a, b) => b.siteCount - a.siteCount || a.display.localeCompare(b.display));
    if (!items.length) continue;
    if (printed >= cap) { truncated = true; console.log(`${label} (${items.length}): not shown`); continue; }
    console.log(`${label} (${items.length}):`);
    for (const j of items) {
      if (printed >= cap) { truncated = true; break; }
      console.log(`  ${glyph}  ${j.display.padEnd(34)} ${describeCVerdict(j)}  | ${j.siteCount} site(s)${tag(j)}`);
      if (args.verbose) {
        if (j.spellings.size > 1) console.log(`        written as ${[...j.spellings].join(', ')}`);
        console.log(`        included @ ${j.sites.join(', ')}`);
        if (j.verdict === 'ambiguous' && j.candidates.length > 3) for (const c of j.candidates.slice(3, 23)) console.log(`        also ${c}`);
      }
      printed++;
    }
    console.log('');
  }
  if (truncated) {
    const note = capNotice(rows.length, printed, 'rows');
    if (note) console.log('  ' + note + '  (or narrow with --filter)\n');
  }
  console.log(`  ${C_JOIN_NOTE}`);
  if (cj.weakAngle) console.log(`  ${cWeakAngleNote(cj.weakAngle)}`);
  if (dynNote) console.log(`  ${dynNote}`);
  sayBeforeTips();
  if (!args.verbose) console.log('\n  Tip: -v adds the include sites of each row, and every candidate of an ambiguous one.');
}

function doPythonImportsFrom(index, bPath, ctx, aRows, args) {
  const { bPkgLabels, roots } = ctx;

  // --- A side: imports, joined to B.
  // key: module + ' ' + name -> { name, module, sub, sites: [], testSites }
  const joined = new Map();
  let moduleImports = 0, starImports = 0, totalSites = 0;
  for (const row of aRows) {
    const sub = subPathInB(row.module, bPkgLabels, roots);
    if (sub === null) continue;
    totalSites++;
    if (row.star) { starImports++; continue; }
    if (!row.name) { moduleImports++; continue; }   // plain `import b.x`
    const key = `${row.module} ${row.name}`;
    let j = joined.get(key);
    if (!j) {
      j = { name: row.name, module: row.module, sub, sites: [], testSites: 0 };
      joined.set(key, j);
    }
    if (j.sites.length < 3) j.sites.push(`${row.file}:${row.line}`);
    j.siteCount = (j.siteCount || 0) + 1;
    if (reTestExamplePath.test(norm(row.file))) j.testSites++;
  }

  // --- Verdicts (shared classifier).
  const verdicts = { resolved: [], private: [], notfound: [] };
  for (const j of joined.values()) {
    const v = classifyOne(ctx, j.sub, j.name);
    Object.assign(j, v);
    if (v.verdict === 'resolved') verdicts.resolved.push(j);
    else if (v.verdict === 'private') verdicts.private.push(j);
    else verdicts.notfound.push(j);
  }

  // --- Filter + render.
  const match = makeFilterMatcher(args.filter);
  for (const k of Object.keys(verdicts)) {
    verdicts[k] = verdicts[k]
      .filter(j => match(j.name, j.module))
      .sort((x, y) => y.siteCount - x.siteCount || x.name.localeCompare(y.name));
  }
  const cap = effectiveMaxResults(args, CAP);
  const filterNote = args.filter ? ` — filter: '${args.filter}'` : '';
  const nNames = verdicts.resolved.length + verdicts.private.length + verdicts.notfound.length;

  const rootNote = roots.insidePackage
    ? `B root package: ${[...roots.aliases].join(', ')}`
    : `B top-level packages: ${roots.aliases.size}`;
  console.log(`Imports-from join — A: ${index.indexPath}  ->  B: ${bPath}  (${rootNote})${filterNote}\n`);
  console.log(`  A import sites targeting B: ${totalSites}` +
              ` (${nNames} distinct from-import names, ${moduleImports} module imports` +
              `${starImports ? `, ${starImports} star imports` : ''})`);
  console.log(`  verdicts: ${verdicts.resolved.length} resolved, ` +
              `${verdicts.private.length} private-or-internal, ` +
              `${verdicts.notfound.length} not-found-in-B\n`);

  if (nNames === 0) {
    console.log(args.filter
      ? `  No joined names match --filter '${args.filter}'.`
      : '  A has no from-imports of B (module-level imports only, or none at all).');
    return;
  }

  const site = (s) => (s ? `${s.file}:${s.line}` : NO_DEFINITION);
  const tag = (j) => (j.testSites && j.testSites === j.siteCount ? '  [test-only]' : '');
  let printed = 0, truncated = false;
  const emit = (j, glyph, detail) => {
    console.log(`  ${glyph}  ${j.name.padEnd(30)} ${detail}  | ${j.siteCount} site(s)${tag(j)}`);
    if (args.verbose) {
      console.log(`        from ${j.module} @ ${j.sites.join(', ')}` +
                  (j.testSites ? `  (${j.testSites}/${j.siteCount} sites in tests)` : ''));
    }
    printed++;
  };

  const SECTIONS = [
    ['resolved', verdicts.resolved, (j) => {
      const d = j.rec && j.rec.defSite ? site(j.rec.defSite) : site(j.defSite);
      const dp = j.rec && j.rec.dottedPath ? `  (${j.rec.dottedPath})` : '';
      if (j.isModule && !j.rec) return `->  ${d} [submodule]`;
      const t = { declared: 'A', promoted: 'B' }[j.rec.tier] || '?';
      const idm = j.rec.idiom && j.rec.idiom.includes('lazy') ? `, ${j.rec.idiom}` : '';
      return `->  ${d} (tier ${t}${idm})${dp}${j.isModule ? ' [submodule]' : ''}`;
    }],
    ['private-or-internal', verdicts.private, (j) => {
      const d = j.rec && j.rec.defSite ? site(j.rec.defSite) : site(j.defSite);
      return `->  ${d}  (not in B's declared/promoted exports)`;
    }],
    ['not-found-in-B', verdicts.notfound, (j) =>
      j.lazyOwner
        ? `(${j.lazyOwner === '(root)' ? "B's root" : j.lazyOwner} uses a lazy export registry CE does not yet parse (#153 fast-follow) — likely registry-exported, not version skew)`
        : j.fromFile
          ? `(module ${j.sub || '(root)'} resolves to ${j.fromFile}; name not found — moved/renamed or compiled?)`
          : `(module ${j.sub || '(root)'} not in B's index — version skew or extension module?)`],
  ];
  const GLYPH = { 'resolved': ' ', 'private-or-internal': '!', 'not-found-in-B': '?' };

  for (const [title, list, detail] of SECTIONS) {
    if (!list.length) continue;
    console.log(`${title} (${list.length}):`);
    for (const j of list) {
      if (printed >= cap) { truncated = true; break; }
      emit(j, GLYPH[title], detail(j));
    }
    console.log('');
    if (truncated) break;
  }
  if (truncated) {
    const note = capNotice(nNames, printed, 'names');
    if (note) console.log('  ' + note + '  (or narrow with --filter)\n');
  }

  // --- Reverse view (-v): B's public surface A never touches.
  if (args.verbose) {
    const used = new Set(verdicts.resolved.map(j => `${j.sub || '(root)'} ${j.name}`));
    const unused = [];
    for (const [label, m] of ctx.exportsByPkg) {
      for (const [name, rec] of m) {
        if (rec.tier === 'heuristic' || name.startsWith('*')) continue;
        if (!used.has(`${label} ${name}`)) unused.push(`${label === '(root)' ? '' : label + '.'}${name}`);
      }
    }
    unused.sort();
    console.log(`unused exports of B (public surface A never imports): ${unused.length}`);
    if (unused.length) {
      console.log(`  ${unused.slice(0, 20).join(', ')}${unused.length > 20 ? `, ... (${unused.length} total)` : ''}`);
    }
  } else {
    if (sayBeforeTips()) console.log('');
    console.log(`  Tip: -v adds per-name use sites and the unused-exports reverse view` +
                ` (B's public surface A never touches).`);
  }
}
