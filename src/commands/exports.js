// exports.js — --exports: tier-marked, definition-resolved export catalog per package; --emit-catalog writes it as JSON, after each index of a --multi-index run and whole each time (writeCatalogFile), with each index's imports kept beside it so a run can go on (usesFileOf, recordedUses); --used-by reads a catalog without the index's own use unless --show-own-use
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * exports.js (command) — --exports [pkg-or-path] (#153): tier-marked,
 * definition-resolved export catalog. Rendering over the language-neutral
 * records assembled by src/core/exports.js.
 *
 * Unscoped: per-package summary (tier counts + A/B delta + notes).
 * Scoped (`--exports decomposition`) or -v: the actual name rows, each
 * resolved to its definition site. Scope matching is SEGMENT-aware:
 * `decomposition` must not match `cross_decomposition` — that substring
 * spillover is the #153 motivating failure of the old --classes workaround.
 */

import fs from 'fs';
import zlib from 'zlib';
import path from 'path';
import { effectiveMaxResults, capNotice } from '../argparse.js';
import { extractExports } from '../core/exports.js';
import { extractImports, isJsFile, isCFile, isCSharpFile, isGoFile, isRustFile, servedRoutes, routesLine } from '../core/imports.js';
import { extractJavaExports, conventionNote, JAVA_KEY } from '../core/exports-java.js';
import { extractJsExports, JS_KEY, jsUsedKey, withJsMembers } from '../core/exports-js.js';
import { extractCExports, cUses, C_KEY, isCEntry } from '../core/exports-c.js';
import { NAMED, namedModels, namedUses } from '../core/exports-named.js';
import { doNamedExports, namedScoped, saySummary, finishSummary, printTips } from './exports-named.js';
import { extractBinaryExports } from '../core/exports-binary.js';
import { makeFilterMatcher } from '../core/filter-match.js';
import { CodeSearchIndex } from '../core/CodeSearchIndex.js';
import { stripOwnUse, userIndexOf, buildCatalogEntry, mergeCatalog, annotateUsedBy,buildJoinContext, forgetUser, recordUser, carriedUsers, CATALOG_VERSION, NO_DEFINITION, oldReaderNote, mergeCatalogFiles, splitJsonDocuments } from '../core/import-join.js';

const CAP = 50;  // same default + explicit --max-results override as census

// ---------------------------------------------------------------------------
// --emit-catalog (#162): write the library-keyed, de-duped export catalog to
// a JSON file instead of the console. The library entries merge into an
// existing file by index identity unless --catalog-replace, and so does who-uses
// data: an emit replaces the credits of its own indexes and keeps the rest.
// ---------------------------------------------------------------------------

function loadCatalog(file, replace) {
  if (replace || !fs.existsSync(file)) return { version: CATALOG_VERSION, libraries: {} };
  let prior;
  try { prior = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) {
    process.stderr.write(`Error: ${file} exists but is not valid catalog JSON (${e.message}). ` +
      `Use --catalog-replace to overwrite.\n`);
    process.exit(1);
  }
  if (prior.version !== CATALOG_VERSION) {
    process.stderr.write(`Error: ${file} is catalog version ${prior.version}, this build emits ` +
      `version ${CATALOG_VERSION}. Refusing to mix schemas — rebuild with --catalog-replace.\n`);
    process.exit(1);
  }
  prior.libraries ||= {};
  return prior;
}

// ---------------------------------------------------------------------------
// --used-by (#162b) reuse surface. The CLI block below and the GUI server
// (/api/exports) both need to (a) load + version-check a who-uses catalog and
// (b) look up, for a given (package, name), the corpus codebases that import
// that export. Extracted here so the server reuses the exact resolution the
// CLI uses instead of recomputing. Unlike loadCatalog (emit path, process.exit
// on bad input, "start fresh" on missing), the read path THROWS — a server
// must surface the error and keep running, not exit.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// catalog-merge-files: wherever a catalog file is named, several may be:
// `a.json+b.json`, or `@list.txt` with one file per line. They are merged in
// memory by mergeCatalogFiles and nothing is written. A name that exists as a
// file is that file, whatever characters it holds.
// ---------------------------------------------------------------------------

/** The files a catalog argument names. */
export function catalogSpecFiles(spec) {
  const s = String(spec || '');
  if (s.startsWith('@')) {
    const list = s.slice(1);
    if (!fs.existsSync(list)) throw new Error(`No catalog list at: ${list} (a file with one catalog file per line).`);
    const files = fs.readFileSync(list, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
    if (!files.length) throw new Error(`${list} names no catalog file (one per line; # starts a comment).`);
    return files;
  }
  if (fs.existsSync(s) || !s.includes('+')) return [s];
  return s.split('+').map((x) => x.trim()).filter(Boolean);
}

const JOINED_HINT = (file, n) => `${file} holds ${n} catalogs joined end to end (as "copy a.json+b.json" or "cat a.json b.json" makes), which is not one JSON document. ` +
  `To make one catalog of them:  --merge-catalogs ${file} --emit-catalog <new file>.  To use separate files together without writing one:  --imports a.json+b.json`;

/** One catalog file, parsed. `joined` accepts a file of several catalogs end to end and returns them all. Throws with what to do. */
function parseCatalogFile(file, { joined = false, files = 1 } = {}) {
  if (!fs.existsSync(file)) throw new Error(`No catalog at: ${file}. Build one with --exports --emit-catalog <file>.`);
  // A folder where a catalog file belongs is nearly always an index (was: "EISDIR: illegal operation on a directory, read").
  if (fs.statSync(file).isDirectory()) {
    throw new Error(`${file} is a folder, not a catalog file. A catalog is the JSON file that --exports --emit-catalog <file> writes. ` +
      `To write one from this index:  --index-path ${file} --exports --emit-catalog <file>.  To join imports to a library's index directly, with no catalog:  --imports-from ${file}`);
  }
  const text =fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replace(/\u001a\s*$/, '');
  let docs;
  try { docs = [JSON.parse(text)]; }
  catch (e) {
    const pieces = splitJsonDocuments(text);
    if (pieces.length < 2) throw new Error(`${file} is not valid catalog JSON (${e.message}).`);
    if (!joined) throw new Error(JOINED_HINT(file, pieces.length));
    try { docs = pieces.map((p) => JSON.parse(p)); }
    catch (e2) { throw new Error(`${file} looks like ${pieces.length} catalogs joined end to end, and one of them is not valid JSON (${e2.message}).`); }
  }
  docs.forEach((d, i) => {
    const which = docs.length > 1 ? `${file} (catalog ${i + 1} of ${docs.length})` : file;
    if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error(`${which} is JSON but not a catalog.`);
    if (d.version !== CATALOG_VERSION) {
      const libs = Object.keys(d.libraries || {});
      const idx = [...new Set(Object.values(d.libraries || {}).map((e) => e && e.index).filter(Boolean))];
      throw new Error(`${which} is catalog version ${d.version}; this build reads version ${CATALOG_VERSION}` +
        (libs.length ? ` (it holds ${libs.length} librar${libs.length === 1 ? 'y' : 'ies'}, e.g. ${libs.slice(0, 3).join(', ')}${idx.length ? `; from ${idx.slice(0, 2).join(', ')}` : ''})` : '') +
        `. Write it again from its index with --exports --emit-catalog <file> --catalog-replace${docs.length > 1 || files > 1 ? ', or leave it out' : ''}. Nothing was written.`);
    }
    d.libraries ||= {};
  });
  return docs.map((catalog, i) => ({ file: docs.length > 1 ? `${file}#${i + 1}` : file, catalog }));
}

/**
 * Read a catalog argument: one file, `a.json+b.json`, or `@list`. Returns
 * { catalog, files, report }: the single catalog as it is, or the merge of
 * several with mergeCatalogFiles' report. Throws an Error whose message is for the person.
 */
export function readCatalogSpec(spec, { joined = false } = {}) {
  const files = catalogSpecFiles(spec);
  const parts = files.flatMap((f) => parseCatalogFile(f, { joined, files: files.length }));
  if (parts.length === 1) return { catalog: parts[0].catalog, files, report: null };
  const { catalog, report } = mergeCatalogFiles(parts);
  return { catalog, files, report };
}

/** One line for a command that read several catalogs as one, and one per library that two of them held differently. */
export function mergedCatalogNotes(read) {
  if (!read || !read.report) return [];
  const n = Object.keys(read.catalog.libraries).length;
  const lines = [`${read.report.length} catalog files read as one: ${n} librar${n === 1 ? 'y' : 'ies'} (${read.report.map((r) => `${r.file} ${r.libraries}`).join(', ')}). Nothing was written.`];
  const differ = read.report.flatMap((r) => r.merged.filter((m) => !m.same).map((m) => `${m.library}: in more than one file and not the same; kept from ${m.kept} (${m.why}).`));
  for (const l of differ.slice(0, 6)) lines.push(l);
  if (differ.length > 6) lines.push(`... and ${differ.length - 6} more libraries held differently by two files; --merge-catalogs lists them all.`);
  return lines;
}

/** Load + version-check a who-uses catalog for reading. Throws on bad input. */
const ownUseSaid = new Set();
const joinedCatalogs = new Map();
export function loadUsedByCatalog(file, { hideOwnUseOf = null, ofIndex = null, index = null, allHeaders = false } = {}) {
  // An index in several languages asks once for each; the join below is made once.
  const joinedKey = `${file}\n${ofIndex}\n${hideOwnUseOf}`;
  if (joinedCatalogs.has(joinedKey)) return joinedCatalogs.get(joinedKey);
  let read;
  try { read = readCatalogSpec(file); }
  catch (e) { throw new Error(`--used-by catalog: ${e.message}`); }
  for (const l of mergedCatalogNotes(read)) process.stderr.write(`[catalog] ${l}\n`);
  // ofIndex: the index whose exports are being listed. A catalog it was never written into can name no user of
  // it, and every row then reads "(none in corpus)" with nothing to say why (2026-12-31: a catalog written from
  // the importing index alone). Said once a run.
  if (ofIndex && !ownUseSaid.has(`absent\n${file}\n${ofIndex}`)) {
    ownUseSaid.add(`absent\n${file}\n${ofIndex}`);
    const same = (p) => !!p && path.resolve(String(p)) === path.resolve(String(ofIndex));
    const here = Object.values(read.catalog.libraries || {}).some((e) => e && (same(e.index) || (e.alsoProvidedBy || []).some(same)));
    // The provider need not be in the user's catalog (Andrew, 2026-12-31: "the user is in one catalog, and the
    // provider is in a different catalog"). The catalog keeps what each of its indexes imports (its uses file);
    // this index's libraries are read here and those imports credited to them, in memory. Nothing is written.
    let joined = null;
    if (!here && index) {
      const cat = read.catalog;
      cat.libraries ||= {};
      const built = buildCatalogEntry(index, { indexName: ofIndex, allHeaders });
      mergeCatalog(cat, built);
      const added = Object.keys(built || {}).filter((k) => cat.libraries[k] === built[k]);
      const files = catalogSpecFiles(file);
      const indexes = new Set(); const credited = new Set();
      for (const f of files) {
        const r = creditEarlierIndexes(cat, usesFileOf(f), ofIndex, added, files.length === 1 ? (cat.usesRun || '') : null);
        for (const ix of r.checked) indexes.add(ix);
        for (const ix of r.credited) credited.add(ix);
      }
      joined = { indexes, credited, libraries: added.length };
    }
    if (joined && joined.indexes.size) {
      const n = joined.indexes.size; const c = joined.credited.size;
      process.stderr.write(`[used-by] ${file} holds no library written from ${ofIndex}. Its ${joined.libraries} librar${joined.libraries === 1 ? 'y is' : 'ies are'} joined here to the imports of the ${n} index${n === 1 ? '' : 'es'} the file has on record; ${c ? `${c} of them use${c === 1 ? 's' : ''} a name of it` : 'none of them uses a name of it'}. Nothing is written to the file.\n`);
      const without = Object.keys(read.catalog.users || {}).filter((ix) => !joined.indexes.has(ix) && path.resolve(ix) !== path.resolve(String(ofIndex)));
      if (without.length) process.stderr.write(`[used-by] not joined: ${without.length} index${without.length === 1 ? '' : 'es'} of the file with no imports on record (emitted before 2026-12-31): ${few(without)}\n`);
    } else if (!here) {
      process.stderr.write(`[used-by] ${file} holds no library written from ${ofIndex}, and has no record of what its own indexes import (it was written before 2026-12-31, or its .uses.jsonl file is gone), so it can name no user of this index's names: every row below reads "none". Emit the catalog's indexes again, or write this index into it: --ndx ${ofIndex} --exports --emit-catalog ${file}\n`);
    }
    if (joined && joined.indexes.size) {
      if (hideOwnUseOf) stripOwnUse(read.catalog, hideOwnUseOf);
      joinedCatalogs.set(joinedKey, read.catalog);
      return read.catalog;
    }
  }
  // hideOwnUseOf: the index whose own use is left out of "used by" (the default of --exports --used-by).
  if (hideOwnUseOf) {
    const n = stripOwnUse(read.catalog, hideOwnUseOf);
    // Said once a run: an index in several languages reads the catalog once for each.
    if (n && !ownUseSaid.has(`${file}\n${hideOwnUseOf}`)) {
      ownUseSaid.add(`${file}\n${hideOwnUseOf}`);
      process.stderr.write(`[used-by] ${n} use${n === 1 ? '' : 's'} by ${hideOwnUseOf} of its own names ${n === 1 ? 'is' : 'are'} left out; --show-own-use counts ${n === 1 ? 'it' : 'them'}.\n`);
    }
  }
  return read.catalog;
}

/** What the five --used-by listings pass to loadUsedByCatalog: own use is hidden unless --show-own-use. */
export const ownUseOption = (index, args) => ({ hideOwnUseOf: args.show_own_use ? null : index.indexPath, ofIndex: index.indexPath, index, allHeaders: !!args.all_headers });

/**
 * --merge-catalogs <a.json+b.json | @list> --emit-catalog <out>: write one catalog
 * from several. Loads no index. An existing <out> is merged into, as an emit does
 * (it counts as the first file); --catalog-replace starts it afresh. A file that
 * is itself several catalogs joined end to end is taken apart and merged.
 */
export function doMergeCatalogs(args) {
  const out = args.emit_catalog;
  let parts;
  try {
    parts = catalogSpecFiles(args.merge_catalogs).flatMap((f, _i, all) => parseCatalogFile(f, { joined: true, files: all.length }));
    // --as-platform here marks every library of the files named (not of an existing output), so a catalog already written
    // need not be emitted again to be marked.
    if (args.as_platform) {
      let n = 0;
      for (const p of parts) for (const e of Object.values((p.catalog && p.catalog.libraries) || {})) if (e && typeof e === 'object') { e.platform = true; n++; }
      process.stderr.write(`[merge-catalogs] --as-platform: ${n} librar${n === 1 ? 'y' : 'ies'} recorded as a platform's own, on your say-so.\n`);
    }
    if (!args.catalog_replace && fs.existsSync(out) && !catalogSpecFiles(args.merge_catalogs).some((f) => path.resolve(f) === path.resolve(out))) {
      parts = [...parseCatalogFile(out, { joined: false }), ...parts];
    }
  } catch (e) { process.stderr.write(`Error: ${e.message}\n`); return 1; }
  const { catalog, report } = mergeCatalogFiles(parts);
  fs.writeFileSync(out, JSON.stringify(catalog, null, 1));
  const n = Object.keys(catalog.libraries).length;
  console.log(`Merged ${report.length} catalog${report.length === 1 ? '' : 's'} into ${out}: ${n} librar${n === 1 ? 'y' : 'ies'}.\n`);
  console.log('  libraries  added  already there  file');
  for (const r of report) console.log(`  ${String(r.libraries).padStart(9)}  ${String(r.added).padStart(5)}  ${String(r.merged.length).padStart(13)}  ${r.file}`);
  const differ = report.flatMap((r) => r.merged.filter((m) => !m.same));
  const same = report.reduce((s, r) => s + r.merged.filter((m) => m.same).length, 0);
  if (same) console.log(`\n  ${same} librar${same === 1 ? 'y was' : 'ies were'} in more than one file with the same contents.`);
  if (differ.length) {
    console.log(`\n  ${differ.length} librar${differ.length === 1 ? 'y was' : 'ies were'} in more than one file and not the same:`);
    const cap = args.all_results ? differ.length : 20;
    for (const m of differ.slice(0, cap)) console.log(`    ${m.library}  kept from ${m.kept}: ${m.why}`);
    if (differ.length > cap) console.log(`    ... and ${differ.length - cap} more (--all-results lists them)`);
  }
  const users = Object.keys(catalog.users || {});
  console.log(`\n  Who-uses data: ${users.length} index${users.length === 1 ? '' : 'es'} recorded. An index's credits to a library come from the latest emit of that index among the files that hold the library.`);
  console.log('  A merge cannot find uses that no file recorded: an index emitted into one file is not credited with using a library that only another file holds. For that, emit the index into the merged file.');
  return 0;
}

/**
 * Build the per-(package, name) used-by lookup for one index against a loaded
 * catalog. Returns (pkgLabel, name) => Array<{index, count}> | null, sorted by
 * descending count. The current index's library is matched by its derived root
 * alias (same logic the CLI --used-by path uses).
 */
export function makeUsedByFor(catalog, index) {
  const roots = buildJoinContext(index).roots;
  const libOf = (pkgLabel) => roots.insidePackage
    ? ([...roots.aliases][0] || null)
    : (pkgLabel === '(root)' ? '(root)' : pkgLabel.split('.')[0]);
  return (pkgLabel, name) => {
    const lib = libOf(pkgLabel);
    const m = lib && catalog.libraries[lib] && catalog.libraries[lib].usedBy && catalog.libraries[lib].usedBy[name];
    if (!m) return null;
    return Object.entries(m).sort((a, b) => b[1] - a[1]).map(([idx, n]) => ({ index: idx, count: n }));
  };
}

function catalogSummary(catalog) {
  const libs = Object.keys(catalog.libraries).sort();
  const overlapped = libs.filter(l => (catalog.libraries[l].alsoProvidedBy || []).length);
  process.stderr.write(`[emit-catalog] ${libs.length} librar${libs.length === 1 ? 'y' : 'ies'}` +
    `${overlapped.length ? `, ${overlapped.length} de-duped across overlapping indexes` : ''}\n`);
}

// Who-uses data carries across emits (see the block above carriedUsers in
// core/import-join.js). An emit replaces the credits of the indexes it ran and
// keeps the rest; the helpers below stamp an index and say what was carried.

/** Where an index's own files are, for a cheap "has it changed" check that loads nothing. */
function indexFileState(indexName) {
  try {
    const st = fs.statSync(indexName);
    const file = st.isDirectory() ? fs.statSync(path.join(indexName, 'literal_index.json')) : st;
    return { size: file.size, mtimeMs: Math.round(file.mtimeMs) };
  } catch { return null; }
}

function userStamp(indexName, index) {
  return { recordedAt: new Date().toISOString(), files: index.files ? index.files.size : 0, indexFile: indexFileState(indexName) };
}

const day = (iso) => (iso ? String(iso).slice(0, 10) : 'date not recorded');
const few = (names, n = 6) => names.slice(0, n).join(', ') + (names.length > n ? `, and ${names.length - n} more` : '');

/**
 * What a reader of carried who-uses data should know: which indexes' credits
 * were not taken in this run and from when, which of those indexes have changed
 * on disk since (rebuilt or copied: the check is the size and date of the
 * index's own file, nothing is loaded), and which could not be found to check.
 * Nothing is dropped on any of these grounds.
 */
export function carriedNotes(catalog, ran, { file, exe = 'ce' } = {}) {
  const carried = carriedUsers(catalog, ran);
  const lines = [];
  if (!carried.length) return { carried, lines };
  const dates = carried.map((u) => u.recordedAt).filter(Boolean).sort();
  const when = !dates.length ? 'date not recorded'
    : dates.length === carried.length && day(dates[0]) === day(dates[dates.length - 1]) ? `recorded ${day(dates[0])}`
    : `oldest recorded ${day(dates[0])}${dates.length < carried.length ? ', some with no date' : ''}`;
  lines.push(`carried who-uses data from ${carried.length} index${carried.length === 1 ? '' : 'es'} not in this run (${when}): ${few(carried.map((u) => u.index))}`);
  const missing = [];
  for (const u of carried) {
    const now = indexFileState(u.index);
    if (!now) { missing.push(u.index); continue; }
    if (u.indexFile && (now.size !== u.indexFile.size || now.mtimeMs !== u.indexFile.mtimeMs)) {
      lines.push(`note: ${u.index} has changed on disk since its who-uses data was recorded (${day(u.recordedAt)}): rebuilt or copied. ` +
        `To refresh it:  ${exe} --index-path ${u.index} --exports --emit-catalog ${file}`);
    }
  }
  if (missing.length) {
    lines.push(`note: ${missing.length} carried index${missing.length === 1 ? '' : 'es'} could not be found from here and ` +
      `${missing.length === 1 ? 'was' : 'were'} not checked: ${few(missing)}`);
  }
  return { carried, lines };
}

/** The lines an emit prints about names: credits dropped with a removed export, and what carried indexes cannot yet show. */
function nameNotes(report, catalog, ran) {
  const lines = [];
  for (const r of report) {
    if (r.droppedNames.length) {
      lines.push(`note: ${r.library} no longer exports ${few(r.droppedNames)}; who-uses data for ${r.droppedNames.length === 1 ? 'that name' : 'those names'} was dropped`);
    }
  }
  // Every index recorded earlier and not in this run, whether or not it has
  // credits yet: one emitted before its library arrived has none, and is
  // exactly the index this note is for.
  const fresh = report.filter((r) => r.added || r.newNames.length).map((r) => r.library);
  const others = Object.keys(catalog.users || {}).filter((n) => !ran.has(n)).sort();
  if (fresh.length && others.length) {
    const one = others.length === 1;
    lines.push(`note: ${few(fresh)} ${fresh.length === 1 ? 'has' : 'have'} exports new since ${others.length} other index${one ? ' was' : 'es were'} recorded ` +
      `(${few(others)}); ${one ? 'its' : 'their'} use of those is not counted until ${one ? 'it is' : 'they are'} emitted again`);
  }
  return lines;
}

/** What --all-headers did for one index, said as the catalog is written. */
function wholeTreeNote(built, name) {
  const c = Object.values(built).filter((e) => e.wholeTree);
  if (!c.length) return `[emit-catalog] --all-headers: ${name} has no C/C++ header, so it changed nothing for this index.`;
  let all = 0, onSay = 0;
  for (const e of c) for (const h of Object.values(e.headers || {})) { all++; if (h.tier !== 'declared') onSay++; }
  return `[emit-catalog] --all-headers: ${name} catalogued whole, ${all} header(s) in ${c.length} director${c.length === 1 ? 'y' : 'ies'}; ` +
    `${onSay} of them carry no export marker and are listed as published because you said the whole tree is.`;
}

/** Single-index emit: --index-path .foo --exports --emit-catalog file. */
/** --as-platform: record on every library of this emit that it was catalogued as a platform, which is what --bom's "platform" class reads. */
function markPlatform(built, args, name) {
  if (!args.as_platform) return;
  const entries = Object.values(built || {}).filter((e) => e && typeof e === 'object');
  for (const e of entries) e.platform = true;
  process.stderr.write(`[emit-catalog] --as-platform: ${entries.length} librar${entries.length === 1 ? 'y' : 'ies'} of ${name} recorded as a platform's own, on your say-so; --bom --catalog classes what they provide as "platform".
`);
}

/**
 * What one index's emit did to the catalog, as two lines: [its exports written, its imports recorded].
 * A library is counted as used when any name of it carries a credit to this index.
 */
export function emitDidLines(catalog, name, nBuilt) {
  const credited = (o) => !!o && typeof o === 'object' && (Object.prototype.hasOwnProperty.call(o, name) || Object.values(o).some(credited));
  const libs = Object.values(catalog.libraries || {});
  const used = libs.filter((l) => credited(l.usedBy)).length;
  return [
    `exports: ${nBuilt} librar${nBuilt === 1 ? 'y' : 'ies'} of ${name} written (what it offers)`,
    `imports: ${name} recorded as a user of ${used} of the ${libs.length} libraries in the file (what "used by" shows)` +
      (used ? '' : '; it imports no name of any of them'),
  ];
}

export function doEmitCatalog(index, args) {
  const usesFile = usesFileOf(args.emit_catalog);
  // A catalog started from nothing starts its uses file from nothing too: the two are a pair.
  if (args.catalog_replace || !fs.existsSync(args.emit_catalog)) fs.rmSync(usesFile, { force: true });
  const catalog = loadCatalog(args.emit_catalog, args.catalog_replace);
  catalog.usesRun ||= newUsesRun();
  delete catalog.usesCredited;      // a multi-index emit's statement that its credits are complete; no longer so
  const name = index.indexPath;
  const report = [];
  const built = buildCatalogEntry(index, { indexName: name, allHeaders: !!args.all_headers });
  markPlatform(built, args, name);
  if (args.all_headers) process.stderr.write(wholeTreeNote(built, name) + '\n');
  mergeCatalog(catalog, built, report);
  // This index's own imports, credited to whatever libraries the file holds
  // (a single-index emit used to credit nothing).
  forgetUser(catalog, name);
  annotateUsedBy(catalog, name, extractImports(index).rows, { index });
  const stamp = userStamp(name, index);
  recordUser(catalog, name, stamp);
  // The indexes emitted before this one, credited to the libraries it has just brought.
  const added = Object.keys(built || {}).filter((k) => catalog.libraries[k] === built[k]);
  const earlier = creditEarlierIndexes(catalog, usesFile, name, added);
  fs.writeFileSync(args.emit_catalog, JSON.stringify(catalog, null, 1));
  appendUses(usesFile, { index: name, run: catalog.usesRun, indexFile: stamp.indexFile, options: emitOptions(args), stamp }, usesOf(index));
  catalogSummary(catalog);
  const ran = new Set([name]);
  const { lines } = carriedNotes(catalog, ran, { file: args.emit_catalog });
  const oldNote = oldReaderNote(catalog, { file: args.emit_catalog });
  // The note that earlier indexes' use of new names is not counted is for those that could not be gone over.
  for (const l of [...lines, ...nameNotes(report, catalog, new Set([name, ...earlier.checked])), ...(oldNote ? [oldNote] : [])]) process.stderr.write(`[emit-catalog] ${l}\n`);
  // The two things an emit does, said as two lines (2026-12-31): the second was known only from a "carried
  // who-uses data" note about other indexes. The side asked for is said first.
  const did = emitDidLines(catalog, name, Object.keys(built || {}).length);
  for (const l of (args.imports === true && !args._explicit.has('exports') ? [did[1], did[0]] : did)) process.stderr.write(`[emit-catalog] ${l}\n`);
  if (earlier.credited.length) process.stderr.write(`[emit-catalog] earlier: ${earlier.credited.length} index${earlier.credited.length === 1 ? '' : 'es'} emitted before ${earlier.credited.length === 1 ? 'is' : 'are'} now recorded as using ${name}'s libraries: ${few(earlier.credited)}\n`);  process.stderr.write(`[emit-catalog] wrote ${args.emit_catalog}\n`);
  emitTips('--multi-index <listfile> --exports --emit-catalog <file>, then --exports --used-by <file>, shows who imports each name.');
}

/** What the file just written is for. stderr, like the rest of what an emit says. */
function emitTips(whoUses) {
  printTips(['--imports <file> on another index judges that index\'s imports against this catalog.', whoUses],
    (line) => process.stderr.write(`${line}\n`));
}

/** Multi-index emit, called from index.js's --multi-index divert: reduce all
 *  indexes into ONE catalog file. Returns failure count. */
/** Write a catalog whole or not at all (a temporary file, then a rename), so a stopped run leaves the last
 *  complete file and never half of one. Returns the bytes written. */
export function writeCatalogFile(file, catalog) {
  const text = JSON.stringify(catalog, null, 1);
  const tmp = `${file}.writing`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
  return Buffer.byteLength(text);
}
const sizeText = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/**
 * CE_EMIT_TRACE=1: before each index of a multi-index emit, one stderr line of what the run is holding — the
 * heap in use (after a collection when node has --expose-gc), and the size as JSON of the two things that
 * outlive an index: the catalog, and the imports held for the who-uses pass. For finding what fills the heap.
 */
function emitTrace(i, catalog, usesFile) {
  if (!process.env.CE_EMIT_TRACE) return;
  if (global.gc) global.gc();
  const mb = (n) => (n / 1048576).toFixed(1);
  let cat = -1; try { cat = JSON.stringify(catalog).length; } catch { /* too large to measure this way */ }
  let uses = 0; try { uses = fs.statSync(usesFile).size; } catch { /* none yet */ }
  process.stderr.write(`[emit-trace] before=${i + 1} heapMB=${mb(process.memoryUsage().heapUsed)} catalogJsonMB=${mb(cat)} usesFileMB=${mb(uses)} gc=${global.gc ? 'yes' : 'no'}\n`);
}

/**
 * The uses file of a catalog written by a multi-index emit: `<catalog>.uses.jsonl`, beside it.
 *
 * What it is for. Crediting who uses what needs every provider known, so it runs after the last index. Until
 * 2026-12-31 each index's imports were held in memory for that (measured on 171 indexes: about 1.1 GB by index
 * 164, and the run died there). Now they are appended here as each index is read, two lines an index:
 *
 *   {"index": <path>, "indexFile": {size, mtimeMs}, "options": {...}, "stamp": {...}}      small, read on every start
 *   {"usesGz": "<gzip, base64, of {rows, javaFileLibrary, jsFileLibrary, cUses, namedUses}>"}   large, read once, at the end
 *
 * and the last pass reads them back one index at a time. The same file is what lets a stopped run go on: an
 * index with a record here, unchanged on disk and read with the same options, is not read again. A record is
 * written after the catalog that holds the index's libraries, so a record means the catalog has them. Where an
 * index is recorded more than once (it changed and was read again), the last record counts. The catalog carries
 * a name (`usesRun`) that each record repeats, and a record under another name is not this catalog's.
 */
export const usesFileOf = (catalogFile) => `${catalogFile}.uses.jsonl`;

/** A file's lines, one at a time, never the whole file: a uses file can be longer than the longest string node allows. */
export function* linesOf(file) {
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch { return; }
  try {
    const buf = Buffer.allocUnsafe(1 << 20); let parts = []; let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      let from = 0;
      for (;;) {
        const at = buf.indexOf(10, from);
        if (at === -1 || at >= n) break;
        parts.push(Buffer.from(buf.subarray(from, at)));
        yield Buffer.concat(parts).toString('utf8');
        parts = []; from = at + 1;
      }
      if (from < n) parts.push(Buffer.from(buf.subarray(from, n)));
    }
    if (parts.length) yield Buffer.concat(parts).toString('utf8');
  } finally { fs.closeSync(fd); }
}

// The uses line is gzip, base64: the rows are many and small and repeat their file paths (measured on seven
// indexes: 76.9 MB as plain JSON). Nothing is left out of them.
const isUsesLine = (line) => line.startsWith('{"usesGz":"') && line.endsWith('"}');
const packUses = (uses) => `{"usesGz":"${zlib.gzipSync(Buffer.from(JSON.stringify(uses))).toString('base64')}"}`;
const unpackUses = (line) => JSON.parse(zlib.gunzipSync(Buffer.from(line.slice(11, -2), 'base64')).toString('utf8'));
const headerOf = (line) => { if (!line.startsWith('{"index":')) return null; try { const h = JSON.parse(line); return h && typeof h.index === 'string' ? h : null; } catch { return null; } };

/** The indexes a uses file records: Map(index -> { indexFile, options, stamp, seq }), the last complete record of each. */
export function recordedUses(usesFile, run = null) {
  const out = new Map(); let pending = null; let seq = 0;
  for (const line of linesOf(usesFile)) {
    if (pending && isUsesLine(line)) { if (run === null || pending.run === run) out.set(pending.index, { ...pending, seq }); seq++; pending = null; continue; }
    pending = headerOf(line);      // a header with no uses line after it (a run stopped between the two) is dropped
  }
  return out;
}

/** Append one index's record. `fresh` is false once this run has written to the file, when it is known to end in a newline. */
function appendUses(usesFile, header, uses) {
  let lead = '';
  try { const st = fs.statSync(usesFile); if (st.size) { const fd = fs.openSync(usesFile, 'r'); const b = Buffer.alloc(1); fs.readSync(fd, b, 0, 1, st.size - 1); fs.closeSync(fd); if (b[0] !== 10) lead = '\n'; } } catch { /* no file yet */ }
  fs.appendFileSync(usesFile, `${lead}${JSON.stringify(header)}\n${packUses(uses)}\n`);
}

const sameIndexFile = (a, b) => !!a && !!b && a.size === b.size && a.mtimeMs === b.mtimeMs;
const sameOptions = (a, b) => JSON.stringify(a || {}) === JSON.stringify(b || {});

/**
 * Read one index for a multi-index emit: its libraries into `catalog`, and what the who-uses pass needs from it
 * as the return value. A function of its own so that the index is let go when it returns; inline in the loop it
 * stayed in memory until the next index had been read (measured 2026-12-31: a 2.4 GB index still held while the
 * next one loaded, which with the held imports passed node's 4 GB). Returns null for an index that does not load.
 */
function readOneForEmit(p, args, catalog, report) {
  const idx = new CodeSearchIndex({ indexPath: p });
  if (idx.files.size === 0) return null;
  const built = buildCatalogEntry(idx, { indexName: p, allHeaders: !!args.all_headers });
  markPlatform(built, args, p);
  if (args.all_headers) process.stderr.write(wholeTreeNote(built, p) + '\n');
  mergeCatalog(catalog, built, report);
  return { stamp: userStamp(p, idx), uses: usesOf(idx) };
}

/** What crediting an index's imports needs from it, so that the index itself need not be kept or read again. */
function usesOf(idx) {
  return {
      rows: withJsMembers(idx, extractImports(idx).rows).rows,
      // Which of its own Java libraries, and of its own packages, each file belongs to: kept so the index need not be.
      javaFileLibrary: [...extractJavaExports(idx).fileLibrary],
      jsFileLibrary: [...extractJsExports(idx).fileLibrary],
      cUses: cUses(idx),
      namedUses: namedUses(idx),
  };
}

/**
 * What an emit read an index with. `reading` is raised when what is read from an index changes, so that records
 * made before are not taken for current. 2 = a Python library under an archive or wrapper is named as imported
 * (2026-12-31).
 */
const emitOptions = (args) => ({ allHeaders: !!args.all_headers, asPlatform: !!args.as_platform, reading: 2 });
const newUsesRun = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const creditFrom = (catalog, indexName, u) => annotateUsedBy(catalog, indexName, u.rows, { javaFileLibrary: new Map(u.javaFileLibrary), jsFileLibrary: new Map(u.jsFileLibrary), cUses: u.cUses, namedUses: u.namedUses, jsMembersDone: true });

/**
 * A single-index emit goes back to the indexes emitted before it (2026-12-31). An index's imports are credited
 * to the libraries the file holds when it is emitted; a library that arrives later had none of its earlier users,
 * and "used by" on it read "none" until each user was emitted again (`.Manning_books`, then `.pytorch`: no user
 * of torch). Each emit now keeps the index's imports in the uses file, as a multi-index emit does, and the
 * libraries just written (`added`: their keys) are credited from every earlier record.
 *
 * Only those libraries are gone over, not the catalog: crediting 169 indexes to 16,972 libraries takes about
 * 14 minutes, and the earlier indexes' credits to every other library are as they were. Returns
 * { credited: indexes that have a credit there, checked: the file's indexes that have a record and were gone over }.
 * An index with no record (emitted before 2026-12-31) is not gone over, and nameNotes says to emit it again.
 */
function creditEarlierIndexes(catalog, usesFile, name, added, run = catalog.usesRun) {
  const view = { ...catalog, libraries: Object.fromEntries(added.map((k) => [k, catalog.libraries[k]])), users: {} };
  const users = catalog.users || {};
  // run: the catalog's own name for its uses file; null (several catalog files read as one) takes any record.
  const last = recordedUses(usesFile, run);
  const credited = []; let header = null; let seq = 0;
  const has = (ix) => Object.values(view.libraries).some((l) => Object.values(l.usedBy || {}).some(function own(m) { return typeof m === 'object' && m !== null && (Object.keys(m).some((k) => userIndexOf(k) === ix) || Object.values(m).some(own)); }));
  for (const line of added.length && last.size ? linesOf(usesFile) : []) {
    if (header && isUsesLine(line)) {
      const h = header; header = null;
      // Not the index itself, under whatever spelling of its path an earlier emit recorded it (.x, an absolute path).
      const mine = seq++ === (last.get(h.index) || {}).seq && path.resolve(h.index) !== path.resolve(name) && users[h.index];
      if (!mine) continue;
      let u; try { u = unpackUses(line); } catch { continue; }
      forgetUser(view, h.index);
      creditFrom(view, h.index, u);
      if (has(h.index)) credited.push(h.index);
      continue;
    }
    header = headerOf(line);
  }
  const checked = Object.keys(users).filter((ix) => ix !== name && last.has(ix));
  return { credited, checked };
}

export function doEmitCatalogMulti(indexPaths, args) {
  const usesFile = usesFileOf(args.emit_catalog);
  // A catalog started from nothing starts its uses file from nothing too: the two are a pair.
  if (args.catalog_replace || !fs.existsSync(args.emit_catalog)) fs.rmSync(usesFile, { force: true });
  const catalog = loadCatalog(args.emit_catalog, args.catalog_replace);
  let failures = 0;
  const report = [];
  const options = emitOptions(args);
  // The catalog and its uses file name each other: a record counts only for the catalog it was written beside.
  // A catalog made again some other way (a single-index emit with --catalog-replace, a merge, a copy of another
  // file) has no such name, or another, and every index is then read.
  catalog.usesRun ||= newUsesRun();
  const creditedBefore = catalog.usesCredited || null;
  const recorded = recordedUses(usesFile, catalog.usesRun);
  const ran = new Set();     // the indexes of this run whose imports are on record: read now, or read before and unchanged
  let skipped = 0;
  // Pass 1: each index's libraries into the catalog, its imports into the uses file.
  for (let i = 0; i < indexPaths.length; i++) {
    const p = indexPaths[i];
    const had = recorded.get(p);
    if (had && sameIndexFile(had.indexFile, indexFileState(p)) && sameOptions(had.options, options)) {
      skipped++; ran.add(p);
      process.stderr.write(`[multi-index] (${i + 1}/${indexPaths.length}) ${p}: read ${day(had.stamp && had.stamp.recordedAt)} and unchanged since; not read again\n`);
      continue;
    }
    process.stderr.write(`[multi-index] (${i + 1}/${indexPaths.length}) ${p}\n`);
    emitTrace(i, catalog, usesFile);
    try {
      const one = readOneForEmit(p, args, catalog, report);
      if (!one) { failures++; process.stderr.write(`[multi-index] '${p}' has no loadable index — skipped\n`); continue; }
      // The file grows as the run goes (2026-12-31): the libraries so far are written after each index, so a
      // long run shows its progress and a stopped one leaves a catalog that reads. Who uses what waits for the
      // end, when every provider is known; until then the file keeps whatever credits it came in with.
      delete catalog.usesCredited;      // from here the catalog holds libraries its credits have not seen
      const bytes = writeCatalogFile(args.emit_catalog, catalog);
      appendUses(usesFile, { index: p, run: catalog.usesRun, indexFile: one.stamp.indexFile, options, stamp: one.stamp }, one.uses);
      ran.add(p);
      process.stderr.write(`[multi-index]   ${Object.keys(catalog.libraries || {}).length} libraries so far, written to ${args.emit_catalog} (${sizeText(bytes)})${ran.size - skipped === 1 && indexPaths.length > 1 ? '; who uses what is added at the end, once every index has been read' : ''}\n`);
    } catch (err) {
      failures++;
      process.stderr.write(`[multi-index] '${p}' failed: ${err.message}\n`);
    }
  }
  if (skipped) process.stderr.write(`[multi-index] ${skipped} of ${indexPaths.length} index${indexPaths.length === 1 ? '' : 'es'} had been read before (${usesFile}) and ${skipped === 1 ? 'was' : 'were'} not read again; --catalog-replace starts from nothing.\n`);
  // Pass 2: who-uses provenance — credit each index's named imports of a
  // catalogued library to that library's exports (#162b). Done after the
  // catalog is complete so every provider is known. The credits of the
  // indexes in THIS run are replaced; every other index's are left as they are.
  // Read back from the uses file one index at a time, so memory does not grow with the number of indexes.
  catalog.libraries ||= {};
  const last = recordedUses(usesFile, catalog.usesRun);
  // Nothing to credit again: no index was read in this run, and the catalog says its credits were made from
  // exactly the records the uses file now holds (measured 2026-12-31: on 169 indexes and 16,972 libraries the
  // crediting pass alone takes about 14 minutes). A run that reads an index, a single-index emit and
  // --catalog-forget each take that statement out of the catalog, so it is there only when it is true.
  const recordsNow = `${last.size}:${Math.max(-1, ...[...last.values()].map((h) => h.seq))}`;
  const unchanged = ran.size === skipped && ran.size > 0 && creditedBefore === recordsNow;
  if (unchanged) process.stderr.write(`[multi-index] nothing has changed since who uses what was last added from these ${ran.size} index${ran.size === 1 ? '' : 'es'}; ${args.emit_catalog} is left as it is.\n`);
  let unread = 0;
  let header = null; let seq = 0; const credited = new Set();
  if (!unchanged) { delete catalog.usesCredited; for (const indexName of ran) forgetUser(catalog, indexName); }
  for (const line of unchanged ? [] : linesOf(usesFile)) {
    if (header && isUsesLine(line)) {
      const h = header; header = null;
      const mine = seq++ === (last.get(h.index) || {}).seq && ran.has(h.index) && h.run === catalog.usesRun;
      if (!mine) continue;
      let u;
      try { u = unpackUses(line); } catch (e) { failures++; unread++; process.stderr.write(`[multi-index] the record of '${h.index}' in ${usesFile} does not read (${e.message}); its uses are not credited. Delete that file and run again.\n`); continue; }
      creditFrom(catalog, h.index, u);
      recordUser(catalog, h.index, h.stamp);
      credited.add(h.index);
      continue;
    }
    header = headerOf(line);
  }

  if (!unchanged) {
    if (!unread) catalog.usesCredited = recordsNow;
    writeCatalogFile(args.emit_catalog, catalog);
  }
  catalogSummary(catalog);
  const withUsers =Object.values(catalog.libraries).filter(l => l.usedBy && Object.keys(l.usedBy).length).length;
  if (!unchanged) process.stderr.write(`[multi-index] who-uses provenance on ${withUsers} librar${withUsers === 1 ? 'y' : 'ies'}; catalog written to ${args.emit_catalog}\n`);
  let usesBytes = 0; try { usesBytes = fs.statSync(usesFile).size; } catch { /* none */ }
  if (!unchanged) process.stderr.write(`[multi-index] the imports of ${credited.size} index${credited.size === 1 ? '' : 'es'} are kept in ${usesFile} (${sizeText(usesBytes)}), so that this command run again reads only indexes that are new or have changed. Nothing else reads that file; deleted, the next run reads every index.\n`);
  const { lines } = carriedNotes(catalog, ran, { file: args.emit_catalog });
  const oldNote = oldReaderNote(catalog, { file: args.emit_catalog });
  for (const l of [...lines, ...nameNotes(report, catalog, ran), ...(oldNote ? [oldNote] : [])]) process.stderr.write(`[multi-index] ${l}\n`);
  emitTips('--exports --used-by <file> on an index shows who imports each of its names.');
  return failures;
}

/**
 * --emit-catalog <file> --catalog-forget <index>: take one index's who-uses
 * credits out of the file (a codebase retired from the corpus). Its library
 * entries, if it provides any, are left: forgetting is about who uses what.
 * Loads no index. Returns the exit code.
 */
export function doCatalogForget(args) {
  const file = args.emit_catalog; const name = String(args.catalog_forget);
  if (!fs.existsSync(file)) { process.stderr.write(`[emit-catalog] ${file} does not exist; nothing to forget.\n`); return 1; }
  const catalog = loadCatalog(file, false);
  delete catalog.usesCredited;      // as in doEmitCatalog: the credits are about to change
  const known = !!(catalog.users && catalog.users[name]);
  const removed = forgetUser(catalog, name);
  if (!removed && !known) {
    const have = carriedUsers(catalog, new Set()).map((u) => u.index).sort();   // the indexes that credit something
    process.stderr.write(`[emit-catalog] ${name} has no who-uses data in ${file}${have.length ? `. Indexes that do: ${few(have, 12)}` : ''}. Nothing was changed.\n`);
    return 0;
  }
  fs.writeFileSync(file, JSON.stringify(catalog, null, 1));
  process.stderr.write(`[emit-catalog] forgot ${name}: ${removed} who-uses credit${removed === 1 ? '' : 's'} removed from ${file}\n`);
  return 0;
}

const TIER_GLYPH = { declared: 'A', promoted: 'B', heuristic: 'C' };
export const LEGEND = 'tiers: A declared (__all__ / @*_export)   B promoted (__init__ re-export)   C heuristic floor';

/** Segment-aware package match: scope segments must appear as a contiguous
 *  run of the package's segments. 'decomposition' matches 'decomposition'
 *  and 'sklearn.decomposition', never 'cross_decomposition'. */
function pkgMatches(scope, pkgLabel) {
  const segs = (s) => String(s).toLowerCase().split(/[./\\]/).filter(Boolean);
  const a = segs(pkgLabel), b = segs(scope);
  if (b.length === 0 || b.length > a.length) return false;
  for (let i = 0; i + b.length <= a.length; i++) {
    if (b.every((seg, j) => a[i + j] === seg)) return true;
  }
  return false;
}

function site(s) {
  return s ? `${s.file}:${s.line}` : NO_DEFINITION;
}

/** Merge declared+promoted duplicates of the same (package, name) into one
 *  row showing both tiers; keeps the best defSite. */
function mergeRows(records) {
  const byKey = new Map();
  for (const r of records) {
    const key = `${r.package}\u0000${r.name}`;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, { ...r, tiers: new Set([r.tier]), idioms: new Set([r.idiom]) });
    } else {
      prev.tiers.add(r.tier);
      prev.idioms.add(r.idiom);
      if (!prev.defSite && r.defSite) prev.defSite = r.defSite;
      if (!prev.dottedPath && r.dottedPath) prev.dottedPath = r.dottedPath;
    }
  }
  return [...byKey.values()];
}

