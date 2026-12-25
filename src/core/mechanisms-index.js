// mechanisms-index.js — builds, saves, loads and folds <index>/mechanisms.json, the persisted cover of an index's functions by mechanism record; the entries every consumer lists (records with identical member sets as one) and the --mechanisms and --toc renderings
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// mechanisms-index-prebuild-cli-gui (#359 parts C and D, #284): the grouper
// run ONCE in cover mode and written beside the index, so the CLI
// (--mechanisms), the GUI's Mechanisms list and the MCP list_mechanisms tool
// read one file instead of each recomputing a grouping that takes minutes
// on a large index (13 on .WinAPI_Classic, 73 on .Py314_site_pkg for the
// drafting list, 2026-11-03). Nothing here runs a model; --describe (Part E,
// src/commands/mechanisms.js) fills `description` afterwards.
//
// The file:
//   { format: 'ce-mechanisms', version, generated, index, settings,
//     coverage: { functions, inGroups, files, filesRepresented }, timing,
//     described?: { engine, generated, records, failed, engines },
//     records: [ { id, label, kind, members, files, purpose, calls,
//                  priority, description, describedBy?, describedAt?, tags } ] }
// `described.engine` is the engine of the last describe run; `engines` counts the
// described records per engine, from each record's `describedBy` (a record described
// before 2026-12-25 has none and is counted under DESCRIBED_BY_UNRECORDED).
// one record per cover group: `kind` is 'file' | 'class' | 'cmd' | 'token'
// | 'lit' | 'body' | 'residue'; `members` are { file, name, start, end }, read
// by file and line range (never re-resolved from an anchor); `purpose` is the
// harvester's text; `calls` the top outbound callees; `priority` null until
// a ranker writes it; `description` null until --describe; `tags` any of
// 'test', 'noise', 'vendored', 'giant', 'indivisible'. Records are written
// one per line so `grep` finds a label without parsing the file.
//
// Alternatives the item's draft rejected: building inside --build-index
// (adds the grouping time to every big build) and building lazily on first
// request (the GUI would hang on it).

import fs from 'node:fs';
import path from 'node:path';
import { groupMechanisms, GROUPER_DEFAULTS, outboundCalls } from './mechanism-grouper.js';
import { makeFilterMatcher } from './filter-match.js';
import { quotePathIfNeeded } from '../utils.js';

export const MECHANISMS_FORMAT = 'ce-mechanisms';
export const MECHANISMS_VERSION = 1;
export const MECHANISMS_FILE = 'mechanisms.json';

export function mechanismsPath(index) {
  if (index && typeof index._mechanismsPath === 'function') return index._mechanismsPath();
  return path.join((index && index.indexPath) || '.', MECHANISMS_FILE);
}

/** The record kind a grouper label encodes. */
export function kindOf(label) {
  const l = String(label || '');
  if (/\/\s*rest(\s*\/|\s*$)/.test(l)) return 'residue';
  const m = l.match(/^\[(file|class|cmd|lit|body)\]/);
  return m ? m[1] : 'token';
}

/** Indexed-function count of a loaded index: the size the build time scales with. */
export function candidateCount(index) {
  try { index._ensureFunctionIndex?.(); } catch { /* a fake */ }
  let n = 0;
  for (const fns of Object.values((index && index.functionIndex) || {})) n += Object.keys(fns || {}).length;
  return n;
}

// Functions (the index's count, candidates or not) per minute of build,
// from the 2026-11-04 rebuilds after build-mechanisms-reads-by-span:
// .Py314_site_pkg 378,225 functions (229,665 candidates, 51,194 records) in
// 520 s, 13 s of it the grouping; .WinAPI_Classic 74,061 (60,991; 13,078) in
// 208 s, 182 s of it the grouping; .sr_gh 6,368 in 14 s; .CE_103126 2,987
// in 4 s. Before that item the per-record reads resolved names against the
// whole function index and Py314 projected to a day (the rate was 9,000 and
// said 42 minutes). The estimate is for the not-built line, so "about N
// minutes" is a reader's order of magnitude on a large index, not a
// promise; 25,000 puts Py314 at about 15 and WinAPI at about 3.
export const FUNCTIONS_PER_MINUTE = 25000;
export function estimateBuildMinutes(functionCount) {
  return Math.max(1, Math.round((Number(functionCount) || 0) / FUNCTIONS_PER_MINUTE));
}

/** The one line every consumer prints when the file is absent. */
export function notBuiltLine(index, { exe = process.env.CODEEXAM_INVOKED_AS || 'ce', indexPath = null } = {}) {
  const ip = indexPath || (index && index.indexPath) || '<index>';
  const minutes = estimateBuildMinutes(candidateCount(index));
  return `not built: run ${exe} --index-path ${quotePathIfNeeded(String(ip))} --build-mechanisms (about ${minutes} minute${minutes === 1 ? '' : 's'} on an index this size)`;
}

/**
 * What follows the build, said beside notBuiltLine where MECHANISMS are being listed
 * (--mechanisms, --toc, the GUI's Mechanisms list, the list_mechanisms tool) and not
 * where another command only reads the file (concepts, carve, function texts). The
 * build writes no sentences; a reader who ran it and saw labels over fragments of
 * comments took the list for broken (Andrew, 2026-12-23: "inscrutable-looking raw
 * mechanisms ... fails to mention need for --llm").
 */
export function describeStepLine(index, { exe = process.env.CODEEXAM_INVOKED_AS || 'ce', indexPath = null } = {}) {
  const ip = indexPath || (index && index.indexPath) || '<index>';
  return `That groups the functions; a sentence saying what each mechanism does is a second step and needs a model: ${exe} --index-path ${quotePathIfNeeded(String(ip))} --describe --llm claude (or --llm gemini, or --model <file> for a local model; in the GUI, the Describe button). Without it a mechanism shows its label and a fragment of the code's own comments.`;
}

