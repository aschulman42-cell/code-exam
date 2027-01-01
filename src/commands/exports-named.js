// exports-named.js — what --exports and --imports-from print for Go, Rust, C#, Swift, Scala, Objective-C and Windows binaries (the languages and files that state their own exports)
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * exports-catalog-go-rust-csharp (2026-12-27). The reading and the join are in
 * src/core/exports-named.js and one reader per language; this file prints them.
 *
 * `--exports` has three depths, because a module can hold thousands of names:
 *   bare                     the libraries, with counts
 *   --exports <library>      its packages, with counts
 *   --exports <package>      the names (also with -v, --filter or --used-by)
 */

import path from 'path';
import { effectiveMaxResults, capNotice } from '../argparse.js';
import { makeFilterMatcher } from '../core/filter-match.js';
import {
  NAMED_VERDICTS, namedKey, namedFallbackNote, fallbackWord, joinNamed, describeNamedVerdict, countNames, isNamedEntry,
} from '../core/exports-named.js';

const CAP = 50;
export const TIP_DOC = '  See docs/CODEEXAM_IMPORTS_EXPORTS_BOM.md.';
/** A report's closing Tips, one line each; the last one names the guide, so that a report points there once. */
export function printTips(tips, write = console.log) {
  tips.forEach((t, i) => write(`  Tip: ${t}${i === tips.length - 1 ? TIP_DOC : ''}`));
}
/**
 * A line about this index that a report wants ahead of its closing Tips (which are the same for every index).
 * --imports-from has several printing paths, each ending in its own Tip: it holds the line with holdBeforeTips
 * before the last of them runs, each path calls sayBeforeTips where its Tips start, and the report calls it once
 * more at the end for a path that printed no Tip. The line is printed once.
 */
let heldLine = null;
export function holdBeforeTips(line) { heldLine = line || null; }
export function sayBeforeTips() {
  if (!heldLine) return false;
  console.log(`\n  ${heldLine}`);
  heldLine = null;
  return true;
}

/** The words for a mark on a joined row, by verdict; the same in every language that has the verdict. */
export const MARK_WORDS = {
  restricted: ['R', 'restricted'], private: ['!', 'private-or-internal'], notfound: ['?', 'not found'], ambiguous: ['M', 'ambiguous'],
  bound: ['P', 'package level'], unexposed: ['U', 'not exposed'], noentry: ['N', 'entry not in the index'],
};
export const MARKS_DOC_SECTION = 'Reading the marks of --imports and --imports-from';
/**
 * The closing notes of --imports <catalog> and of each listing of --imports-from <index>
 * (imports-catalog-short-notes, 2026-12-31). Until then each language printed a paragraph, the same for every
 * index, with this run's counts inside it: one line of 1,317 characters for JavaScript on one index. Now three
 * lines that are the same for every index, naming the marks that appear and the section of the guide that has
 * the paragraphs, then what is particular to this run under "In this run:". The heading is left out when
 * nothing is under it. A line held for the Tips (holdBeforeTips) is one of the run's lines and goes there.
 *   verdicts: the verdict keys of the rows printed; own: lines about this run (empty ones are dropped).
 */
/** The first of the closing lines, unindented: the marks on the rows shown. The GUI's list shows the same sentence. */
export function marksLine(verdicts) {
  const marks = [...new Set(verdicts)].map((v) => MARK_WORDS[v]).filter(Boolean);
  return marks.length
    ? `Marks: ${marks.map(([g, w]) => `${g} ${w}`).join(', ')}. A row with no mark resolved.`
    : 'No row here carries a mark: every name shown resolved.';
}
export function printJoinNotes(verdicts, own = []) {
  console.log(`  ${marksLine(verdicts)}`);
  console.log('  What each mark means in each language, and why a name can stop at the package:');
  console.log(`  docs/CODEEXAM_IMPORTS_EXPORTS_BOM.md, "${MARKS_DOC_SECTION}".`);
  const lines = own.filter(Boolean);
  if (heldLine) { lines.push(heldLine); heldLine = null; }
  if (lines.length) { console.log(''); console.log('  In this run:'); for (const l of lines) console.log(`    ${l}`); }
}