function tierCol(tiers) {
  return ['declared', 'promoted', 'heuristic']
    .map(t => (tiers.has(t) ? TIER_GLYPH[t] : ' ')).join('').trimEnd().padEnd(3);
}

/** What the exports catalog reads, for the message an index of other languages gets. */
export const EXPORTS_LANGUAGES = [
  ['Python', '__all__, export decorators, __init__ re-exports'],
  ['Java/Kotlin', 'public types, by the API markers the code carries (@UnstableApi, @RestrictTo, javadoc @hide, @Stable ...)'],
  ['JS/TS', 'packages (a package.json with a name): the exports map, ESM export and CommonJS exports of each entry file'],
  ['C/C++', 'headers, by directory: export markers and macros on declarations, include/ directories, build-file header lists, .def EXPORTS'],
  ['Go', 'modules (go.mod), by package: names that start with a capital letter; packages under internal/ marked'],
  ['Rust', 'crates (Cargo.toml), by module: pub items in public modules, and what pub use re-exports; #[doc(hidden)] marked'],
  ['C#', 'projects (.csproj), by namespace: public top-level types; internal types kept apart and not listed'],
  ['Swift', 'targets (Package.swift), by module: public and open top-level names; @_spi names marked'],
  ['Scala', 'Maven modules (pom.xml), by package: top-level types not written private or protected; private[pkg] marked'],
  ['Objective-C', 'frameworks (podspec, Xcode project, module map), by header: classes, protocols, categories, enums, typedefs, extern names; private headers marked'],
  ['Windows binaries', 'DLLs and EXEs, from the export table a build writes into each .op: names, ordinals and forwarders'],
];