/**
 * A member's name in a record: the index's name without the `@<line>` it gives a second
 * definition of a name in one file. The class stays (`Tensor::__init__@27` is
 * `Tensor::__init__`): written as the bare `__init__`, a method of a class defined twice in
 * a file matched no function, and the embedding commands made no text for it (52 functions
 * on the Grokking Deep Learning notebooks, 2026-12-23).
 */
export const memberName = (m) => String((m && m.name) || '').replace(/@\d+$/, '');

/**
 * Build the records: the grouper in cover mode, one record per group, with
 * the purpose text `purposeFor(label, members, group, calls)` yields (the
 * pseudo-claims harvester, passed in by the command so core does not import
 * a command module; the calls go along so the harvester knows the builder
 * has a `calls:` line to write before its own last resort) and the outbound
 * calls as the purpose when the harvester yields nothing.
 */
export function buildMechanismsIndex(index, { indexName = '', purposeFor = null, groupMax = GROUPER_DEFAULTS.groupMax, onProgress = null } = {}) {
  const t0 = Date.now();
  const result = groupMechanisms(index, { mode: 'cover', indexName, groupMax });
  const groupMs = Date.now() - t0;
  const records = [];
  let n = 0;
  for (const g of result.groups) {
    n++;
    // `test: true` on a member the grouper found under a test attribute or in a test file, and
    // on no other. The record's `test` tag still means every member; this says which ones in a
    // record that mixes tests with the code they test (33 of 108 records on a snapshot of Bram).
    const members = g.members.map((m) => ({ file: m.file, name: memberName(m), start: m.start, end: m.end, ...(m.test ? { test: true } : {}), ...(m.short || m.classDecl ? { short: true } : {}) }));   // `short`: under four lines, or a class with no methods; in the record for the count, and no part of its grouping
    const files = [...new Set(members.map((m) => m.file))];
    const calls = outboundCalls(index, g.members);
    let purpose = '';
    if (purposeFor) { try { purpose = String(purposeFor(g.label, g.members, g, calls) || ''); } catch { purpose = ''; } }
    if (!purpose && calls.length) purpose = `calls: ${calls.join(', ')}`;
    records.push({ id: `m${n}`, label: g.label, kind: kindOf(g.label), members, files, purpose, calls, priority: null, description: null, tags: g.tags || [] });
    if (onProgress && n % 200 === 0) onProgress(n, result.groups.length);
  }
  const inGroups = new Set(result.groups.flatMap((g) => [...g.ids])).size;
  const allFiles = new Set(result.funcs.map((f) => f.file)).size;
  const filesRepresented = new Set(records.flatMap((r) => r.files)).size;
  return {
    format: MECHANISMS_FORMAT,
    version: MECHANISMS_VERSION,
    generated: new Date().toISOString(),
    index: indexName,
    settings: {
      mode: 'cover', groupMax, minComm: 1,
      catalogDepth: result.catalogDepth ?? null, catalogClosureMax: result.catalogClosureMax ?? null,
      vendored: (result.vendored || []).map((v) => v.root), noiseFiles: result.noiseFiles || 0, vendorFiles: result.vendorFiles || 0,
    },
    // `short`: functions under the grouper's minLines, held by their file's record only;
    // `classDecls`: class declarations not counted because their methods are; `bareClasses`:
    // class declarations with no methods, counted in `functions` and held as `short` ones are
    // (mechanisms-cover-short-and-repeated-definitions; absent from files built before it).
    coverage: { functions: result.funcs.length, inGroups, files: allFiles, filesRepresented, short: result.shortFns || 0, classDecls: result.classDecls || 0, bareClasses: result.bareClasses || 0 },
    timing: { groupMs, totalMs: Date.now() - t0 },
    records,
  };
}

/**
 * Carry the model descriptions of a previous file into a rebuilt one: a new
 * record takes the old description when a record of the same label held
 * exactly the same members (`file@name` set), so a sentence paid for once
 * survives a rebuild whose grouping did not change that record. Returns the
 * count carried; the `described` block comes along when anything did.
 */
export function carryDescriptions(prev, next) {
  if (!prev || !Array.isArray(prev.records) || !next || !Array.isArray(next.records)) return 0;
  const key = (r) => `${r.label}\u0000${(r.members || []).map((m) => `${m.file}@${m.name}`).sort().join('\u0001')}`;
  const old = new Map();
  for (const r of prev.records) if (r.description) old.set(key(r), r);
  // A record that differs from the old one only by short members (the cover keeps them
  // since 2026-12-23; a file built before has none) is the same record to its sentence,
  // which was written from the functions of four lines or more. Matched by label and the
  // start lines of those, since such a rebuild also renames a repeated class's methods.
  const core = (r) => `${r.label}\u0000${(r.members || []).filter((m) => !m.short).map((m) => `${m.file}|${m.start}`).sort().join('\u0001')}`;
  const oldCore = new Map();
  for (const r of prev.records) if (r.description) oldCore.set(core(r), r);
  let carried = 0;
  for (const r of next.records) {
    const d = old.get(key(r)) || ((r.members || []).some((m) => !m.short) ? oldCore.get(core(r)) : null);
    if (d) {
      r.description = d.description;
      // which engine wrote it, and when, travel with the sentence
      if (d.describedBy) r.describedBy = d.describedBy;
      if (d.describedAt) r.describedAt = d.describedAt;
      carried++;
    }
  }
  if (carried && prev.described) {
    next.described = { ...prev.described, records: carried, carriedFrom: prev.generated || null };
    if (prev.described.engines) next.described.engines = describedEngines(next.records);
  }
  return carried;
}