/** The Tip of --imports and --imports-from when `unfollowed` of `judged` names got no further than a package. */
export function printUnfollowedTip(unfollowed, judged) {
  if (unfollowed < 5 || unfollowed * 4 < judged) return;
  console.log('');
  printTips(['many names resolved only to the package, or to an entry file that is not indexed: the library\'s own source is probably not in the index it was read from. Index the dependency folder (node_modules/<package>, the SDK\'s headers) and rebuild the catalog.']);
}

/**
 * The end of an `--exports` run that printed a summary (no names). A listing calls saySummary before its own Tip,
 * which only notes the kind of thing it summarised (`run.words`) and leaves a blank line; the two lines about the
 * run as a whole are printed once, after the last listing, by finishSummary. (They were first printed where the
 * first listing ended, which on an index of several languages put the next language's listing between them.)
 */
export function saySummary(run, lineWord, fileWord = lineWord) {
  (run.words ||= new Set()).add(fileWord);
  (run.lineWords ||= new Set()).add(lineWord);
  console.log('');
}
export function finishSummary(run) {
  if (!run.words) return;
  const one = (set) => (set.size === 1 ? [...set][0] : 'library');
  console.log(`\n  This is a summary: one line for each ${one(run.lineWords)}, no names.`);
  printTips([`--exports --emit-catalog <file> writes every name of every ${one(run.words)} here to a catalog file, for --imports <file> on another index.`]);
}

const plural = (n, [one, many]) => `${n} ${n === 1 ? one : many}`;

/** Whether a scope names this unit: its label, its directory, or the tail of either. */
function unitMatches(scope, U) {
  const s = scope.replace(/\/$/, '');
  return U.label === s || U.dir === s || U.label.endsWith('/' + s) || U.dir.endsWith('/' + s) || U.label.endsWith('::' + s);
}

/**
 * Which libraries, units and names a scope and filter leave:
 *   [{ L, units: [{ U, names: [[name, rec]] }], whole }]
 * `whole` is true when the scope named the library itself (its packages are then listed, not their names).
 */
export function namedScoped(d, x, args, scope) {
  const match = makeFilterMatcher(args.filter);
  const out = [];
  for (const L of [...x.libraries.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    const s = scope ? scope.replace(/\/$/, '') : null;
    // A library with a single unit has nothing between its name and its names: asking for it lists the names.
    const whole = !scope || ((L.name === s || L.dir === s || L.name.endsWith('/' + s)) && L.units.size !== 1);
    const units = [];
    for (const U of [...L.units.values()].sort((a, b) => a.label.localeCompare(b.label))) {
      if (scope && !whole && !unitMatches(scope, U)) continue;
      const hitAbove = !args.filter || match(L.name, U.label);
      // A name that exists and is not exported (pub(crate), internal) is kept for the join's sake and is not listed.
      const names = [...U.names.entries()].filter(([n, r]) => !r.private && (hitAbove || match(n))).sort((a, b) => a[0].localeCompare(b[0]));
      if (args.filter && !names.length && !hitAbove) continue;
      units.push({ U, names });
    }
    if (!units.length) continue;
    out.push({ L, units, whole });
  }
  return out;
}

/** A who-uses lookup: (library, unit label, name) -> [{ index, count }], most first. */
export function makeNamedUsedByFor(catalog, d, indexName) {
  const libs = catalog.libraries || {};
  return (L, label, name) => {
    let e = libs[L.manifest ? `${namedKey(d)}${L.name}` : `${namedKey(d)}${indexName}/${L.name}`];
    if (!e) {
      const same = Object.values(libs).filter((y) => isNamedEntry(y) && y.language === d.id && y.name === L.name);
      if (same.length === 1) e = same[0];
    }
    const m = e && e.usedBy && e.usedBy[d.join(label, name)];
    if (!m) return null;
    return Object.entries(m).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([idx, n]) => ({ index: idx, count: n }));
  };
}

/**
 * The --exports listing for one language. `deps` are the exports command's own
 * helpers ({ loadUsedByCatalog, carriedNotes, oldReaderNote, formatUsers }),
 * passed in so this file does not import the file that imports it.
 */