/** Languages whose imports are read and whose exports are not (yet), with the test for a file of each. */
const IMPORTS_ONLY = [['C#', isCSharpFile, 'cs'], ['Go', isGoFile, 'go'], ['Rust', isRustFile, 'rust']].filter(([, , id]) => !NAMED.some((d) => d.id === id));

/**
 * The line for binaries indexed before their tables were written into the .op (2026-12-29), or that are not
 * Windows PE; null when every .op has tables. Said wherever exports are listed, not only when nothing else is:
 * an index of source plus old .op files would otherwise list its source and say nothing of its binaries.
 */
export function binariesWithoutTablesLine(index) {
  const bins = extractBinaryExports(index);
  const n = bins.withoutTables; if (!n) return null;
  return `This index holds ${n} .op file${n === 1 ? '' : 's'} (binaries as text) with no import or export tables in ${n === 1 ? 'it' : 'them'}` +
    `${bins.files ? `, beside ${bins.files} that ${bins.files === 1 ? 'has' : 'have'} them` : ''}: ` +
    'the tables are written when an index is built, since 2026-12-29, and for Windows PE files only. Rebuild the index from the binaries to list their exports and join their imports.';
}

/** The lines an index with no readable language gets: what is read, and what this index holds instead. */
export function noExportsLanguageLines(index) {
  const held = {};
  for (const fp of index.fileLines.keys()) {
    const lang = isJsFile(fp) ? 'JS/TS' : isCFile(fp) ? 'C/C++' : (IMPORTS_ONLY.find(([, is]) => is(fp)) || [null])[0];
    if (lang) held[lang] = (held[lang] || 0) + 1;
  }
  const js = held['JS/TS'] || 0; delete held['JS/TS'];
  const c = held['C/C++'] || 0; delete held['C/C++'];
  const why = [js ? 'no package.json with a name' : '', c ? 'no C/C++ header with a sign of being public' : ''].filter(Boolean);
  const lines = [why.length
    ? `Nothing to list: no Python, Java or Kotlin files, and ${why.join(', and ')}. The exports catalog reads:`
    : `No Python, Java, Kotlin, JavaScript, TypeScript, C, C++${NAMED.map((d) => `, ${d.title}`).join('').replace(/, ([^,]*)$/, ' or $1')} files in this index. The exports catalog reads:`];
  for (const [lang, what] of EXPORTS_LANGUAGES) lines.push(`  ${lang.padEnd(16)} ${what}`);
  // Binaries indexed before their tables were written into the .op (2026-12-29), or binaries that are not Windows PE.
  const old = binariesWithoutTablesLine(index);
  if (old) lines.push(old);
  if (js) {
    lines.push(`This index holds ${js} JS/TS file${js === 1 ? '' : 's'} and no package.json with a "name", which is what makes JavaScript a library that can be imported by name.`);
    lines.push('Its imports can still be joined to an index that has one: --imports-from <index>, or --imports <catalog>.');
  }
  if (c) {
    lines.push(`This index holds ${c} C/C++ file${c === 1 ? '' : 's'}, and none of its headers carries an export marker, sits under an include/ directory, is named in a build file's header list, or is included from outside its own directory.`);
    lines.push('Its includes can still be joined to an index that has such headers: --imports-from <index>, or --imports <catalog>.');
  }
  const list = Object.entries(held).sort((a, b) => b[1] - a[1]).map(([l, n]) => `${l} ${n} file${n === 1 ? '' : 's'}`).join(', ');
  if (list) lines.push(`This index ${js || c ? 'also ' : ''}holds: ${list}. Exports are not read in those languages; their imports are (--census-imports, --bom).`);
  else if (!js && !c && IMPORTS_ONLY.length) lines.push(`Exports are not read in ${IMPORTS_ONLY.map(([l]) => l).join(', ').replace(/, ([^,]*)$/, ' or $1')}; their imports are (--census-imports, --bom).`);
  return lines;
}

