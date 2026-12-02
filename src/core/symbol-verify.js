// symbol-verify.js — verifies a model's proposed symbol names against the index and navigates one hop from survivors
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
// symbol-verify.js — claim-locate-verify-navigate: check a MODEL'S PROPOSED
// symbol names against the index, and navigate one hop from the survivors.
//
// WHY. Four text-retrieval approaches were measured against US 8,752,101
// claim 1 vs ExoPlayer3 and all four failed (concept bridge, density ranking,
// IDF-mass gate + BM25 sweep, symbol lens on claim-derived stems). Their
// common flaw: CE asked the model for SEARCH TERMS. The claim says "code rate
// determining unit"; the code says `AdaptiveTrackSelection`. No scoring over
// text connects those — the gap is semantic.
//
// It is not, however, a hard gap: Claude and ChatGPT each named
// AdaptiveTrackSelection / determineIdealSelectedIndex from the claim alone.
// So the model supplies the bridge (priors) and the index supplies the proof
// (verification). This module is the proof half — entirely mechanical, no LLM,
// so it is deterministic and testable.
//
// A proposal that does not exist is reported NOT FOUND, never silently
// dropped: an unverifiable citation is the one thing a litigation deliverable
// cannot contain.

// Split an identifier into lowercase tokens: camelCase, snake_case, ::, dots.
import { findCallersMany } from './calls.js';
import { isTestAttributedIn } from './test-attribute.js';

