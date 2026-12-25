// mechanisms.js — --build-mechanisms writes <index>/mechanisms.json (the grouper in cover mode, optional --describe sentences); --mechanisms lists it one row per function set, --toc is its table of contents
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// mechanisms-index-prebuild-cli-gui, Parts B and E. The build is an explicit
// post-build step like --build-rename-map (it joins _MUTATING_COMMAND_KEYS in
// src/index.js, so a no-index run errors instead of touching the demo); the
// listing reads the file through the same loader the GUI route and the MCP
// list_mechanisms tool use, so the three surfaces cannot disagree.

import { buildMechanismsIndex, saveMechanismsIndex, loadMechanismsIndex, mechanismsPath, filterRecords, foldRecords, formatMechanismsList, formatMechanismsToc, describeStepLine, notBuiltLine, candidateCount, estimateBuildMinutes, carryDescriptions, orderEntries, withoutTestEntries, listingNote, onlyTestsNotice, LISTING_ORDERS, DEFAULT_LISTING_ORDER, SIMILARITY_ORDER, TEXT_LISTING_ORDERS } from '../core/mechanisms-index.js';
import fs from 'node:fs';
import path from 'node:path';
import { similarityOrderFor, noSimilarityOrder } from '../core/carve.js';
import { harvestPurpose } from './pseudo-claims.js';
import { describeMechanisms, describeFailureNote } from '../core/mechanisms-describe.js';
import { effectiveMaxResults } from '../argparse.js';
import { filteredEmptyNotice } from '../core/filter-match.js';
import { testsTip, printTip } from '../core/test-paths.js';