/** Whether this index has a name `--exports` would list: what --bom asks before it points there. */
export function hasExportsToList(index) {
  return extractExports(index).records.length > 0
    || extractJavaExports(index).records.length > 0
    || jsScoped(extractJsExports(index), {}, null).pkgs.some((p) => p.subs.some((s) => s.names.length))
    || [...extractCExports(index).libraries.values()].some((L) => L.headers.length || L.defExports.length)
    || namedModels(index).some((m) => namedScoped(m.d, m.x, {}, null).some((l) => l.units.some((u) => u.names.length)));
}

/** How many rows a scope and filter leave, so a language with none stays out of a scoped listing. */
function scopedCount(rows, args, scope, fields) {
  const match = makeFilterMatcher(args.filter);
  return rows.filter((r) => match(...fields(r)) && (!scope || pkgMatches(scope, r.package) || r.library === scope)).length;
}

export function doExports(index, args) {
  if (args.all_headers) console.log('Note: --all-headers applies when a catalog is written (--exports --emit-catalog <file> --all-headers); this listing is unchanged by it.\n');
  const scope = (typeof args.exports === 'string' && args.exports !== '.') ? args.exports : null;
  const py = extractExports(index);
  const java = extractJavaExports(index);
  const js = extractJsExports(index);
  const hasJs = js.packages.length > 0;
  const c = extractCExports(index);
  const hasC = [...c.libraries.values()].some((L) => L.headers.length || L.defExports.length);
  const named = namedModels(index);
  if (py.pyFiles === 0 && java.javaFiles === 0 && !hasJs && !hasC && !named.length) {
    for (const l of noExportsLanguageLines(index)) console.log(l);
    return;
  }
  // An index of several: each language gets its listing. A scope or filter that
  // matches in some languages only prints those, not a "no match" for the others.
  const narrowed = Boolean(scope || args.filter);
  const pyN = py.pyFiles ? scopedCount(py.records, args, scope, (r) => [r.name, r.dottedPath || '', r.package]) : 0;
  const javaN = java.javaFiles ? scopedCount(java.records, args, scope, (r) => [r.name, r.dottedPath || '', r.package, r.library || '']) : 0;
  const jsN = hasJs ? jsScoped(js, args, scope).pkgs.length : 0;
  const cN = hasC ? cScoped(c, args, scope).length : 0;
  const namedN = named.map((m) => namedScoped(m.d, m.x, args, scope).length);
  const any = pyN + javaN + jsN + cN + namedN.reduce((a, b) => a + b, 0) > 0;
  const showC = hasC && !(narrowed && cN === 0 && any);
  const showPy = py.pyFiles > 0 && !(narrowed && pyN === 0 && any);
  const showJava = java.javaFiles > 0 && !(narrowed && javaN === 0 && any);
  const showJs = hasJs && !(narrowed && jsN === 0 && any);
  let printed = 0;
  const gap = () => { if (printed++) console.log(''); };
  const run = {};   // what was printed as a summary, for the one closing Tip
  if (showPy) { gap(); doPythonExports(index, args, py, scope, run); }
  if (showJava) { gap(); doJavaExports(index, args, java, scope, run); }
  if (showJs) { gap(); doJsExports(index, args, js, scope, run); }
  if (showC) { gap(); doCExports(index, args, c, scope, run); }
  const namedDeps = { loadUsedByCatalog, ownUseOption, carriedNotes, oldReaderNote, formatUsers: formatJavaUsers, run };
  named.forEach((m, i) => { if (!(narrowed && namedN[i] === 0 && any)) { gap(); doNamedExports(index, args, m, scope, namedDeps); } });
  finishSummary(run);
  if (!narrowed) { const old = binariesWithoutTablesLine(index); if (old) { gap(); console.log(old); } }
  // Not an export, so not in this report: the routes this code serves. Said once, at the end of the whole listing.
  if (!narrowed) { const also = routesLine(servedRoutes(index)); if (also) console.log(`\n  ${also}`); }
}