/** Write the file, one record per line; returns its path. Drops the loader's cache. */
export function saveMechanismsIndex(index, data) {
  const file = mechanismsPath(index);
  const { records, ...head } = data;
  const text = JSON.stringify(head).slice(0, -1) + ',"records":[\n'
    + (records || []).map((r) => JSON.stringify(r)).join(',\n')
    + '\n]}\n';
  // Written beside the file and renamed over it: a describe run saves as it goes, and a
  // save cut short (Ctrl-C, a crash) must not leave a truncated file where a whole one was.
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text, 'utf8');
  try { fs.renameSync(tmp, file); } catch {
    // The file is held open by another process (Windows): write in place, as before.
    fs.writeFileSync(file, text, 'utf8');
    try { fs.unlinkSync(tmp); } catch { /* nothing to clean */ }
  }
  if (index) index._mechanismsCache = null;
  return file;
}

/** The key `described.engines` counts a described record under when the record does not say which engine wrote it. */
export const DESCRIBED_BY_UNRECORDED = '(not recorded)';

/** Described records per engine, { engine: count }, read from each record's `describedBy`. */
export function describedEngines(records) {
  const out = {};
  for (const r of records || []) if (r.description) { const k = r.describedBy || DESCRIBED_BY_UNRECORDED; out[k] = (out[k] || 0) + 1; }
  return out;
}

const COUNT_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six'];
/** Who wrote the sentences, for the header: one engine by name, or "two engines (A 812, B 487)". */
export function describedByPhrase(d) {
  if (!d) return '';
  const all = Object.entries(d.engines || {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const named = all.filter(([e]) => e !== DESCRIBED_BY_UNRECORDED);
  const unrecorded = (all.find(([e]) => e === DESCRIBED_BY_UNRECORDED) || [null, 0])[1];
  const older = unrecorded ? `${nf(unrecorded)} written before each record named its engine` : '';
  if (named.length >= 2) return `${COUNT_WORDS[named.length] || named.length} engines (${named.map(([e, n]) => `${e} ${nf(n)}`).join(', ')}${older ? `; ${older}` : ''})`;
  if (named.length === 1) return older ? `${named[0][0]} (${nf(named[0][1])}; ${older})` : named[0][0];
  return d.engine;
}

/**
 * Read the file: null when absent; throws when present but not a
 * ce-mechanisms file. Cached on the index object by the file's mtime and
 * size, so the GUI route and the MCP tool do not re-parse it per request.
 */
export function loadMechanismsIndex(index, { cache = true } = {}) {
  const file = mechanismsPath(index);
  let st;
  try { st = fs.statSync(file); } catch { return null; }
  const key = `${st.mtimeMs}:${st.size}`;
  if (cache && index && index._mechanismsCache && index._mechanismsCache.key === key) return index._mechanismsCache.data;
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!data || data.format !== MECHANISMS_FORMAT || !Array.isArray(data.records)) throw new Error(`${file} is not a ${MECHANISMS_FORMAT} file`);
  if (cache && index) index._mechanismsCache = { key, data };
  return data;
}

// mechanisms-toc-one-row-per-mechanism (#296): the cover overlaps by design,
// and a one-class file comes out as both `[class] Foo` and `[file] foo.py`
// with the same functions, a token group and a file piece likewise
// (measured 2026-11-05: CodeExam 7 such pairs among 390 records, Bram 28 of
// 723, sr_gh 127 of 1,299, WinAPI 1,191 of 13,078). Two rows for one function
// set is a duplicate in every listing and two paid sentences in a describe
// pass, so every consumer lists ENTRIES: records with identical member sets
// folded into one. Nothing looser folds: a class inside a larger file record
// is its own mechanism. A listing never writes the file.

/** The `file@name` set of a record, sorted, as one string: the identity the fold works on. */
export function memberKey(r) {
  return ((r && r.members) || []).map((m) => `${m.file}@${m.name}`).sort().join('\u0001');
}

/** Records grouped by identical member set, in the records' order (a group sits where its first record sat). */
export function foldGroups(records) {
  const groups = new Map();
  for (const r of records || []) {
    const k = memberKey(r);
    const g = groups.get(k);
    if (g) g.push(r); else groups.set(k, [r]);
  }
  return [...groups.values()];
}

// The representative names the entry: the described record when exactly one
// is (the sentence a reader paid for), else the record whose kind names a
// thing rather than a place; ties keep the file's order.
const KIND_RANK = { cmd: 0, class: 1, token: 2, lit: 2, body: 2, residue: 3, file: 3 };
export function pickRepresentative(group) {
  const described = group.filter((r) => r.description);
  if (described.length === 1) return described[0];
  const pool = described.length ? described : group;
  let best = pool[0];
  for (const r of pool) if ((KIND_RANK[r.kind] ?? 2) < (KIND_RANK[best.kind] ?? 2)) best = r;
  return best;
}

/**
 * The entries every consumer lists: one per distinct member set, the
 * representative's fields (its id still means what it meant) with `aliases`
 * ({ id, label, kind } of the other records), `tags` the union and
 * `recordCount`.
 */
export function foldRecords(records) {
  return foldGroups(records).map((g) => {
    const rep = pickRepresentative(g);
    const tags = [...new Set(g.flatMap((r) => r.tags || []))];
    return { ...rep, tags, aliases: g.filter((r) => r !== rep).map((r) => ({ id: r.id, label: r.label, kind: r.kind })), recordCount: g.length };
  });
}

/** "(N records, K folded as the same functions under another label)" for a list of entries, or '' when nothing folded. */
export function foldNote(entries) {
  const records = (entries || []).reduce((s, r) => s + (r.recordCount || 1), 0);
  const folded = records - (entries || []).length;
  return folded ? ` (${nf(records)} records, ${nf(folded)} folded as the same functions under another label)` : '';
}

// mechanisms-listing-order-and-test-rows (2026-11-20). The file's order is the
// grouper's, largest group first, and every listing printed it: on ExoPlayer 3
// and ffmpeg all of the first 100 rows were `/ other` pieces or rows tagged
// giant or indivisible, 36 of ExoPlayer's were test code, and neighbouring rows
// had nothing to do with each other. A listing now puts the entries in an order
// of its own and leaves the test rows out unless asked. Neither touches the
// file, the record ids or the entries' positions: the embedding caches key an
// entry by its position in foldRecords' result, so the order is applied by the
// listings, after the fold and the filter, never inside them.

/** The orders a listing takes (`--sort-by`): `size`, the file's own order, largest first, the default; `path`, grouped by source directory. Directory order was the default for a few hours on 2026-11-20: on CodeExam it put public/ and scripts/ ahead of src/, and Andrew, reading it, saw minor rows first and a directory listing where he wanted what the code does. An order by similarity is mechanisms-listing-by-similarity's. */
export const LISTING_ORDERS = ['path', 'size'];
export const DEFAULT_LISTING_ORDER = 'size';
/**
 * A third order, for the listings that can read a saved one (mechanisms-listing-by-similarity,
 * 2026-11-23): `similarity`, rows whose text is alike next to each other, in the leaf order of
 * the tree `--carve clusters` saved in the index. It is not in LISTING_ORDERS because a
 * listing cannot make it: the order is read (src/core/carve.js, readCarveOrder) and passed to
 * orderEntries, and a surface that has not learned to read it (the GUI's list) keeps the two.
 */
export const SIMILARITY_ORDER = 'similarity';
export const TEXT_LISTING_ORDERS = [...LISTING_ORDERS, SIMILARITY_ORDER];

const slashed = (file) => String(file || '').replace(/\\/g, '/');
const dirOfFile = (file) => { const p = slashed(file); const i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i); };
const cmpText = (a, b) => { const x = a.toLowerCase(), y = b.toLowerCase(); return x < y ? -1 : x > y ? 1 : a < b ? -1 : a > b ? 1 : 0; };
/** Paths compared segment by segment, so a directory's own rows come before its subdirectories' and `a-b/` does not fall between `a/` and `a/c/`. */
const cmpPath = (a, b) => {
  const x = a ? a.split('/') : [], y = b ? b.split('/') : [];
  for (let i = 0; i < Math.min(x.length, y.length); i++) { const c = cmpText(x[i], y[i]); if (c) return c; }
  return x.length - y.length;
};