const nf = (x) => Number(x || 0).toLocaleString('en-US');
const indexNameOf = (args) => String(args.index_path || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '?';

/**
 * The build itself, shared by `--build-mechanisms` and the GUI's Build button
 * (src/mechanisms-build-worker.js): the grouper in cover mode with the
 * pseudo-claims harvester for purposes, the previous file's descriptions
 * carried over, the file written. Returns what the two callers report:
 * { data, file, seconds, blank, carried, prevDescribed }.
 */
export function buildMechanismsFile(index, { indexName = '?', onProgress = null } = {}) {
  const t0 = Date.now();
  // A previous file's paid descriptions survive the rebuild where the
  // record did not change (same label, same members).
  let prev = null;
  try { prev = loadMechanismsIndex(index, { cache: false }); } catch { prev = null; }
  const data = buildMechanismsIndex(index, {
    indexName,
    purposeFor: (label, members, g, calls) => harvestPurpose(index, label, members, g && g.residue, { calls: false, first: !!(g && g.splitFirst), hasCalls: !!(calls && calls.length) }),
    onProgress,
  });
  const carried = prev ? carryDescriptions(prev, data) : 0;
  const file = saveMechanismsIndex(index, data);
  return {
    data, file, seconds: (Date.now() - t0) / 1000,
    blank: data.records.filter((r) => !r.purpose).length,
    carried, prevDescribed: prev ? prev.records.filter((r) => r.description).length : 0,
  };
}

/** "N record(s) covering A of B functions (P%), C of D files": the cover line both surfaces print. */
export function coverSummary(data) {
  const c = data.coverage;
  const pct = c.functions ? Math.round(100 * c.inGroups / c.functions) : 0;
  return `${nf(data.records.length)} record(s) covering ${nf(c.inGroups)} of ${nf(c.functions)} functions (${pct}%), ${nf(c.filesRepresented)} of ${nf(c.files)} files`;
}

/**
 * `--build-mechanisms [--describe]`, or `--describe` alone on an existing
 * mechanisms.json. `exe` is how the CLI names itself in hints; `drafter` is
 * the test seam for --describe (an async (sys, user, maxTokens) => text).
 */
export async function doBuildMechanisms(index, args, { exe = 'ce', drafter = null } = {}) {
  const indexName = indexNameOf(args);
  let data = null;
  if (args.build_mechanisms) {
    const n = candidateCount(index);
    const est = estimateBuildMinutes(n);
    console.log(`Building mechanisms index from ${nf(index.files.size)} loaded files, ${nf(n)} functions (every function in at least one record; about ${est} minute${est === 1 ? '' : 's'} on an index this size)...`);
    const r = buildMechanismsFile(index, {
      indexName,
      onProgress: args.verbose ? (done, total) => console.error(`# mechanisms: ${nf(done)}/${nf(total)} records`) : null,
    });
    data = r.data;
    console.log(`Done: ${coverSummary(data)}, written to ${r.file} in ${r.seconds.toFixed(1)} s`);
    if (r.blank) console.log(`  ${nf(r.blank)} record(s) have no purpose text: no header, doc comment, docstring or outbound call to read.`);
    if (r.prevDescribed) {
      console.log(`  ${nf(r.carried)} of the previous file's ${nf(r.prevDescribed)} description(s) carried over (same label and members); ${nf(r.prevDescribed - r.carried)} belonged to records the rebuild changed.`);
    }
  } else {
    // --describe alone: the records of the existing file.
    try { data = loadMechanismsIndex(index, { cache: false }); } catch (e) { console.error(`--describe: ${e.message}`); process.exitCode = 1; return; }
    if (!data) { console.log(notBuiltLine(index, { exe, indexPath: args.index_path })); process.exitCode = 1; return; }
  }
  // Returned so a `--mechanisms` listing in the same command can repeat the
  // outcome at its bottom (mechanisms-description-leads, Andrew's Bram run:
  // the refusal line at the top had scrolled off under a hundred records).
  let describe = null;
  if (args.describe) {
    // `--mechanisms <filter> --describe` (or `--filter`) describes the matching
    // records only, so a reader pays for the dozen rows of interest rather than
    // the whole file (Andrew, 2026-11-04: `--mechanisms concepts --describe
    // --llm claude` on CodeExam's 1,010 records met the $2 cost guard instead).
    const filter = describeFilter(args);
    const subset = filter ? filterRecords(data.records, filter) : data.records;
    if (filter && !subset.length) {
      describe = { ok: false, done: 0, failed: 0, outcome: `No descriptions written: ${filteredEmptyNotice('mechanisms', data.records.length, filter)}` };
    } else if (args.not_by && !args.redescribe) {
      // --not-by narrows a rewrite; without --redescribe nothing is rewritten, and a run
      // that quietly described only the undescribed records would look like it had obeyed.
      describe = { ok: false, done: 0, failed: 0, outcome: 'No descriptions written: --not-by <engine> goes with --redescribe: it rewrites only the descriptions another engine wrote.' };
      process.exitCode = 1;
    } else {
      // describe-run-saves-as-it-goes: the file is saved as the run goes, and the first
      // Ctrl-C finishes the call in flight and stops; a second exits at once, with what the
      // last save holds.
      let stopAsked = false;
      const onSigint = () => {
        if (stopAsked) process.exit(130);
        stopAsked = true;
        console.error('\n# describe: Ctrl-C: finishing the call in flight, then stopping. Ctrl-C again exits now.');
      };
      process.on('SIGINT', onSigint);
      let r;
      try {
        r = await describeMechanisms(index, data, args, {
          drafter, records: subset, filter, redo: !!args.redescribe, notBy: args.not_by || null,
          onCheckpoint: () => saveMechanismsIndex(index, data), shouldStop: () => stopAsked,
        });
      } finally { process.removeListener('SIGINT', onSigint); }
      if (r.stoppedBy) process.exitCode = 130;
      if (r.ok) {
        saveMechanismsIndex(index, data);
        const scope = filter ? ` matching '${filter}'` : '';
        const skipped = r.skipped ? ` (${nf(r.skipped)} already described, skipped; --redescribe rewrites them)` : '';
        // mechanisms-toc-one-row-per-mechanism: a pair that is the same
        // functions under two labels is one call, and a pair described twice
        // before the fold takes one sentence at no cost.
        const unified = r.unified ? `; ${nf(r.unified)} record(s) took the sentence of the record with the same functions` : '';
        // A run the model calls cut short (the network dropped, a key expired)
        // keeps what it got and says how to resume: the same command again,
        // which skips the described records.
        // After replies with no usable text the advice is about the model, since the same command would repeat them.
        const failed = describeFailureNote(r, { resume: 'rerun the same command to resume (described records are skipped)' });
        const carrying = `${nf((data.described && data.described.records) || 0)} of ${nf(data.records.length)} records now carry a description`;
        describe = { ...r, outcome: r.done
          ? `Described ${nf(r.done)} of ${nf(r.wanted)} mechanism(s)${scope}${skipped} via ${data.described.engine}; ${carrying}${unified}; written to ${mechanismsPath(index)}${failed}`
          : `Unified ${nf(r.unified)} record(s) to the sentence of the record with the same functions, no model call needed; all ${nf(r.wanted)} mechanism(s)${scope} already carry one; ${carrying}; written to ${mechanismsPath(index)}` };
      } else {
        // Say so where a reader looks: the refusal itself went to stderr.
        describe = { ...r, outcome: `No descriptions written: ${r.reason}` };
      }
    }
    console.log(describe.outcome);
    if (!describe.ok) return { describe };
  }
  if (!(args._explicit && (args._explicit.has('mechanisms') || args._explicit.has('toc')))) {
    console.log(`  ${exe} --index-path ${args.index_path} --mechanisms [filter]   lists them, --toc [filter] is the one-line contents; the GUI's Mechanisms list and the list_mechanisms tool read the same file.`);
  }
  return { describe };
}

/** The filter a `--describe` run narrows to: the `--mechanisms` value, else the `--toc` value, else `--filter`, else null. */
export function describeFilter(args) {
  if (typeof args.mechanisms === 'string' && args.mechanisms) return args.mechanisms;
  if (typeof args.toc === 'string' && args.toc) return args.toc;
  return args.filter || null;
}

/**
 * The entries a listing shows (mechanisms-toc-one-row-per-mechanism): the
 * file's records folded by identical member set, then the filter. Returns
 * { data, entries, kept, filter }, or null after printing the not-built
 * line, an error, or the empty-filter notice.
 */
function listedEntries(index, args, flag, exe) {
  let data;
  try { data = loadMechanismsIndex(index); } catch (e) { console.error(`--${flag}: ${e.message}`); process.exitCode = 1; return null; }
  if (!data) { console.log(notBuiltLine(index, { exe, indexPath: args.index_path })); console.log(describeStepLine(index, { exe, indexPath: args.index_path })); return null; }
  const own = args[flag];
  const filter = typeof own === 'string' && own ? own : (args.filter || null);
  // mechanisms-listing-order-and-test-rows: test rows are left out unless
  // --include-tests is given, and the rows are put in the listing's order
  // (--sort-by size, the default, or path) after the fold and the filter.
  // mechanisms-listing-by-similarity: a third order, similarity, read from the tree
  // --carve clusters saved in the index; the listing never clusters.
  const order = args.sort_by == null ? DEFAULT_LISTING_ORDER : String(args.sort_by).toLowerCase();
  if (!TEXT_LISTING_ORDERS.includes(order)) { console.error(`--sort-by: '${args.sort_by}' is not an order; use ${LISTING_ORDERS.join(', ')} or ${SIMILARITY_ORDER}.`); process.exitCode = 1; return null; }
  const folded = foldRecords(data.records);
  const { kept: entries, left: testsLeft } = withoutTestEntries(folded, !!args.include_tests);
  const matched = filter ? filterRecords(entries, filter) : entries;
  // With a filter, the count of test rows left out is of those the filter matched.
  const testsMatched = !testsLeft ? 0 : filter ? filterRecords(folded, filter).length - matched.length : testsLeft;
  if (!matched.length) {
    console.log(filter && testsMatched ? onlyTestsNotice(filter, testsMatched)
      : filter && entries.length ? filteredEmptyNotice('mechanisms', entries.length, filter)
        : testsLeft ? `No mechanisms outside test code: ${testsLeft.toLocaleString('en-US')} test row${testsLeft === 1 ? '' : 's'} left out (--include-tests lists ${testsLeft === 1 ? 'it' : 'them'}).` : 'No mechanisms recorded.');
    return null;
  }
  let bySimilarity = null;
  if (order === SIMILARITY_ORDER) {
    bySimilarity = similarityOrderFor(path.dirname(mechanismsPath(index)), data.generated || '', matched, fs, path);
    if (!bySimilarity) { console.error(`--sort-by similarity: ${noSimilarityOrder(`${exe} --index-path ${args.index_path} --carve clusters --brief`)}`); process.exitCode = 1; return null; }
  }
  return { data, entries, kept: orderEntries(matched, order, bySimilarity || {}), filter, order, testsLeft: testsMatched, note: listingNote({ order, similar: bySimilarity && bySimilarity.similar }) };
}

/**
 * `--mechanisms [filter]`: the entries of the file, or the one not-built line.
 * `describe` is the outcome a `--describe` in the same command returned; it is
 * repeated after the listing, where a reader of a long list looks, in place
 * of the formatter's own how-to-describe line.
 */
export function doMechanisms(index, args, { exe = 'ce', describe = null } = {}) {
  const l = listedEntries(index, args, 'mechanisms', exe);
  if (!l) return;
  // The shared cap contract: 100 by default, --max-results N, and
  // --all-results or --max-results 0 for every record.
  const max = effectiveMaxResults(args, 100);
  const { lines } = formatMechanismsList(l.data, l.kept, {
    filter: l.filter, max, verbose: !!args.verbose, exe, note: l.note, headings: l.order === 'path',
    displayName: typeof index.getDisplayName === 'function' ? (n) => index.getDisplayName(n) : null,
    describeHint: !describe,
  });
  console.log(lines.join('\n'));
  if (describe && describe.outcome) console.log(`\n${describe.outcome}`);
  printTip(testsTip(l.testsLeft, 'mechanisms'));   // the closing line (test-options-remaining-commands part E4)
}

/**
 * `--toc [filter]` (#296): the table of contents, one line per entry, the
 * same entries in the same order as --mechanisms; -v adds each entry's
 * block. The outcome of a --describe in the same command follows it.
 */
/** What a --toc row leads with, said once under the header: its place in this listing, then the mechanism's record id. */
export const TOC_ROW_NOTE = "Each row: its number in this list, then the mechanism's id (the name --mechanisms shows).";

export function doToc(index, args, { exe = 'ce', describe = null } = {}) {
  const l = listedEntries(index, args, 'toc', exe);
  if (!l) return;
  const max = effectiveMaxResults(args, 100);
  const { lines } = formatMechanismsToc(l.data, l.kept, {
    // The note says once what the two things at the left of a row are: a reader took the
    // number for the record id (Andrew, 2026-11-21); they agree only near the top.
    filter: l.filter, max, verbose: !!args.verbose, exe, note: `${l.note ? `${l.note} ` : ''}${TOC_ROW_NOTE}`, headings: l.order === 'path',
    displayName: typeof index.getDisplayName === 'function' ? (n) => index.getDisplayName(n) : null,
    describeHint: !describe,
  });
  console.log(lines.join('\n'));
  if (describe && describe.outcome) console.log(`\n${describe.outcome}`);
  printTip(testsTip(l.testsLeft, 'mechanisms'));
}

// ---------------------------------------------------------------------------
// Part E: --describe lives in src/core/mechanisms-describe.js since
// gui-mechanisms-describe-button (the GUI's Describe button runs the same
// pass through src/server.js, which imports core, not a command).
// Re-exported so the CLI's callers and tests keep their import.
// ---------------------------------------------------------------------------
export { DESCRIBE_MAX_TOKENS, DESCRIBE_MAX_STREAK, DESCRIBE_SYS, describePack, cleanDescription, describeMechanisms, describeProjection, describeFailureNote } from '../core/mechanisms-describe.js';