export function doNamedExports(index, args, { d, x }, scope, deps) {
  let lookup = null; let usedByNotes = []; let when = () => '';
  if (args.used_by) {
    let cat;
    try { cat = deps.loadUsedByCatalog(args.used_by, deps.ownUseOption ? deps.ownUseOption(index, args) : undefined); }
    catch (e) { console.log(`Error: ${e.message}`); return; }
    lookup = makeNamedUsedByFor(cat, d, index.indexPath);
    usedByNotes = deps.carriedNotes(cat, new Set(), { file: args.used_by }).lines.filter((l) => l.startsWith('note:'));
    const oldNote = deps.oldReaderNote(cat, { file: args.used_by });
    if (oldNote) usedByNotes.push(oldNote);
    when = (ix) => { const u = cat.users && cat.users[ix]; return args.verbose && u && u.recordedAt ? `, recorded ${String(u.recordedAt).slice(0, 10)}` : ''; };
  }
  const users = (L, label, name) => { const u = lookup && lookup(L, label, name); return u && u.length ? deps.formatUsers(u, { max: args.verbose ? Infinity : 6, when }) : null; };

  const libs = namedScoped(d, x, args, scope);
  const cap = effectiveMaxResults(args, CAP);
  const filterNote = args.filter ? ` — filter: '${args.filter}'` : '';
  const scopeNote = scope ? ` — library: '${scope}'` : '';
  const nUnits = libs.reduce((a, l) => a + l.units.length, 0);
  const nNames = libs.reduce((a, l) => a + l.units.reduce((b, u) => b + u.names.length, 0), 0);
  // Where no library here has its manifest, the libraries are not modules (crates, projects) and are not called that.
  const allFallback = libs.length > 0 && libs.every((l) => !l.L.manifest);
  const libWord = allFallback ? `${fallbackWord(d, libs.length)}; no ${d.words.manifest}` : (libs.length === 1 ? d.words.library[0] : d.words.library[1]);
  console.log(`Exports catalog — ${plural(libs.length, ['library', 'libraries'])} (${libWord}), ` +
    `${plural(nUnits, d.words.unit)}, ${nNames} exported name(s) (${d.title})${scopeNote}${filterNote}\n`);
  if (!libs.length) {
    if (scope) {
      const names = [...x.libraries.keys()].sort();
      console.log(`  No ${d.words.library[0]} or ${d.words.unit[0]} is named '${scope}'.`);
      if (names.length) console.log(`  ${d.title} libraries here: ${names.slice(0, 12).join(', ')}${names.length > 12 ? `, ... (${names.length} total)` : ''}`);
    } else if (args.filter) console.log(`  No ${d.words.library[0]}, ${d.words.unit[0]} or exported name matches --filter '${args.filter}'.`);
    return;
  }
  console.log(d.legend);
  const fb = namedFallbackNote(d, x);
  if (fb) console.log(fb);
  console.log('');

  // Names are listed when one unit was asked for, or the user narrowed or asked for users; otherwise counts.
  const oneUnit = Boolean(scope) && libs.every((l) => !l.whole);
  const listNames = oneUnit || Boolean(args.filter) || Boolean(lookup) || (Boolean(args.verbose) && Boolean(scope));
  const listUnits = listNames || Boolean(scope) || Boolean(args.verbose);
  const flags = (U) => [U.restricted ? `[${U.restricted}]` : '', U.main ? 'a program (main)' : '',
    U.globs && U.globs.length ? `also re-exports ${U.globs.slice(0, 2).join(', ')}${U.globs.length > 2 ? `, +${U.globs.length - 2}` : ''} (not expanded)` : ''].filter(Boolean).join('; ');
  let printed = 0; let truncated = false; let usedCount = 0; let unusedCount = 0;

  if (!listUnits) {
    // The libraries their authors named first, then the ones named by directory; within each, the largest first.
    const order = [...libs].sort((a, b) => Number(!!b.L.manifest) - Number(!!a.L.manifest) || countNames(b.L) - countNames(a.L) || a.L.name.localeCompare(b.L.name));
    const width = Math.min(56, Math.max(...order.map((l) => l.L.name.length)));
    for (const l of order) {
      if (printed >= cap) { truncated = true; break; }
      const r = l.units.filter((u) => u.U.restricted).length; const m = l.units.filter((u) => u.U.main).length;
      const tail = [r ? `${r} restricted (R)` : '', m ? `${m} ${m === 1 ? 'is a program' : 'are programs'}` : '', l.L.manifest || allFallback ? '' : `no ${d.words.manifest}`].filter(Boolean).join('; ');
      // A name longer than the column keeps its end, which is the part that tells one from another.
      const shown = l.L.name.length > width ? '…' + l.L.name.slice(-(width - 1)) : l.L.name;
      console.log(`  ${shown.padEnd(width)}  ${plural(l.units.length, d.words.unit).padStart(13)}  ${String(l.units.reduce((a, u) => a + u.names.length, 0)).padStart(6)} names${tail ? `   ${tail}` : ''}`);
      printed++;
    }
  } else {
    outer:
    for (const l of libs) {
      const total = l.units.reduce((a, u) => a + u.names.length, 0);
      console.log(`library ${l.L.name}   (${l.L.manifest ? `${d.words.manifest} in ${l.L.dir || '.'}` : `no ${d.words.manifest}: named by ${d.words.fallbackUnit}${d.words.fallbackBy ? `; first seen in ${l.L.dir || '.'}` : ` ${l.L.dir}`}`})   ${plural(l.units.length, d.words.unit)}, ${total} name(s)`);
      for (const u of l.units) {
        if (printed >= cap) { truncated = true; break outer; }
        const f = flags(u.U);
        console.log(`  ${u.U.restricted ? 'R' : ' '}  ${u.U.label.padEnd(52)} ${String(u.names.length).padStart(5)} name(s)${f ? `   ${f}` : ''}`);
        printed++;
        if (!listNames) continue;
        for (const [name, rec] of u.names) {
          if (printed >= cap) { truncated = true; break outer; }
          const mark = rec.restricted ? `   R [${rec.restricted}]` : '';
          console.log(`        ${name.padEnd(34)} ${String(rec.kind || '').padEnd(9)} ->  ${rec.file}:${rec.line}${mark}`);
          printed++;
          if (lookup) {
            const who = users(l.L, u.U.label, name);
            if (who) { usedCount++; console.log(`            ← used by ${who}`); } else unusedCount++;
          }
        }
      }
      console.log('');
    }
  }
  if (truncated) {
    const total = !listUnits ? libs.length : listNames ? nUnits + nNames : nUnits;
    const note = capNotice(total, printed, !listUnits ? 'libraries' : 'rows');
    if (note) console.log('\n  ' + note + '  (or narrow with --filter)');
  }
  if (lookup) {
    console.log(`\n  who-uses: ${usedCount} name(s) shown with a user in the catalog, ${unusedCount} shown with none (only names with a user get a line).`);
    for (const l of usedByNotes) console.log(`  ${l}`);
  }
  if (!listUnits) {
    // The summary names no export, and --emit-catalog writes them all: say both, so the two do not look at odds.
    const single = libs.length > 0 && libs.every((l) => l.L.units.size === 1);
    const run = deps.run || {};
    saySummary(run, d.words.library[0]);
    console.log(single
      ? `  Tip: --exports <${d.words.library[0]}> lists its names (the last part of a path is enough).`
      : `  Tip: --exports <${d.words.library[0]}> lists its ${d.words.unit[1]}; --exports <${d.words.unit[0]}> lists the names (the last part of a path is enough).`);
    if (!deps.run) finishSummary(run);
  }
  else if (!listNames) console.log(`  Tip: --exports <${d.words.unit[0]}> lists the names (the last part of a path is enough); --filter narrows by name.`);
}