/** The directory holding most of an entry's members (the first by path on a tie); '' for the root. */
export function homeDirectory(r) {
  const n = new Map();
  for (const m of (r && r.members) || []) { const d = dirOfFile(m.file); n.set(d, (n.get(d) || 0) + 1); }
  let best = '', top = -1;
  for (const [d, c] of n) if (c > top || (c === top && cmpPath(d, best) < 0)) { best = d; top = c; }
  return best;
}

/** True when no one directory holds more than half of an entry's members: a name-token group or a command gathered from across the source. */
export function isSpread(r) {
  const n = new Map();
  const members = (r && r.members) || [];
  for (const m of members) { const d = dirOfFile(m.file); n.set(d, (n.get(d) || 0) + 1); }
  return n.size > 1 && Math.max(...n.values()) * 2 <= members.length;
}

// 0: under a directory; 1: spread across directories; 2: noise or vendored.
const groupTier = (r) => { const tags = (r && r.tags) || []; return (tags.includes('noise') || tags.includes('vendored')) ? 2 : isSpread(r) ? 1 : 0; };

/** The group a listing in source order files an entry under, as the words of its heading: a directory (`src/core/`), `(top directory)`, `across directories`, or `vendored or noise`. */
export function listingGroup(r) {
  const tier = groupTier(r);
  if (tier === 2) return 'vendored or noise';
  if (tier === 1) return 'across directories';
  const d = homeDirectory(r);
  return d ? `${d}/` : '(top directory)';
}

/**
 * The headings of a listing in source order: returns a function that, called
 * with each entry in turn, gives the heading line to print before it when its
 * group differs from the last entry's (`src/core/  (41 rows)`, the count over
 * all of `entries`, not only those shown), else null. With `on` false it
 * always gives null (`--sort-by size` has no groups).
 */
export function headingsOver(entries, on = true) {
  const count = new Map();
  if (on) for (const r of entries || []) { const g = listingGroup(r); count.set(g, (count.get(g) || 0) + 1); }
  let last = null;
  return (r) => {
    if (!on) return null;
    const g = listingGroup(r);
    if (g === last) return null;
    last = g;
    const n = count.get(g) || 0;
    return `${g}  (${nf(n)} row${n === 1 ? '' : 's'})`;
  };
}

/**
 * The entries in a listing's order. `size` is the order given (the file's:
 * largest first). `path` is by place in the source:
 *   1. every entry under the directory holding most of its members,
 *      directories in path order; within a directory the entries over two or
 *      more files first, by label (a command, a name-token group, a class in
 *      a header and a source), then the one-file entries by file, a file's
 *      named pieces by the line of their first member and its `/ other`
 *      piece last;
 *   2. entries tagged noise or vendored, in the same order among themselves.
 * A command entry (`[cmd] --flag`) is placed like any other. As first applied
 * the commands were a tier of their own at the top; Andrew, testing it the
 * same day: on a command-heavy codebase the first page was all `[cmd]` rows
 * and read as if that were all the listing does.
 * Between 1 and 2 come the entries no one directory holds more than half of
 * (isSpread), by label. They were filed under the directory that won a tie:
 * CodeExam's listing opened with `callees (findCallees)`, four functions in
 * four directories, under `public` because p sorts before s (Andrew,
 * 2026-11-20: "I'm stumped as to why these are here at the top").
 * Returns a new array; the entries are not changed.
 */
