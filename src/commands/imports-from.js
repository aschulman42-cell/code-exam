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

import { CodeSearchIndex } from '../core/CodeSearchIndex.js';
import { effectiveMaxResults, capNotice } from '../argparse.js';
import { extractImports } from '../core/imports.js';
import { reTestExamplePath } from '../core/ai-ml-detectors.js';
import { makeFilterMatcher } from '../core/filter-match.js';
import { buildJoinContext, subPathInB, classifyOne, norm, NO_DEFINITION } from '../core/import-join.js';
import { buildJavaJoinContext, classifyJavaImport, extractJavaExports, conventionNote } from '../core/exports-java.js';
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
    if (row.lang !== 'java' && row.lang !== 'kotlin') continue;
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
    console.log('\n  Tip: -v adds per-name use sites, every importing library, and the exports of B that A never imports.');
  }
}

export function doImportsFrom(index, args) {
  const bPath = args.imports_from;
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
  if (roots.aliases.size === 0) {
    if (javaJoin) { renderJavaJoin(index, bPath, jctx, javaJoin, args); return; }
    console.log(`Could not determine a root package name for ${bPath} — no top-level`);
    console.log('packages and no self-imports to derive one from. Nothing to join.');
    return;
  }
  doPythonImportsFrom(index, bPath, ctx, aRows, args);
  // A Python library that also holds Java: its Java join is printed when A imports any of it.
  if (javaJoin && javaJoin.totalSites > 0) { console.log(''); renderJavaJoin(index, bPath, jctx, javaJoin, args); }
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
    console.log(`  Tip: -v adds per-name use sites and the unused-exports reverse view` +
                ` (B's public surface A never touches).`);
  }
}