// ---------------------------------------------------------------------------
// JavaScript/TypeScript (exports-catalog-javascript). A library is a
// package.json with a name; its names are listed per subpath of its exports map.
// ---------------------------------------------------------------------------

const JS_GLYPH = { declared: 'A', promoted: 'B', heuristic: 'C' };
export const JS_LEGEND = 'tiers: A declared (the entry file exports it)   B promoted (reaches the entry through a re-export from another file)';

/** The packages a scope and filter leave, each with the name rows that match. */
function jsScoped(js, args, scope) {
  const match = makeFilterMatcher(args.filter);
  const pkgs = [];
  for (const P of js.packages) {
    if (scope && P.name !== scope && !scope.startsWith(P.name + '/')) continue;
    const subs = [];
    for (const S of P.subpaths.values()) {
      const label = S.sub === '.' ? P.name : `${P.name}/${S.sub.slice(2)}`;
      if (scope && scope !== P.name && scope !== label) continue;
      const names = [...S.names].filter(([n]) => !args.filter || match(n, label, P.name)).sort((a, b) => a[0].localeCompare(b[0]));
      if (args.filter && !names.length && !match(label, P.name)) continue;
      subs.push({ S, label, names });
    }
    if (subs.length) pkgs.push({ P, subs });
  }
  return { pkgs };
}