export function orderEntries(entries, order = DEFAULT_LISTING_ORDER, { similarIds = null } = {}) {
  const list = entries || [];
  if (order === 'size') return list;
  if (order === SIMILARITY_ORDER) {
    // `similarIds`: mechanism ids in the saved order. A row is placed by its own id or, being
    // a fold of several records, by the first of its aliases' ids the order holds; rows the
    // order does not hold keep their place among themselves and come last.
    const at = new Map((similarIds || []).map((id, i) => [id, i]));
    const where = (r) => { if (at.has(r.id)) return at.get(r.id); for (const a of r.aliases || []) if (at.has(a.id)) return at.get(a.id); return Infinity; };
    return list.map((r, i) => ({ r, i, w: where(r) })).sort((a, b) => (a.w === b.w ? a.i - b.i : a.w - b.w)).map((k) => k.r);
  }
  const keyed = list.map((r, i) => {
    const files = r.files && r.files.length ? r.files : [...new Set((r.members || []).map((m) => m.file))];
    const starts = (r.members || []).map((m) => m.start).filter(Number.isFinite);
    const tier = groupTier(r);
    return {
      r, i, tier,
      dir: tier === 0 ? homeDirectory(r) : '',
      single: files.length === 1 ? 1 : 0,
      file: files.length === 1 ? slashed(files[0]) : '',
      other: /\/ other$/.test(r.label || '') ? 1 : 0,
      start: starts.length ? Math.min(...starts) : 0,
      label: String(r.label || ''),
    };
  });
  keyed.sort((a, b) => a.tier - b.tier
    || cmpPath(a.dir, b.dir)
    || a.single - b.single
    || cmpPath(a.file, b.file)
    || a.other - b.other
    || (a.single ? a.start - b.start : 0)
    || cmpText(a.label, b.label)
    || a.i - b.i);
  return keyed.map((k) => k.r);
}

// An entry is test code when it has members and every member is, by the one rule (test-paths.js),
// decided when the listing is made. It used to read the `test` tag --build-mechanisms wrote by a
// pattern of its own, which found 2,432 test mechanisms on ExoPlayer 3 where the rule finds 3,333.
// The tag stays in the file and on the row; it no longer decides what a listing leaves out.
export { isTestEntry } from './test-paths.js';
import { isTestEntry } from './test-paths.js';

/** The entries a listing shows by default: those that are not test entries. Returns { kept, left }; with `includeTests`, everything and 0. */
export function withoutTestEntries(entries, includeTests = false) {
  const list = entries || [];
  if (includeTests) return { kept: list, left: 0 };
  const kept = list.filter((r) => !isTestEntry(r));
  return { kept, left: list.length - kept.length };
}

/**
 * The line a listing prints under its header: the order and the option that
 * changes it. `orderOption` is the word of the surface (the CLI's flag by
 * default; the MCP tool passes its argument name). How many test entries were
 * left out is not here: it is the closing line (testsTip, test-paths.js).
 */
export function listingNote({ order = DEFAULT_LISTING_ORDER, orderOption = '--sort-by', similar = null } = {}) {
  const tests = '';
  if (order === SIMILARITY_ORDER) {
    // `similar`: { model, unplaced, stale } from the listing that read the saved order
    const s = similar || {};
    const last = s.unplaced ? ` ${nf(s.unplaced)} row${s.unplaced === 1 ? ' is' : 's are'} not in that order and come${s.unplaced === 1 ? 's' : ''} last.` : '';
    const old = s.stale ? ' The order was saved for an earlier build of the mechanisms; --carve clusters makes it again.' : '';
    return `${tests}By similarity: rows whose text is alike are next to each other, in the order --carve clusters saved${s.model ? ` (model ${s.model})` : ''}; a suggestion, not a finding.${last}${old} ${orderOption} size lists the largest first, ${orderOption} path by source directory.`;
  }
  const by = order === 'size' ? `Largest first; ${orderOption} path groups the rows by source directory.` : `Grouped by source directory, then by file; rows spread over several directories come last. ${orderOption} size lists the largest first.`;
  return `${tests}${by}`;
}

/** The notice for a filter that matched only test entries, which the listing leaves out: says how many and how to see them. */
export function onlyTestsNotice(filter, testsMatched, includeOption = '--include-tests') {
  return `No mechanisms match '${filter}' outside test code; ${nf(testsMatched)} test row${testsMatched === 1 ? ' does' : 's do'}: ${includeOption} lists ${testsMatched === 1 ? 'it' : 'them'}.`;
}

/** CE's shared filter contract (substring, `/regex/`) over a record's id, label, purpose, description, tags, files, member names and, on an entry, its aliases' ids and labels. */
export function filterRecords(records, filter) {
  if (!filter) return records || [];
  const match = makeFilterMatcher(filter);
  return (records || []).filter((r) => match(r.id, r.label, r.purpose || '', r.description || '', ...(r.tags || []), ...(r.files || []), ...(r.members || []).map((m) => m.name), ...(r.aliases || []).flatMap((a) => [a.id, a.label])));
}

/**
 * What a filter matched that a row may not print (mechanisms-filter-names-its-match;
 * Andrew, 2026-11-09: `--mechanisms mask_quoted_spans` listed the 62-function
 * guard_policy row with twelve other names and no word on why). `printed` is
 * what the caller's row shows of the member names and `purposeShown` whether
 * it shows the harvested purpose (a described row prints the sentence
 * instead). When the id, the label, the description, a tag, a folded label, a
 * printed name or a shown purpose explains the match, nothing more is
 * reported; otherwise the matching members not printed, the matching files
 * (counted on every row, never listed) and whether the hidden purpose matched.
 * The same matcher as filterRecords, so a row reported here is one it kept.
 */