export function symbolTokens(name) {
  return String(name || '')
    .replace(/[:.]+/g, ' ')
    .replace(/[_\-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 1);
}

// Flat symbol table from the index: every function/method/class entry.
export function buildSymbolTable(index) {
  index._ensureFunctionIndex?.();
  const out = [];
  for (const [filepath, fns] of Object.entries(index.functionIndex || {})) {
    for (const [name, info] of Object.entries(fns || {})) {
      const sym = {
        filepath, name,
        bare: name.replace(/^.*::/, ''),
        start: info?.start, end: info?.end,
        tokens: symbolTokens(name),
      };
      // A test written inside a source file (Rust `#[test]`) has no test in its name or
      // path; the attribute above it is the only sign, and isTestSymbol reads this mark.
      if (isTestAttributedIn(index, filepath, info?.start)) sym.test = true;
      out.push(sym);
    }
  }
  return out;
}

// Resolve one proposed symbol name against the table, strongest tier first.
// Returns { candidate, status, matches[] } where status is one of:
//   exact | case-insensitive | token-subset | substring | not-found
// A candidate may be "Class::method", "Class.method", or a bare name.
export function verifySymbol(table, candidate, opts = {}) {
  const limit = opts.limit ?? 5;
  const raw = String(candidate || '').trim().replace(/\(\s*\)$/, '');
  if (!raw) return { candidate, status: 'not-found', matches: [] };
  const norm = raw.replace(/\./g, '::');
  const bare = norm.replace(/^.*::/, '');
  const lower = norm.toLowerCase();
  const bareLower = bare.toLowerCase();
  const tokens = symbolTokens(norm);
  // A QUALIFIED proposal (Class::method) names its class deliberately and the
  // qualifier must be honored. The '101 run proposed
  // `AdaptiveTrackSelection::updateSelectedTrack` — correct — and bare-name
  // matching resolved it to `DownloadHelper::DownloadTrackSelection::
  // updateSelectedTrack`, one of EIGHT symbols with that bare name. A
  // precise-looking citation to the wrong class is the worst failure this
  // command can produce, so qualified proposals never fall back to bare.
  const qualified = norm.includes('::');
  const qualifier = qualified ? norm.slice(0, norm.lastIndexOf('::')).toLowerCase() : null;
  const qualifierMatches = (s) => {
    if (!qualified) return true;
    const n = s.name.toLowerCase();
    return n === lower || n.endsWith(`::${bareLower}`) && n.includes(qualifier);
  };

  // ambiguous: more than one DISTINCT symbol survived at the winning tier.
  const pick = (rows, status) => ({
    candidate, status, matches: rows.slice(0, limit),
    ambiguous: rows.length > 1 ? rows.length : 0,
  });

  let rows = table.filter((s) => s.name === norm);
  if (rows.length) return pick(rows, 'exact');

  rows = table.filter((s) => s.name.toLowerCase() === lower);
  if (rows.length) return pick(rows, 'exact');

  if (qualified) {
    // Qualified: the class must appear in the symbol's own qualified name.
    rows = table.filter((s) => s.bare.toLowerCase() === bareLower && qualifierMatches(s));
    if (rows.length) return pick(rows, 'qualified');
  } else {
    rows = table.filter((s) => s.bare === bare);
    if (rows.length) return pick(rows, 'exact');
    rows = table.filter((s) => s.bare.toLowerCase() === bareLower);
    if (rows.length) return pick(rows, 'case-insensitive');
  }

  // Token-subset: every token of the proposal appears in the symbol's tokens.
  // Catches `AdaptiveTrackSelection.updateSelectedTrack` vs the indexed
  // `AdaptiveTrackSelection::updateSelectedTrack`, and word-order variants.
  if (tokens.length) {
    rows = table.filter((s) => tokens.every((t) => s.tokens.includes(t)));
    if (rows.length) return pick(rows, 'token-subset');
  }

  if (bareLower.length >= 5) {
    rows = table.filter((s) => s.name.toLowerCase().includes(bareLower));
    if (rows.length) return pick(rows, 'substring');
  }

  return { candidate, status: 'not-found', matches: [] };
}

export const FOUND_STATUSES = new Set(['exact', 'qualified', 'case-insensitive', 'token-subset', 'substring']);
export const isFound = (v) => FOUND_STATUSES.has(v.status);

// For a NOT-FOUND proposal, real symbols sharing its tokens — fed back to the
// model for ONE bounded refine round so it can correct toward what exists.
export function nearbySymbols(table, candidate, limit = 8) {
  const tokens = symbolTokens(candidate);
  if (!tokens.length) return [];
  const scored = [];
  for (const s of table) {
    let n = 0;
    for (const t of tokens) if (s.tokens.includes(t)) n++;
    if (n > 0) scored.push({ n, s });
  }
  scored.sort((a, b) => b.n - a.n || a.s.name.length - b.s.name.length);
  return scored.slice(0, limit).map((x) => x.s);
}

// findCallers rows are keyed `caller_function` (findCallees `callee`/`name`).
// Guessing these field names wrong printed "[object Object]" in the first
// live run — read the shape, do not assume it.
const navNameOf = (r) => (typeof r === 'string' ? r
  : r?.caller_function || r?.callee_function || r?.callee || r?.function || r?.name || null);
const navRowsOf = (c, key) => (Array.isArray(c) ? c : (c?.[key] || c?.matches || []));
function cleanNav(sym, rows, limit) {
  const seen = new Set();
  const out = [];
  for (const r of rows || []) {
    const n = navNameOf(r);
    if (!n) continue;
    // Drop self-references: the declaration line matches the callee scan, so
    // `updateSelectedTrack` was listing itself under "calls".
    if (n === sym.name || n.replace(/^.*::/, '') === sym.bare) continue;
    if (seen.has(n)) continue;
    seen.add(n);
    out.push(n);
    if (out.length >= limit) break;
  }
  return out;
}

// One hop out from a verified symbol. This is where the crux function arrives
// for free: determineIdealSelectedIndex is a callee of updateSelectedTrack,
// and callee bodies were exactly what the analyses were blind to (#303).
export function navigateFrom(index, sym, opts = {}) {
  const limit = opts.limit ?? 10;
  const out = { callers: [], callees: [] };
  try {
    out.callers = cleanNav(sym, navRowsOf(index.findCallers?.(sym.bare, 200), 'callers'), limit);
  } catch { /* navigation is best-effort */ }
  try {
    out.callees = cleanNav(sym, navRowsOf(index.findCallees?.(sym.bare, sym.filepath), 'callees'), limit);
  } catch { /* best-effort */ }
  return out;
}

// The same hop for MANY symbols with ONE callers pass over the inverted index
// (findcallers-one-pass-per-name-on-disk-index): --claim-locate navigates a
// verify round or a hop as a batch. Returns one { callers, callees } per
// symbol, in order, each exactly what navigateFrom would return.
export function navigateFromMany(index, syms, opts = {}) {
  const limit = opts.limit ?? 10;
  const list = syms || [];
  let byName = new Map();
  try {
    byName = findCallersMany(index, list.map((s) => s.bare), 200).byName;
  } catch { byName = new Map(); /* navigation is best-effort */ }
  return list.map((sym) => {
    const out = { callers: [], callees: [] };
    out.callers = cleanNav(sym, navRowsOf(byName.get(sym.bare), 'callers'), limit);
    try {
      out.callees = cleanNav(sym, navRowsOf(index.findCallees?.(sym.bare, sym.filepath), 'callees'), limit);
    } catch { /* best-effort */ }
    return out;
  });
}

// Parse the propose-step reply. Expected line shape:
//   ELEMENT <n>: <symbol>; <symbol>; ...
// Tolerant of bullets, bold, backticks, and a bare symbol list.
export function parseProposedSymbols(text) {
  return parseSelectionReply(text).proposals;
}

/**
 * One selection candidate as a model writes it, reduced to the name.
 *
 * The candidate lists print `name   [file]` and the prompts say "copy names
 * EXACTLY as shown", so a model plausibly copies the file too, or numbers its
 * picks. Each of these shapes used to drop the candidate, and a reply made
 * only of them dropped whole (claim-locate-unparseable-selection-evidence):
 *   `name [file.js]`   `name (file.js)`   `name in file.js`   `3. name`
 */
export function cleanSelectionCandidate(part) {
  let c = String(part || '').trim();
  c = c.replace(/^\d+\s*[.)]\s+/, '');                 // "3. name"
  c = c.replace(/\s+\[[^\]]*\]\s*$/, '');              // "name [file]"
  c = c.replace(/\s+\([^)]*[^)\s][^)]*\)\s*$/, '');    // "name (file)", never "name ()"
  c = c.replace(/\s+in\s+\S+\s*$/i, '');               // "name in file"
  return c.trim().replace(/^`|`$/g, '').replace(/\s*\(\s*\)$/, '');
}