/** A who-uses lookup for JS: (package, key) -> [{index, count}], most first. */
export function makeJsUsedByFor(catalog) {
  return (pkg, key) => {
    const e = catalog.libraries[JS_KEY + pkg];
    const m = e && e.usedBy && e.usedBy[key];
    if (!m) return null;
    return Object.entries(m).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([idx, n]) => ({ index: idx, count: n }));
  };
}

/** What can be said of one subpath in a line: its tiers, or why it has no names. */
function jsSubpathSummary(S) {
  if (S.closed) return 'closed (mapped to null: not importable)';
  if (S.pattern) return `pattern -> ${S.declared.join(', ')}`;
  if (S.data) return `a data file, not code (${S.declared.join(', ')})`;
  if (!S.files.length) return `entry not in this index (${S.declared.join(', ') || 'none declared'})`;
  const n = (t) => [...S.names.values()].filter((d) => d.tier === t).length;
  const real = [...S.names.keys()].filter((k) => k !== 'default').length;
  const parts = [];
  if (n('declared')) parts.push(`A:${n('declared')}`);
  if (n('promoted')) parts.push(`B:${n('promoted')}`);
  const notes = [];
  if (!real && S.names.has('default')) notes.push(S.opaque ? 'one value: its properties are not read' : 'default only');
  else if (S.opaque) notes.push('and the properties of its one exported value, not read');
  if (!S.names.size) notes.push('no export statement recognised');
  if (S.minified) notes.push('minified');
  if (S.left) notes.push(`${S.left} re-export target${S.left === 1 ? '' : 's'} not in this index`);
  if (S.external.length) notes.push(`re-exports ${S.external.slice(0, 3).join(', ')}${S.external.length > 3 ? ', ...' : ''}`);
  return [parts.join('  '), notes.length ? `(${notes.join('; ')})` : ''].filter(Boolean).join('  ');
}

function doJsExports(index, args, js, scope, run) {
  let lookup = null; let usedByNotes = []; let when = () => '';
  if (args.used_by) {
    let cat;
    try { cat = loadUsedByCatalog(args.used_by, ownUseOption(index, args)); }
    catch (e) { console.log(`Error: ${e.message}`); return; }
    lookup = makeJsUsedByFor(cat);
    usedByNotes = carriedNotes(cat, new Set(), { file: args.used_by }).lines.filter((l) => l.startsWith('note:'));
    const oldNote = oldReaderNote(cat, { file: args.used_by });
    if (oldNote) usedByNotes.push(oldNote);
    when = (ix) => { const u = cat.users && cat.users[ix]; return args.verbose && u && u.recordedAt ? `, recorded ${String(u.recordedAt).slice(0, 10)}` : ''; };
  }
  const users = (pkg, key) => { const u = lookup && lookup(pkg, key); return u && u.length ? formatJavaUsers(u, { max: args.verbose ? Infinity : 6, when }) : null; };

  const { pkgs } = jsScoped(js, args, scope);
  const cap = effectiveMaxResults(args, CAP);
  const filterNote = args.filter ? ` — filter: '${args.filter}'` : '';
  const scopeNote = scope ? ` — package: '${scope}'` : '';
  const nNames = pkgs.reduce((a, p) => a + p.subs.reduce((b, s) => b + s.names.length, 0), 0);
  const noEntry = pkgs.filter(({ P }) => { const d = P.subpaths.get('.'); return d && !d.files.length && !d.closed; }).length;
  console.log(`Exports catalog — ${pkgs.length} package${pkgs.length === 1 ? '' : 's'}, ${nNames} exported name(s)` +
    `${noEntry ? `, ${noEntry} with no entry file in this index` : ''} (JavaScript/TypeScript)${scopeNote}${filterNote}\n`);
  if (!pkgs.length) {
    if (scope) {
      const names = js.packages.map((p) => p.name);
      console.log(`  No package named '${scope}'.`);
      console.log(`  Packages in this index: ${names.slice(0, 12).join(', ')}${names.length > 12 ? `, ... (${names.length} total)` : ''}`);
    } else console.log(`  No package or exported name matches --filter '${args.filter}'.`);
    return;
  }
  console.log(JS_LEGEND);
  console.log('A library is a package.json with a name; names are listed per subpath of its exports map (or for its main file).\n');

  const listNames = Boolean(scope || args.verbose || args.filter || lookup);
  const width = Math.min(40, Math.max(...pkgs.map(({ P }) => `${P.name}@${P.version || '?'}`.length)));
  let printed = 0; let truncated = false; let usedCount = 0; let unusedCount = 0; let wholeCount = 0;
  for (const { P, subs } of pkgs) {
    if (printed >= cap) { truncated = true; break; }
    const id = `${P.name}@${P.version || '?'}`;
    if (!listNames) {
      const dot = P.subpaths.get('.');
      const more = P.subpaths.size - (dot ? 1 : 0);
      const tail = [P.hasMap && more ? `+${more} subpath${more === 1 ? '' : 's'}` : '', P.private ? 'private' : '', P.otherCopies ? `${P.otherCopies} other cop${P.otherCopies === 1 ? 'y' : 'ies'} in this index` : ''].filter(Boolean).join('; ');
      console.log(`  ${id.padEnd(width)}  ${dot ? jsSubpathSummary(dot) : 'no "." in its exports map'}${tail ? `   [${tail}]` : ''}`);
      printed++;
      continue;
    }
    console.log(`package ${id}  (${P.root.replace(/\/$/, '') || 'the index root'})  ${P.hasMap ? `exports map: ${P.subpaths.size} subpath${P.subpaths.size === 1 ? '' : 's'}` : 'no exports map: every file is importable by path'}` +
      `${P.private ? '; private' : ''}${P.otherCopies ? `; ${P.otherCopies} other cop${P.otherCopies === 1 ? 'y' : 'ies'} in this index not listed` : ''}`);
    for (const { S, label, names } of subs) {
      if (printed >= cap) { truncated = true; break; }
      const entry = S.files.length ? `  ->  ${S.files.join(', ')}` : '';
      console.log(`  ${label}${entry}${S.files.length && names.length ? '' : `   ${jsSubpathSummary(S)}`}`);
      if (S.files.length && names.length) { const sum = jsSubpathSummary(S); if (/\(/.test(sum)) console.log(`      ${sum.replace(/^[AB:\d\s]*/, '')}`); }
      const whole = users(P.name, jsUsedKey(S.sub, null));
      if (whole) { wholeCount++; console.log(`      ← imported whole (namespace, require or no entry to read) by ${whole}`); }
      printed++;
      for (const [name, d] of names) {
        if (printed >= cap) { truncated = true; break; }
        console.log(`    ${JS_GLYPH[d.tier].padEnd(3)} ${name.padEnd(32)} ->  ${d.file}:${d.line}`);
        if (lookup) {
          const u = users(P.name, jsUsedKey(S.sub, name));
          if (u) { usedCount++; console.log(`          ← used by ${u}`); } else { unusedCount++; console.log('          ← used by (none in corpus)'); }
          // A name that is a whole module (export * as z): what is used under it, by member.
          if (d.members && d.members.size) {
            const under = [...d.members.keys()].map((m) => [m, users(P.name, jsUsedKey(S.sub, `${name}.${m}`))]).filter(([, w]) => w);
            if (under.length) console.log(`          ← ${d.members.size} names under it; used: ${under.slice(0, 12).map(([m, w]) => `${name}.${m} by ${w}`).join('; ')}${under.length > 12 ? `; +${under.length - 12} more` : ''}`);
          }
        } else if (d.members && d.members.size && args.verbose) {
          console.log(`          a whole module: ${d.members.size} names under it`);
        }
        if (args.verbose) console.log(`          ${d.idiom}`);
        printed++;
      }
    }
    console.log('');
  }
  if (truncated) {
    const total = listNames ? pkgs.reduce((a, p) => a + p.subs.length + p.subs.reduce((b, s) => b + s.names.length, 0), 0) : pkgs.length;
    const note = capNotice(total, printed, listNames ? 'rows' : 'packages');
    if (note) console.log('  ' + note + '  (or narrow with --exports <package> / --filter)');
  }
  if (lookup) {
    console.log(`\n  De facto API: ${usedCount} name(s) imported by name elsewhere in the corpus; ${unusedCount} by nothing in it; ${wholeCount} subpath(s) also imported whole. ` +
      `An import that binds the whole module (import * as x, const x = require()) is credited to the names the file then uses through it (x.name), one per file; ` +
      `where the bound name is passed, called or re-exported whole, or is declared again in the file, it is counted for the subpath, not for a name. ` +
      `"<index> :: <package>" is another package of the same index.`);
    for (const l of usedByNotes) console.log(`  ${l[0].toUpperCase()}${l.slice(1)}`);
  }
  console.log('  Read from export statements. The properties of a single exported value (module.exports = fn; chalk.red) and types (.d.ts) are not read.');
  if (!listNames) {
    saySummary(run, 'package');
    console.log(`  Tip: --exports <package> (or <package>/<subpath>) lists the names with their definition sites.`);
  }
}

function doPythonExports(index, args, { records, packages }, scope, run) {

  // --used-by <catalog> (#162b): annotate each export with the OTHER corpus
  // codebases that import it (the de facto API). Per-library `usedBy` keyed by
  // bare name; we match the current index's library by its derived root alias.
  let usedByFor = null;
  let usedByNotes = [];
  if (args.used_by) {
    let cat;
    try { cat = loadUsedByCatalog(args.used_by, ownUseOption(index, args)); }
    catch (e) { console.log(`Error: ${e.message}`); return; }
    const lookup = makeUsedByFor(cat, index);
    // Credits are as of each index's own last emit; say which of them may be out of date.
    usedByNotes = carriedNotes(cat, new Set(), { file: args.used_by }).lines.filter((l) => l.startsWith('note:'));
    const oldNote = oldReaderNote(cat, { file: args.used_by });
    if (oldNote) usedByNotes.push(oldNote);
    usedByFor = (pkgLabel, name) => {
      const users = lookup(pkgLabel, name);
      // -v: the day each index's credits were recorded, since they are no longer all from one run.
      const when = (ix) => (args.verbose && cat.users && cat.users[ix] && cat.users[ix].recordedAt ? `, recorded ${String(cat.users[ix].recordedAt).slice(0, 10)}` : '');
      return users && users.map(u => `${u.index}(${u.count}${when(u.index)})`);
    };
  }

  const match = makeFilterMatcher(args.filter);
  let rows = mergeRows(records).filter(r =>
    match(r.name, r.dottedPath || '', r.package));
  if (scope) rows = rows.filter(r => pkgMatches(scope, r.package));

  const cap = effectiveMaxResults(args, CAP);
  const filterNote = args.filter ? ` — filter: '${args.filter}'` : '';
  const scopeNote = scope ? ` — package: '${scope}'` : '';

  // Group by package.
  const byPkg = new Map();
  for (const r of rows) {
    if (!byPkg.has(r.package)) byPkg.set(r.package, []);
    byPkg.get(r.package).push(r);
  }
  const pkgLabels = [...byPkg.keys()].sort();
  const pkgByLabel = new Map();
  for (const p of packages.values()) pkgByLabel.set(p.dotted || '(root)', p);
  const notesFor = (label) => pkgByLabel.get(label)?.notes || [];
  const isImplicit = (label) => Boolean(pkgByLabel.get(label)?.implicit);
  const IMPLICIT_NOTE = 'no __init__.py in the index (empty file skipped at ' +
    'build, or a PEP 420 namespace package) — declared/promoted tiers ' +
    'unavailable; heuristic floor only.';

  console.log(`Exports catalog — ${pkgLabels.length} package(s), ${rows.length} exported name(s) (Python)${scopeNote}${filterNote}\n`);

  if (rows.length === 0) {
    if (scope) {
      const all = [...new Set(mergeRows(records).map(r => r.package))].sort();
      console.log(`  No package matches '${scope}'.`);
      if (all.length) {
        console.log(`  Packages with exports: ${all.slice(0, 12).join(', ')}${all.length > 12 ? `, ... (${all.length} total)` : ''}`);
      }
    } else if (args.filter) {
      console.log(`  No exported names match --filter '${args.filter}'.`);
    } else {
      console.log('  No export declarations found (no __all__, __init__ re-exports,');
      console.log('  or @*_export decorators). Tier-C fallback found nothing public.');
    }
    return;
  }

  console.log(LEGEND);
  const anyImplicit = pkgLabels.some(isImplicit);
  if (anyImplicit && !(scope || args.verbose || args.filter)) {
    console.log('[no-init] = ' + IMPLICIT_NOTE);
  }
  console.log('');

  // Unscoped + non-verbose: per-package summary, names on demand.
  // --used-by always lists names (the annotation is per-name).
  const listNames = Boolean(scope || args.verbose || args.filter || usedByFor);
  let usedCount = 0, unusedCount = 0;   // declared-but-unused tally for --used-by
  let printed = 0;
  let truncated = false;

  for (const label of pkgLabels) {
    if (printed >= cap) { truncated = true; break; }
    const pkgRows = byPkg.get(label).sort((x, y) => x.name.localeCompare(y.name));
    const decl = pkgRows.filter(r => r.tiers.has('declared'));
    const promo = pkgRows.filter(r => r.tiers.has('promoted'));
    const heur = pkgRows.filter(r => r.tiers.has('heuristic'));
    const declOnly = decl.filter(r => !r.tiers.has('promoted'));
    const promoOnly = promo.filter(r => !r.tiers.has('declared'));

    if (!listNames) {
      const parts = [];
      if (decl.length) parts.push(`A:${decl.length}`);
      if (promo.length) parts.push(`B:${promo.length}`);
      if (heur.length) parts.push(`C:${heur.length}`);
      if (decl.length && promo.length) parts.push(`delta ${declOnly.length}/${promoOnly.length}`);
      if (isImplicit(label)) parts.push('[no-init]');
      console.log(`  ${label.padEnd(40)} ${parts.join('  ')}`);
      for (const n of notesFor(label)) console.log(`      note: ${n}`);
      printed++;
      continue;
    }

    console.log(`package ${label}`);
    if (isImplicit(label)) console.log(`  note: ${IMPLICIT_NOTE}`);
    for (const n of notesFor(label)) console.log(`  note: ${n}`);
    for (const r of pkgRows) {
      if (printed >= cap) { truncated = true; break; }
      const dotted = r.dottedPath && r.dottedPath !== r.name ? `  (${r.dottedPath})` : '';
      console.log(`  ${tierCol(r.tiers)} ${r.name.padEnd(32)} ->  ${site(r.defSite)}${dotted}`);
      if (usedByFor) {
        const users = usedByFor(label, r.name);
        if (users && users.length) { usedCount++; console.log(`        ← used by ${users.join(', ')}`); }
        else { unusedCount++; console.log('        ← used by (none in corpus)'); }
      }
      if (args.verbose) {
        console.log(`        ${[...r.idioms].join(', ')} @ ${site(r.declSite)}`);
      }
      printed++;
    }
    if (decl.length && promo.length && (declOnly.length || promoOnly.length)) {
      console.log(`  delta: ${declOnly.length} declared-only` +
                  `${declOnly.length ? ` (${declOnly.slice(0, 8).map(r => r.name).join(', ')}${declOnly.length > 8 ? ', ...' : ''})` : ''}` +
                  `, ${promoOnly.length} promoted-only` +
                  `${promoOnly.length ? ` (${promoOnly.slice(0, 8).map(r => r.name).join(', ')}${promoOnly.length > 8 ? ', ...' : ''})` : ''}`);
    }
    console.log('');
  }

  if (truncated) {
    const unit = listNames ? 'name rows' : 'packages';
    const total = listNames ? rows.length : pkgLabels.length;
    const note = capNotice(total, printed, unit);
    if (note) console.log('  ' + note + '  (or narrow with --exports <package> / --filter)');
  }
  if (usedByFor) {
    console.log(`\n  De facto API: ${usedCount} export(s) imported elsewhere in the corpus, ` +
      `${unusedCount} declared-but-unused (no corpus importer). 'used by' counts NAMED imports ` +
      `(qualified attribute access is a #162b refinement).`);
    for (const l of usedByNotes) console.log(`  ${l[0].toUpperCase()}${l.slice(1)}`);
  }
  if (!listNames) {
    saySummary(run, 'package');
    console.log(`  Tip: --exports <package> lists that package's names resolved to definitions; -v adds idiom + declaration sites.`);
  }
}

// ---------------------------------------------------------------------------
// Java/Kotlin (exports-catalog-beyond-python). Same listing, two differences:
// the rows are grouped by library (a Gradle module, or a package root) and
// then by package, and a public type its authors marked as not the stable API
// is listed as restricted (R) with the marker, beside the exports.
// ---------------------------------------------------------------------------

const JAVA_GLYPH = { declared: 'A', heuristic: 'C', restricted: 'R' };
export const JAVA_LEGEND = 'tiers: A declared (public, by the code\'s own API markers)   C heuristic (public; no marker says more)   R restricted (public, marked as not the stable API)';

/** A who-uses lookup for Java names: (library, qualified name) -> [{index, count}], most first. */
export function makeJavaUsedByFor(catalog) {
  return (library, fq) => {
    const e = catalog.libraries[JAVA_KEY + library];
    const m = e && e.usedBy && e.usedBy[fq];
    if (!m) return null;
    return Object.entries(m).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([idx, n]) => ({ index: idx, count: n }));
  };
}