export function filterMatches(r, filter, { printed = [], purposeShown = false } = {}) {
  const none = { explained: true, members: [], files: [], purpose: false };
  if (!filter || !r) return none;
  const match = makeFilterMatcher(filter);
  const shown = new Set(printed);
  if (match(r.id, r.label, r.description || '', ...(r.tags || []), ...(r.aliases || []).map((a) => a.label), ...printed, purposeShown ? (r.purpose || '') : '')) return none;
  return {
    explained: false,
    members: (r.members || []).map((m) => m.name).filter((n) => !shown.has(n) && match(n)),
    files: (r.files || []).filter((f) => match(f)),
    purpose: !purposeShown && !!(r.purpose && match(r.purpose)),
  };
}

/**
 * The words a filtered row adds when nothing it prints explains the match:
 * `holds a, b (+2)` for members (the word `--embed-distance --filter` uses),
 * `in <file>` for files, `purpose "…"` (cut at 90) for a described row's
 * hidden purpose; joined by `; `, empty when the match is explained. One
 * phrase for the --mechanisms block, the --toc line, list_mechanisms and the
 * GUI row, which takes it from the route as `match_note`.
 */
export function matchNote(fm, r, { dn = (n) => n } = {}) {
  if (!fm || fm.explained) return '';
  const parts = [];
  if (fm.members.length) parts.push(`holds ${fm.members.slice(0, 3).map(dn).join(', ')}${fm.members.length > 3 ? ` (+${fm.members.length - 3})` : ''}`);
  if (fm.files.length) parts.push(`in ${fm.files.slice(0, 2).join(', ')}${fm.files.length > 2 ? ` (+${fm.files.length - 2})` : ''}`);
  if (fm.purpose && r) parts.push(`purpose "${purposeSnippet(r.purpose)}"`);
  return parts.join('; ');
}

const nf = (x) => Number(x || 0).toLocaleString('en-US');

/** The one-line summary of a loaded file: what it covers and when it was built. */
export function coverageLine(data) {
  const c = (data && data.coverage) || {};
  const pct = c.functions ? Math.round(100 * c.inGroups / c.functions) : 0;
  const when = String(data && data.generated || '').slice(0, 10);
  const d = data && data.described;
  const total = (data && data.records || []).length;
  const who = describedByPhrase(d);
  const desc = d ? (d.records >= total ? `, described by ${who}` : `, ${nf(d.records)} of ${nf(total)} described by ${who}`) : '';
  return `a cover of ${nf(c.inGroups)} of ${nf(c.functions)} functions (${pct}%), ${nf(c.filesRepresented)} of ${nf(c.files)} files${coverAccounting(c)}; built ${when || 'unknown'} by --build-mechanisms${desc}`;
}

/**
 * What the cover line's count is made of, after its files: how many of the functions are short
 * ones that no row is named for, and how many class declarations are not in the count. A file
 * built before mechanisms-cover-short-and-repeated-definitions (no `short` in its coverage) left
 * short functions out and counted only the rest, under a line reading 100%; the line says so.
 */
export function coverAccounting(c) {
  if (!c || c.functions == null) return '';
  if (c.short == null) return '; functions under 4 lines are left out and not counted (built before 2026-12-23; --build-mechanisms again includes them)';
  const parts = [];
  const short = c.short + (c.bareClasses || 0);
  if (short) parts.push(`${nf(short)} of the functions ${short === 1 ? 'is' : 'are'} under 4 lines or ${short === 1 ? 'a class' : 'classes'} with no methods, held by ${short === 1 ? 'its' : 'their'} file's row, with no row of ${short === 1 ? 'its' : 'their'} own`);
  if (c.classDecls) parts.push(`${nf(c.classDecls)} class declaration${c.classDecls === 1 ? '' : 's'} counted through ${c.classDecls === 1 ? 'its' : 'their'} methods`);
  return parts.length ? `; ${parts.join('; ')}` : '';
}

const countsOf = (r) => {
  const files = r.files ? r.files.length : 0;
  return `${nf(r.members.length)} fn${r.members.length === 1 ? '' : 's'}, ${nf(files)} file${files === 1 ? '' : 's'}`;
};
const tagsOf = (r) => (r.tags && r.tags.length ? `  [${r.tags.join(', ')}]` : '');
/** A member's line range as the verbose block prints it, `  (L12–48)`, outside the `file@func` anchor so that part pastes into the anchor-taking flags; empty when the record has no range. */
const memberRange = (m) => (Number.isFinite(m.start) && Number.isFinite(m.end) ? `  (L${m.start}–${m.end})` : '');
const alsoOf = (r) => (r.aliases && r.aliases.length ? `also ${r.aliases.map((a) => a.label).join(', ')}` : '');

/**
 * Does a description name its subject? True when the sentence opens with a
 * name (`lib.rs is …`, `guard_policy.rs implements …`, `Ledger holds …`,
 * `Tests verify …`); false when it opens with a pronoun or a generic noun
 * whose antecedent is the label it was written for: This, These, Together,
 * The functions / methods / members / helpers / module / file / class /
 * group / code / record, A set / collection / group of, Functions, Methods,
 * Helper(s). Under mechanisms-description-leads such a sentence read before
 * its antecedent (mechanisms-descriptions-name-the-subject; measured
 * 2026-11-05: 376 of Bram's 723 sentences, 67 of CodeExam's 390, 267 of
 * WinAPI_Classic's 735 open that way), so the listings put the label first
 * when this is false. The rule reads the first words only, past a leading
 * backtick or quote; an empty text is taken as naming its subject (nothing
 * to put first). Exported for the tests and the GUI route, which sends it
 * per record as `names_subject`.
 */
