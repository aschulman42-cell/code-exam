// imports.js — --imports resolves imports against a serialized export catalog; --bom emits the dependency bill of materials
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * imports.js — --imports <catalog.json> (#162 issue-162-imports-consumer):
 * resolve THIS index's imports against a pre-built multi-library export
 * catalog (from `--exports --emit-catalog`). The discovery counterpart to
 * `--imports-from <index>`: instead of naming one library, every import is
 * attributed to WHICHEVER catalogued library provides it, with the same
 * verdicts (resolved / private-or-internal / not-found) plus the providing
 * library name.
 *
 * Static: resolves against the SERIALIZED catalog (no live library index).
 * Names reachable only through live join-time rescues (module-level __all__,
 * lazy registry) read as not-found, caveated when the package is lazy — the
 * v1-catalog scope line (the catalog bakes the tiered --exports records, not
 * those rescues).
 */

import fs from 'fs';
import path from 'path';
import { effectiveMaxResults, capNotice } from '../argparse.js';
import { extractImports, classifyImports, htmlCoverageNote, tagsInCodeStrings, codeStringTagNote, bomJoins, dynamicLoads, reachedWithoutImport, reachedLine, bomSurface, platformAskable, noManifestNotes, bomServices } from '../core/imports.js';
import { extractJavaExports, javaCatalogIndex, classifyJavaAgainstCatalog, isJavaEntry, isJvmImportRow } from '../core/exports-java.js';
import { extractJsExports, classifyJsAgainstCatalog, isJsEntry, describeJsVerdict, jsRowIdentity, JS_VERDICTS, JS_NOENTRY_NOTE, withJsMembers, jsMemberNote } from '../core/exports-js.js';
import { extractBinaryExports, binaryImportRows } from '../core/exports-binary.js';
import { joinNamedToCatalog, describeNamedVerdict, isNamedEntry, namedById, NAMED_VERDICTS } from '../core/exports-named.js';
import { buildCJoinContext, classifyCInclude, classifyCAgainstCatalog, cIncludeRows, cDynamicLoads, cDynamicNote, describeCVerdict, isCEntry, C_JOIN_NOTE } from '../core/exports-c.js';
import { reTestExamplePath } from '../core/ai-ml-detectors.js';
import { makeFilterMatcher } from '../core/filter-match.js';
import { readCatalogSpec, mergedCatalogNotes, hasExportsToList } from './exports.js';
import { printTips, printUnfollowedTip } from './exports-named.js';
import { copyrightNotices } from '../core/copyrights.js';
import { classifyAgainstCatalogEntry, CATALOG_VERSION, norm, NO_DEFINITION, oldReaderNote, catalogPlatformClassifier, isPlatformEntry } from '../core/import-join.js';

const CAP = 50;

// #215 provenance choke-point: which catalog shaped this join is a provenance
// fact. stderr by default (keeps stdout clean for capture / pipes); a marked
// place to also emit to stdout once #215's provenance-to-stdout flag lands.
// (Companion notes live at the other catalog-load sites under #215.)
function _provenanceNote(msg) {
  console.error(msg);
}

// ===========================================================================
// imports-bill-of-materials: --bom (#312, #315 A3). The four-way dependency
// report over every indexed language: what this corpus depends on, and for
// each target WHY it was classified the way it was. External surface ranked;
// internal wiring counted, not listed (that is --census-imports' job);
// vendored subtrees named; the residue reports itself.
// ===========================================================================

const BOM_CAP = 40;

/** --platform-catalog <file>: the catalog and the question it answers, or a message to print. */
function loadPlatformCatalog(file) {
  let read;
  try { read = readCatalogSpec(file); }
  catch (e) { return { error: /^No catalog at/.test(e.message) ? `${e.message.replace(/\. Build one.*$/, '')} (--catalog). Build one with --exports --emit-catalog <file>; add --all-headers for a platform SDK's include folder.` : `Error: ${e.message}` }; }
  for (const l of mergedCatalogNotes(read)) _provenanceNote(`[bom] ${l}`);
  return { catalog: read.catalog, platform: catalogPlatformClassifier(read.catalog, { file }) };
}

export function doBom(index, args) {
  let pc = null;
  if (args.platform_catalog) {
    pc = loadPlatformCatalog(args.platform_catalog);
    if (pc.error) { console.log(pc.error); return; }
  }
  const { rows, facts, summary, filesByLang } = classifyImports(index, { platform: pc && pc.platform });
  const langLine = Object.entries(filesByLang || {}).map(([l, n]) => `${n} ${l}`).join(', ');
  console.log(`Bill of materials — ${index.indexPath}`);
  console.log(`  ${rows.length} import site(s) across ${langLine || 'no extractable files'}\n`);
  if (!rows.length) {
    console.log('  No imports extracted. Languages covered today: Python, JS/TS, C/C++ #include, Objective-C #import, Java/Kotlin, C#, Go, Rust, Swift, Scala; plus script/link tags in indexed HTML and page templates.');
    return;
  }

  console.log('Classification (every class names its source; see per-target lines):');
  console.log(`  internal     ${String(summary.internal).padStart(6)} site(s) — this corpus's own code`);
  console.log(`  stdlib       ${String(summary.stdlib).padStart(6)} site(s) — language standard library / platform SDK`);
  console.log(`  third-party  ${String(summary['third-party']).padStart(6)} site(s) — declared by an indexed package manifest`);
  console.log(`  vendored     ${String(summary.vendored).padStart(6)} site(s) — resolve into a carried-in-tree subtree`);
  if (pc) {
    const libs = Object.values(pc.catalog.libraries || {});
    const from = [...new Set(libs.map((l) => l.index).filter(Boolean))];
    const nPlat = libs.filter(isPlatformEntry).length;
    const fromWhat = `${args.platform_catalog} (${libs.length} librar${libs.length === 1 ? 'y' : 'ies'}, catalogued from ${from.length <= 3 ? from.join(', ') : `${from.length} indexes`})`;
    // Each line is printed when the catalog could give that answer, so a zero is a finding and an absent line is not one.
    if (nPlat || summary.platform) console.log(`  platform     ${String(summary.platform).padStart(6)} site(s) — provided by a library catalogued as a platform in ${nPlat === libs.length ? fromWhat : `${args.platform_catalog} (${nPlat} of its ${libs.length} libraries)`}`);
    if (nPlat < libs.length || summary.catalogued) console.log(`  catalogued   ${String(summary.catalogued).padStart(6)} site(s) — provided by a library in ${fromWhat}`);
  }
  console.log(`  external     ${String(summary.external).padStart(6)} site(s) — outside this index and the stated lists${pc ? ' and the catalog' : ''}`);
  // Services are hosts, not import sites: a line of their own, and never part of the counts above.
  const services = bomServices(index, { filter: args.filter || null });
  if (services.total) console.log(`  service      ${String(services.total).padStart(6)} host(s) — reached by URL, no package; inferred from the code's strings, not from a manifest`);
  const htmlSites = rows.filter((r) => r.lang === 'html').length;
  if (htmlSites) console.log(`  of which ${String(htmlSites).padStart(6)} site(s) are script/stylesheet/importmap tags in indexed HTML or page templates (classified above)`);
  if (summary.writtenOut) console.log(`  of which ${String(summary.writtenOut).padStart(6)} site(s) are Rust paths written out in full (tauri::Builder::default()), not \`use\` lines (classified above)`);
  console.log('');

  // The BOM proper: the non-internal, non-stdlib surface, ranked by use.
  // Package-level rollup — a BOM row is a dependency, not an import site.
  const match = makeFilterMatcher(args.filter);
  const pkgOf = (r) => {
    // A library a page loads (script/link/importmap tag) or a JS URL import
    // is named by what the filename or CDN path says, not by its path.
    if (r.lang === 'html' || r.url) return r.libName || r.module;
    if (r.lang === 'js') { const b = r.module.replace(/^node:/, ''); return b.startsWith('@') ? b.split('/').slice(0, 2).join('/') : b.split('/')[0]; }
    if (r.lang === 'py') return r.module.split('.')[0];
    if (r.lang === 'c') return r.module;
    return r.module.split('.').slice(0, Math.min(3, r.module.split('.').length)).join('.');
  };
  void pkgOf;
  // One row per dependency; a C/C++ include is one row whatever its letter case (bomSurface).
  const rolled = bomSurface(rows, { sitesPerRow: 3 }).filter((e) => match(e.pkg))
    .map((e) => ({ ...e, occ: e.count, source: e.why, sites: e.sites.map((s) => `${s.filepath}:${s.line}`) }));
  const ranked = rolled.filter((e) => e.cls !== 'platform' && e.cls !== 'catalogued');
  const plat = rolled.filter((e) => e.cls === 'platform');
  const catd = rolled.filter((e) => e.cls === 'catalogued');
  const cap = effectiveMaxResults(args, BOM_CAP);
  const folded = rolled.filter((e) => e.spellings).length;
  const printRows = (list, what) => {
    console.log('  sites  class        target                          why');
    for (const e of list.slice(0, cap)) {
      console.log(`  ${String(e.occ).padStart(5)}  ${e.cls.padEnd(11)}  ${(e.ver ? `${e.pkg}@${e.ver}` : e.pkg).padEnd(30)}  ${e.source}${e.spellings ? `  [${e.spellings} spellings]` : ''}${e.written ? `  [${e.occ - e.written} use, ${e.written} written out]` : ''}${e.testOnly ? '  [test-only]' : ''}`);
      if (args.verbose && e.sites.length) console.log(`${' '.repeat(9)}e.g. ${e.sites.join(', ')}`);
    }
    const note = capNotice(list.length, Math.min(cap, list.length), what);
    if (note) console.log('\n' + note + '  (or narrow with --filter <pkg>)');
    console.log('');
  };
  if (ranked.length) {
    console.log(`External surface — ${ranked.length} distinct target(s)${args.filter ? ` — filter: '${args.filter}'` : ''}:\n`);
    printRows(ranked, 'targets');
  } else {
    console.log(`External surface: none — every import classified internal${pc ? ', stdlib, platform or catalogued' : ' or stdlib/platform'}.\n`);
  }
  if (pc) {
    const libs = Object.values(pc.catalog.libraries || {});
    const nPlat = libs.filter(isPlatformEntry).length;
    const block = (list, title, what, none) => {
      if (!list.length) { if (none) console.log(`${none}\n`); return; }
      const byLib = new Map();
      for (const e of list) { const k = e.library || '(several)'; const b = byLib.get(k) || { targets: 0, sites: 0 }; b.targets++; b.sites += e.occ; byLib.set(k, b); }
      console.log(`${title} — ${list.length} distinct target(s) that ${what} provides${args.filter ? ` — filter: '${args.filter}'` : ''}:\n`);
      console.log('  by library: ' + [...byLib.entries()].sort((a, b) => b[1].sites - a[1].sites).slice(0, 8).map(([k, b]) => `${k} (${b.targets} target${b.targets === 1 ? '' : 's'}, ${b.sites} site${b.sites === 1 ? '' : 's'})`).join('; ') + (byLib.size > 8 ? `; and ${byLib.size - 8} more` : '') + '\n');
      printRows(list, `${title.toLowerCase()} targets`);
    };
    block(plat, 'Platform', 'a library catalogued as a platform',
      nPlat ? `Platform: none — no platform library in ${args.platform_catalog} provides an import that was otherwise external.` : null);
    block(catd, 'Catalogued', 'a catalogued library',
      nPlat < libs.length ? `Catalogued: none — no library in ${args.platform_catalog} provides an import that was otherwise external.` : null);
    console.log('  "platform" and "catalogued" are by name, at the level of the library: a C/C++ header a catalogued library publishes; a Java/Kotlin');
    console.log('  package, Python top-level package, JavaScript package, Go module, Rust crate or C# namespace a catalogued library is or declares.');
    console.log('  "platform" is a library catalogued as one (a whole header tree with --all-headers, or --as-platform at emit); the rest are "catalogued".');
    console.log('  It is not checked that the build took the library from there and not a same-named one elsewhere, nor that the catalogue is of the');
    console.log('  version this code was built against, nor that the name used is in the library. Which names are used: --imports <catalog>.\n');
  } else {
    const ask = platformAskable(rows);
    // A catalog named under --imports on the same line is a second report, printed after this one. Say so here, where it is looked for.
    if (args.imports && typeof args.imports === 'string') {
      console.log(`  --imports ${args.imports} on this command line prints its own report after this one; this bill of materials did not read that catalog.`);
      console.log(`  To class the external imports from it${ask ? ` (${ask} site(s) could be asked about)` : ''}:  --bom --catalog ${args.imports}\n`);
    } else if (ask) {
      console.log(`  ${ask} of the external site(s) are imports that a catalog of libraries could be asked about (C/C++, Java/Kotlin, Python, JavaScript/TypeScript, Go, Rust, C#, Swift, Scala, Objective-C).`);
      console.log('  If you have the sources or headers of what this code depends on (a Windows SDK Include folder, an Android source tree, node_modules,');
      console.log('  site-packages, a crate or module checkout): index them, write a catalog (--exports --emit-catalog <file>; with --all-headers for a C/C++');
      console.log('  SDK, --as-platform for a platform\'s own libraries), then --bom --catalog <file>. Naming the catalog under --imports on the same line');
      console.log('  prints a second, separate report and does not change this one.\n');
    }
  }
  if (folded) console.log(`  ${folded} C/C++ target(s) are written in more than one letter case (\`MI.h\`, \`mi.h\`) and are counted as one row each, in the spelling used most.\n`);

  if (facts.vendorSubtrees.size) {
    console.log('Vendored subtrees (carried in-tree; own provenance/licensing applies):');
    for (const [subtree, n] of [...facts.vendorSubtrees.entries()].sort((a, b) => b[1] - a[1])) {
      console.log(`  ${subtree}/  — ${n} indexed file(s)`);
    }
    console.log('');
  }

  // Services (bom-services-section, 2026-12-29): what the code talks to and does not load.
  if (services.total) {
    const SVC_CAP = args.all_results ? Infinity : (Number(args.max_results) > 0 ? Number(args.max_results) : 20);
    console.log(`Services reached over the network (not loaded; inferred from URLs) — ${services.total} host(s):`);
    console.log('  sites  evidence           host                                  paths                             e.g.');
    for (const r of services.rows.slice(0, SVC_CAP)) {
      const ev = r.evidence === 'called' ? `called (${r.how})` : r.evidence;
      const paths = r.paths.join(' ') + (r.morePaths ? ` +${r.morePaths}` : '');
      console.log(`  ${String(r.sites).padStart(5)}  ${ev.padEnd(17)}  ${r.host.padEnd(36)}  ${paths.slice(0, 32).padEnd(32)}  ${r.eg.file}:${r.eg.line}`);
    }
    if (services.total > SVC_CAP) console.log(`    ... +${services.total - SVC_CAP} more hosts (use --max-results <N> or --all-results to see all)`);
    console.log('  called: the URL is inside a request call, which is named. configured: it is assigned to a URL-like name or sits');
    console.log('  beside an environment variable. api-shaped: an ordinary string whose URL looks like an API; the weakest of the three.');
    console.log('  Not part of the classes above. Not seen: a host built at run time or read from configuration, and a service reached');
    console.log('  only through a package that keeps its URL to itself.');
    if (services.leftOut.hosts) console.log(`  ${services.leftOut.hosts} more host(s) appear only in comments, documents or other strings: --referenced-resources`);
    if (services.ownServerCalls) console.log(`  ${services.ownServerCalls} HTTP call(s) go to routes of a server this index does not hold: --client-server`);
    console.log('');
  }

  // Dynamic loading (bom-tier2, part 3; #27's third phase item): what import
  // tables miss. A literal target is classified like an import; a computed
  // one is counted, not guessed; symbol lookups sit beside their load calls.
  {
    const dyn = dynamicLoads(index, facts);
    if (dyn.total) {
      const computedN = dyn.computed.reduce((s, c) => s + c.count, 0);
      console.log(`Dynamic loading — ${dyn.total} site(s): ${dyn.literal} with a literal target, ${computedN} computed at run time or symbol lookups:`);
      if (dyn.rows.length) console.log('  sites  api                      target                          class        why');
      for (const r of dyn.rows.slice(0, 20)) {
        console.log(`  ${String(r.count).padStart(5)}  ${r.api.padEnd(23)}  ${r.target.slice(0, 30).padEnd(30)}  ${r.cls.padEnd(11)}  ${r.why}`);
      }
      if (dyn.rows.length > 20) console.log(`  ... and ${dyn.rows.length - 20} more literal target(s)`);
      for (const c of dyn.computed) {
        const eg = c.sites[0] ? `${c.sites[0].filepath}:${c.sites[0].line}` : '';
        console.log(`  ${String(c.count).padStart(5)}  ${c.api.padEnd(23)}  ${'(computed)'.padEnd(30)}  ${'—'.padEnd(11)}  ${c.kind === 'symbol' ? 'symbol lookup; the library is the matching load call' : 'target built at run time'}${eg ? `, e.g. ${eg}` : ''}`);
      }
      console.log('');
    }
  }

  // Copyright holders (copyright-notices-first-vs-third): the in-tree half of
  // the dependency story. The vendored class sees foreign code only by
  // directory name; a notice header sees it wherever it sits. Capped here;
  // --copyrights carries the full table, the sites and the spellings.
  {
    const cr = copyrightNotices(index);
    if (cr.holders.length || cr.documents.length) {
      console.log('Copyright holders (in-tree provenance; presumptive, from counts — --copyrights lists all):');
      const CR_CAP = 8;
      for (const h of cr.holders.slice(0, CR_CAP)) {
        const eg = h.sites[0] ? `, e.g. ${h.sites[0].file}:${h.sites[0].line}${h.sites[0].embedded ? ' (banner)' : ''}` : '';
        console.log(`  ${h.presumption.padEnd(12)}  ${h.holder.slice(0, 42).padEnd(42)}  ${h.files} file(s)${h.presumption === 'first-party' ? '' : eg}`);
      }
      const rest = [];
      if (cr.holders.length > CR_CAP) rest.push(`+${cr.holders.length - CR_CAP} more holder(s)`);
      rest.push(`${cr.noNotice} file(s) carry no notice`);
      if (cr.documents.length) rest.push(`license documents: ${cr.documents.map((d) => `${d.file} (${d.license})`).join(', ')}`);
      if (cr.bundles.length) rest.push(`${cr.bundles.length} bundle file(s) carry several holders' banners`);
      console.log(`  ${rest.join('; ')}`);
      console.log('');
    }
  }

  // Manifest absence gets ONE calm line, not a lecture (Andrew, 2026-09-04):
  // for most corpora the import lines themselves carry the surface, and a
  // manifest adds corroboration, not existence.
  if (facts.manifests.length) {
    console.log('Manifests indexed (corroborates third-party rows):');
    for (const m of facts.manifests) console.log(`  ${m.file} — ${m.deps.size} declared dependenc${m.deps.size === 1 ? 'y' : 'ies'}`);
  } else {
    console.log('No package manifest indexed — external targets are classified from the import');
    console.log('lines and the stated lists alone. (Manifests read here: package.json, requirements*.txt,');
    console.log('pyproject.toml, Cargo.toml, go.mod, pom.xml, Gradle, .csproj, .vcxproj, packages.config,');
    console.log('CMake and Make files, Package.swift, .podspec, Podfile, Podfile.lock, Cartfile and');
    console.log('Cartfile.resolved; a default build indexes them. An index built before 2026-10-18 may lack');
    console.log('them: rebuild it.)');
  }

  // Resolved by lockfiles (bom-lockfiles-resolved-tree): what gets installed —
  // pinned versions, the direct/transitive split, the sources — and then the
  // joins a lockfile makes decidable. A manifest without a lockfile beside it
  // is named, with the build flag the missing kinds need.
  const lockLabel = { npm: 'npm', pipenv: 'Pipenv', composer: 'Composer', go: 'Go', cargo: 'Cargo', poetry: 'Poetry', yarn: 'Yarn', pnpm: 'pnpm' };
  const lockFileFor = { npm: 'package-lock.json', cargo: 'Cargo.lock', go: 'go.sum' };
  if (facts.lockfiles.length || facts.manifestsNoLock.length) {
    console.log('');
    console.log('Resolved by lockfiles (what gets installed; says nothing about runtime reach):');
    for (const lf of facts.lockfiles) {
      if (!lf.read) { console.log(`  ${lf.file} — ${lockLabel[lf.kind]} lockfile, not read yet (yarn.lock and pnpm-lock.yaml are the second wave)`); continue; }
      const transitive = lf.total - lf.directCount;
      const split = lf.direct.size
        ? `${lf.directCount} direct${lf.directFrom ? ` (per ${lf.directFrom})` : ''}, ${transitive} transitive`
        : 'direct set unknown (no manifest read beside it)';
      console.log(`  ${lf.file} — ${lf.total} package(s): ${split}`);
      const hosts = [...lf.hosts.entries()].sort((a, b) => b[1] - a[1]);
      if (hosts.length) console.log(`    sources: ${hosts.slice(0, 6).map(([h, n]) => `${h} (${n})`).join(', ')}${hosts.length > 6 ? `, +${hosts.length - 6} more` : ''}`);
      if (lf.unsourced) console.log(`    ${lf.unsourced} without a source (bundled, linked or workspace packages: no download of their own)`);
      for (const nr of lf.nonRegistry.slice(0, 10)) console.log(`    non-registry source: ${nr.name}${nr.version ? `@${nr.version}` : ''} <- ${nr.source}`);
      if (lf.nonRegistry.length > 10) console.log(`    ... and ${lf.nonRegistry.length - 10} more non-registry sources`);
    }
    for (const m of facts.manifestsNoLock) console.log(`  ${m.file} has no lockfile beside it (${lockFileFor[m.kind]}; lockfiles are indexed by name, so the tree carries none, or the build used an explicit --extensions list)`);
  }
  const joins = bomJoins(rows, facts);
  if (joins.checked) {
    const lines = [];
    for (const j of joins.declaredNotImported) {
      if (j.runtime.length) lines.push(`  declared in ${j.manifest}, imported nowhere: ${j.runtime.join(', ')}`);
      if (j.dev.length) lines.push(`  declared in ${j.manifest} as dev/peer/optional, imported nowhere (expected for build-time tools): ${j.dev.join(', ')}`);
    }
    for (const t of joins.importedNotDeclared.transitive) lines.push(`  imported but not declared: ${t.pkg} — present in ${t.lockfile} as a transitive dependency${t.version ? ` (${t.version})` : ''}; a dependency bump can drop it`);
    if (joins.importedNotDeclared.absent.length) lines.push(`  imported but neither declared nor locked: ${joins.importedNotDeclared.absent.join(', ')}`);
    for (const d of joins.declaredNotLocked) lines.push(`  declared in ${d.manifest}, absent from ${d.lockfile} (manifest/lockfile drift): ${d.names.join(', ')}`);
    console.log('');
    console.log('Declared vs imported vs locked (npm and Python manifests):');
    if (lines.length) for (const l of lines) console.log(l);
    else console.log('  nothing to report: every declared runtime dependency is imported, every imported package is declared.');
  }

  // What this report reads, said on the output itself: --bom travels as a file
  // (the protective-orders recipe redirects it), and "why is library X not
  // here" (Mermaid, loaded by a <script> tag, 2026-10-17) is answered by the
  // coverage line, not by a docs page. Three lines at most since 2026-12-29 (it had grown to eleven): the
  // languages, what else is read, and the page that has the rest. What is particular to this index (HTML
  // that was not indexed, a language with no manifest) still follows, a line each.
  console.log('');
  console.log('Coverage: import and include statements in Python, JS/TS, C/C++, Objective-C, Java/Kotlin, C#, Go, Rust, Swift and Scala,');
  console.log('tags in indexed HTML, run-time loads, manifests and six kinds of lockfile (yarn.lock and pnpm-lock.yaml are not read).');
  console.log('What is and is not read, in full: docs/CODEEXAM_IMPORTS_EXPORTS_BOM.md, "What --bom reads".');
  // What is particular to this index, set apart from the note above (which is the same for every index):
  // a blank line, a heading, indented lines. Nothing is printed when there is nothing to say.
  const htmlNote = htmlCoverageNote(index, filesByLang);
  // A language whose imports had no manifest of its kind to be checked against: said once, like the HTML note.
  // HTML that code emits (a report generator writing a <script> tag) is not a
  // dependency of the program; the line says those strings exist and where
  // their URLs are catalogued, so their absence above is not misread.
  const codeTagNote = codeStringTagNote(tagsInCodeStrings(index));
  const own = [htmlNote, ...noManifestNotes(rows, facts).map((n) => n.note), codeTagNote].filter(Boolean);
  if (own.length) { console.log(''); console.log('In this index:'); for (const l of own) console.log(`  ${l}`); }

  // Next steps. --bom --catalog is not one of them: the paragraph above the external surface already says it.
  const tips = [];
  if (!args.verbose && rolled.length) tips.push('-v shows up to 3 import sites of each target.');
  if (hasExportsToList(index)) tips.push('--exports lists what a library in this index says it offers.');
  if (tips.length) { console.log(''); printTips(tips); }
}

/**
 * Why an index joins nothing to a catalog of Windows binaries: such a library is reached through a binary's import
 * table, and this index has none. Source code reaches a DLL by an #include and a call (GetModuleHandle, which a
 * header turns into GetModuleHandleA or W), and no import table says which DLL: that is not joined. Null otherwise.
 */
export function binariesNeedTablesNote(index, libraries) {
  const pe = Object.values(libraries || {}).filter((L) => L && L.language === 'pe').length;
  if (!pe || binaryImportRows(index).length) return null;
  const old = extractBinaryExports(index).withoutTables;
  const total = index.fileLines.size;
  return `${pe} of them ${pe === 1 ? 'is a Windows binary' : 'are Windows binaries'}, joined only from another binary's import table, and A has none.` +
    (old < total ? ' A call in source code (GetModuleHandle, which a header turns into GetModuleHandleA or GetModuleHandleW) is not joined to the DLL that exports it.' : '') +
    (old ? ` A holds ${old} .op file${old === 1 ? '' : 's'} with no tables: built before 2026-12-29, or not Windows PE. Rebuilding from the binaries gives them tables.` : '');
}

export function doImports(index, args) {
  const file = args.imports;
  // One file, or several read as one (a.json+b.json, @list): catalog-merge-files.
  let read;
  try { read = readCatalogSpec(file); }
  catch (e) { console.log(`Error: ${e.message}`); return; }
  const catalog = read.catalog;
  for (const l of mergedCatalogNotes(read)) _provenanceNote(`[imports] ${l}`);
  const libraries = catalog.libraries || {};
  const libNames = new Set(Object.keys(libraries));
  _provenanceNote(`[imports] using exports catalog "${file}": ${libNames.size} librar${libNames.size === 1 ? 'y' : 'ies'}`);

  // --- Harvest A's imports targeting any catalogued library.
  // Named imports (`from lib.x import Name`) AND qualified attribute access
  // after a module import (`import lib as l; l.Name(...)`) — the latter is the
  // bridge to the #155 explainability style (`import shap; shap.Explainer`).
  const { rows } = extractImports(index);

  // alias -> module map per file, for qualified-access resolution.
  // (file -> { alias -> module }) from `import mod [as alias]` rows.
  const aliasByFile = new Map();
  const isJavaRow = isJvmImportRow;   // Java, Kotlin and Scala: joined below, by qualified type
  for (const r of rows) {
    if (r.name || r.star || isJavaRow(r) || r.lang === 'js') continue; // only plain module imports; a JS import is never a Python library's
    const root = r.module.split('.')[0];
    if (!libNames.has(root)) continue;
    const alias = r.alias || r.module.split('.')[0];
    let m = aliasByFile.get(r.file);
    if (!m) { m = new Map(); aliasByFile.set(r.file, m); }
    m.set(alias, r.module);
  }

  // key: `${library}\u0000${module}\u0000${name}` -> joined entry.
  const joined = new Map();
  const add = (library, module, name, file, line) => {
    const key = `${library}\u0000${module}\u0000${name}`;
    let j = joined.get(key);
    if (!j) { j = { library, module, name, sites: [], siteCount: 0, testSites: 0 }; joined.set(key, j); }
    if (j.sites.length < 3) j.sites.push(`${file}:${line}`);
    j.siteCount++;
    if (reTestExamplePath.test(norm(file))) j.testSites++;
  };

  let namedSites = 0, qualifiedSites = 0;
  for (const r of rows) {
    const root = r.module.split('.')[0];
    if (!libNames.has(root) || !r.name || r.star || isJavaRow(r) || r.lang === 'js') continue;
    namedSites++;
    add(root, r.module, r.name, r.file, r.line);
  }

  // Qualified attribute access: scan files that module-import a catalogued lib.
  const reCall = /([A-Za-z_]\w*)\.([A-Za-z_]\w*)\s*\(/g;
  for (const [file, aliasMap] of aliasByFile) {
    const lines = index.fileLines.get(file) || [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line || !line.includes('.')) continue;
      reCall.lastIndex = 0;
      let m;
      while ((m = reCall.exec(line))) {
        const mod = aliasMap.get(m[1]);
        if (!mod) continue;
        qualifiedSites++;
        add(mod.split('.')[0], mod, m[2], file, i + 1);
      }
    }
  }

  // --- Classify each against its library entry.
  const verdicts = { resolved: [], restricted: [], private: [], notfound: [], bound: [], unexposed: [], noentry: [] };
  for (const j of joined.values()) {
    const entry = libraries[j.library];
    const v = classifyAgainstCatalogEntry(entry, j.module, j.name);
    Object.assign(j, v);
    (v.verdict === 'resolved' ? verdicts.resolved
      : v.verdict === 'private' ? verdicts.private : verdicts.notfound).push(j);
  }

  // --- Java/Kotlin imports, against the catalog's Java libraries: by qualified
  // type, whichever library declares its package. A library's imports of its own
  // types are left out; a star import of a package is counted and not judged.
  const px = javaCatalogIndex(catalog);
  const java = { sites: 0, star: 0, own: 0, memberUnchecked: 0 };
  if (px.size && rows.some(isJavaRow)) {
    const fileLibrary = extractJavaExports(index).fileLibrary;
    const here = path.resolve(String(index.indexPath));
    const isCopy = (e) => [e.index, ...(e.alsoProvidedBy || [])].some((x) => path.resolve(String(x)) === here);
    const jj = new Map();
    for (const r of rows) {
      if (!isJavaRow(r)) continue;
      const v = classifyJavaAgainstCatalog(catalog, px, r);
      if (!v) continue;
      const entry = libraries[v.library];
      if (isCopy(entry) && (fileLibrary.get(r.file) || null) === entry.name) { java.own++; continue; }
      java.sites++;
      if (v.verdict === 'star') { java.star++; continue; }
      const key = [v.library, v.pkg, v.name].join(' ');
      let j = jj.get(key);
      if (!j) { j = { ...v, java: true, module: v.pkg, sites: [], siteCount: 0, testSites: 0 }; jj.set(key, j); }
      if (j.sites.length < 3) j.sites.push(`${r.file}:${r.line}`);
      j.siteCount++;
      if (reTestExamplePath.test(norm(r.file))) j.testSites++;
    }
    for (const j of jj.values()) {
      if (j.memberUnchecked) java.memberUnchecked++;
      verdicts[j.verdict].push(j);
    }
  }
  const anyJava = px.size > 0;

  // --- JavaScript/TypeScript imports, against the catalog's packages: by package
  // name, then the subpath through the package's exports map, then the name. A
  // package's imports of itself are left out, and so is a dependency's own code
  // (files under node_modules) unless this index is where the package comes from.
  const anyJs = Object.values(libraries).some(isJsEntry);
  const js = { sites: 0, own: 0, deps: 0, members: 0, stats: null };
  if (anyJs && rows.some((r) => r.lang === 'js')) {
    const fileLibrary = extractJsExports(index).fileLibrary;
    const here = path.resolve(String(index.indexPath));
    const isCopy = (e) => [e.index, ...(e.alsoProvidedBy || [])].some((x) => path.resolve(String(x)) === here);
    const jj = new Map();
    // What is used through a name bound to a whole module (import * as z; z.object) is a row for that member.
    const followed = withJsMembers(index, rows.filter((r) => r.lang === 'js'));
    js.stats = followed.stats;
    for (const r of followed.rows) {
      const v = classifyJsAgainstCatalog(catalog, r);
      if (!v) continue;
      const entry = libraries[v.library];
      const copy = isCopy(entry);
      if (copy && (fileLibrary.get(r.file) || null) === entry.name) { if (!r.member) js.own++; continue; }
      if (!copy && /(^|\/)node_modules\//.test(norm(r.file))) { if (!r.member) js.deps++; continue; }
      js.sites++;
      if (r.member) js.members++;
      const id = jsRowIdentity(v);
      let j = jj.get(id.key);
      if (!j) { j = { ...v, js: true, module: v.spec, name: id.display, sites: [], siteCount: 0, testSites: 0 }; jj.set(id.key, j); }
      if (j.sites.length < 3) j.sites.push(`${r.file}:${r.line}`);
      j.siteCount++;
      if (reTestExamplePath.test(norm(r.file))) j.testSites++;
    }
    for (const j of jj.values()) verdicts[j.verdict].push(j);
  }

  // --- C/C++ includes, against the catalog's header libraries: by the header
  // whose path ends with the included name. An include this index satisfies from
  // its own files is left out; one that several catalogued libraries could
  // satisfy is "ambiguous" and is grouped apart, since no library is chosen.
  const anyC = Object.values(libraries).some(isCEntry);
  const C_AMBIGUOUS = '(ambiguous)';
  const cLabels = Object.values(libraries).filter(isCEntry).map((e) => e.label).filter(Boolean);
  const c = { sites: 0, own: 0, dyn: null };
  verdicts.ambiguous = [];
  if (anyC) {
    const actx = buildCJoinContext(index);
    const cc = new Map();
    for (const r of cIncludeRows(index)) {
      if (classifyCInclude(actx, r)) { c.own++; continue; }
      const v = classifyCAgainstCatalog(catalog, { lang: 'c', module: r.module, relative: r.relative });
      if (!v) continue;
      c.sites++;
      const lib = v.library || C_AMBIGUOUS;
      const key = lib + ' ' + v.module.toLowerCase();
      let j = cc.get(key);
      if (!j) { j = { ...v, c: true, library: lib, name: v.module, sites: [], siteCount: 0, testSites: 0 }; cc.set(key, j); }
      if (j.sites.length < 3) j.sites.push(`${r.file}:${r.line}`);
      j.siteCount++;
      if (reTestExamplePath.test(norm(r.file))) j.testSites++;
    }
    for (const j of cc.values()) verdicts[j.verdict].push(j);
    if (actx.x.cFiles) c.dyn = cDynamicLoads(index);
  }

  // --- Go, Rust, C#, Swift, Scala, Objective-C: by the name the language itself says is exported (exports-named.js).
  const named = joinNamedToCatalog(index, catalog);
  for (const [k] of NAMED_VERDICTS) verdicts[k] ||= [];
  for (const g of named) for (const j of g.items) verdicts[j.verdict].push(j);

  // --- Render: grouped by providing library, then verdict.
  const match = args.filter ? makeFilterMatcher(args.filter) : null;
  const all = [...verdicts.resolved, ...verdicts.restricted, ...verdicts.private, ...verdicts.notfound, ...verdicts.bound, ...verdicts.unexposed, ...verdicts.noentry, ...verdicts.ambiguous]
    .filter(j => !match || match(j.name, j.module, j.library));
  const cap = effectiveMaxResults(args, CAP);
  const filterNote = args.filter ? ` — filter: '${args.filter}'` : '';

  const byLib = new Map();
  for (const j of all) {
    if (!byLib.has(j.library)) byLib.set(j.library, []);
    byLib.get(j.library).push(j);
  }
  const libsUsed = [...byLib.keys()].sort();
  const nLibs = Object.keys(libraries).length;

  console.log(`Imports join — A: ${index.indexPath}  ->  catalog: ${file} ` +
              `(${Object.keys(libraries).length} libraries)${filterNote}\n`);
  console.log(`  ${namedSites} named + ${qualifiedSites} qualified${anyJava ? ` + ${java.sites} Java/Kotlin` : ''}${anyJs ? ` + ${js.sites} JS/TS` : ''}${anyC ? ` + ${c.sites} C/C++ include` : ''}${named.map((g) => ` + ${g.sites} ${g.d.title}`).join('')} import sites; ` +
              `${all.length} distinct (library, name) ` +
              (libsUsed.length ? `across ${libsUsed.length} catalogued librar${libsUsed.length === 1 ? 'y' : 'ies'}`
                : `from the ${nLibs === 1 ? '1 library' : `${nLibs} libraries`} in the catalog`));
  console.log(`  verdicts: ${verdicts.resolved.length} resolved, ` +
              `${verdicts.private.length} private-or-internal, ${verdicts.notfound.length} not-found` +
              `${anyJava ? `, ${verdicts.restricted.length} restricted` : ''}` +
              `${anyJs ? `, ${verdicts.bound.length} package level, ${verdicts.unexposed.length} not exposed, ${verdicts.noentry.length} entry not in the index` : ''}` +
              `${anyC ? `, ${verdicts.ambiguous.length} ambiguous` : ''}` +
              `${named.length && !anyJava ? `, ${verdicts.restricted.length} restricted` : ''}${named.length && !anyJs ? `, ${verdicts.bound.length} package level` : ''}\n`);

  if (all.length === 0) {
    console.log(args.filter
      ? `  No joined names match --filter '${args.filter}'.`
      : nLibs === 1 ? `  The 1 library in ${file} is not imported by A.`
        : `  None of the ${nLibs} libraries in ${file} is imported by A.`);
    const why = !args.filter ? binariesNeedTablesNote(index, libraries) : null;
    if (why) console.log(`  ${why}`);
    const dynOnly = anyC && !args.filter ? cDynamicNote(c.dyn, cLabels) : null;
    if (dynOnly) console.log(`  ${dynOnly}`);
    return;
  }

  const GLYPH = { resolved: ' ', restricted: 'R', private: '!', notfound: '?', ambiguous: 'M', ...Object.fromEntries(JS_VERDICTS.map(([v, g]) => [v, g])) };
  const tag = (j) => (j.testSites && j.testSites === j.siteCount ? '  [test-only]' : '');
  let printed = 0, truncated = false;
  for (const lib of libsUsed) {
    if (printed >= cap) { truncated = true; break; }
    if (lib === C_AMBIGUOUS) {
      console.log(`${C_AMBIGUOUS}  (several catalogued C/C++ libraries have a header of that name; none is chosen)`);
      for (const j of byLib.get(lib).sort((a, b) => b.siteCount - a.siteCount || a.name.localeCompare(b.name))) {
        if (printed >= cap) { truncated = true; break; }
        console.log(`  M  ${j.name.padEnd(28)} ${describeCVerdict(j)}  | ${j.siteCount} site(s)${tag(j)}`);
        if (args.verbose) console.log(`        included @ ${j.sites.join(', ')}`);
        printed++;
      }
      continue;
    }
    const e = libraries[lib];
    const provenance = (e.alsoProvidedBy && e.alsoProvidedBy.length)
      ? `  (from ${e.index}; also in ${e.alsoProvidedBy.join(', ')})` : `  (from ${e.index})`;
    const label = isNamedEntry(e) ? `${e.name} [${namedById(e.language).title}]` : isJavaEntry(e) ? `${e.name} [Java]` : isJsEntry(e) ? `${e.name} [JS]${e.version ? ` ${e.version}` : ''}` : isCEntry(e) ? `${e.name} [C]${e.label ? ` ${e.label}` : ''}` : lib;
    console.log(`${label}${provenance}`);
    const items = byLib.get(lib).sort((a, b) => b.siteCount - a.siteCount || a.name.localeCompare(b.name));
    for (const j of items) {
      if (printed >= cap) { truncated = true; break; }
      const g = GLYPH[j.verdict];
      let detail;
      if (j.named) {
        detail = describeNamedVerdict(j);
      } else if (j.js) {
        detail = describeJsVerdict(j);
      } else if (j.c) {
        detail = describeCVerdict(j);
      } else if (j.java) {
        // A Java/Kotlin name: a type, a nested type, or a statically imported member of one.
        const at = j.rec ? (j.rec.defSite || NO_DEFINITION) : null;
        if (j.verdict === 'resolved') {
          detail = `->  ${at} (tier ${{ declared: 'A', heuristic: 'C' }[j.rec.tier] || '?'})` + (j.memberUnchecked ? '  [member not checked]' : '');
        } else if (j.verdict === 'restricted') {
          detail = `->  ${at}  (restricted: ${j.marker})`;
        } else {
          detail = j.reason === 'nested'
            ? `->  ${at}  (the type is catalogued; ${j.missing || 'the nested name'} is not a nested type of it)`
            : j.reason === 'package' ? `(${e.name} declares ${j.parent} and not its subpackage ${j.subpackage})`
              : `(not found in ${e.name}'s catalogued types)`;
        }
      } else if (j.verdict === 'resolved') {
        const t = { declared: 'A', promoted: 'B' }[j.rec.tier] || '?';
        detail = `->  ${j.rec.defSite || NO_DEFINITION} (tier ${t})` +
                 (j.rec.dottedPath ? `  (${j.rec.dottedPath})` : '');
      } else if (j.verdict === 'private') {
        detail = `->  ${j.rec.defSite || NO_DEFINITION}  (not in declared/promoted exports)`;
      } else {
        detail = j.lazyOwner
          ? `(${lib}'s ${j.lazyOwner === '(root)' ? 'root' : j.lazyOwner} uses a lazy registry not baked into the catalog — likely exported)`
          : `(not found in ${lib}'s catalogued exports)`;
      }
      console.log(`  ${g}  ${j.name.padEnd(28)} ${detail}  | ${j.siteCount} site(s)${tag(j)}`);
      if (args.verbose && j.rec && j.rec.defVia) console.log(`        definition reached through ${j.rec.defVia} re-export${j.rec.defVia === 1 ? '' : 's'}`);
      if (args.verbose) console.log(`        from ${j.module} @ ${j.sites.join(', ')}`);
      printed++;
    }
  }
  if (truncated) {
    const note = capNotice(all.length, printed, 'names');
    if (note) console.log('\n' + note + '  (or narrow with --filter)');
  }
  if (all.some((x) => !x.java && !x.js && !x.c && !x.named)) {
    console.log(`\n  Note: static resolution against the catalog's baked tiered exports. Names` +
                ` reachable only via live module-__all__/lazy-registry rescue (see --imports-from)` +
                ` read as not-found; lazy packages are caveated, not mislabeled.`);
    console.log(`  "${NO_DEFINITION}" is a resolved name: the library exports it, and no definition of it was` +
                ` found in the indexed source (compiled code, generated code, or a name bound when the module loads).`);
  }
  if (anyJava && java.sites + java.own > 0) {
    console.log((all.some((x) => !x.java && !x.js && !x.c && !x.named) ? '' : '\n') + '  Java/Kotlin: an import is judged by its type, from the annotations the library put on it. ' +
      '"restricted" (R) is a public type its authors marked as not their stable API; the marker is named.' +
      (java.memberUnchecked ? ` ${java.memberUnchecked} statically imported member(s) were judged by their type alone: a catalog holds no members (--imports-from checks them).` : '') +
      (java.star ? ` ${java.star} star import(s) of a whole package were counted and not judged.` : '') +
      (java.own ? ` ${java.own} import site(s) of a library's own types were left out.` : ''));
  }
  if (anyJs && js.sites + js.own + js.deps > 0) {
    console.log((all.some((x) => !x.js && !x.c && !x.named) ? '' : '\n') + '  JavaScript/TypeScript: an import is taken to a package, then through the package\'s exports map to a file, then to a name. ' +
      '"package level" (P) names no export, or one that cannot be checked: the whole module was bound (import * as x, import x, require) and is used whole or was not followed, ' +
      'or the name is a type, or the package exports one value. "not exposed" (U) is a subpath the package\'s exports map does not publish. ' +
      JS_NOENTRY_NOTE +
      (js.own ? ` ${js.own} import site(s) of a package's own files were left out.` : '') +
      (js.deps ? ` ${js.deps} site(s) inside node_modules (a dependency's own imports) were left out.` : '') +
      (js.members ? ` ${js.members} of the site(s) are members used through a bound module name.` : '') +
      (jsMemberNote(js.stats) ? ' ' + jsMemberNote(js.stats) : ''));
  }
  if (anyC && c.sites > 0) {
    console.log((all.some((x) => !x.c && !x.named) ? '' : '\n') + `  ${C_JOIN_NOTE}` +
      ' Against a catalog, an include that names no directory is matched only to a header that is marked or published (tier A or B); a tier C header needs its directory in the include.' +
      (c.own ? ` ${c.own} include(s) this index satisfies from its own files were left out.` : ''));
    const dynNote = cDynamicNote(c.dyn, cLabels);
    if (dynNote) console.log(`  ${dynNote}`);
    // The pair of this note is in --bom, which points here for the names used.
    console.log(`  For the dependency list with these headers counted as provided by their libraries: --bom --catalog ${file}.`);
  }
  named.filter((g) => g.sites + g.own > 0).forEach((g, i) => {
    console.log((i === 0 && !all.some((x) => !x.named) ? '\n' : '') + `  ${g.d.joinNote}` +
      (g.own ? ` ${g.own} import site(s) of a ${g.d.words.library[0]}'s own ${g.d.words.unit[1]} were left out.` : ''));
  });
  const oldNote = oldReaderNote(catalog, { file });
  if (oldNote) console.log(`  ${oldNote[0].toUpperCase()}${oldNote.slice(1)}`);
  // Not an import, so not judged here: the services reached by URL. About this index, so before the Tip.
  const also = args.filter ? null : reachedLine(reachedWithoutImport(index));
  if (also) console.log(`\n  ${also}`);
  // JavaScript's verdicts only: in Go, Swift and the rest "package level" is how the language imports, not a gap.
  printUnfollowedTip(all.filter((j) => j.js && (j.verdict === 'bound' || j.verdict === 'noentry')).length, all.length);
}