/**
 * A who-uses list for one Java name as text. Credits from other libraries of one
 * index are said once under that index: `.lib :: a.b.ui(6), a.b.session(2); .app(3)`.
 * `max` bounds the libraries named per index; `when(index)` may add a date.
 */
export function formatJavaUsers(users, { max = Infinity, when = () => '' } = {}) {
  const groups = new Map();
  for (const u of users) {
    const at = String(u.index).indexOf(' :: ');
    const ix = at < 0 ? u.index : u.index.slice(0, at);
    const g = groups.get(ix) || { own: [], plain: null };
    if (at < 0) g.plain = u.count; else g.own.push({ lib: u.index.slice(at + 4), count: u.count });
    groups.set(ix, g);
  }
  const parts = [];
  for (const [ix, g] of groups) {
    if (g.plain !== null) parts.push(`${ix}(${g.plain}${when(ix)})`);
    if (g.own.length) {
      const shown = g.own.slice(0, max);
      parts.push(`${ix} :: ${shown.map((x) => `${x.lib}(${x.count})`).join(', ')}` +
        `${g.own.length > shown.length ? `, +${g.own.length - shown.length} more of its libraries` : ''}${when(ix)}`);
    }
  }
  return parts.join('; ');
}

function doJavaExports(index, args, java, scope, run) {
  let usedByFor = null; let usedByNotes = [];
  if (args.used_by) {
    let cat;
    try { cat = loadUsedByCatalog(args.used_by, ownUseOption(index, args)); }
    catch (e) { console.log(`Error: ${e.message}`); return; }
    const lookup = makeJavaUsedByFor(cat);
    usedByNotes = carriedNotes(cat, new Set(), { file: args.used_by }).lines.filter((l) => l.startsWith('note:'));
    const oldNote = oldReaderNote(cat, { file: args.used_by });
    if (oldNote) usedByNotes.push(oldNote);
    const when = (ix) => { const u = cat.users && cat.users[ix]; return args.verbose && u && u.recordedAt ? `, recorded ${String(u.recordedAt).slice(0, 10)}` : ''; };
    usedByFor = (library, fq) => { const users = lookup(library, fq); return users && users.length ? formatJavaUsers(users, { max: args.verbose ? Infinity : 6, when }) : null; };
  }

  const match = makeFilterMatcher(args.filter);
  const all = java.records;
  let rows = all.filter((r) => match(r.name, r.dottedPath || '', r.package, r.library || ''));
  if (scope) rows = rows.filter((r) => pkgMatches(scope, r.package) || r.library === scope);

  const cap = effectiveMaxResults(args, CAP);
  const filterNote = args.filter ? ` — filter: '${args.filter}'` : '';
  const scopeNote = scope ? ` — package: '${scope}'` : '';
  const byLib = new Map();
  for (const r of rows) {
    const lib = r.library || '(no library)';
    if (!byLib.has(lib)) byLib.set(lib, new Map());
    const pk = byLib.get(lib);
    if (!pk.has(r.package)) pk.set(r.package, []);
    pk.get(r.package).push(r);
  }
  const nPkgs = new Set(rows.map((r) => `${r.library} ${r.package}`)).size;
  const exported = rows.filter((r) => r.tier !== 'restricted').length;
  const restricted = rows.length - exported;
  console.log(`Exports catalog — ${byLib.size} librar${byLib.size === 1 ? 'y' : 'ies'}, ${nPkgs} package(s), ` +
    `${exported} exported name(s), ${restricted} restricted (Java/Kotlin)${scopeNote}${filterNote}\n`);

  if (rows.length === 0) {
    if (scope) {
      const pkgs = [...new Set(all.map((r) => r.package))].sort();
      console.log(`  No package or library matches '${scope}'.`);
      if (pkgs.length) console.log(`  Packages with public types: ${pkgs.slice(0, 12).join(', ')}${pkgs.length > 12 ? `, ... (${pkgs.length} total)` : ''}`);
    } else if (args.filter) {
      console.log(`  No public names match --filter '${args.filter}'.`);
    } else {
      console.log('  No public top-level types found outside test code.');
    }
    return;
  }

  console.log(JAVA_LEGEND);
  console.log(conventionNote(java.convention));
  console.log('');

  const listNames = Boolean(scope || args.verbose || args.filter || usedByFor);
  let usedCount = 0, unusedCount = 0, usedRestricted = 0;
  let printed = 0; let truncated = false;
  const libNames = [...byLib.keys()].sort();
  for (const lib of libNames) {
    if (printed >= cap) { truncated = true; break; }
    const info = java.libraries.get(lib);
    const where = info && info.module ? `  (${info.moduleShort || info.module})` : info && info.module === '' ? '  (the index root)' : '';
    console.log(`library ${lib}${where}`);
    const pk = byLib.get(lib);
    for (const label of [...pk.keys()].sort()) {
      if (printed >= cap) { truncated = true; break; }
      const pkgRows = pk.get(label).sort((x, y) => x.name.localeCompare(y.name));
      if (!listNames) {
        const n = (t) => pkgRows.filter((r) => r.tier === t).length;
        const parts = [];
        if (n('declared')) parts.push(`A:${n('declared')}`);
        if (n('heuristic')) parts.push(`C:${n('heuristic')}`);
        if (n('restricted')) parts.push(`R:${n('restricted')}`);
        console.log(`  ${label.padEnd(46)} ${parts.join('  ')}`);
        printed++;
        continue;
      }
      console.log(`  package ${label}`);
      for (const r of pkgRows) {
        if (printed >= cap) { truncated = true; break; }
        const tail = r.tier === 'restricted' ? `  [${r.marker}]` : '';
        const what = r.kind === 'function' ? '  (Kotlin top-level)' : '';
        console.log(`    ${JAVA_GLYPH[r.tier].padEnd(3)} ${r.name.padEnd(32)} ->  ${site(r.defSite)}${tail}${what}`);
        if (usedByFor) {
          const users = usedByFor(lib, r.dottedPath);
          if (users) { usedCount++; if (r.tier === 'restricted') usedRestricted++; console.log(`          ← used by ${users}`); }
          else { unusedCount++; console.log('          ← used by (none in corpus)'); }
        }
        if (args.verbose) console.log(`          ${r.kind}; ${r.idiom}`);
        printed++;
      }
    }
    console.log('');
  }

  if (truncated) {
    const unit = listNames ? 'name rows' : 'packages';
    const note = capNotice(listNames ? rows.length : nPkgs, printed, unit);
    if (note) console.log('  ' + note + '  (or narrow with --exports <package> / --filter)');
  }
  if (usedByFor) {
    console.log(`\n  De facto API: ${usedCount} name(s) imported elsewhere in the corpus` +
      `${usedRestricted ? `, ${usedRestricted} of them restricted` : ''}; ${unusedCount} imported by nothing in it. ` +
      `'used by' counts import statements; a nested type or a statically imported member counts for its type. ` +
      `"<index> :: <library>" is another library of the same index.`);
    for (const l of usedByNotes) console.log(`  ${l[0].toUpperCase()}${l.slice(1)}`);
  }
  console.log('  A type\'s tier is read from the annotations and javadoc directly above it; a nested type\'s own marker, and a member\'s, are not read.');
  if (!listNames) {
    saySummary(run, 'package', 'library');
    console.log(`  Tip: --exports <package> (or a library name) lists the names with their definition sites; -v adds what each tier was read from.`);
  }
}