export function sentenceNamesSubject(text) {
  const s = String(text || '').replace(/^[\s`"'“”‘’*_]+/, '');
  if (!s) return true;
  return !/^(this|these|together|functions|methods|helpers?)\b|^the (functions|methods|members|helpers|module|file|class|group|code|record)\b|^a (set|collection|group) of\b/i.test(s);
}

/**
 * A file record's sentence without the long file name it opens with, for a narrow
 * list: `Chapter14 - Intro to LSTMs - ... .py builds a from-scratch autograd engine`
 * gives `Builds a from-scratch autograd engine`. In the GUI's left pane every row of an
 * index of long-named files read as a list of file names until the pane was widened
 * (Andrew, 2026-12-23); the name is on the row's second line there already. Only a file
 * record, and only when the sentence opens with 20 characters or more of the file's
 * name (the whole name or a leading part of it, up to a word's end); a short name
 * (`SGD updates ...`) reads well where it is. Returns null when the rule does not apply.
 */
export function sentencePastFileName(description, record, { min = 20 } = {}) {
  if (!description || !record || record.kind !== 'file') return null;
  const squeeze = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const desc = squeeze(description);
  const base = squeeze(String((record.files || [])[0] || '').split(/[\\/]/).pop());
  if (!base) return null;
  let n = 0;
  while (n < desc.length && n < base.length && desc[n] === base[n]) n++;
  if (n < min) return null;
  // The name must end at a word's end in the sentence: the whole name or the part the
  // model kept, then a space, or the whole name as a possessive (`name.py's \`expand\` ...`).
  // A match that stops inside a word is not the name, and the sentence is left alone.
  let rest;
  if (n === base.length && desc.startsWith("'s ", n)) rest = desc.slice(n + 3);
  else if (desc[n] === ' ' || desc[n - 1] === ' ') rest = desc.slice(n);
  else return null;
  rest = rest.trim();
  if (!/^[a-z`]/i.test(rest)) return null;
  return rest[0].toUpperCase() + rest.slice(1);
}

/**
 * One entry's block: its id and, when a model wrote one, its description
 * first with the label, counts and tags on the next line
 * (mechanisms-description-leads: the sentence is the record's title; the
 * harvested purpose is a doc fragment or a `calls:` line, so it stays under
 * the label), else the label line and the purpose beneath it; `also` and the
 * other labels when the entry folds several records; then the member names
 * (every member as `file@name  (L12–48)` under `verbose`, the range being the
 * function's lines in the index when the record has them). A description
 * that does not name its subject (sentenceNamesSubject false: it opens with
 * This, These or The functions) sits beneath the label line instead, the
 * undescribed shape, so the name reads before the pronoun. `cut` trims the
 * text; `sentence: false` starts a described entry's block at the label line,
 * for a caller that has just printed the sentence (the TOC's `-v`). With
 * `filter`, a row the filter matched on something the block does not print
 * adds the matchNote line after its text (mechanisms-filter-names-its-match);
 * under `verbose` every member prints as `file@name`, so only a hidden
 * purpose can need one.
 */
export function recordBlock(r, { verbose = false, dn = (n) => n, cut = (t) => t, sentence = true, filter = null } = {}) {
  const labelLine = `${r.label}  (${countsOf(r)})${tagsOf(r)}`;
  const shown = verbose ? r.members : r.members.slice(0, 12);
  let fm = filter ? filterMatches(r, filter, { printed: shown.map((m) => m.name), purposeShown: !r.description }) : null;
  if (fm && verbose) fm = { ...fm, files: [] };
  const note = matchNote(fm, r, { dn });
  const lines = [];
  if (r.description && sentence && sentenceNamesSubject(r.description)) {
    lines.push(`${r.id.padEnd(6)}${cut(r.description)}`, `      ${labelLine}`);
  } else if (r.description && sentence) {
    lines.push(`${r.id.padEnd(6)}${labelLine}`, `      ${cut(r.description)}`);
  } else if (r.description) {
    lines.push(`${r.id.padEnd(6)}${labelLine}`);
  } else {
    lines.push(`${r.id.padEnd(6)}${labelLine}`);
    if (r.purpose) lines.push(`      ${cut(r.purpose)}`);
  }
  if (note) lines.push(`      ${note}`);
  const also = alsoOf(r);
  if (also) lines.push(`      ${also}`);
  if (verbose) {
    for (const m of r.members) lines.push(`      ${m.file}@${dn(m.name)}${memberRange(m)}${m.test ? '  (test)' : ''}`);
  } else {
    const names = shown.map((m) => dn(m.name));
    const more = r.members.length > 12 ? ` (+${nf(r.members.length - 12)} more; -v lists every member as file@name)` : '';
    lines.push(`      ${names.join(', ')}${more}`);
  }
  return lines;
}

/**
 * The CLI rendering of an entry list (the MCP list_mechanisms tool prints
 * the same lines): a header with the entry count, the fold note and the
 * coverage line, then each entry's block (`verbose` also lifts the
 * 240-character cut on the text). Returns { lines, shown, total }.
 */
export function formatMechanismsList(data, records, { filter = null, max = 100, verbose = false, displayName = null, exe = process.env.CODEEXAM_INVOKED_AS || 'ce', describeHint = true, note = '', headings = false } = {}) {
  const dn = typeof displayName === 'function' ? displayName : (n) => n;
  const total = records.length;
  const shown = Math.min(total, Number.isFinite(max) ? max : total);
  const cut = (text) => (!verbose && text.length > 240) ? text.slice(0, 239) + '…' : text;
  const lines = [];
  lines.push(`${nf(total)} mechanism${total === 1 ? '' : 's'}${foldNote(records)}${filter ? ` matching '${filter}'` : ''}${shown < total ? ` (showing ${nf(shown)})` : ''}: ${coverageLine(data)}`);
  if (note) lines.push(`  ${note}`);
  const heading = headingsOver(records, headings);
  for (const r of records.slice(0, shown)) {
    const hd = heading(r);
    if (hd) lines.push('', `--- ${hd} ---`);
    lines.push('', ...recordBlock(r, { verbose, dn, cut, filter }));
  }
  if (shown < total) lines.push('', `${nf(shown)} of ${nf(total)} shown; --all-results or --max-results 0 shows all, --mechanisms <filter> narrows.`);
  // A file nobody has described yet ends by saying how to get descriptions,
  // with the active filter in the command because describing the listed
  // records is the cheap way (Andrew's first Bram listing, 2026-11-04, asked
  // exactly this); at the bottom, where a reader of a long listing looks.
  // Once any record is described the header's "described by" line and its
  // "N of M" count carry the state instead; a --describe in the same command
  // reports its own outcome there and turns the line off.
  if (describeHint && total && !(data && data.described)) {
    const ip = quotePathIfNeeded(String((data && data.index) || '<index>'));
    lines.push('', `No model descriptions yet: ${exe} --index-path ${ip} --mechanisms${filter ? ` ${quotePathIfNeeded(String(filter))}` : ''} --describe --llm claude writes one sentence per listed mechanism (about $0.003 each on Claude; above the $2 claims guard add --force).`);
  }
  return { lines, shown, total };
}

/** A purpose as a table-of-contents snippet: whitespace collapsed, cut at `max` characters (the chart TOC's rule). */
export function purposeSnippet(text, max = 90) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
}

/**
 * `--toc [filter]` (#296): the table of contents, one numbered line per
 * entry in the order given (the caller's: orderEntries, the order --mechanisms prints, so the two
 * agree; no rank, since `priority` is null until a ranker exists, so the
 * number is an ordinal). A described entry leads with its sentence and
 * carries the label in the parenthesis when the sentence names its subject;
 * one whose sentence opens with This, These or The functions
 * (sentenceNamesSubject false) leads with its label and counts and carries
 * the sentence after a dash, unquoted, since a quote marks a doc fragment;
 * an undescribed one leads with its label and quotes its purpose cut at 90
 * characters; tags in brackets; a folded entry ends `also <labels>`; with a
 * `filter`, a line the filter matched on something it does not print ends
 * with the matchNote (mechanisms-filter-names-its-match). `verbose` follows
 * each line with the
 * block --mechanisms -v prints, the terminal's "clickable to cites". The
 * footer counts the entries without a sentence and says how to get them,
 * with the filter in the command. Returns { lines, shown, total }.
 */
export function formatMechanismsToc(data, entries, { filter = null, max = 100, verbose = false, displayName = null, exe = process.env.CODEEXAM_INVOKED_AS || 'ce', describeHint = true, note = '', headings = false } = {}) {
  const dn = typeof displayName === 'function' ? displayName : (n) => n;
  const total = entries.length;
  const shown = Math.min(total, Number.isFinite(max) ? max : total);
  const width = String(shown).length;
  // embed-distance-rows-show-mechanism-id (2026-11-21): the number at the left is the
  // entry's place in this listing, which changes with the order, the filter and the
  // test rows; the record id after it is the entry's name in every listing.
  const idWidth = Math.max(0, ...entries.slice(0, shown).map((r) => String(r.id || '').length));
  const lines = [`${nf(total)} mechanism${total === 1 ? '' : 's'}${foldNote(entries)}${filter ? ` matching '${filter}'` : ''}${shown < total ? ` (showing ${nf(shown)})` : ''}: ${coverageLine(data)}`, ...(note ? [`  ${note}`] : []), ''];
  let n = 0;
  const heading = headingsOver(entries, headings);
  for (const r of entries.slice(0, shown)) {
    n++;
    const hd = heading(r);
    if (hd) lines.push(`--- ${hd} ---`, '');
    const num = `${String(n).padStart(width)}. ${idWidth ? `${String(r.id || '').padEnd(idWidth)}  ` : ''}`;
    const note = filter ? matchNote(filterMatches(r, filter, { printed: [], purposeShown: !r.description }), r, { dn }) : '';
    const also = `${alsoOf(r) ? `  ${alsoOf(r)}` : ''}${note ? `  ${note}` : ''}`;
    if (r.description && sentenceNamesSubject(r.description)) lines.push(`${num}${r.description}  (${r.label}; ${countsOf(r)})${tagsOf(r)}${also}`);
    else if (r.description) lines.push(`${num}${r.label}  (${countsOf(r)}) — ${r.description}${tagsOf(r)}${also}`);
    else lines.push(`${num}${r.label}  (${countsOf(r)})${r.purpose ? ` — "${purposeSnippet(r.purpose)}"` : ''}${tagsOf(r)}${also}`);
    if (verbose) for (const l of recordBlock(r, { verbose: true, dn, sentence: false })) lines.push(`${' '.repeat(width + 2)}${l}`);
    // A blank line after every entry (Andrew, 2026-11-20): an entry is one
    // long line that wraps, and without the gap a reader cannot see where
    // one ends and the next begins.
    lines.push('');
  }
  if (lines[lines.length - 1] === '') lines.pop();
  if (shown < total) lines.push('', `${nf(shown)} of ${nf(total)} shown; --all-results or --max-results 0 shows all, --toc <filter> narrows.`);
  const undescribed = entries.filter((r) => !r.description).length;
  if (describeHint && undescribed) {
    const ip = quotePathIfNeeded(String((data && data.index) || '<index>'));
    lines.push('', `${nf(undescribed)} of ${nf(total)} without a model description: ${exe} --index-path ${ip} --toc${filter ? ` ${quotePathIfNeeded(String(filter))}` : ''} --describe --llm claude writes one sentence per listed mechanism (about $0.003 each on Claude; above the $2 claims guard add --force).`);
  }
  return { lines, shown, total };
}