const SELECTION_ABSTAIN_RE = /^(?:none|n\/a|unknown|nothing)$/i;
// A name as the index spells it: inner and anonymous functions carry `@<line>`
// (`log@1490`). Shown as candidates and copied exactly, they must not be
// refused here; verifySymbol resolves what the table holds.
const SELECTION_NAME_RE = /^[A-Za-z_][\w:.]*(?:@\d+)?$/;

/**
 * Parse a selection reply and say what was in it, not only what was kept.
 *
 *   proposals  [{ element, candidate }], de-duplicated on candidate
 *   abstained  how many candidates were NONE (or n/a, unknown, nothing)
 *   dropped    how many candidates were refused for their shape
 *
 * No proposals, some abstentions and nothing dropped is a model that answered
 * NONE and nothing else: a result. No proposals otherwise is a reply nothing
 * could be taken from: a failure, and the reply itself is the evidence.
 */
export function parseSelectionReply(text) {
  const out = [];
  let abstained = 0;
  let dropped = 0;
  for (let line of String(text || '').split(/\r?\n/)) {
    // Bold first, THEN the bullet. The other order ate one asterisk of
    // `**ELEMENT 1:** name` as a bullet and left `*ELEMENT 1: name`, which
    // matched nothing; only the bulleted `- **ELEMENT 1:**` was tested.
    line = line.trim().replace(/\*\*/g, '').replace(/^[-*•]\s*/, '').trim();
    if (!line) continue;
    const m = line.match(/^(?:ELEMENT\s*)?(\d+)\s*[:.)]\s*(.+)$/i);
    const body = m ? m[2] : (/^[A-Za-z_][\w:.]*(\s*;|$)/.test(line) ? line : null);
    if (!body) continue;
    const element = m ? Number(m[1]) : null;
    for (const part of body.split(/[;,]/)) {
      const cand = cleanSelectionCandidate(part);
      if (!cand) continue;
      // Every prompt that asks for symbols also offers NONE as a real answer
      // ("an element with no plausible implementer is meaningful evidence").
      // NONE is shaped exactly like an identifier, so it was being verified as
      // one and reported as a NOT-FOUND proposal — turning the model's correct
      // abstention into a fabricated-looking miss, and inflating the not-found
      // count that the specificity note reads.
      if (SELECTION_ABSTAIN_RE.test(cand)) { abstained++; continue; }
      if (cand.length > 120 || !SELECTION_NAME_RE.test(cand)) { dropped++; continue; }
      out.push({ element, candidate: cand });
    }
  }
  // De-dupe on candidate, keeping the first element attribution.
  const seen = new Set();
  const proposals = out.filter((r) => (seen.has(r.candidate) ? false : (seen.add(r.candidate), true)));
  return { proposals, abstained, dropped };
}