// ---------------------------------------------------------------------------
// C/C++ (exports-catalog-c-cpp). A library is a directory of headers; a header
// is the export, with the evidence that it is one; names are listed only where
// the declaration carries an export marker.
const C_GLYPH = { declared: 'A', promoted: 'B', heuristic: 'C' };
export const C_LEGEND = 'tiers: A declared (a name in the header carries an export marker)   B published (an include/ directory, or a build file\'s header list)   C heuristic (included from outside its own directory)';
export const C_EXPORTS_NOTE = 'C has no declared library and no export keyword: a library here is a directory of headers, labelled [name] where a build file names it, and each tier is evidence, not a declaration.';

/** Which C libraries and headers a scope and filter leave. */
function cScoped(c, args, scope) {
  const match = makeFilterMatcher(args.filter);
  const out = [];
  for (const L of [...c.libraries.values()].sort((a, b) => a.dir.localeCompare(b.dir))) {
    if (!L.headers.length && !L.defExports.length) continue;
    const name = L.name;
    const under = scope ? scope.replace(/\/$/, '') : null;
    const libScope = !scope || name === under || L.dir === under || L.label === scope || name.startsWith(under + '/') || L.dir.startsWith(under + '/');
    // A scope that is a header's name (`--exports zlib.h`) lists that header where it is.
    const headScope = scope && !libScope ? scope.toLowerCase() : null;
    if (scope && !libScope && !L.headers.some((p) => c.headers.get(p).base.toLowerCase() === headScope)) continue;
    const libHit = !args.filter || match(name, L.label || '');
    const heads = L.headers.map((p) => c.headers.get(p))
      .filter((h) => !headScope || h.base.toLowerCase() === headScope)
      .filter((h) => libHit || match(h.base, h.path) || h.names.some((n) => match(n.name)));
    const defs = headScope ? [] : L.defExports.filter((e) => libHit || match(e.name));
    if (!heads.length && !defs.length) continue;
    // Under a filter that matched a name and not its header, only the matching names are shown and counted.
    const shown = new Map();
    for (const h of heads) shown.set(h.path, args.filter && !libHit && !match(h.base, h.path) ? h.names.filter((n) => match(n.name)) : h.names);
    out.push({ L, name, heads, defs, shown });
  }
  return out;
}

/** A who-uses lookup for headers: (directory, header) -> [{index, count}], most first. */
export function makeCUsedByFor(catalog, indexName) {
  const libs = catalog.libraries || {};
  return (dir, base) => {
    let e = libs[`${C_KEY}${indexName}/${dir}`];
    if (!e) {
      // The catalog may name this index differently (./.x for .x): take the one C library of that directory that has the header.
      const same = Object.values(libs).filter((x) => isCEntry(x) && x.name === dir && x.headers && x.headers[base]);
      if (same.length === 1) e = same[0];
    }
    const m = e && e.usedBy && e.usedBy[base];
    if (!m) return null;
    return Object.entries(m).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([idx, n]) => ({ index: idx, count: n }));
  };
}

function doCExports(index, args, c, scope, run) {
  let lookup = null; let usedByNotes = []; let when = () => '';
  if (args.used_by) {
    let cat;
    try { cat = loadUsedByCatalog(args.used_by, ownUseOption(index, args)); }
    catch (e) { console.log(`Error: ${e.message}`); return; }
    lookup = makeCUsedByFor(cat, index.indexPath);
    usedByNotes = carriedNotes(cat, new Set(), { file: args.used_by }).lines.filter((l) => l.startsWith('note:'));
    const oldNote = oldReaderNote(cat, { file: args.used_by });
    if (oldNote) usedByNotes.push(oldNote);
    when = (ix) => { const u = cat.users && cat.users[ix]; return args.verbose && u && u.recordedAt ? `, recorded ${String(u.recordedAt).slice(0, 10)}` : ''; };
  }
  const users = (dir, base) => { const u = lookup && lookup(dir, base); return u && u.length ? formatJavaUsers(u, { max: args.verbose ? Infinity : 6, when }) : null; };

  const libs = cScoped(c, args, scope);
  const cap = effectiveMaxResults(args, CAP);
  const filterNote = args.filter ? ` — filter: '${args.filter}'` : '';
  const scopeNote = scope ? ` — library: '${scope}'` : '';
  const nHeads = libs.reduce((a, l) => a + l.heads.length, 0);
  const nNames = libs.reduce((a, l) => a + l.heads.reduce((b, h) => b + l.shown.get(h.path).length, 0) + l.defs.length, 0);
  console.log(`Exports catalog — ${libs.length} librar${libs.length === 1 ? 'y' : 'ies'} (director${libs.length === 1 ? 'y' : 'ies'}), ` +
    `${nHeads} exported header(s), ${nNames} marked name(s) (C/C++)${scopeNote}${filterNote}\n`);
  if (!libs.length) {
    if (scope) {
      const names = [...c.libraries.values()].filter((L) => L.headers.length || L.defExports.length).map((L) => L.name).sort();
      console.log(`  No directory, library or exported header is named '${scope}'.`);
      if (names.length) console.log(`  Directories that do: ${names.slice(0, 12).join(', ')}${names.length > 12 ? `, ... (${names.length} total)` : ''}`);
    } else if (args.filter) console.log(`  No library, header or marked name matches --filter '${args.filter}'.`);
    return;
  }
  console.log(C_LEGEND);
  console.log(C_EXPORTS_NOTE);
  console.log(c.root ? `Directories are named below ${c.root}/\n` : '');

  const listNames = Boolean(scope || args.verbose || args.filter || lookup);
  const titled = (l) => `${l.name}${l.L.label ? `  [${l.L.label}]` : ''}`;
  const width = Math.min(48, Math.max(...libs.map((l) => titled(l).length)));
  let printed = 0; let truncated = false; let usedCount = 0; let unusedCount = 0;
  // The bare listing leads with the directories that have the most evidence.
  const order = listNames ? libs : [...libs].sort((a, b) => b.heads.length + b.defs.length - (a.heads.length + a.defs.length) || a.name.localeCompare(b.name));
  for (const l of order) {
    if (printed >= cap) { truncated = true; break; }
    const n = (t) => l.heads.filter((h) => h.tier === t).length;
    const names = l.heads.reduce((a, h) => a + l.shown.get(h.path).length, 0);
    const parts = [];
    if (n('declared')) parts.push(`A:${n('declared')}`);
    if (n('promoted')) parts.push(`B:${n('promoted')}`);
    if (n('heuristic')) parts.push(`C:${n('heuristic')}`);
    const tail = [names ? `${names} marked name${names === 1 ? '' : 's'}` : '', l.defs.length ? `${l.defs.length} in a .def` : '', l.L.internal ? `${l.L.internal} internal header${l.L.internal === 1 ? '' : 's'} not listed` : ''].filter(Boolean).join('; ');
    if (!listNames) {
      console.log(`  ${titled(l).padEnd(width)}  ${parts.join('  ').padEnd(16)}${tail ? ` ${tail}` : ''}`);
      printed++;
      continue;
    }
    console.log(`library ${titled(l)}${l.L.labelFrom ? `  (named in ${l.L.labelFrom})` : ''}${tail ? `   ${tail}` : ''}`);
    for (const h of l.heads) {
      if (printed >= cap) { truncated = true; break; }
      console.log(`  ${C_GLYPH[h.tier].padEnd(3)} ${h.base.padEnd(32)} ->  ${h.path}   (${h.why}${h.published ? `; ${h.published}` : ''})`);
      printed++;
      if (lookup) {
        const u = users(l.name, h.base);
        if (u) { usedCount++; console.log(`          ← used by ${u}`); } else { unusedCount++; console.log('          ← used by (none in corpus)'); }
      }
      for (const nm of l.shown.get(h.path)) {
        if (printed >= cap) { truncated = true; break; }
        console.log(`        ${nm.name.padEnd(30)} ->  ${h.path}:${nm.line}${args.verbose ? `   (${nm.via})` : ''}`);
        printed++;
      }
    }
    if (l.defs.length && printed < cap) {
      console.log(`  A   names in ${l.defs[0].file} (EXPORTS)`);
      for (const e of l.defs) {
        if (printed >= cap) { truncated = true; break; }
        console.log(`        ${e.name.padEnd(30)} ->  ${e.file}:${e.line}${e.private ? '   (PRIVATE: exported, kept out of the import library)' : ''}`);
        printed++;
      }
    }
    console.log('');
  }
  if (truncated) {
    const total = listNames ? libs.reduce((a, l) => a + l.heads.length + l.defs.length + l.heads.reduce((b, h) => b + l.shown.get(h.path).length, 0), 0) : libs.length;
    const note = capNotice(total, printed, listNames ? 'rows' : 'libraries');
    if (note) console.log('  ' + note + '  (or narrow with --exports <directory> / --filter)');
  }
  if (lookup) {
    console.log(`\n  De facto API: ${usedCount} header(s) included from elsewhere in the corpus; ${unusedCount} by nothing in it. ` +
      'Use is counted per header: which of its functions an including file calls is not followed. "<index> :: <directory>" is another directory of the same index.');
    for (const ln of usedByNotes) console.log(`  ${ln[0].toUpperCase()}${ln.slice(1)}`);
  }
  console.log('  Read from headers and build files. Listed names are the ones whose declaration carries an export marker or that a .def exports; a prototype with no marker is not listed, ' +
    'though its header is. Include paths (-I), linker version scripts and the export table of a built binary are not read.');
  if (!listNames) {
    saySummary(run, 'directory');
    console.log('  Tip: --exports <directory> lists the headers with their evidence and marked names.');
  }
}