// ---------------------------------------------------------------------------
// --imports-from
// ---------------------------------------------------------------------------

/** Index A's imports against index B's libraries of one language. A library's use of itself is left out when A is B. */
export function joinNamedIndexes(index, B, d) {
  const self = path.resolve(String(index.indexPath)) === path.resolve(String(B.indexPath));
  const x = d.read(B);
  const rows = d.read(index).files > 0 ? d.rows(index) : [];
  const r = joinNamed(d, x.libraries, rows, { ownLibrary: (row, v) => self && row.from === v.library });
  return { ...r, self, x };
}

export function renderNamedJoin(index, bPath, d, jj, args) {
  const { x } = jj;
  const match = makeFilterMatcher(args.filter);
  const verdicts = {};
  for (const [k] of NAMED_VERDICTS) verdicts[k] = jj.verdicts[k].filter((j) => match(j.name || '', j.unit, j.library));
  const cap = effectiveMaxResults(args, CAP);
  const filterNote = args.filter ? ` — filter: '${args.filter}'` : '';
  const nNames = NAMED_VERDICTS.reduce((a, [k]) => a + verdicts[k].length, 0);
  const nUnits = [...x.libraries.values()].reduce((a, L) => a + L.units.size, 0);

  console.log(`Imports-from join — A: ${index.indexPath}  ->  B: ${bPath}  ` +
    `(${d.title}; B declares ${plural(nUnits, d.words.unit)}${x.fallback === x.libraries.size ? '' : ` in ${plural(x.libraries.size, d.words.library)}`})${filterNote}\n`);
  const fb = namedFallbackNote(d, x);
  if (fb) console.log(`  ${fb}`);
  console.log(`  A import sites targeting B: ${jj.totalSites} (${jj.joined.size} distinct names` +
    `${jj.ownSites ? `; ${jj.ownSites} sites of a ${d.words.library[0]} importing its own ${d.words.unit[1]} left out` : ''})`);
  console.log(`  verdicts: ${NAMED_VERDICTS.map(([k, , title]) => `${verdicts[k].length} ${title}`).join(', ')}\n`);

  if (nNames === 0) {
    console.log(args.filter ? `  No joined names match --filter '${args.filter}'.`
      : jj.self ? `  No ${d.words.library[0]} of this index imports a ${d.words.unit[0]} of another.`
        : `  A has no ${d.title} import of a ${d.words.unit[0]} B declares.`);
    return;
  }
  if (jj.byUser.size > 1 && !args.filter) {
    const tot = (u) => u.resolved + u.bound + u.restricted + u.private + u.notfound;
    const users = [...jj.byUser].sort((a, b) => tot(b[1]) - tot(a[1]) || a[0].localeCompare(b[0]));
    const show = args.verbose ? users : users.slice(0, 20);
    console.log(`by importing ${d.words.library[0]} of A, in names taken (${users.length}):`);
    for (const [name, u] of show) console.log(`  ${name.padEnd(44)} ${u.resolved} resolved  ${u.bound} package level  ${u.restricted} restricted  ${u.private} private-or-internal  ${u.notfound} not found`);
    if (show.length < users.length) console.log(`  ... +${users.length - show.length} more (-v lists all)`);
    console.log('');
  }
  // Which library a row is from is said when there are several and they have names of their own (a manifest).
  const several = new Set([...jj.joined.values()].filter((j) => j.manifest).map((j) => j.library)).size > 1;
  const tag = (j) => (j.testSites && j.testSites === j.siteCount ? '  [test-only]' : '');
  let printed = 0, truncated = false;
  for (const [k, glyph, title] of NAMED_VERDICTS) {
    const list = verdicts[k];
    if (!list.length) continue;
    console.log(`${title} (${list.length}):`);
    for (const j of list) {
      if (printed >= cap) { truncated = true; break; }
      console.log(`  ${glyph}  ${d.show(j.library, j).padEnd(36)} ${describeNamedVerdict(j)}  | ${j.siteCount} site(s)${tag(j)}${several && j.manifest ? `   {${j.library}}` : ''}`);
      if (args.verbose) console.log(`        ${d.join(j.unit, j.name)} @ ${j.sites.join(', ')}${j.testSites ? `  (${j.testSites}/${j.siteCount} sites in tests)` : ''}`);
      printed++;
    }
    console.log('');
    if (truncated) break;
  }
  if (truncated) {
    const note = capNotice(nNames, printed, 'names');
    if (note) console.log('  ' + note + '  (or narrow with --filter)\n');
  }
  // d.joinNote, the paragraph on how this language is joined, is in the guide; the output names its marks.
  printJoinNotes(NAMED_VERDICTS.map(([k]) => k).filter((k) => verdicts[k].length));
  sayBeforeTips();
  if (!args.verbose) console.log('\n  Tip: -v adds per-name use sites and every importing library.');
}
