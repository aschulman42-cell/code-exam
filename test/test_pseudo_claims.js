// test_pseudo_claims.js — --claims-only machine format, anchor sidecar, truncation detection, dependents
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
// --pseudo-claims --claims-only: the MACHINE-READABLE sibling of the human
// artifact, plus the anchors sidecar that later becomes a scoreable answer key.
//
// WHY THIS FILE EXISTS. The artifact `--pseudo-claims` writes is for a reader —
// caveat block, contents list, anchor tables, evidence-pack notes. Feeding it to
// the next stage does not work, and fails expensively: on a real run
// (Andrew, iOS 8.1 headers) `--synonymize @<artifact>` split it into 171
// "elements" and started rewriting the legal disclaimer one model call at a
// time. The producer emitting a machine format is the fix; these tests hold it
// to that.
//
// TEST SHAPE. Draft objects are shaped exactly as the drafting loop builds them
// (`prose` / `grounded` / `dropped` / `error`), because the recurring defect on
// this project is a helper whose test passed a shape production never sends.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildAnchorSidecar, writeClaimsOnly, claimToLine, parseGeneratedClaim, groundAnchors,
  normalizeAnchorRef, anchorlessReason, truncationNote, replyTailBlock, REPLY_TAIL_CHARS,
  packOrder as _po, packKindsLine as _pkl, callComponents as _cc, spineLine as _sl, citeAnchor as _ca,
  attachCitesToElements as _ace, proseBackedElements as _pbe, formatClaimChart as _fcc,
  SHAPE_PROFILES, DEFAULT_SHAPE_PROFILE, shapeTargetLines, buildPseudoClaimSys, PSEUDO_CLAIM_GENERATE_SYS,
  shapeReport, shapeLine, groupGenericity,
  echoBlock, withEchoBlock, candidatesSummary, candidatesWroteLine, reportEchoes, collectAnchorGroups,
} from '../src/commands/pseudo-claims.js';
import os from 'node:os';
import path from 'node:path';
import { splitClaimElements } from '../src/commands/claim-locate.js';
// The round-trip half of #311 step 4: CE's generator checked against CE's
// own dependent-claim rules (c4fc448).
import { classifyClaim } from '../src/core/dep-claim-rules.js';
import { draftCloud, wasLastDraftTruncated, truncationCount, truncationLine, resetCloudUsage } from '../src/core/llm-runner.js';
import { PSEUDO_CLAIM_MAX_OUTPUT_TOKENS } from '../src/commands/pseudo-claims.js';
import { openaiCompletionBudget, OPENAI_REASONING_FLOOR } from '../src/core/openai-util.js';

// Swap global fetch for one canned JSON body, restore unconditionally.
async function withStubbedFetch(json, fn) {
  const real = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => json, text: async () => '' });
  try { return await fn(); } finally { globalThis.fetch = real; }
}
import { detectClaims } from '../src/commands/synonymize.js';
import { fileURLToPath } from 'node:url';
// Fixtures resolve from THIS FILE, never from the working directory (#314).
const fixture = (n) => fileURLToPath(new URL(`./fixtures/${n}`, import.meta.url));

const GROUPS = [
  { label: 'address book view controllers' },
  { label: 'media playback' },
  { label: 'failed one' },
];

// Hard-wrapped on purpose: the drafter wraps its prose, and the wrapping carries
// no meaning — element boundaries live in the punctuation.
const PROSE_A = `A method for presenting contact records on a mobile device,\n`
  + `comprising: instantiating a view controller bound to a record store;\n`
  + `populating the view controller with records read from the store; and\n`
  + `dismissing the view controller upon receipt of a completion signal.`;
const PROSE_B = `A system for decoding a media stream, comprising: a demultiplexer\n`
  + `configured to separate elementary streams; and a decoder configured to\n`
  + `render the separated streams in presentation order.`;

const DRAFTS = [
  {
    prose: PROSE_A,
    grounded: [
      { file: 'Frameworks\\AddressBookUI\\ABAbstractViewController.h', func: 'ABAbstractViewController', start: 11, end: 34, element: 'instantiating a view controller' },
      { file: 'Frameworks\\AddressBookUI\\ABPeoplePicker.h', func: 'showRecords', start: 40, end: 66, element: 'populating the view controller', ambiguous: true },
    ],
    dropped: [{ file: 'Frameworks\\AddressBookUI\\Missing.h', func: 'nope', reason: 'cited function not found in index' }],
  },
  {
    prose: PROSE_B,
    grounded: [
      { file: 'Frameworks\\MediaPlayer\\MPDemux.h', func: '', start: 5, end: 90, element: 'a demultiplexer', kind: 'lines' },
    ],
    dropped: [],
  },
  { error: 'model returned no claim text', grounded: [], dropped: [] },
];

const TMP = 'test/.tmp-claims-only.txt';
const SIDE = `${TMP}.anchors.json`;
const cleanup = () => { for (const f of [TMP, SIDE]) if (fs.existsSync(f)) fs.unlinkSync(f); };
const META = { argv: 'ce --pseudo-claims --claims-only x', ceVersion: '1.2.3', generatedAt: '2026-08-17T00:00:00Z' };

describe('--claims-only: one claim per line, and nothing else', () => {
  it('writes exactly the claims — no caveat, no headings, no anchor tables', (t) => {
    t.after(cleanup);
    const res = writeClaimsOnly(TMP, GROUPS, DRAFTS, META);
    assert.equal(res.ok, true);
    const body = fs.readFileSync(TMP, 'utf8').split('\n').filter((l) => l && !l.startsWith('#'));
    assert.equal(body.length, 2, 'two drafted claims, one line each');
    for (const l of body) {
      assert.ok(!/^#|^##|Cited anchors|pseudo patent claims/.test(l),
        `artifact prose leaked into the machine file: ${l}`);
    }
  });

  it('collapses the drafter\'s hard wrapping — a claim is one sentence', (t) => {
    t.after(cleanup);
    writeClaimsOnly(TMP, GROUPS, DRAFTS, META);
    const body = fs.readFileSync(TMP, 'utf8').split('\n').filter((l) => l && !l.startsWith('#'));
    assert.ok(!/\n/.test(body[0]));
    assert.match(body[0], /comprising: instantiating a view controller/,
      'the wrap must not survive as a double space or a broken word');
    assert.ok(!/  /.test(body[0]), 'no doubled whitespace from the join');
  });

  it('carries the format marker, so --synonymize reads it without a flag', (t) => {
    t.after(cleanup);
    writeClaimsOnly(TMP, GROUPS, DRAFTS, META);
    const back = detectClaims(fs.readFileSync(TMP, 'utf8'));
    assert.equal(back.mode, 'marker', 'the producer declares its format; no heuristic needed');
    assert.equal(back.claims.length, 2);
  });

  it('names the model-run provenance the artifact carries', (t) => {
    t.after(cleanup);
    writeClaimsOnly(TMP, GROUPS, DRAFTS, META);
    const head = fs.readFileSync(TMP, 'utf8');
    assert.match(head, /# CE:\s+1\.2\.3/);
    assert.match(head, /# Command:\s+ce --pseudo-claims/);
    assert.match(head, /NOT patent claims/, 'the caveat is dropped from the body, not from the file');
  });

  it('a FAILED draft is skipped and COUNTED, never emitted as a blank line', (t) => {
    t.after(cleanup);
    const res = writeClaimsOnly(TMP, GROUPS, DRAFTS, META);
    assert.equal(res.claims, 2);
    assert.equal(res.skipped, 1);
    const lines = fs.readFileSync(TMP, 'utf8').split('\n').filter((l) => !l.startsWith('#'));
    assert.ok(!lines.some((l) => l === '' && lines.indexOf(l) < lines.length - 1),
      'a blank line would silently shift every later claim against its key');
  });
});

describe('--claims-only: the anchors sidecar is the answer key', () => {
  it('keeps every GROUNDED anchor, with the fields a scorer needs', () => {
    const side = buildAnchorSidecar(GROUPS, DRAFTS, META);
    assert.equal(side.claims.length, 2);
    const a = side.claims[0].grounded[0];
    assert.equal(a.file, 'Frameworks\\AddressBookUI\\ABAbstractViewController.h');
    assert.equal(a.func, 'ABAbstractViewController');
    assert.equal(a.start, 11);
    assert.equal(a.end, 34);
    // Line numbers travel because "right file, wrong lines" is a real observed
    // failure (asus-CC, Gemma arm, #306) and a key without them cannot score it.
    assert.ok(Number.isInteger(a.start) && Number.isInteger(a.end));
  });

  // hof-one-command (2026-11-03): the [P..] tag rides into the sidecar record.
  it('carries the group\'s priority when the list was ranked, and no key at all when it was not', () => {
    const ranked = [{ label: 'address book view controllers', priority: 3 }, { label: 'media playback', priority: 0 }, { label: 'failed one', priority: 1 }];
    const side = buildAnchorSidecar(ranked, DRAFTS, META);
    assert.equal(side.claims[0].priority, 3);
    assert.equal(side.claims[1].priority, 0, 'P0 is a rank, not an absence');
    const plain = buildAnchorSidecar(GROUPS, DRAFTS, META);
    assert.ok(!('priority' in plain.claims[0]), 'an unranked run\'s sidecar is byte-identical to before');
  });

  it('flags an AMBIGUOUS anchor rather than presenting it as certain', () => {
    const side = buildAnchorSidecar(GROUPS, DRAFTS, META);
    assert.equal(side.claims[0].grounded[1].ambiguous, true);
    assert.ok(!('ambiguous' in side.claims[0].grounded[0]),
      'and does not label the unambiguous ones');
  });

  it('carries doc anchors with their kind, not silently as functions', () => {
    const side = buildAnchorSidecar(GROUPS, DRAFTS, META);
    assert.equal(side.claims[1].grounded[0].kind, 'lines');
    assert.equal(side.claims[1].grounded[0].func, '');
  });

  it('carries DROPPED citations with their reason', () => {
    // A key that silently omits what the drafter cited but CE could not find
    // would overstate how complete it is.
    const side = buildAnchorSidecar(GROUPS, DRAFTS, META);
    assert.equal(side.claims[0].dropped.length, 1);
    assert.match(side.claims[0].dropped[0].reason, /not found in index/);
  });

  it('records each claim\'s ELEMENTS, so a scorer can refuse a mismatched pair', () => {
    // Pairing rewritten element i against key element i is only sound while the
    // counts agree; recording the count is what lets a later comparison refuse
    // instead of reporting a plausible wrong number.
    const side = buildAnchorSidecar(GROUPS, DRAFTS, META);
    for (const c of side.claims) {
      assert.deepEqual(c.elements, splitClaimElements(c.claim));
      assert.ok(c.elements.length >= 2, 'a claim with a preamble and steps');
    }
  });

  it('keeps the claims file and the key POSITIONALLY aligned', (t) => {
    t.after(cleanup);
    writeClaimsOnly(TMP, GROUPS, DRAFTS, META);
    const lines = fs.readFileSync(TMP, 'utf8').split('\n').filter((l) => l && !l.startsWith('#'));
    const side = JSON.parse(fs.readFileSync(SIDE, 'utf8'));
    assert.equal(lines.length, side.claims.length);
    lines.forEach((l, i) => assert.equal(l, side.claims[i].claim,
      `line ${i + 1} of the claims file must be claim ${i + 1} of the key`));
  });

  it('traces each claim back to the group it came from, past the skipped one', () => {
    // The failed draft is claim 3 of the artifact; renumbering to 1..2 keeps the
    // key aligned with the claims file, and groupN keeps the trail back.
    const side = buildAnchorSidecar(GROUPS, DRAFTS, META);
    assert.deepEqual(side.claims.map((c) => c.n), [1, 2]);
    assert.deepEqual(side.claims.map((c) => c.groupN), [1, 2]);
    assert.equal(side.claims[0].label, 'address book view controllers');
  });

  it('states in the file what GROUNDED does and does not mean', () => {
    // The honesty statement is a deliberate property of the artifact: this key
    // records what the DRAFTING MODEL cited, verified to resolve — not what a
    // practitioner would cite. Any number scored against it inherits that.
    const side = buildAnchorSidecar(GROUPS, DRAFTS, META);
    assert.match(side.note, /DRAFTING MODEL/);
    assert.match(side.note, /not what a practitioner would cite/);
  });

  it('is versioned, so a later scorer can refuse a shape it does not know', () => {
    const side = buildAnchorSidecar(GROUPS, DRAFTS, META);
    assert.equal(side.format, 'ce-pseudo-claim-anchors');
    assert.equal(side.version, 1);
  });
});

describe('--claims-only: claimToLine', () => {
  it('collapses all whitespace and trims', () => {
    assert.equal(claimToLine('  A method,\n  comprising:\tdoing   a thing.  '),
      'A method, comprising: doing a thing.');
  });

  it('tolerates an empty or missing prose without throwing', () => {
    assert.equal(claimToLine(''), '');
    assert.equal(claimToLine(null), '');
  });
});

// ---------------------------------------------------------------------------
// draft-truncation-detection: a cut-off draft must not read as a finished one.
//
// MEASURED on the Gemini drafter-swap run (same CodeExam_candidates_v4.txt as
// the Claude and ChatGPT runs): 15 of 41 claims ended mid-sentence, and because
// the ANCHORS: block FOLLOWS the claim prose, 16 claims arrived with zero
// anchors. CE said nothing -- they sat in a file for a day looking like ordinary
// output, and were first read as an 18% FABRICATION rate. The distinguishing
// evidence was the mid-sentence prose; a half-written citation
// ("MECHANISM: @ L1-L10", "src/core/Code @") looks exactly like an invented one.
//
// openaiFinishReason already existed and was already used at analyze.js:243 and
// server.js:539. This draft path simply never asked.

describe('draft truncation is detected and reported', () => {
  const body = (over) => ({
    id: 'x', usage: { input_tokens: 10, output_tokens: 20 },
    ...over,
  });

  it('flags the OPENAI wire on finish_reason=length', async () => {
    const res = await withStubbedFetch(body({
      choices: [{ message: { content: 'partial text' }, finish_reason: 'length' }],
    }), () => draftCloud({ wire: 'openai-compat', model: 'gpt-5.1', apiUrl: 'x', label: 'l' },
      'sys', 'user', 100, 0));
    assert.equal(res, 'partial text');
    assert.equal(wasLastDraftTruncated(), true);
  });

  it('flags the ANTHROPIC wire on stop_reason=max_tokens', async () => {
    // The anthropic branch was equally blind. Claude has not visibly truncated
    // only because its drafts run shorter -- the same silence was waiting.
    const res = await withStubbedFetch(body({
      content: [{ type: 'text', text: 'partial text' }], stop_reason: 'max_tokens',
    }), () => draftCloud({ wire: 'anthropic', model: 'claude-x', apiUrl: 'x', key: 'k', label: 'l' },
      'sys', 'user', 100, 0));
    assert.equal(res, 'partial text');
    assert.equal(wasLastDraftTruncated(), true);
  });

  it('does NOT flag a complete draft on either wire', async () => {
    // The check must not fire on the runs that are already complete -- Claude and
    // ChatGPT both produced 41 whole claims with 0 dropped anchors.
    await withStubbedFetch(body({
      choices: [{ message: { content: 'whole' }, finish_reason: 'stop' }],
    }), () => draftCloud({ wire: 'openai-compat', model: 'gpt-5.1', apiUrl: 'x', label: 'l' }, 's', 'u', 100, 0));
    assert.equal(wasLastDraftTruncated(), false);
    await withStubbedFetch(body({
      content: [{ type: 'text', text: 'whole' }], stop_reason: 'end_turn',
    }), () => draftCloud({ wire: 'anthropic', model: 'c', apiUrl: 'x', key: 'k', label: 'l' }, 's', 'u', 100, 0));
    assert.equal(wasLastDraftTruncated(), false);
  });

  it("the flag is THIS call's verdict, not the previous call's", async () => {
    // Callers read it immediately after `await draft(...)`. draftCloud clears on
    // entry so a stale true cannot leak into the next claim.
    await withStubbedFetch(body({
      choices: [{ message: { content: 'cut' }, finish_reason: 'length' }],
    }), () => draftCloud({ wire: 'openai-compat', model: 'm', apiUrl: 'x', label: 'l' }, 's', 'u', 100, 0));
    assert.equal(wasLastDraftTruncated(), true);
    await withStubbedFetch(body({
      choices: [{ message: { content: 'whole' }, finish_reason: 'stop' }],
    }), () => draftCloud({ wire: 'openai-compat', model: 'm', apiUrl: 'x', label: 'l' }, 's', 'u', 100, 0));
    assert.equal(wasLastDraftTruncated(), false, 'a stale true would mark the wrong claim');
  });

  it('counts truncations across a run and resets with the usage counters', async () => {
    resetCloudUsage();
    assert.equal(truncationCount(), 0);
    assert.equal(truncationLine(), null, 'silence when there is nothing to report');
    for (let i = 0; i < 3; i += 1) {
      await withStubbedFetch(body({
        choices: [{ message: { content: 'cut' }, finish_reason: 'length' }],
      }), () => draftCloud({ wire: 'openai-compat', model: 'm', apiUrl: 'x', label: 'l' }, 's', 'u', 100, 0));
    }
    assert.equal(truncationCount(), 3);
    assert.match(truncationLine(), /3 draft\(s\) hit the output budget/);
    resetCloudUsage();
    assert.equal(truncationCount(), 0);
  });

  it('the output budget EXCEEDS the provider floor, or it does not bind at all', () => {
    // The trap this fold fixes. A first attempt set the constant to 4000, which
    // changed nothing: openaiCompletionBudget floors /^gemini-/ and reasoning
    // models to OPENAI_REASONING_FLOOR (4096), so max(4000, 4096) is the same
    // 4096 that max(900, 4096) already gave. Gemini truncated at exactly the
    // same rate and the re-run re-measured a budget that had never moved.
    assert.ok(PSEUDO_CLAIM_MAX_OUTPUT_TOKENS > OPENAI_REASONING_FLOOR,
      `constant ${PSEUDO_CLAIM_MAX_OUTPUT_TOKENS} must exceed the ${OPENAI_REASONING_FLOOR} floor to have any effect`);
    for (const m of ['gemini-2.5-flash', 'gpt-5.1', 'claude-sonnet-4-6']) {
      assert.equal(openaiCompletionBudget(m, PSEUDO_CLAIM_MAX_OUTPUT_TOKENS),
        PSEUDO_CLAIM_MAX_OUTPUT_TOKENS, `the floor still overrides the constant for ${m}`);
    }
  });

  it('the output budget is a NAMED constant, not a literal at the call site', () => {
    // It was a bare 900, never measured against a real draft, sitting where it
    // could not be seen from the prompt it serves.
    assert.ok(PSEUDO_CLAIM_MAX_OUTPUT_TOKENS >= 2000,
      'must leave room for a claim plus its ANCHORS block');
    const src = fs.readFileSync('src/commands/pseudo-claims.js', 'utf8');
    assert.ok(!/drafter\(PSEUDO_CLAIM_GENERATE_SYS[^)]*, 900\)/.test(src),
      'the bare 900 must be gone');
  });
});

// ---------------------------------------------------------------------------
// issue-313: the anchor parser discarded the most precise form it could be given.
//
// `ref.split('@')` required exactly two parts, so a ref carrying BOTH a symbol
// and a line range -- src/core/ai-ml-detectors.js@_AIMLMethods::classify@L2150-2174
// -- fell through to a colon fallback that did not match, left func empty, and
// was dropped as "no function name to verify".
//
// MEASURED on the Gemini run over .CE_081726: 63 dropped anchors, and ALL 63
// re-parse to a function name under the new rule. I had predicted 54 (the ones
// with a visible second @) and classified the other 9 as genuine index misses;
// they were parse casualties too.

describe('anchor refs: function name AND line range', () => {
  const parse = (ref) => parseGeneratedClaim(`CLAIM: x\nANCHORS:\n- ${ref} — el`).anchors[0];

  it('parses file@Class::method@Lstart-end into all three fields', () => {
    const a = parse('src/core/ai-ml-detectors.js@_AIMLMethods::classify@L2150-2174');
    assert.equal(a.file, 'src/core/ai-ml-detectors.js');
    assert.equal(a.func, '_AIMLMethods::classify');
    assert.equal(a.citedStart, 2150);
    assert.equal(a.citedEnd, 2174);
  });

  it('accepts a single-line range', () => {
    const a = parse('src/a.js@fn@L42');
    assert.equal(a.func, 'fn');
    assert.equal(a.citedStart, 42);
    assert.equal(a.citedEnd, 42);
  });

  it('leaves the plain file@func form exactly as before', () => {
    const a = parse('src/b.js@fn');
    assert.equal(a.file, 'src/b.js');
    assert.equal(a.func, 'fn');
    assert.equal(a.citedStart, 0, 'no range cited, none invented');
  });

  it('leaves the DOC form file@Lstart-end alone — the regression that nearly shipped', () => {
    // groundAnchors identifies a doc citation by matching /^L(\d+)/ against
    // `func`. Stripping the @L suffix unconditionally emptied func and would
    // have silently broken every documentation citation in every existing
    // artifact. The suffix is only stripped when another '@' precedes it.
    const a = parse('src/c.js@L1-20');
    assert.equal(a.func, 'L1-20', 'the doc path keys off this');
    assert.equal(a.citedStart, 0);
  });

  it('tolerates an @ inside the PATH by splitting on the last one', () => {
    // Counting parts breaks here; issue-241-paste-safe-path-output round-trips
    // @-in-path, so this is a real shape rather than a hypothetical.
    const a = parse('weird@path@d.js@fn2@L5');
    assert.equal(a.file, 'weird@path@d.js');
    assert.equal(a.func, 'fn2');
    assert.equal(a.citedStart, 5);
  });

  it('still strips a trailing () from a function name', () => {
    assert.equal(parse('src/e.js@fn()').func, 'fn');
  });

  // The skip guard is gone deliberately. It existed because the recorded run
  // sat untracked in the working directory, so a fresh clone skipped this test
  // and reported green while testing less (#314) — the worse of the two
  // failures. The fixture is committed now, so its absence is a real failure.
  it('EVERY dropped anchor from the recorded Gemini run now parses', () => {
    const d = JSON.parse(fs.readFileSync(fixture('gemini_v2_dropped_anchors.json'), 'utf8'));
    const dropped = d.claims.flatMap((c) => c.dropped);
    assert.ok(dropped.length > 0, 'fixture must actually contain drops');
    for (const a of dropped) {
      const ref = a.func ? `${a.file}@${a.func}` : a.file;
      assert.ok(parse(ref).func, `still unparseable: ${ref}`);
    }
  });
});

describe('cited ranges are a CHECK, not the answer', () => {
  const idx = (start, end) => ({
    findFunctionMatches: () => [{ filepath: 'src/a.js', name: 'fn', start, end }],
  });

  it('grounds on the INDEX bounds and carries the cited range alongside', () => {
    const { grounded } = groundAnchors(idx(100, 200),
      [{ file: 'src/a.js', func: 'fn', citedStart: 120, citedEnd: 150, element: 'e' }]);
    assert.equal(grounded[0].start, 100, 'index is authoritative about where a symbol lives');
    assert.equal(grounded[0].end, 200);
    assert.equal(grounded[0].citedStart, 120);
    assert.ok(!grounded[0].rangeMismatch, 'inside the function: no flag');
  });

  it('flags a range OUTSIDE the resolved function rather than dropping it', () => {
    // "Right file, right symbol, wrong lines" -- the failure asus-CC found by
    // eye on the Gemma arm (#306). The symbol is real and verified, so erasing
    // the citation would lose information; the mismatch is the finding.
    const { grounded, dropped } = groundAnchors(idx(100, 200),
      [{ file: 'src/a.js', func: 'fn', citedStart: 900, citedEnd: 950, element: 'e' }]);
    assert.equal(dropped.length, 0, 'a real symbol is not erased over a bad range');
    assert.equal(grounded[0].rangeMismatch, true);
    assert.equal(grounded[0].start, 100, 'still grounded on index bounds');
  });

  it('adds no range fields when the model cited none', () => {
    const { grounded } = groundAnchors(idx(1, 9),
      [{ file: 'src/a.js', func: 'fn', element: 'e' }]);
    assert.ok(!('citedStart' in grounded[0]));
    assert.ok(!('rangeMismatch' in grounded[0]));
  });

  it('an unparseable ref drops with a SPECIFIC reason, not the catch-all', () => {
    // The catch-all is how 54 parser failures were read as 54 model failures.
    const { dropped } = groundAnchors(idx(1, 9),
      [{ file: 'a@b@c', func: '', element: 'e' }]);
    assert.match(dropped[0].reason, /could not be parsed/);
  });
});

// ONE NORMALIZER, NOT A BRANCH PER SHAPE.
//
// 56df6c5 taught this parser Gemini's `@L2150-2174`. asus-CC hit Gemma3's
// ` (L183-276)` within an hour of that commit (#314): 7 of 10 dropped anchors
// were the parenthetical form, and BOTH zero-anchor claims were 100% this
// defect. Corrected: grounded 196 -> 203, dropped 10 -> 3, zero-anchor 2 -> 0,
// with zero invented identifiers across 37 claims.
describe('anchor refs normalize across every notation engines emit', () => {
  const n = (r) => normalizeAnchorRef(r);

  it('the two-part baseline is unchanged', () => {
    const r = n('src/a.js@Cls::meth');
    assert.deepEqual([r.file, r.func, r.shape], ['src/a.js', 'Cls::meth', 'two-part']);
    assert.equal(r.citedStart, 0);
  });

  it("Gemini's @L form — the one 56df6c5 fixed — still parses", () => {
    const r = n('src/core/ai-ml-detectors.js@_AIMLMethods::classify@L2150-2174');
    assert.equal(r.func, '_AIMLMethods::classify');
    assert.deepEqual([r.citedStart, r.citedEnd], [2150, 2174]);
  });

  it("Gemma3's parenthetical form — the one that cost 7 of 10 drops", () => {
    const r = n('src/core/TreeSitterParser.js@TreeSitterParser::parseFunctions (L183-276)');
    assert.equal(r.func, 'TreeSitterParser::parseFunctions', 'parenthetical no longer attached');
    assert.deepEqual([r.citedStart, r.citedEnd], [183, 276]);
    assert.equal(r.shape, 'paren-range');
  });

  // The BARE form is not speculative: re-parsing 14 recorded runs (3,669 refs)
  // found `bare-range: 7` in the Gemini v1 sidecar. It was being mis-parsed the
  // whole time and nobody had a name for it. The bracket form remains unseen.
  it('bracket and bare forms — bare is already in the wild', () => {
    assert.equal(n('src/a.js@fn [L10-20]').func, 'fn');
    assert.equal(n('src/a.js@fn L10-20').func, 'fn');
    assert.equal(n('src/a.js@fn L10-20').citedEnd, 20);
  });

  // THE TRAP. groundAnchors identifies a documentation cite by matching
  // /^L(\d+)/ against `func`, so stripping the range there empties func and
  // silently breaks every doc citation in every existing artifact. This broke
  // once already during 56df6c5, caught by hand before the suite ran.
  it('a DOC cite keeps its range as func — the regression 56df6c5 nearly shipped', () => {
    const r = n('docs/guide.md@L1-20');
    assert.equal(r.file, 'docs/guide.md');
    assert.equal(r.func, 'L1-20', 'groundAnchors routes on this, so it must survive');
    assert.match(r.func, /^L(\d+)/, 'the exact predicate groundAnchors uses');
    assert.equal(r.citedStart, 0, 'a doc cite carries its range in func, not as a check');
  });

  it('and a doc cite in the NEW notation routes the same way', () => {
    // Falls out of the uniform rule rather than needing its own branch: strip
    // the range, and if no `@` remains it WAS the function slot.
    const r = n('docs/guide.md (L1-20)');
    assert.equal(r.func, 'L1-20');
    assert.equal(r.shape, 'doc-range');
  });

  it('splits on the LAST @, so a path containing @ survives', () => {
    // Counting parts breaks here, which is a real case — issue-241 round-trips
    // an @ in a path.
    const r = n('src/@scope/pkg.js@Cls::meth@L5-9');
    assert.equal(r.file, 'src/@scope/pkg.js');
    assert.equal(r.func, 'Cls::meth');
  });

  it('labels the wrong-FIELD case rather than acting on it', () => {
    // One occurrence in 37 claims. It gets a name so its frequency becomes
    // measurable before anything is built for it.
    assert.equal(n('qmapFile').shape, 'func-in-file-slot');
    assert.equal(n('src/a.js').shape, 'file-only');
    assert.equal(n('src/a.js:123').line, 123);
  });

  // #321: the drafter's element annotation — asus-CC's three-line repro, from
  // a run where all five dropped citations hand-verified as CORRECT while the
  // artifact printed "(no cited anchor resolved to a real function)".
  it("a trailing element annotation is stripped AND kept — the #321 shape", () => {
    const r = n('zlib-1.3.2/deflate.c@deflateSetDictionary (receiving a dictionary, inserting the dictionary, initializing a hash table)');
    assert.equal(r.file, 'zlib-1.3.2/deflate.c');
    assert.equal(r.func, 'deflateSetDictionary', 'the name findFunctionMatches can resolve');
    assert.equal(r.annotation, 'receiving a dictionary, inserting the dictionary, initializing a hash table');
  });

  it('the annotation strip does not disturb the range shapes or empty parens', () => {
    // Numeric parentheticals are ranges (consumed earlier); `()` is the old
    // empty-suffix rule; neither produces an annotation.
    assert.equal(n('src/a.js@fn (L183-276)').annotation, '');
    assert.equal(n('src/a.js@fn()').func, 'fn');
    assert.equal(n('src/a.js@fn()').annotation, '');
  });

  it('the annotation lands in the parsed anchor as its element note', () => {
    const out = parseGeneratedClaim(
      'CLAIM: A method, comprising: a step.\nANCHORS:\n- zlib-1.3.2/deflate.c@deflateInit_ (receiving a data stream compression state structure)\n');
    assert.equal(out.anchors.length, 1);
    assert.equal(out.anchors[0].func, 'deflateInit_');
    assert.equal(out.anchors[0].element, 'receiving a data stream compression state structure');
  });

  it('a genuinely unresolvable ref still drops, with the honest reason', () => {
    const idx = { findFunctionMatches: () => [] };
    const { grounded, dropped } = groundAnchors(idx,
      [{ file: 'a.js', func: 'noSuchFn', line: 0, element: '', citedStart: 0, citedEnd: 0, shape: 'two-part' }]);
    assert.equal(grounded.length, 0);
    assert.equal(dropped[0].reason, 'cited function not found in index');
  });

  it('every shape is NAMED, so an unrecognised one is a count and not a silence', () => {
    for (const r of ['a.js@f', 'a.js@f@L1-2', 'a.js@f (L1-2)', 'a.js@f [L1-2]',
      'a.js@f L1-2', 'd.md@L1-2', 'a.js:1', 'qmap']) {
      assert.ok(normalizeAnchorRef(r).shape, `${r} produced no shape label`);
    }
  });
});

// ---------------------------------------------------------------------------
// #311 step 4: dependent claims, CONTAINED to the artifact and the sidecar.
//
// The containment is the whole design. #311 warns that emitting dependents the
// pipeline charts as standalone claims is worse than emitting none -- "a
// 3-limitation dependent rendered as three rows, silently omitting the nine it
// inherits." So `prose` stays CLAIM 1 ALONE and dependents reach the claims
// file nowhere. These tests pin that, not just the parsing.
// ---------------------------------------------------------------------------

const WITH_DEPS = [
  'CLAIM: A method for streaming media, comprising: receiving a manifest;',
  'selecting a track; and rendering a frame.',
  'DEPENDENT CLAIMS:',
  '2. The method of claim 1, wherein the manifest is a DASH manifest.',
  '3. The method of claim 1, further comprising: caching the',
  '   selected track in a local store.',
  '(number consecutively from 2; OMIT THIS SECTION ENTIRELY if none)',
  'ANCHORS:',
  '- Foo.java@selectTrack — selecting a track',
].join('\n');

const NO_DEPS = [
  'CLAIM: A method for X, comprising: a step; another step; and a third.',
  'ANCHORS:',
  '- Foo.java@bar — the step',
].join('\n');

describe('dependent claims are parsed out, never folded into claim 1 (#311)', () => {
  it('keeps prose as CLAIM 1 alone', () => {
    const { prose } = parseGeneratedClaim(WITH_DEPS);
    assert.match(prose, /^A method for streaming media/);
    assert.ok(!prose.includes('DASH manifest'),
      'a dependent must not leak into prose -- splitClaimElements would count its limitations');
    assert.ok(!prose.includes('DEPENDENT CLAIMS'));
  });

  it('returns each dependent with its number and text', () => {
    const { dependents } = parseGeneratedClaim(WITH_DEPS);
    assert.equal(dependents.length, 2);
    assert.deepEqual(dependents[0], { n: 2, text: 'The method of claim 1, wherein the manifest is a DASH manifest.' });
  });

  it('joins a dependent that wrapped across lines', () => {
    const { dependents } = parseGeneratedClaim(WITH_DEPS);
    assert.equal(dependents[1].text,
      'The method of claim 1, further comprising: caching the selected track in a local store.');
  });

  it("skips the prompt's own parenthetical guidance when a drafter echoes it", () => {
    const { dependents } = parseGeneratedClaim(WITH_DEPS);
    assert.ok(!dependents.some((d) => /OMIT THIS SECTION/.test(d.text)));
  });

  it('still parses the ANCHORS block that follows the dependents', () => {
    const { anchors } = parseGeneratedClaim(WITH_DEPS);
    assert.equal(anchors.length, 1);
    assert.equal(anchors[0].func, 'selectTrack');
  });

  it('a draft with no DEPENDENT CLAIMS block behaves exactly as before', () => {
    // The backward-compatibility contract: this is the shape every existing
    // consumer has always seen, and it must not have moved.
    const { prose, dependents, anchors } = parseGeneratedClaim(NO_DEPS);
    assert.equal(prose, 'A method for X, comprising: a step; another step; and a third.');
    assert.deepEqual(dependents, []);
    assert.equal(anchors.length, 1);
  });
});

describe('the generated dependents round-trip through CE own dep-claim rules', () => {
  // The failure mode this project keeps finding is a generator whose own parser
  // misreads its output. Here it is cheap to check directly, against the rules
  // that actually shipped (c4fc448). Contribution kind and depth are NOT checked
  // here -- that classifier lives in src/core/dep-claims.js (classifyContribution
  // / depthLabel) and is exercised by test_dep_claims.js.
  const { prose, dependents } = parseGeneratedClaim(WITH_DEPS);

  it('claim 1 does NOT read as dependent', () => {
    assert.equal(classifyClaim(prose).dependent, false,
      'the independent claim must not be detected as dependent');
  });

  it('every drafted dependent is detected as dependent', () => {
    for (const d of dependents) {
      assert.equal(classifyClaim(`${d.n}. ${d.text}`).dependent, true, `claim ${d.n}`);
    }
  });

  it('each dependent resolves to claim 1, not to its own number', () => {
    // The self-reference trap the rules module exists to refuse: a naive
    // first-digit scan over "2. The method of claim 1..." returns 2.
    for (const d of dependents) {
      const v = classifyClaim(`${d.n}. ${d.text}`);
      assert.deepEqual(v.parents, [1], `claim ${d.n} must depend on claim 1`);
      assert.equal(v.own, d.n);
      assert.notDeepEqual(v.parents, [d.n], `claim ${d.n} must not resolve to itself`);
    }
  });

  it('a dependent naming a non-1 parent resolves to that parent', () => {
    const v = classifyClaim('4. The method of claim 2, wherein the DASH manifest is segmented.');
    assert.deepEqual(v.parents, [2]);
    assert.equal(v.own, 4);
  });
});

describe('dependents reach the sidecar and the artifact, and the claims file NOWHERE', () => {
  const groups = [{ label: 'g1' }];
  const draftWith = [{
    prose: 'A method for X, comprising: a; b; and c.',
    dependents: [{ n: 2, text: 'The method of claim 1, wherein a is red.' }],
    grounded: [], dropped: [],
  }];
  const draftWithout = [{
    prose: 'A method for X, comprising: a; b; and c.',
    dependents: [], grounded: [], dropped: [],
  }];

  it('the sidecar carries them when present', () => {
    const s = buildAnchorSidecar(groups, draftWith, {});
    assert.deepEqual(s.claims[0].dependents, [{ n: 2, text: 'The method of claim 1, wherein a is red.', facets: 1 }]);
  });

  it('the sidecar omits the key entirely when there are none', () => {
    // Byte-identical to a pre-change sidecar, which is the compatibility test.
    const s = buildAnchorSidecar(groups, draftWithout, {});
    assert.ok(!('dependents' in s.claims[0]),
      'an absent key, not an empty array -- a no-dependent run must be unchanged');
  });

  it('element counts cover CLAIM 1 only', () => {
    // The regression that would silently inflate every element count: if a
    // dependent leaked into prose, splitClaimElements would count it.
    const s = buildAnchorSidecar(groups, draftWith, {});
    assert.equal(s.claims[0].elements.length, splitClaimElements('A method for X, comprising: a; b; and c.').length);
    assert.ok(!JSON.stringify(s.claims[0].elements).includes('red'));
  });

  it('the claims-file line is the independent claim, with no dependent text', () => {
    const s = buildAnchorSidecar(groups, draftWith, {});
    assert.equal(s.claims[0].claim, 'A method for X, comprising: a; b; and c.');
    assert.ok(!s.claims[0].claim.includes('red'));
  });
});

// ============================================================================
// pseudo-claims-shape-profile (2026-08-28)
// ============================================================================

describe('shape profiles: the population a draft should resemble', () => {
  it('every axis is a well-formed band (p10 <= median <= p90) and the litigated profile carries all nine', () => {
    for (const [name, p] of Object.entries(SHAPE_PROFILES)) {
      assert.ok(p.label && p.source, `${name} names its label and source`);
      for (const [k, a] of Object.entries(p.axes)) {
        assert.ok(a.p10 <= a.median && a.median <= a.p90, `${name}.${k}: ${a.p10} <= ${a.median} <= ${a.p90}`);
      }
    }
    assert.deepEqual(Object.keys(SHAPE_PROFILES.litigated.axes), ['words', 'coarse', 'fine', 'wordsPerRow', 'wherein', 'mechanism', 'dependents', 'modification', 'depth']);
    assert.equal(DEFAULT_SHAPE_PROFILE, 'litigated');
  });
  it('the prompt renders the MECHANISM count to keep and the dependent kinds -- no length or row target, no worked example', () => {
    // Measured 2026-08-28 (see shapeTargetLines): a row/word band as a target
    // cost mechanism elements in 58 of 97 groups. The prompt must not carry one.
    const lit = shapeTargetLines('litigated'), ai = shapeTargetLines('ai-ml');
    assert.match(lit, /NO length target/);
    assert.match(lit, /about 2 to 7 MECHANISM limitations, typically 4/);
    assert.match(lit, /about 7 dependent claims \(2 to 17\)/);
    assert.match(lit, /Never drop a limitation that carries the mechanism/);
    assert.doesNotMatch(lit, /\d+ to \d+ words/, 'no word band in the prompt');
    assert.doesNotMatch(lit, /\d+ to \d+ limitations, typically/, 'no row-count target in the prompt');
    assert.match(ai, /about 2 to 9 MECHANISM limitations, typically 5/);
    assert.notEqual(lit, ai);
    assert.equal(buildPseudoClaimSys(), PSEUDO_CLAIM_GENERATE_SYS, 'the exported constant is the default rendering');
    assert.equal(buildPseudoClaimSys('nope'), buildPseudoClaimSys('litigated'), 'an unknown name falls back to the default rendering');
    // randpat has no mechanism or words axis: it falls back to the row range with the same "never drop" rule, no undefined.
    const rp = shapeTargetLines('randpat');
    assert.doesNotMatch(rp, /undefined|NaN|words/);
    assert.match(rp, /commonly runs 5 to 14 limitations/);
    assert.match(rp, /Never drop a limitation/);
  });
});

describe('shape report: where a draft sits, per axis, with the mechanism count as the axis that matters', () => {
  const GOOD = 'A method for retrieving documents relevant to a query, comprising: receiving an input text; assigning a weight to each text term based on a term frequency table; forming a local index of the weighted terms; matching the local index against a reference index of documents using a cosine similarity; ranking the matched documents by the similarity; and outputting the ranked documents.';
  const DEPS = [
    { n: 2, text: 'The method of claim 1, wherein the weight is a TF-IDF weight.' },
    { n: 3, text: 'The method of claim 1, further comprising caching the local index.' },
    { n: 4, text: 'The method of claim 2, wherein the term frequency table is built per document.' },
  ];
  it('scores every axis against the profile and classifies the dependents', () => {
    const s = shapeReport(GOOD, DEPS, 'litigated');
    assert.equal(s.profile, 'litigated');
    assert.equal(s.axes.dependents.value, 3);
    assert.deepEqual(s.dependentKinds, { MODIFICATION: 2, ADDITION: 1, other: 0 });
    assert.equal(s.axes.modification.value, 0.67);
    assert.equal(s.axes.depth.value, 2, 'claim 4 depends on claim 2');
    assert.ok(s.mechanism >= 3, `mechanism elements: ${s.mechanism}`);
    assert.ok(s.axes.fine.inBand && s.axes.mechanism.inBand);
    assert.ok(typeof s.shapeDistance === 'number');
    assert.match(shapeLine(s), /^_Shape vs litigated: \d+ words \(146, band 85-257\) · \d+ rows \(6, band 4-11\) · mechanism \d+ \/ generic \d+/);
  });
  it('a long, over-split, ADDITION-heavy draft is flagged on words, rows and kind', () => {
    const rows = Array.from({ length: 12 }, (_, i) => `performing operation number ${i + 1} on the data structure with a plurality of parameters and a plurality of configuration values selected from a table of values`);
    const long = `A method comprising: ${rows.join('; ')}.`;
    const deps = Array.from({ length: 4 }, (_, i) => ({ n: i + 2, text: `The method of claim 1, further comprising step ${i + 1}.` }));
    const s = shapeReport(long, deps, 'litigated');
    assert.ok(s.axes.words.value > 257 && !s.axes.words.inBand, `words ${s.axes.words.value}`);
    assert.ok(s.axes.fine.value >= 12 && !s.axes.fine.inBand, `rows ${s.axes.fine.value}`);
    assert.equal(s.axes.modification.value, 0);
    assert.equal(s.axes.modification.inBand, false, 'four additions and no narrowing is outside the population');
    assert.ok(s.flags.some((f) => /^words /.test(f)) && s.flags.some((f) => /^fine /.test(f)) && s.flags.some((f) => /^modification /.test(f)), s.flags.join(' | '));
  });
  it('a claim that is all bookends is shape without mechanism, and says so', () => {
    const s = shapeReport('A method comprising: receiving an input; storing the input in a memory; and outputting the input.', [], 'litigated');
    assert.ok(s.mechanism < 2);
    assert.ok(s.flags.some((f) => /shape without mechanism/.test(f)));
    assert.match(shapeLine(s), /\*\*only \d mechanism element\(s\): shape without mechanism\*\*/);
  });
  it('drafted none ([]) is scored as zero dependents; unknown (null) leaves the dependent axes unscored', () => {
    const none = shapeReport(GOOD, [], 'litigated');
    assert.equal(none.axes.dependents.value, 0);
    assert.equal(none.axes.dependents.inBand, false, 'zero dependents is outside every population');
    assert.equal(none.axes.modification.inBand, null);
    assert.equal(none.axes.depth.inBand, null);
    const unknown = shapeReport(GOOD, null, 'litigated');
    assert.equal(unknown.axes.dependents.value, null);
    assert.equal(unknown.axes.dependents.inBand, null);
    assert.match(shapeLine(unknown), /dependents unknown/);
  });
  it('the litigated population scores inside its own bands (calibration, 2026-08-28)', () => {
    const recs = fs.readFileSync(new URL('./fixtures/litigated-claim1-structure.jsonl', import.meta.url), 'utf8')
      .split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
    const rs = recs.map((r) => shapeReport(r.text, null, 'litigated'));
    const inAll = rs.filter((s) => s.inBandAll).length / rs.length;
    const dist = rs.map((s) => s.shapeDistance).sort((a, b) => a - b);
    assert.ok(rs.length >= 300, `fixture loaded: ${rs.length}`);
    assert.ok(inAll >= 0.35, `share inside the band on every scored axis: ${inAll.toFixed(2)}`);
    assert.ok(dist[Math.floor(dist.length / 2)] <= 0.4, `median shape distance ${dist[Math.floor(dist.length / 2)]}`);
    for (const k of ['words', 'fine', 'mechanism']) {
      const share = rs.filter((s) => s.axes[k].inBand).length / rs.length;
      assert.ok(share >= 0.7, `${k}: ${(100 * share).toFixed(0)}% inside its own p10-p90`);
    }
  });
});

describe('candidate groups are ranked by mechanism vocabulary before drafting', () => {
  it('a generic-surface retriever group scores higher (more generic) than a mechanism group', () => {
    const generic = groupGenericity({ label: 'similarity (similarity_search_with_score_by_vector)', purpose: '', specs: ['a.py@VectorStore::similarity_search_with_score_by_vector', 'b.py@Retriever::_get_relevant_documents'] });
    const mech = groupGenericity({ label: 'suffix tree index', purpose: 'build a suffix automaton over token streams', specs: ['st.py@SuffixAutomaton::extend', 'st.py@SuffixAutomaton::longest_repeated_substring'] });
    assert.ok(generic.score > mech.score, `${generic.score} vs ${mech.score}`);
    assert.ok(mech.rareWords.includes('suffix'));
  });
});

describe('the sidecar carries the shape report only when one was computed', () => {
  it('present when the draft has one; absent otherwise (byte-identical to before for old drafts)', () => {
    const groups = [{ label: 'g', specs: ['a.py@f'] }];
    const prose = 'A method for X, comprising: a; b; and c.';
    const shape = shapeReport(prose, [], 'litigated');
    const withShape = buildAnchorSidecar(groups, [{ prose, dependents: [], grounded: [], dropped: [], shape }], {});
    const without = buildAnchorSidecar(groups, [{ prose, dependents: [], grounded: [], dropped: [] }], {});
    assert.equal(withShape.claims[0].shape.profile, 'litigated');
    assert.ok(!('shape' in without.claims[0]));
  });
});

// candidates-stderr-quiet: the echo pairs go into the FILE that gets
// hand-pruned, stderr gets one line (the pairs under --verbose), and stdout
// gets the success line. Groups are shaped as groupMechanisms emits them
// ({label, ids:Set, members:[{id, file, name}]}); the one pair below is what
// echoPairs finds -- two groups whose dominant file is the same.
function echoFixture() {
  const m = (id, file) => ({ id, file, name: `f${id}`, bare: `f${id}` });
  const g = (label, members) => ({ label, ids: new Set(members.map((x) => x.id)), members });
  const groups = [
    g('[file] render.js', [m(1, 'src/render.js'), m(2, 'src/render.js'), m(3, 'src/render.js')]),
    g('render ~ paint', [m(4, 'src/render.js'), m(5, 'src/render.js')]),
    g('parse', [m(6, 'src/parse.js'), m(7, 'src/parse.js')]),
  ];
  // 9 candidates over 3 files; 7 grouped (78%), other.js in no group.
  const funcs = [...groups.flatMap((x) => x.members), m(8, 'src/other.js'), m(9, 'src/other.js')];
  return { groups, funcs, mode: 'multi' };
}

function withCapturedStderr(fn) {
  const real = console.error;
  const lines = [];
  console.error = (...a) => { lines.push(a.join(' ')); };
  try { fn(); } finally { console.error = real; }
  return lines;
}

describe('candidates: the echo pairs land in the file, beneath the header', () => {
  it('one `#   host ~ echo (file)` line per pair, under a count line', () => {
    const block = echoBlock(echoFixture().groups);
    assert.match(block[0], /^# echo pairs \(1\)/);
    assert.ok(block.every((l) => l.startsWith('#')), 'every line is a comment');
    assert.ok(block.includes('#   [file] render.js ~ render ~ paint (src/render.js)'), block.join('\n'));
  });

  it('no pairs, no block; the text comes back byte-identical', () => {
    const { groups } = echoFixture();
    assert.deepEqual(echoBlock([groups[2]]), []);
    const text = '# header\n\n# parse  (2 fns)\nsrc/parse.js@f6\n';
    assert.equal(withEchoBlock(text, [groups[2]]), text);
  });

  it('is inserted at the end of the header run, before the first group', () => {
    const { groups } = echoFixture();
    const text = '# mechanism-grouper  index=x\n# coverage: 7/9\n\n# [file] render.js  (3 fns)\nsrc/render.js@f1\n';
    const out = withEchoBlock(text, groups).split('\n');
    const echoAt = out.findIndex((l) => l.startsWith('# echo pairs'));
    const blankAt = out.findIndex((l) => l === '');
    assert.ok(echoAt > 1 && echoAt < blankAt, `echo block at ${echoAt}, first blank at ${blankAt}`);
    assert.equal(out[out.length - 2], 'src/render.js@f1', 'anchors after the header are untouched');
  });

  it('survives the round trip: read back as @file, the echo lines own no anchors and are dropped', () => {
    const { groups } = echoFixture();
    const text = '# mechanism-grouper  index=x\n\n# [file] render.js  (3 fns)\nsrc/render.js@f1\n\n# parse  (2 fns)\nsrc/parse.js@f6\n';
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-echo-'));
    const file = path.join(dir, 'cand.lst');
    fs.writeFileSync(file, withEchoBlock(text, groups), 'utf8');
    try {
      const back = collectAnchorGroups('@' + file);
      assert.deepEqual(back.map((g) => g.label), ['[file] render.js', 'parse']);
      assert.deepEqual(back.map((g) => g.specs), [['src/render.js@f1'], ['src/parse.js@f6']]);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('candidates: the console says what was written, once', () => {
  it('stdout success line carries the counts the file\'s coverage line carries', () => {
    const r = echoFixture();
    assert.deepEqual(candidatesSummary(r), { groups: 3, grouped: 7, candidates: 9, pct: 78, filesRepresented: 2, files: 3 });
    assert.equal(candidatesWroteLine(r, 'out.lst'), 'Wrote 3 candidate group(s) (78% of 9 candidates, 2 of 3 files) to out.lst');
    assert.equal(candidatesWroteLine(r, 'out.lst', { ranked: true }), 'Wrote 3 ranked candidate group(s) (78% of 9 candidates, 2 of 3 files) to out.lst');
    // No candidate roster (ground-truth / stub paths): the share is omitted, not 0%.
    assert.equal(candidatesWroteLine({ groups: r.groups }, 'out.lst'), 'Wrote 3 candidate group(s) to out.lst');
  });

  it('stderr: one summary line by default, the per-pair lines under --verbose, nothing when there are none', () => {
    const { groups } = echoFixture();
    assert.deepEqual(withCapturedStderr(() => reportEchoes(groups, { outPath: 'out.lst' })),
      ['# 1 echo pair(s) noted in out.lst (--verbose lists them)']);
    assert.deepEqual(withCapturedStderr(() => reportEchoes(groups, { outPath: 'out.lst', verbose: true })),
      ['# echo: [file] render.js ~ render ~ paint (src/render.js)']);
    assert.deepEqual(withCapturedStderr(() => reportEchoes([groups[2]], { outPath: 'out.lst' })), []);
  });
});

import { PSEUDO_SYS_DEPENDENTS as _psdeps } from '../src/commands/pseudo-claims.js';

describe('pseudo-dep-tightening: the drafter instruction', () => {
  it('requires exactly one element and one species per dependent, and forbids bundles', () => {
    assert.ok(/EXACTLY ONE element/.test(_psdeps));
    assert.ok(/never a bundle/.test(_psdeps));
    assert.ok(/deeper chain/.test(_psdeps), 'the chain alternative is offered, not just prohibition');
  });
});

import { buildPseudoClaimSys as _bpcs, SHAPE_PROFILES as _shp, formRulesText as _fr, FORM_RULES_MODES as _frm } from '../src/commands/pseudo-claims.js';

describe('pseudo-claims-statutory-class: prompt and profile', () => {
  it('the system-class prompt carries the apparatus example and the class-given line', () => {
    const sys = _bpcs('litigated-system', 'system');
    assert.ok(/GIVEN: SYSTEM/.test(sys));
    assert.ok(/processor\s+configured to/i.test(sys));
    assert.ok(/further configured to/.test(sys), 'apparatus dependent form shown');
  });
  it('the method prompt is the given-class method form', () => {
    const m = _bpcs('litigated', 'method');
    assert.ok(/GIVEN: METHOD/.test(m));
    assert.ok(/A method for X, comprising/.test(m));
  });
  it('the litigated-system profile exists with its own measured bands', () => {
    const p = _shp['litigated-system'];
    assert.ok(p && p.axes.mechanism && p.axes.words);
    assert.equal(p.axes.wherein.median, 1, 'system claims carry a wherein at median, unlike method (0)');
  });
});

// residue-mechanism-hint (2026-10-25): a residue's purpose is built from its
// own members, and tells the drafter so, instead of carrying the file header
// that made four residue claims open on "drafting pseudo-claims".
import { harvestPurpose as _hp } from '../src/commands/pseudo-claims.js';
describe('harvestPurpose on a residue group', () => {
  const comments = {
    'src/x.js': [{ line: 1, text: 'x.js -- the module header: drafts illustrative claims from evidence packs.' }],
    alphaThing: [{ line: 12, text: 'normalizes an anchor reference' }],
    betaThing: [{ line: 30, text: 'resolves an indexed file by suffix' }],
  };
  const index = { buildDigest: (target) => ({ comments: comments[target] || [] }) };
  const members = [
    { file: 'src/x.js', name: 'alphaThing', bare: 'alphaThing' },
    { file: 'src/x.js', name: 'betaThing', bare: 'betaThing' },
    { file: 'src/x.js', name: 'gammaThing', bare: 'gammaThing' },
  ];
  it('a whole-file label keeps the file header', () => {
    assert.match(_hp(index, '[file] x.js', members), /the module header/);
  });
  it('a "/ rest" label gets a hint built from its members, not the file header', () => {
    const p = _hp(index, '[file] x.js / rest', members, { file: 'src/x.js', total: 10, taken: 7 });
    assert.match(p, /^the remainder of x\.js after other seeds took 7 of its 10 functions/);
    assert.match(p, /draft what these functions do/);
    assert.match(p, /alphaThing, betaThing, gammaThing/);
    assert.match(p, /normalizes an anchor reference/);
    assert.doesNotMatch(p, /the module header/);
  });
  it('a split of a residue is a residue, and without the record it still says it is a remainder', () => {
    const p = _hp(index, '[file] x.js / rest / other', members);
    assert.match(p, /^the remainder of x\.js after other seeds took part of it/);
    assert.doesNotMatch(p, /the module header/);
  });
});

// pack-budget-command-groups (2026-10-25): a group whose anchors do not fit
// the 24,000-character pack at full length used to draft from its first few
// members at 8,000 each and none of the rest ("packed 9 of 40; 31 omitted" on
// [cmd] --pseudo-claims after the depth-two closure). --pack-fill even (the
// default) spends the budget evenly; --pack-fill first is the old rule.
import { buildPack as _bp, packDisclosure as _pd, packBudgetFromArgs as _pbfa, cutOutline as _co, wrapMarker as _wm, antecedentCheck as _ac, antecedentLine as _al, resultClause as _rc, resultClauseLine as _rcl, resultClauseRunLine as _rcr, PACK_TOTAL_CHARS as _ptc, PACK_PER_ANCHOR_CHARS as _ppa, PACK_MIN_ANCHOR_CHARS as _pma } from '../src/commands/pseudo-claims.js';
describe('the evidence pack budget: even fill and first fill', () => {
  const anchor = (i, chars) => ({ spec: `a.js@f${i}`, filepath: 'a.js', name: `f${i}`, start: 1, end: 9, kind: 'func', source: 'x'.repeat(chars) });
  const many = (n, chars) => Array.from({ length: n }, (_, i) => anchor(i, chars));
  it('a group that fits is packed as before, whole, with nothing shortened', () => {
    const r = _bp(many(3, 1000));
    assert.equal(r.mode, 'full');
    assert.equal(r.droppedForBudget, 0);
    assert.deepEqual(r.truncatedAnchors, []);
    assert.equal(r.shortened, 0);
    assert.equal((r.pack.match(/a\.js@f\d/g) || []).length, 3);
  });
  it('even: anchors that do not fit are all packed, each cut to the same allowance', () => {
    const r = _bp(many(10, 5000));
    assert.equal(r.mode, 'evened');
    assert.equal(r.allowance, Math.floor(_ptc / 10));
    assert.equal(r.droppedForBudget, 0, 'none omitted');
    assert.equal(r.shortened, 10);
    assert.equal(r.truncatedAnchors.length, 10);
    assert.equal((r.pack.match(/a\.js@f\d/g) || []).length, 10);
    assert.ok(!r.pack.includes('x'.repeat(r.allowance + 1)), 'no body longer than the allowance');
  });
  it('even: the floor holds at many members, and only then does the tail drop', () => {
    const r = _bp(many(60, 1000));
    assert.equal(r.mode, 'evened');
    assert.equal(r.allowance, _pma);
    assert.equal(r.droppedForBudget, 60 - Math.floor(_ptc / _pma), 'the tail past the total drops at the floor');
    assert.ok(r.allowance < _ppa);
  });
  it('first: the old rule, first anchors at full length and the rest omitted', () => {
    const r = _bp(many(10, 5000), { fill: 'first' });
    assert.equal(r.mode, 'first');
    assert.equal(r.droppedForBudget, 5);
    assert.deepEqual(r.truncatedAnchors, [], 'nothing over the 8,000 cap here');
    assert.equal((r.pack.match(/a\.js@f\d/g) || []).length, 5);
  });
  it('the pack line says which rule applied and what it cost', () => {
    const ev = _bp(many(10, 5000));
    const line = _pd({ resolved: many(10, 5000), ...ev });
    assert.match(line, /packed 10 of 10 resolved anchor\(s\); evened to 2,400 characters each, 10 shortened/);
    const fi = _bp(many(10, 5000), { fill: 'first' });
    assert.match(_pd({ resolved: many(10, 5000), ...fi }), /packed 5 of 10 resolved anchor\(s\); 5 omitted for the pack budget/);
    assert.equal(_pd({ resolved: many(3, 1000), ..._bp(many(3, 1000)) }), '', 'a pack that fit says nothing');
  });
  // pseudo-claims-pack-budget-flag (2026-10-31): the two bounds are a flag
  // pair (--pack-budget, --pack-anchor) with the constants as defaults.
  it('without the options the pack is built on the constants, and the result names them', () => {
    const r = _bp(many(10, 5000));
    assert.equal(r.total, _ptc);
    assert.equal(r.perAnchor, _ppa);
  });
  it('even fill honors a custom budget: the allowance is the total over the members, capped per anchor', () => {
    assert.equal(_bp(many(10, 5000), { total: 60000, perAnchor: 12000 }).mode, 'full', 'ten 5,000-char anchors fit 60,000');
    const e = _bp(many(10, 5000), { total: 30000, perAnchor: 12000 });
    assert.equal(e.mode, 'evened');
    assert.equal(e.allowance, 3000);
    assert.equal(e.shortened, 10);
    const c = _bp(many(3, 20000), { total: 30000, perAnchor: 9000 });
    assert.equal(c.allowance, 9000, 'the per-anchor cap binds before the even share (10,000)');
    assert.equal(c.total, 30000);
    assert.equal(c.perAnchor, 9000);
  });
  it('a larger per-anchor cap lets a long member through whole', () => {
    const d = _bp([anchor(0, 10000)]);
    assert.deepEqual(d.truncatedAnchors, ['a.js@f0'], 'the default cap cuts a 10,000-char member');
    const r = _bp([anchor(0, 10000)], { total: 24000, perAnchor: 12000 });
    assert.equal(r.mode, 'full');
    assert.deepEqual(r.truncatedAnchors, []);
    assert.ok(r.pack.includes('x'.repeat(10000)), 'the whole body is in the pack');
  });
  it('first fill spends a custom total and omits the rest', () => {
    const r = _bp(many(10, 5000), { fill: 'first', total: 12000, perAnchor: 8000 });
    assert.equal(r.mode, 'first');
    assert.equal((r.pack.match(/a\.js@f\d/g) || []).length, 3, 'the third anchor starts under the total and is packed whole');
    assert.equal(r.droppedForBudget, 7);
  });
  it('packBudgetFromArgs: the constants without the options, the options when given, two errors naming both', () => {
    assert.deepEqual(_pbfa({}), { total: _ptc, perAnchor: _ppa });
    assert.deepEqual(_pbfa({ pack_budget: null, pack_anchor: null }), { total: _ptc, perAnchor: _ppa });
    assert.deepEqual(_pbfa({ pack_budget: 48000, pack_anchor: 16000 }), { total: 48000, perAnchor: 16000 });
    assert.deepEqual(_pbfa({ pack_budget: '48000' }), { total: 48000, perAnchor: _ppa }, 'a string from the parser is accepted');
    assert.throws(() => _pbfa({ pack_budget: 0 }), /--pack-budget must be a positive integer.*--pack-anchor the per-anchor cap/);
    assert.throws(() => _pbfa({ pack_anchor: -5 }), /--pack-anchor must be a positive integer/);
    assert.throws(() => _pbfa({ pack_anchor: 2.5 }), /--pack-anchor must be a positive integer/);
    assert.throws(() => _pbfa({ pack_budget: 4000 }), /--pack-anchor \(8,000\) must not exceed --pack-budget \(4,000\)/);
  });
});

// pseudo-claims-pack-cut-outline (2026-10-31): a cut code member's marker goes
// on to outline the part not shown from the function's own section comments,
// one entry per comment block at the body's indentation, paid for from the head.
describe('the cut marker outlines the part not shown', () => {
  // A function with headings at the body's indentation, a continuation line,
  // a nested comment, a rule with no words, and a doc comment above the def.
  const fn = [
    '// doc comment above the definition',
    'export function big(a) {',
    '  const x = 1;',
    '  // 1) FIRST part — the opening',
    '  // continues the first note',
    '  doThing(x);',
    '  if (a) {',
    '    // nested: not a heading',
    '    more();',
    '  }',
    '  // ----------',
    '  // 2) SECOND part',
    '  evenMore();',
    '  // 3) THIRD part',
    '  return x;',
    '}',
  ].join('\n');
  it('one entry per block at the body indentation, numbered from startLine; nested comments, continuations and rules skipped', () => {
    const o = _co(fn, 60, { startLine: 10 });
    assert.equal(o.text, 'Later in this function: L13 1) FIRST part — the opening; L21 2) SECOND part; L23 3) THIRD part');
    assert.equal(o.blocks, 3);
    assert.equal(o.found, 3);
  });
  it('a block shown before the cut is not listed; nothing beyond the cut gives no outline', () => {
    assert.equal(_co(fn, 200, { startLine: 10 }).text, 'Later in this function: L21 2) SECOND part; L23 3) THIRD part');
    assert.deepEqual(_co(fn, 5000), { text: '', blocks: 0, found: 0 });
    assert.deepEqual(_co('x'.repeat(5000), 100), { text: '', blocks: 0, found: 0 }, 'no definition, no body');
  });
  it('a tight budget shortens each entry so more blocks fit, and never passes maxChars', () => {
    const wide = _co(fn, 60, { maxChars: 400 });
    const tight = _co(fn, 60, { maxChars: 80 });
    assert.ok(tight.text.length <= 80, tight.text);
    assert.ok(tight.blocks >= 2, `at 80 chars two shortened entries fit: ${tight.text}`);
    assert.match(tight.text, /L4 1\) FIRST part[^;]*…; L12 2\) SECOND part/);
    assert.equal(wide.blocks, 3);
  });
  it('in the pack, the outline is paid for from the head: head + outline = allowance, the marker says so, and a plain function keeps the plain marker', () => {
    const big = fn.replace('  const x = 1;', `  const x = 1;\n${'  pad();\n'.repeat(60)}`);
    const a = { spec: 'a.js@big', filepath: 'a.js', name: 'big', start: 100, end: 160, sourceStart: 99, kind: 'func', source: big };
    const r = _bp([a], { total: 300, perAnchor: 300 });
    assert.equal(r.mode, 'full');
    assert.deepEqual(r.truncatedAnchors, ['a.js@big']);
    const body = r.pack.split('\n').slice(2).join('\n');          // after the header and the fence
    const headText = body.slice(0, body.indexOf('\n// …'));
    const outline = _co(big, 300, { startLine: 99, maxChars: 100 });
    assert.ok(outline.text, 'the fixture has headings beyond the cut');
    assert.equal(headText.length + outline.text.length, 300, 'the outline is counted against the allowance');
    assert.match(r.pack, /\[truncated for evidence-pack budget\. Later in this function: L\d+ /);
    const firstIdx = big.split('\n').findIndex((l) => l.includes('1) FIRST part'));
    assert.match(r.pack, new RegExp(`L${99 + firstIdx} 1\\) FIRST part`), 'numbered from sourceStart (99), not the symbol start (100)');
    const plain = _bp([{ ...a, source: 'x'.repeat(5000) }], { total: 300, perAnchor: 300 });
    assert.match(plain.pack, /\/\/ … \[truncated for evidence-pack budget\]$/m);
  });
  it('evened mode: cut at (allowance − outline) chars with the remainder counted, then the outline', () => {
    const big = fn.replace('  const x = 1;', `  const x = 1;\n${'  pad();\n'.repeat(400)}`);
    const anchors = Array.from({ length: 10 }, (_, i) => ({ spec: `a.js@f${i}`, filepath: 'a.js', name: `f${i}`, start: 1, end: 9, kind: 'func', source: big }));
    const r = _bp(anchors);
    assert.equal(r.mode, 'evened');
    assert.equal(r.allowance, 2400);
    const m = r.pack.match(/\[cut at (\d+) chars; (\d+) more\. Later in this function: /);
    assert.ok(m, 'the evened marker carries the outline');
    assert.equal(Number(m[1]) + Number(m[2]), big.length);
    assert.ok(Number(m[1]) < 2400 && Number(m[1]) >= 2400 - 400);
  });
  it('wrapMarker folds a long marker into // lines under the width', () => {
    const w = _wm(`[cut at 702 chars; 19396 more. ${'word '.repeat(60)}]`);
    const ls = w.split('\n');
    assert.ok(ls.length > 2);
    assert.ok(ls.every((l) => l.startsWith('// ') && l.length <= 88), ls.join('|'));
    assert.ok(ls[0].startsWith('// … [cut at'));
  });
});

// pseudo-claims-grounder-scorer-antecedent-preamble, Part 2 (2026-10-31): the
// grounder's two fallbacks, a folded path and a constant cited by name.
describe('grounder fallbacks: a folded path and a constant cited by name', () => {
  const files = { 'src/commands/pseudo-claims.js': ['parseLineAnchor', 'buildAnchorSidecar'], 'src/core/ai-overview.js': ['overviewPrompt'] };
  const matcher = (name, hint) => {
    const out = [];
    for (const [fp, fns] of Object.entries(files)) {
      if (hint && !(fp === hint || fp.endsWith(`/${hint}`))) continue;
      if (fns.includes(name)) out.push({ filepath: fp, name, start: 10, end: 20 });
    }
    return out;
  };
  const idx = { findFunctionMatches: matcher, fileLines: new Map([['src/commands/pseudo-claims.js', []], ['src/core/ai-overview.js', []], ['src/core/pseudo_claims_legacy.js', []]]) };
  const constants = [{ kind: 'constant', filepath: 'src/core/ai-overview.js', constName: 'AI_OVERVIEW_PROMPT', start: 30, end: 60, spec: 'src/core/ai-overview.js@L30-60' }];
  it('a cited path that resolves to nothing is retried with _ and - folded, on exactly one indexed file; a name in no file stays dropped', () => {
    const { grounded, dropped } = groundAnchors(idx, [
      { file: 'src/commands/pseudo_claims.js', func: 'parseLineAnchor', element: 'e1', shape: 'at-func' },
      { file: 'pseudo_claims.js', func: 'buildAnchorSidecar', element: 'e2' },
      { file: 'src/commands/pseudo_claims.js', func: 'fileHeader', element: 'e3' },
    ]);
    assert.equal(grounded.length, 2);
    assert.equal(grounded[0].file, 'src/commands/pseudo-claims.js');
    assert.equal(grounded[0].grounding, 'path-folded');
    assert.equal(grounded[0].citedFile, 'src/commands/pseudo_claims.js');
    assert.equal(grounded[0].shape, 'at-func');
    assert.equal(grounded[1].func, 'buildAnchorSidecar');
    assert.equal(dropped.length, 1);
    assert.equal(dropped[0].reason, 'cited function not found in index', 'a name in no indexed file stays dropped');
  });
  it('a folded path matching two indexed files is dropped with the count, not guessed', () => {
    const two = { ...idx, fileLines: new Map([...idx.fileLines, ['test/pseudo-claims.js', []]]) };
    const { grounded, dropped } = groundAnchors(two, [{ file: 'pseudo_claims.js', func: 'parseLineAnchor', element: 'e' }]);
    assert.equal(grounded.length, 0);
    assert.match(dropped[0].reason, /matches 2 indexed files with _ and - folded/);
  });
  it('a constant cited by name grounds to the constant the pack carried, labelled as a constant; one the pack did not carry is dropped', () => {
    const { grounded, dropped } = groundAnchors(idx, [
      { file: 'ai-overview.js', func: 'AI_OVERVIEW_PROMPT', element: 'the prompt', shape: 'at-func' },
      { file: 'src/core/ai-overview.js', func: 'QUESTIONS_RULE', element: 'x' },
    ], { resolved: constants });
    assert.equal(grounded.length, 1);
    assert.deepEqual([grounded[0].kind, grounded[0].constName, grounded[0].start, grounded[0].end, grounded[0].grounding, grounded[0].file, grounded[0].shape],
      ['constant', 'AI_OVERVIEW_PROMPT', 30, 60, 'constant-name', 'src/core/ai-overview.js', 'at-func']);
    assert.equal(dropped.length, 1);
    assert.equal(groundAnchors(idx, [{ file: 'ai-overview.js', func: 'AI_OVERVIEW_PROMPT', element: 'p' }]).grounded.length, 0, 'without the pack the name is a function that is not there');
  });
  it('an exact function match wins over both fallbacks and carries no grounding mark', () => {
    const { grounded } = groundAnchors(idx, [{ file: 'src/commands/pseudo-claims.js', func: 'parseLineAnchor', element: 'e' }], { resolved: constants });
    assert.equal(grounded.length, 1);
    assert.equal(grounded[0].grounding, undefined);
  });
});

// pseudo-claims-grounder-scorer-antecedent-preamble, Parts 3 and 4 (2026-10-31):
// the two prompt rules, and the antecedent check that reports the first.
describe('antecedent basis: the prompt rule and the check', () => {
  it('the prompt carries both rules in every class and in the schema form', () => {
    for (const sys of [_bpcs(), _bpcs('litigated', 'system'), _bpcs('ai-ml', 'apparatus'), _bpcs('litigated', 'method', { schema: true })]) {
      assert.match(sys, /ANTECEDENT BASIS: introduce each component or step ONCE with "a" or "an"/);
      assert.match(sys, /NO EXAMPLE INSIDE AN ELEMENT/);
      assert.match(sys, /The PREAMBLE states the PURPOSE of the mechanism in plain words/);
    }
  });
  const dirty = 'A method of filtering widgets, comprising: receiving a catalog of widgets; discarding the widgets whose weight exceeds the threshold weight; and writing the ledger.';
  const clean = 'A method of filtering widgets, comprising: receiving a catalog of widgets, each widget having a weight; reading a threshold weight for the widgets from a configuration file; discarding each widget whose weight exceeds the threshold weight; and ranking the remaining widgets by the weight.';
  it('flags "the X" with no earlier introduction and an element that refers back to nothing', () => {
    const r = _ac(dirty);
    assert.deepEqual(r.unintroduced, [{ phrase: 'the threshold weight', where: 'element 2' }, { phrase: 'the ledger', where: 'element 3' }]);
    assert.deepEqual(r.disconnected, ['element 3']);
    assert.equal(r.elements, 3);
  });
  it('a claim that introduces once and refers back is clean; "a catalog of widgets" introduces "the widgets"', () => {
    const r = _ac(clean);
    assert.deepEqual(r.unintroduced, []);
    assert.deepEqual(r.disconnected, []);
    assert.match(_al(clean), /^_Antecedent basis: clean/);
  });
  it('dependents are checked against claim 1; "the method of claim 1" is not a reference', () => {
    const r = _ac(clean, [{ n: 2, text: 'The method of claim 1, wherein the threshold weight defaults to forty.' }, { n: 3, text: 'The method of claim 1, wherein the cache is cleared after the ranking.' }]);
    assert.deepEqual(r.unintroduced, [{ phrase: 'the cache', where: 'dependent 3' }]);
    assert.match(_al(dirty), /^_Antecedent basis: 2 unintroduced \("the threshold weight" in element 2; "the ledger" in element 3\); 1 element\(s\) refer to nothing earlier \(element 3\)\./);
  });
});

// pseudo-claims-purpose-preamble-and-whereby (2026-11-01): the purpose preamble
// and the optional closing "whereby" clause as prompt rules, the clause shown in
// every format line, and the report line that counts it against the population.
describe('purpose preamble and the whereby clause: the prompt rules and the report', () => {
  it('every class and the schema form carry both rules; the format lines show the optional clause', () => {
    for (const sys of [_bpcs(), _bpcs('litigated', 'system'), _bpcs('ai-ml', 'apparatus'), _bpcs('litigated', 'crm'), _bpcs('litigated', 'method', { schema: true })]) {
      assert.match(sys, /never the code's activity restated as a gerund/);
      assert.match(sys, /WHEREBY: when the recited elements together bring about a result/);
      assert.match(sys, /about one claim 1 in six/);
    }
    for (const cls of ['method', 'system', 'apparatus', 'crm']) assert.match(_bpcs('litigated', cls), /\[, whereby <result>\]/);
    assert.match(_bpcs('litigated', 'method', { schema: true }), /whereby — the closing result clause of CLAIM 1/);
  });
  // hof-one-command (2026-11-03): --form-rules 2026-10 is the prompt before d3716a9.
  it('--form-rules 2026-10 drops the purpose preamble and the whereby rule in every class and the schema form; the default is byte-identical to before', () => {
    for (const cls of ['method', 'system', 'apparatus', 'crm']) {
      const old = _bpcs('litigated', cls, { formRules: '2026-10' });
      assert.match(old, /ANTECEDENT BASIS: introduce each component or step ONCE/);
      assert.match(old, /NO EXAMPLE INSIDE AN ELEMENT/);
      assert.doesNotMatch(old, /PREAMBLE states the PURPOSE/);
      assert.doesNotMatch(old, /WHEREBY:/);
      assert.doesNotMatch(old, /\[, whereby <result>\]/, 'the format line shows no optional clause either');
      assert.notEqual(old, _bpcs('litigated', cls));
    }
    const oldSchema = _bpcs('litigated', 'method', { schema: true, formRules: '2026-10' });
    assert.doesNotMatch(oldSchema, /WHEREBY:|PREAMBLE states the PURPOSE/);
    assert.match(oldSchema, /whereby — an empty string; this draft ends on its last element/, 'the field stays in the schema; the instruction to fill it is gone');
    assert.doesNotMatch(oldSchema, /whereby — the closing result clause/);
    assert.equal(_bpcs('litigated', 'method', { formRules: 'current' }), _bpcs(), 'current is the default');
    assert.equal(_bpcs('litigated', 'method', { formRules: 'nonsense' }), _bpcs(), 'an unknown mode renders the current rules, never an emptied set');
    assert.equal(_fr('current'), _fr(), 'the exported constant is the current rendering');
    assert.ok(_fr('current').startsWith(_fr('2026-10').slice(0, 60)), 'both begin with the antecedent rule');
    assert.deepEqual(_frm, ['current', '2026-10']);
  });
  const closed = 'A method of keeping two replicas consistent while one is unreachable, comprising: receiving a log entry; appending the log entry to a queue; and replaying the queue when the replica returns, whereby no log entry is lost while the replica is unreachable.';
  const open = 'A method of keeping two replicas consistent, comprising: receiving a log entry such that it is timestamped; appending the log entry to a queue; and replaying the queue.';
  it('resultClause reads the clause that closes claim 1, and nothing from an earlier element', () => {
    assert.deepEqual(_rc(closed), { kind: 'whereby', text: 'whereby no log entry is lost while the replica is unreachable' });
    assert.equal(_rc(open), null, 'a "such that" inside an earlier element is not a closing clause');
    assert.match(_rcl(closed), /^_Result clause \(non-limiting\): "whereby no log entry is lost/);
    assert.match(_rcl(open), /^_Result clause: none/);
  });
  it('the run line states the drafts’ rate beside the population’s, dated', () => {
    const line = _rcr(3, 2, 20);
    assert.match(line, /3 of 20 draft\(s\) close claim 1 on one \("whereby" in 2\)/);
    assert.match(line, /380 litigated claim 1s close on one in 7% \(28 of 380, "whereby" itself in 13\), measured 2026-11-01/);
  });
});

// pseudo-claims-anchor-notation-count (2026-10-25): normalizeAnchorRef labels
// every parsed ref with its notation shape, but groundAnchors rebuilt each
// grounded record from named fields and lost it, so the artifact's "Anchor
// notations seen" line read "unknown N" on every run and the reader learned
// to skip the one line whose job is to be noticed.
describe('grounded anchors keep their notation shape', () => {
  const idx = {
    findFunctionMatches: () => [{ filepath: 'src/a.js', name: 'fn', start: 10, end: 20 }],
    fileLines: new Map([['docs/x.md', ['a', 'b', 'c', 'd', 'e']]]),
  };
  const tally = (grounded, dropped) => {
    const m = new Map();
    for (const a of [...grounded, ...dropped]) { const k = a.shape || 'unknown'; m.set(k, (m.get(k) || 0) + 1); }
    return Object.fromEntries(m);
  };
  it('a function cite and a doc-range cite carry their shape into the grounded record', () => {
    const { grounded, dropped } = groundAnchors(idx, [
      { file: 'src/a.js', func: 'fn', element: 'e1', shape: 'at-paren-range' },
      { file: 'docs/x.md', func: 'L2-4', element: 'e2', shape: 'doc-range' },
    ]);
    assert.equal(grounded.length, 2);
    assert.equal(grounded[0].shape, 'at-paren-range');
    assert.equal(grounded[1].shape, 'doc-range');
    assert.deepEqual(tally(grounded, dropped), { 'at-paren-range': 1, 'doc-range': 1 }, 'no "unknown" for a grounded anchor');
  });
  it('a dropped anchor keeps its shape as before, and a ref without one counts as unknown', () => {
    const { grounded, dropped } = groundAnchors(idx, [
      { file: 'src/a.js', func: '', element: 'e', shape: 'file-only' },
      { file: 'src/a.js', func: 'fn', element: 'e' },
    ]);
    assert.equal(dropped[0].shape, 'file-only');
    assert.deepEqual(tally(grounded, dropped), { 'file-only': 1, unknown: 1 });
  });
});

// pseudo-claim-class-apparatus (2026-10-25): the apparatus and crm tails, the
// schema class text, and what each --claim-class mode drafts for a group.
import { classesForMode as _cfm, classProfile as _cpf } from '../src/commands/pseudo-claims.js';
describe('--claim-class apparatus, crm and all', () => {
  it('the free-text tails: apparatus names the parts, crm is the medium form, system is unchanged', () => {
    const ap = _bpcs('litigated', 'apparatus');
    assert.match(ap, /APPARATUS form/);
    assert.match(ap, /An apparatus for X, comprising: a receiving unit configured to/);
    assert.match(ap, /The apparatus of claim 1, wherein the <unit> is further configured to/);
    assert.match(ap, /The statutory class for THIS draft is GIVEN: APPARATUS/);
    const crm = _bpcs('litigated', 'crm');
    assert.match(crm, /non-transitory computer-readable medium storing instructions/);
    assert.match(crm, /The computer-readable medium of claim 1, wherein the instructions/);
    assert.match(_bpcs('litigated', 'system'), /A system comprising: a memory storing/);
  });
  it('the schema tail names a structural component for apparatus', () => {
    assert.match(_bpcs('litigated', 'apparatus', { schema: true }), /STRUCTURAL COMPONENT of the thing/);
    assert.match(_bpcs('litigated', 'crm', { schema: true }), /instructions cause the processor to perform/);
  });
  it('system and apparatus draft under the machine-class profile; crm keeps the base profile', () => {
    assert.equal(_cpf('litigated', 'system'), 'litigated-system');
    assert.equal(_cpf('litigated', 'apparatus'), 'litigated-system');
    assert.equal(_cpf('litigated', 'crm'), 'litigated');
    assert.equal(_cpf('litigated', 'method'), 'litigated');
  });
  it('classesForMode: one class, both, auto, and the mirror set', () => {
    const oneClass = { label: 'index (Index::build)', members: ['Index::build', 'Index::save', 'Index::load'].map((name) => ({ name })) };
    const twoClass = { label: 'rig (Sensor::read)', members: ['Sensor::read', 'Sensor::calibrate', 'Controller::drive', 'Controller::stop'].map((name) => ({ name })) };
    assert.deepEqual(_cfm('apparatus', oneClass).map((p) => [p.class, p.suffix]), [['apparatus', null]]);
    assert.deepEqual(_cfm('both', oneClass).map((p) => [p.class, p.suffix]), [['method', 'method'], ['system', 'system']]);
    assert.deepEqual(_cfm('auto', oneClass).map((p) => p.class), ['system']);
    assert.deepEqual(_cfm('auto', twoClass).map((p) => p.class), ['apparatus']);
    assert.deepEqual(_cfm('all', oneClass).map((p) => [p.class, p.suffix]), [['method', 'method'], ['system', 'system'], ['crm', 'crm']]);
    assert.deepEqual(_cfm('all', twoClass).map((p) => p.class), ['method', 'apparatus', 'crm']);
    assert.match(_cfm('all', twoClass)[1].reason, /machine form by rule: components/);
    assert.deepEqual(_cfm(undefined, oneClass).map((p) => p.class), ['method'], 'the default is method');
  });
});

// pseudo-claims-pack-constants-components-anchors, part (c): the parser says
// WHY an anchor list is empty, and the artifact keeps enough of the reply to
// read a notation it did not recognise. Gemma 4, 2026-10-29: 23 of 41 claims
// printed "(no cited anchor resolved to a real function)" while the run header
// counted only 8 dropped citations, so the 23 replies had no parsed anchor
// line at all -- a parser verdict the artifact could not state.
describe('anchor-parse disclosure: why an anchor list is empty (part (c), 2026-10-30)', () => {
  const body = 'CLAIM: A method for X, comprising: a step; and another step.\n'
    + 'DEPENDENT CLAIMS:\n2. The method of claim 1, wherein the step is fast.\n';

  it('a colon-less ANCHORS header on its own line opens the block, and the anchors stay out of the dependents', () => {
    const r = parseGeneratedClaim(`${body}ANCHORS\n- src/a.js@fn — the step\n- src/b.js@g — another step\n`);
    assert.equal(r.anchorBlockSeen, true);
    assert.equal(r.anchors.length, 2);
    assert.equal(r.dependents.length, 1);
    assert.ok(!r.dependents[0].text.includes('@'),
      'with only `ANCHORS:` recognised, the anchor lines were glued onto the last dependent');
  });

  it('bold and heading headers, with or without the colon, are headers', () => {
    for (const h of ['**ANCHORS:**', '**ANCHORS**', '## ANCHORS', '### Anchors:']) {
      const r = parseGeneratedClaim(`${body}${h}\n- src/a.js@fn — the step\n`);
      assert.equal(r.anchors.length, 1, h);
      assert.equal(r.dependents.length, 1, h);
    }
  });

  it('numbered anchor lines parse, as bulleted ones do', () => {
    const r = parseGeneratedClaim(`${body}ANCHORS:\n1. src/a.js@fn — the step\n2) src/b.js@g — another step\n`);
    assert.equal(r.anchors.length, 2);
    assert.equal(r.anchors[1].func, 'g');
  });

  it('a bare line parses only when it carries an @; the echoed parenthetical is counted as skipped', () => {
    const r = parseGeneratedClaim(`${body}ANCHORS:\n(one line per distinct element)\nsrc/a.js@fn — the step\n`);
    assert.equal(r.anchorBlockSeen, true);
    assert.equal(r.anchors.length, 1);
    assert.equal(r.anchorLinesUnparsed, 1);
  });

  it('the word "anchors" inside prose does not open a block', () => {
    const r = parseGeneratedClaim('CLAIM: A method for scoring a chart against drafted anchors, comprising: a step.\n');
    assert.equal(r.anchorBlockSeen, false);
    assert.equal(r.anchors.length, 0);
    assert.match(r.prose, /drafted anchors/);
  });

  it('the header mid-line still opens the block, as it always did', () => {
    const r = parseGeneratedClaim('CLAIM: A method, comprising: a step. ANCHORS: - src/a.js@fn — the step');
    assert.equal(r.anchorBlockSeen, true);
    assert.equal(r.anchors.length, 1);
  });

  it('the three reasons are told apart, and the schema path keeps the old wording', () => {
    assert.equal(anchorlessReason({ dropped: [], anchorBlockSeen: false }),
      'no ANCHORS block parsed from the reply');
    assert.match(anchorlessReason({ dropped: [], anchorBlockSeen: true, anchorLinesUnparsed: 2 }),
      /present but no line in it parsed as an anchor \(2 line\(s\) skipped\)/);
    assert.match(anchorlessReason({ dropped: [{}, {}] }), /^2 cited, every one dropped/);
    assert.equal(anchorlessReason({ dropped: [] }), 'no cited anchor resolved to a real function');
  });

  it('the truncation note counts what survived instead of saying the block was never emitted', () => {
    assert.match(truncationNote({ grounded: [{}, {}], dropped: [{}] }),
      /cut after 2 grounded and 1 dropped citation\(s\), so the cited-anchor list below is incomplete/);
    assert.match(truncationNote({ grounded: [], dropped: [] }), /before any anchor was written/);
    assert.ok(!truncationNote({ grounded: [{}] }).includes('never emitted'));
  });

  it('the reply tail is fenced past any fence the reply itself contains', () => {
    const b = replyTailBlock('text\n```js\ncode\n```\nANCHORS\n- a@b');
    const lines = b.split('\n');
    assert.match(lines[0], new RegExp(`last ${REPLY_TAIL_CHARS} characters`));
    const open = lines[2];
    assert.ok(open.startsWith('````'), `a fence longer than the reply's own: ${open}`);
    assert.equal(lines[lines.length - 1], open.replace(/text$/, ''));
  });

  it('the sidecar carries the parser verdict only when there is one to carry (part (c))', () => {
    const draft = (extra) => ({ prose: 'A method for X, comprising: a step.', grounded: [], dropped: [], ...extra });
    const side = buildAnchorSidecar([{ label: 'g' }, { label: 'h' }, { label: 'k' }], [
      draft({ anchorBlockSeen: false }),
      draft({ anchorBlockSeen: true, anchorLinesUnparsed: 3 }),
      draft({ grounded: [{ file: 'a.js', func: 'f', start: 1, end: 2 }] }),
    ]);
    assert.equal(side.claims[0].anchorBlockParsed, false);
    assert.equal(side.claims[1].anchorLinesUnparsed, 3);
    assert.ok(!('anchorBlockParsed' in side.claims[1]));
    assert.ok(!('anchorBlockParsed' in side.claims[2]) && !('anchorLinesUnparsed' in side.claims[2]),
      'a grounded claim is byte-identical to before');
  });
});

// pseudo-claims-pack-constants-components-anchors, parts (a), (b), (d): the
// constants a group's code names join the pack after the code, documentation
// goes last and is headed as prose, a cited range that overlaps a packed
// constant grounds as that constant, an element resting on documentation
// alone is marked, and the pack's call-connected components are counted.
describe('constants, documentation and spines in the pack (parts (a), (b), (d), 2026-10-30)', () => {
  const fn = (name, src, start = 1, end = 5) => ({ spec: `src/a.js@${name}`, filepath: 'src/a.js', name, start, end, source: src });
  const c = { spec: 'src/a.js@L10-14', filepath: 'src/a.js', name: 'L10-14', start: 10, end: 14, source: 'const P = `x`;', kind: 'constant', constName: 'P', referencedBy: ['f'] };
  const doc = { spec: 'docs/x.md@L1-3', filepath: 'docs/x.md', name: 'L1-3', start: 1, end: 3, source: 'prose', kind: 'lines' };

  it('packs code first, constants next, documentation last, whatever the spec order', () => {
    assert.deepEqual(_po([doc, c, fn('f', 'f(){P}')]).map((r) => r.kind || 'func'), ['func', 'constant', 'lines']);
    const { pack } = _bp([doc, c, fn('f', 'f(){P}')]);
    const iF = pack.indexOf('src/a.js@f'), iC = pack.indexOf('(constant P, referenced by f)'), iD = pack.indexOf('docs/x.md@L1-3');
    assert.ok(iF >= 0 && iC > iF && iD > iC, `order in pack: f ${iF}, P ${iC}, doc ${iD}`);
    assert.match(pack, /\(documentation: prose, not code\)/);
  });

  it('a constant that does not fit is cut in the middle, keeping its head and its tail; code keeps its head', () => {
    const big = (name) => fn(name, `function ${name}() { ${'x'.repeat(8200)} }`);
    const prompt = { ...c, source: `const P = \`HEAD-OF-PROMPT ${'p'.repeat(9000)} OUTPUT: the two lists TAIL-OF-PROMPT\`;` };
    const { pack, mode, truncatedAnchors } = _bp([big('a'), big('b'), big('c'), prompt]);
    assert.equal(mode, 'evened');
    assert.ok(truncatedAnchors.includes(prompt.spec));
    assert.match(pack, /HEAD-OF-PROMPT/);
    assert.match(pack, /TAIL-OF-PROMPT/);
    assert.match(pack, /middle cut: \d+ chars omitted; a constant keeps its head and its tail/);
    assert.match(pack, /function a\(\)/);
    assert.match(pack, /cut at \d+ chars; \d+ more/, 'code is still cut at the end');
  });

  it('the kinds line names the constants and says where the docs went; silent for a code-only pack', () => {
    assert.equal(_pkl({ resolved: [fn('f', 'x')] }), '');
    assert.match(_pkl({ resolved: [fn('f', 'x'), c, doc] }),
      /1 function; 1 constant the code names \(`P`; packed after the code\); 1 documentation excerpt \(packed last, headed as prose\)/);
  });

  it('a cited line range that overlaps a packed constant grounds as that constant; any other range is documentation', () => {
    const idx = { findFunctionMatches: () => [], fileLines: new Map([['src/a.js', Array.from({ length: 20 }, (_, i) => `line ${i + 1}`)]]) };
    const hit = groundAnchors(idx, [{ file: 'src/a.js', func: 'L11-12', element: 'e', shape: 'doc-range' }], { resolved: [c] }).grounded[0];
    assert.equal(hit.kind, 'constant');
    assert.equal(hit.constName, 'P');
    const plain = groundAnchors(idx, [{ file: 'src/a.js', func: 'L1-2', element: 'e' }], { resolved: [c] }).grounded[0];
    assert.equal(plain.kind, 'lines');
    assert.equal(groundAnchors(idx, [{ file: 'src/a.js', func: 'L11-12', element: 'e' }]).grounded[0].kind, 'lines', 'no pack, no constant');
  });

  it('cites read by kind, short for the chart and long for the list', () => {
    const k = { kind: 'constant', file: 'src/a.js', start: 10, end: 14, constName: 'P' };
    assert.equal(_ca(k), '`src/a.js@L10-14` (constant P)');
    assert.equal(_ca(k, { long: true }), '`src/a.js@L10-14` — constant P');
    assert.equal(_ca({ kind: 'lines', file: 'd.md', start: 1, end: 3 }, { long: true }), '`d.md@L1-3` — documentation excerpt');
    assert.equal(_ca({ file: 'src/a.js', func: 'f', start: 1, end: 5 }, { long: true }), '`src/a.js@f` — L1-5');
  });

  it('an element resting on documentation alone is marked in the chart and listed by number', () => {
    const prose = 'A method, comprising: receiving a widget; validating the widget signature; and storing the widget.';
    const grounded = [
      { file: 'src/a.js', func: 'recv', start: 1, end: 5, element: 'receiving a widget', kind: 'func' },
      { file: 'docs/x.md', start: 1, end: 3, element: 'validating the widget signature', kind: 'lines' },
    ];
    const chart = _fcc(prose, grounded).join('\n');
    assert.match(chart, /validating the widget signature \| `docs\/x\.md@L1-3` \(doc\) _\(documentation only\)_ \|/);
    assert.ok(!/receiving a widget \|[^\n]*documentation only/.test(chart), 'a code-backed element carries no mark');
    assert.deepEqual(_pbe(_ace(prose, grounded).elemAnchors), [2]);
  });

  it('call components: two unlinked mechanisms in one pack count two, and the spine line says which was claimed', () => {
    const r = [
      fn('extract', 'function extract() { return label(x); }'), fn('label', 'function label() {}'),
      fn('isRandom', 'function isRandom() {}'), fn('isBlob', 'function isBlob() { return isRandom(t); }'),
    ];
    const comps = _cc(r);
    assert.equal(comps.count, 2);
    assert.equal(comps.functions, 4);
    const line = _sl(comps, [{ file: 'src/a.js', func: 'extract' }]);
    assert.match(line, /4 functions form 2 call-connected components \(sizes 2, 2; roots: extract \| isBlob\)/);
    assert.match(line, /fall in component 1 of 2; the other component\(s\) are not claimed/);
    assert.deepEqual(comps.components.map((c) => c.roots), [['extract'], ['isBlob']], 'a root is a member nothing else in the pack names');
    assert.match(_sl(_cc([fn('a', 'b()'), fn('b', '')]), []), /one call-connected component rooted at a\._/);
    // One component, several roots: the vocabulary.js / rest shape, where the
    // concepts extractor calls the filters -- connected, yet more than one way in.
    const shared = _cc([fn('extract', 'isRandom(t)'), fn('vocab', 'isRandom(t)'), fn('isRandom', '')]);
    assert.equal(shared.count, 1);
    assert.match(_sl(shared, []), /one call-connected component with 2 roots \(extract, vocab\): more than one way in/);
    // A comment that mentions a function is not a call: the index prepends doc
    // comments to a function's source, and that was hiding roots.
    const commented = _cc([fn('extract', '/** see also isRandom and vocab */\nfunction extract() {}'), fn('vocab', '// extract is the caller\nfunction vocab() {}'), fn('isRandom', '')]);
    assert.equal(commented.count, 3, 'three functions, no code-level reference between them');
    assert.deepEqual(commented.components.map((c) => c.roots).flat().sort(), ['extract', 'isRandom', 'vocab']);
    assert.equal(_sl(_cc([fn('a', '')]), []), '', 'a one-function pack has no spine line');
    assert.equal(_sl(_cc([c, doc]), []), '', 'constants and docs are not members');
  });
});

import {
  dropRepeatedDependents as _drd, capAnchorElement as _cae, ANCHOR_ELEMENT_MAX_CHARS as _aemc,
  DEPENDENT_PREFIX_MIN_CHARS as _dpmc, repetitionNote as _rn, repetitionTouched as _rt,
} from '../src/commands/pseudo-claims.js';
import { localSamplerOptions as _lso, localSamplerNote as _lsn } from '../src/core/llm-runner.js';

describe('repetition guard: a looping local drafter (local-drafter-loop-guard-and-loader-logs, 2026-10-30)', () => {
  // Gemma 4's claim 41 (multisect / parseMultisectTerms; gemma4_CE_pseudo_claims_102926.txt,
  // 2026-10-29): dependents 2 to 17 verbatim, the anchors as the reply wrote them (the
  // artifact's line ranges are grounding's), the seventeenth element regrown to its loop.
  const DEPS = [
    '2. The method of claim 1, wherein parsing the semicolon-separated string includes replacing a literal semicolon with a placeholder to allow for the inclusion of literal semicolons within a term.',
    '3. The method of claim 1, wherein parsing the semicolon-separated string includes identifying a term as a regular expression if the display string is enclosed in forward slashes.',
    '4. The method of claim 1, wherein parsing the semicolon-separated string includes identifying a term as soft-required if the term is prefixed with a question mark.',
    '5. The method of claim 1, wherein parsing the semicolon-separated string includes identifying a term as negated if the term is prefixed with "NOT " or "!".',
    '6. The method of claim 1, wherein calculating a minimum required match count sets the minimum count to the total number of hard-required positive terms if no specific minimum is provided.',
    '7. The method of claim 1, wherein ranking the identified code locations by an Inverse Document Frequency (IDF) score utilizes a total file count to compute the score.',
    '8. The method of claim 1, further comprising: filtering the search results to exclude code locations that contain any of the hard-excluded negative terms.',
    '9. The method of claim 1, further comprising: rendering the search results into a user interface where each term is displayed as a chip with a distinct style if the term is negated.',
    '10. The method of claim 1, wherein the search results include a selectivity report indicating the number of hits for each term.',
    '11. The method of claim 1, wherein the search results include a report of "dead terms" that have zero hits across the entire index.',
    '12. The method of claim 1, wherein the search results include a report of "dead terms" that do not contribute to the minimum required match count.',
    '13. The method of claim 1, wherein the search results include a report of "dead terms" that are disclosed to the user despite having zero hits.',
    '14. The method of claim 1, wherein the search results include a report of "dead terms" that are disclosed to the user as having zero hits anywhere in the index.',
    '15. The method of claim 1, wherein the search results include a report of "dead terms" that are disclosed to the user as having zero hits anywhere in the index, and where the match requirement counts only the live terms.',
    '16. The method of claim 1, wherein the search results include a report of "dead terms" that are disclosed to the user as having zero hits anywhere in the index, and where the match requirement counts only the live terms, and where the report lists the names of the dead terms.',
    '17. The method of claim 1, wherein the search results include a report of "dead terms" that are disclosed to the user as having zero hits anywhere in the index, and where the match requirement counts only the live terms, and where the report lists the names of the dead terms, and where the report specifies the number of dead terms relative to the number of positive terms.',
  ].join('\n');
  const LOOP_CLAUSE = ', and where the report specifies the number of dead terms relative to the number of positive terms';
  const SIXTEENTH = 'including a report of "dead terms" that are disclosed to the user despite having zero hits, and where the match requirement counts only the live terms, and where the report lists the names of the dead terms';
  const ANCHORS = [
    '- src/commands/multisect.js@parseMultisectTerms — parsing a semicolon-separated string of search terms into a collection of term objects',
    '- src/commands/multisect.js@parseMultisectTerms — identifying a term as soft-required if the term is prefixed with a question mark',
    '- src/commands/multisect.js@parseMultisectTerms — identifying a term as negated if the term is prefixed with "NOT " or "!"',
    '- src/commands/multisect.js@parseMultisectTerms — replacing a literal semicolon with a placeholder to allow for the inclusion of literal semicolons within a term',
    '- src/commands/multisect.js@parseMultisectTerms — identifying a term as a regular expression if the display string is enclosed in forward slashes',
    '- src/core/multisect.js@multisectSearch — categorizing the collection of term objects into four buckets based on the negation flag and the hardness flag',
    '- src/core/multisect.js@multisectSearch — calculating a minimum required match count based on the number of hard-required positive terms',
    '- src/core/multisect.js@multisectSearch — calculating a minimum required match count sets the minimum count to the total number of hard-required positive terms if no specific minimum is provided',
    '- src/core/multisect.js@multisectSearch — performing a search across function, class, file, and folder scopes to identify code locations containing the required terms',
    '- src/commands/multisect.js@prepareMultisectViews — ranking the identified code locations by an Inverse Document Frequency (IDF) score',
    '- src/commands/multisect.js@prepareMultisectViews — ranking the identified code locations by an Inverse Document Frequency (IDF) score utilizes a total file count to compute the score',
    '- src/commands/multisect.js@prepareMultisectViews — outputting a set of results for each scope, where the results are capped by a maximum number of entries per scope',
    '- src/commands/multisect.js@displayMultisectResults — including a report of "dead terms" that are disclosed to the user despite having zero hits',
    '- src/commands/multisect.js@displayMultisectResults — including a report of "dead terms" that are disclosed to the user despite having zero hits, and where the match requirement counts only the live terms',
    `- src/commands/multisect.js@displayMultisectResults — ${SIXTEENTH}`,
    `- src/commands/multisect.js@displayMultisectResults — ${SIXTEENTH}${LOOP_CLAUSE}`,
    `- src/commands/multisect.js@displayMultisectResults — ${SIXTEENTH}${LOOP_CLAUSE.repeat(100)}`,
  ].join('\n');
  const CLAIM = 'CLAIM: A method for performing a multi-term intersection search across code scopes, comprising: parsing a semicolon-separated string of search terms into a collection of term objects; and outputting a set of results for each scope.';
  const REPLY = `${CLAIM}\n\nDEPENDENT CLAIMS:\n${DEPS}\n\nANCHORS:\n${ANCHORS}\n`;

  it('drops the dependents that repeat an earlier one whole and keeps the ones that share a stem', () => {
    const r = parseGeneratedClaim(REPLY);
    assert.deepEqual(r.dependents.map((d) => d.n), [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14], 'the kept dependents keep their numbers');
    assert.deepEqual(r.repetition.dependentsDropped, [15, 16, 17]);
    // 11 to 14 share "… a report of \"dead terms\" that" and go on differently: kept.
    assert.ok(r.dependents.some((d) => d.n === 14 && /anywhere in the index\.$/.test(d.text)));
  });

  it('cuts the runaway element at the cap, counts it, and leaves the other sixteen alone', () => {
    const r = parseGeneratedClaim(REPLY);
    assert.equal(r.anchors.length, 17);
    assert.equal(r.repetition.elementsCut, 1);
    const last = r.anchors[16].element;
    assert.ok(last.startsWith(SIXTEENTH), 'the head of the element is kept verbatim');
    assert.match(last, /\[…element cut at 800 characters; it ran 10,\d{3}\]$/);
    assert.ok(last.length < _aemc + 80, `cut element is ${last.length} characters`);
    assert.equal(r.anchors[15].element, `${SIXTEENTH}${LOOP_CLAUSE}`, 'a 403-character element is under the cap');
    assert.ok(r.anchors.slice(0, 16).every((a) => !a.element.includes('[…element cut')));
  });

  it('leaves a clean reply untouched and says nothing about it', () => {
    const r = parseGeneratedClaim(`${CLAIM}\n\nDEPENDENT CLAIMS:\n${DEPS.split('\n').slice(0, 13).join('\n')}\n\nANCHORS:\n${ANCHORS.split('\n').slice(0, 16).join('\n')}\n`);
    assert.deepEqual(r.repetition, { dependentsDropped: [], elementsCut: 0 });
    assert.equal(r.dependents.length, 13);
    assert.equal(r.anchors.length, 16);
    assert.equal(_rt(r), false);
    assert.equal(_rn(r), '');
  });

  it('dropRepeatedDependents: duplicates and extensions go, stems and short prefixes stay', () => {
    const dep = (n, text) => ({ n, text });
    const base = 'The method of claim 1, wherein the parser strips a trailing newline from each line.';
    assert.deepEqual(_drd([dep(2, base), dep(3, base)]).dropped, [3], 'a duplicate');
    assert.deepEqual(_drd([dep(2, base), dep(3, `${base.slice(0, -1)}, and where the line is trimmed.`)]).dropped, [3], 'an extension');
    assert.deepEqual(_drd([dep(2, base), dep(3, `THE  method of claim 1, wherein the parser strips a trailing newline from each line, and more.`)]).dropped, [3], 'case and whitespace do not hide it');
    const stems = _drd([dep(2, 'The method of claim 1, wherein parsing includes A.'), dep(3, 'The method of claim 1, wherein parsing includes B.')]);
    assert.deepEqual(stems.dropped, [], 'a shared stem is how dependents are written');
    assert.equal(stems.kept.length, 2);
    assert.ok(_dpmc >= 40);
    assert.deepEqual(_drd([dep(2, 'A method of claim 1.'), dep(3, 'A method of claim 1, wherein X.')]).dropped, [], 'a prefix shorter than the floor does not count');
    assert.deepEqual(_drd([dep(2, `${base.slice(0, -1)}, and more.`), dep(3, base)]).dropped, [], 'a later, shorter dependent is not an extension');
    assert.deepEqual(_drd([]), { kept: [], dropped: [] });
  });

  it('capAnchorElement: at the cap untouched, one over cut with the length named', () => {
    const at = _cae('a'.repeat(_aemc));
    assert.deepEqual(at, { text: 'a'.repeat(_aemc), cut: false, ran: _aemc });
    const over = _cae(`${'b'.repeat(_aemc)} tail that goes on`);
    assert.equal(over.cut, true);
    assert.equal(over.ran, _aemc + 18);
    assert.equal(over.text, `${'b'.repeat(_aemc)} […element cut at ${_aemc} characters; it ran 818]`);
    assert.deepEqual(_cae(''), { text: '', cut: false, ran: 0 });
  });

  it('repetitionNote names what was dropped and cut, in the plural it needs', () => {
    assert.match(_rn({ repetition: { dependentsDropped: [15, 16, 17], elementsCut: 1 } }),
      /^_Repetition guard: dependents 15, 16, 17 dropped \(each repeats an earlier dependent whole, with or without a clause added\); 1 cited element cut at 800 characters\. The drafter looped/);
    assert.match(_rn({ repetition: { dependentsDropped: [9], elementsCut: 0 } }), /^_Repetition guard: dependent 9 dropped \(it repeats an earlier dependent whole/);
    assert.match(_rn({ repetition: { dependentsDropped: [], elementsCut: 2 } }), /^_Repetition guard: 2 cited elements cut at 800 characters\./);
    assert.equal(_rn({}), '');
    assert.equal(_rn(null), '');
  });

  it('the sidecar carries the guard\'s record, and omits it for a draft the guard did not touch', () => {
    const draft = (repetition) => ({ prose: 'A method comprising: a step.', dependents: [], grounded: [], dropped: [], repetition });
    const side = buildAnchorSidecar([{ label: 'g' }, { label: 'h' }],
      [draft({ dependentsDropped: [15, 16, 17], elementsCut: 1 }), draft({ dependentsDropped: [], elementsCut: 0 })], {});
    assert.deepEqual(side.claims[0].repetition, { dependentsDropped: [15, 16, 17], elementsCut: 1 });
    assert.ok(!('repetition' in side.claims[1]), 'byte-identical sidecar for an untouched draft');
  });

  it('the DRY repeat penalty is off unless CE_LOCAL_DRY_PENALTY=1, and the artifact names it when on', () => {
    assert.deepEqual(_lso({}), {});
    assert.deepEqual(_lso({ CE_LOCAL_DRY_PENALTY: '0' }), {});
    assert.deepEqual(_lso({ CE_LOCAL_DRY_PENALTY: 'yes' }), {}, 'only the literal 1 switches it on');
    assert.deepEqual(_lso({ CE_LOCAL_DRY_PENALTY: '1' }), { dryRepeatPenalty: { strength: 0.8 } });
    assert.equal(_lsn({}), '');
    assert.equal(_lsn({ CE_LOCAL_DRY_PENALTY: '1' }), 'DRY repeat penalty 0.8 (CE_LOCAL_DRY_PENALTY=1)');
  });
});

import { harvestStats as _hs } from '../src/commands/pseudo-claims.js';

// grouper-performance-large-repos (2026-10-30): the --filter path harvests
// every group's purpose to match the filter, then the render path harvests the
// kept ones again; each comment read used to build a full digest. The reads
// now go through the index's commentsFor and are memoized per index.
describe('harvestPurpose memoizes comment reads per index', () => {
  it('reads each target once across repeated harvests, through commentsFor when the index has it', () => {
    const calls = [];
    const index = {
      commentsFor: (t) => { calls.push(t); return t === 'src/y.js' ? [{ line: 1, text: 'y.js -- the header' }] : [{ line: 5, text: `about ${t}` }]; },
    };
    const members = [{ file: 'src/y.js', name: 'one', bare: 'one' }, { file: 'src/y.js', name: 'two', bare: 'two' }];
    const before = _hs().reads;
    const p1 = _hp(index, '[file] y.js', members);
    assert.match(p1, /the header/);
    const after1 = _hs().reads;
    assert.ok(after1 > before, 'the first harvest read the index');
    assert.equal(_hp(index, '[file] y.js', members), p1);
    assert.equal(_hs().reads, after1, 'the second harvest read nothing new');
    assert.equal(new Set(calls).size, calls.length, 'no target was read twice');
    const residue = { file: 'src/y.js', total: 3, taken: 1 };
    const r1 = _hp(index, '[file] y.js / rest', members, residue);
    assert.match(r1, /about one/);
    const after2 = _hs().reads;
    assert.equal(_hp(index, '[file] y.js / rest', members, residue), r1);
    assert.equal(_hs().reads, after2, 'the residue harvest is memoized too');
  });

  it('an index without commentsFor is read through buildDigest, as before, and memoized the same', () => {
    let n = 0;
    const index = { buildDigest: (t) => { n++; return { comments: [{ line: 2, text: `digest of ${t}` }] }; } };
    const members = [{ file: 'src/z.js', name: 'fnA', bare: 'fnA' }];
    assert.match(_hp(index, 'tok (fnA) something', members), /digest of/);
    const n1 = n;
    _hp(index, 'tok (fnA) something', members);
    assert.equal(n, n1, 'memoized on the buildDigest path too');
    assert.ok(n1 >= 1);
  });

  it('harvestStats reports and resets the read count', () => {
    const index = { commentsFor: () => [{ line: 1, text: 'h' }] };
    _hs({ reset: true });
    assert.equal(_hs().reads, 0);
    _hp(index, '[file] w.js', [{ file: 'src/w.js', name: 'f', bare: 'f' }]);
    assert.ok(_hs().reads >= 1);
  });
});

import { draftGroupText as _dgt, anchorsReaskUser as _aru, ANCHORS_REASK_MAX_OUTPUT_TOKENS as _armt } from '../src/commands/pseudo-claims.js';

// pseudo-claims-anchors-reask (2026-10-30): asus-CC's rerun on 940dfbb had 13 of
// 41 Gemma 4 claims complete, dependents and all, with no ANCHORS block and
// nothing truncated. One more call, the pack and the draft resent, for the
// block alone; the first reply's claim and dependents stand.
describe('a second call for the ANCHORS block when a complete reply has none', () => {
  const FIRST = 'CLAIM: A method comprising: parsing a term; and ranking a result.\n\nDEPENDENT CLAIMS:\n2. The method of claim 1, wherein the term is trimmed.\n';
  const BLOCK = 'ANCHORS:\n- src/a.js@parse — parsing a term\n- src/b.js@rank — ranking a result\n';
  const fake = (replies) => {
    const calls = [];
    const d = async (sys, user, max) => { calls.push({ sys, user, max }); return replies[Math.min(calls.length - 1, replies.length - 1)]; };
    d.calls = calls;
    return d;
  };
  // The truncation flag is the last real call's; the fakes make none.
  resetCloudUsage();

  it('asks once more when the first reply is complete and blockless, and takes the second reply\'s anchors', async () => {
    const d = fake([FIRST, BLOCK]);
    const r = await _dgt(d, { sys: 'SYS', user: 'CODE:\npack text' });
    assert.equal(d.calls.length, 2);
    assert.equal(d.calls[0].max, PSEUDO_CLAIM_MAX_OUTPUT_TOKENS);
    assert.equal(d.calls[1].sys, 'SYS', 'the same system prompt, so the cite rules travel');
    assert.equal(d.calls[1].max, _armt);
    assert.match(d.calls[1].user, /^CODE:\npack text\n\nYOUR DRAFT \(keep it; do not rewrite it\):\nCLAIM: A method comprising/);
    assert.match(d.calls[1].user, /Write ONLY the ANCHORS: block/);
    assert.deepEqual(r.anchors.map((a) => a.func), ['parse', 'rank']);
    assert.equal(r.anchorBlockSeen, true);
    assert.match(r.prose, /^A method comprising/);
    assert.equal(r.dependents.length, 1, 'the first reply\'s dependents stand');
    assert.equal(r.truncated, false);
    assert.deepEqual({ asked: r.reask.asked, recovered: r.reask.recovered }, { asked: true, recovered: true });
    assert.equal(r.replyTail, undefined, 'a recovered list needs no tail');
    assert.equal(anchorlessReason({ dropped: [{}, {}], reask: r.reask }), '2 cited on a second call for the block alone, every one dropped: none resolved to a function in the index');
  });

  it('a second reply with no block either: two calls, no anchors, and the reason names the second call', async () => {
    const d = fake([FIRST, 'Sorry, nothing more to add.']);
    const r = await _dgt(d, { sys: 'S', user: 'U' });
    assert.equal(d.calls.length, 2);
    assert.equal(r.anchors.length, 0);
    assert.equal(r.anchorBlockSeen, false);
    assert.deepEqual({ asked: r.reask.asked, recovered: r.reask.recovered, blockSeen: r.reask.blockSeen }, { asked: true, recovered: false, blockSeen: false });
    assert.equal(anchorlessReason(r), 'no ANCHORS block parsed from the reply, nor from a second call for the block alone');
    assert.match(r.replyTail, /wherein the term is trimmed/, 'the first reply\'s tail is kept');
  });

  it('a second reply whose block has no parseable line says so, and that reply\'s tail is the evidence', async () => {
    const d = fake([FIRST, 'ANCHORS:\n(none that I can name)\n']);
    const r = await _dgt(d, { sys: 'S', user: 'U' });
    assert.equal(r.reask.recovered, false);
    assert.equal(r.reask.blockSeen, true);
    assert.equal(r.reask.linesUnparsed, 1);
    assert.match(anchorlessReason(r), /second call for the block alone returned a block with no line that parsed as an anchor \(1 line\(s\) skipped\)/);
    assert.match(r.replyTail, /none that I can name/);
  });

  it('a failed second call keeps the first result and records the error', async () => {
    let n = 0;
    const d = async () => { n++; if (n === 2) throw new Error('wire down'); return FIRST; };
    const r = await _dgt(d, { sys: 'S', user: 'U' });
    assert.equal(n, 2);
    assert.equal(r.reask.error, 'wire down');
    assert.match(r.prose, /^A method comprising/);
    assert.match(anchorlessReason(r), /no ANCHORS block parsed from the reply, and a second call for the block alone failed \(wire down\)/);
  });

  it('one call when the first reply has a block, when its block has no readable line, or when reask is off', async () => {
    const withBlock = fake([`${FIRST}\n${BLOCK}`]);
    const r1 = await _dgt(withBlock, { sys: 'S', user: 'U' });
    assert.equal(withBlock.calls.length, 1);
    assert.equal(r1.reask.asked, false);
    assert.equal(r1.anchors.length, 2);
    const unreadable = fake([`${FIRST}\nANCHORS:\n(no citation format I know)\n`, BLOCK]);
    const r3 = await _dgt(unreadable, { sys: 'S', user: 'U' });
    assert.equal(unreadable.calls.length, 1, 'a block the parser could not read is not re-asked');
    assert.equal(r3.anchorBlockSeen, true);
    assert.equal(r3.reask.asked, false);
    const off = fake([FIRST, BLOCK]);
    const r2 = await _dgt(off, { sys: 'S', user: 'U', reask: false });
    assert.equal(off.calls.length, 1);
    assert.equal(r2.reask.asked, false);
    assert.equal(r2.anchors.length, 0);
    assert.equal(anchorlessReason(r2), 'no ANCHORS block parsed from the reply');
  });

  it('anchorsReaskUser carries the pack and the draft and asks for the block alone', () => {
    const u = _aru('CODE:\nthe pack', 'CLAIM: x\n\nDEPENDENT CLAIMS:\n2. y');
    assert.ok(u.startsWith('CODE:\nthe pack\n\nYOUR DRAFT (keep it; do not rewrite it):\nCLAIM: x\n\nDEPENDENT CLAIMS:\n2. y\n\n'));
    assert.match(u, /Write ONLY the ANCHORS: block for it, in the format given, one line per element: - <file>@<functionName> — <the claim element it implements>\. Cite only files, functions and line ranges that appear in the material above\.$/);
  });

  it('the sidecar says whether the anchors were re-asked and recovered', () => {
    const base = { prose: 'A method comprising: a step.', dependents: [], grounded: [], dropped: [] };
    const side = buildAnchorSidecar([{ label: 'g' }, { label: 'h' }, { label: 'i' }], [
      { ...base, anchorBlockSeen: true, reask: { asked: true, recovered: true } },
      { ...base, anchorBlockSeen: false, reask: { asked: true, recovered: false } },
      { ...base, anchorBlockSeen: true, reask: { asked: false, recovered: false } },
    ], {});
    assert.deepEqual([side.claims[0].anchorsReasked, side.claims[0].anchorsRecovered], [true, true]);
    assert.deepEqual([side.claims[1].anchorsReasked, side.claims[1].anchorsRecovered, side.claims[1].anchorBlockParsed], [true, false, false]);
    assert.ok(!('anchorsReasked' in side.claims[2]), 'omitted when no second call was made');
  });
});

// mechanisms-index-prebuild-cli-gui, Part A (2026-11-03): the harvester reads
// the stored lines -- module, class and function docstrings, the comment above
// a declaration -- before the digest's comments, so a Python corpus, whose
// docs the comment scanner never sees, gets a purpose on every row.
import { harvestPurpose as _hp2, firstSentence as _fs2 } from '../src/commands/pseudo-claims.js';
describe('harvestPurpose reads the stored lines: module and class docstrings, member docs, the calls line', () => {
  const PY = [
    '"""mod.py -- turns a ledger of entries into one statement per account, so the day closes with every balance stated."""',
    'import os',
    '',
    'class Ledger:',
    '    """Holds the entries of one day."""',
    '    def post_entry(self, amount):',
    '        self.entries.append(amount)',
    '        self.total += amount',
    '        return self.total',
    '',
    'def statement(ledger):',
    '    """One line per entry and the total. Then more."""',
    '    lines = []',
    '    return lines',
    '',
    'def plain(x):',
    '    y = x',
    '    return y',
  ];
  const fn = (s, e) => ({ type: 'function', start: s, end: e });
  const mk = (lines) => ({
    _ensureFunctionIndex() {},
    functionIndex: { 'src/mod.py': { Ledger: { type: 'class', start: 4, end: 9 }, 'Ledger::post_entry': { type: 'method', start: 6, end: 9, base_name: 'post_entry' }, statement: fn(11, 14), plain: fn(16, 18) } },
    fileLines: new Map([['src/mod.py', lines]]),
    commentsFor: () => [],
  });
  const index = mk(PY);
  const noHeader = mk(['import os', ...PY.slice(1)]);
  const m = (name, start, end) => ({ file: 'src/mod.py', name, bare: name.split('::').pop(), start, end });
  const post = m('Ledger::post_entry', 6, 9), stmt = m('statement', 11, 14), plain = m('plain', 16, 18);
  // mechanisms-record-quality, Part B (Bram's cover, 2026-11-04: 429 of 691
  // records carried lib.rs's header): the header goes to the whole-file
  // record or the first sub-group of a split; a later sub-group reads its own
  // members, then the caller's calls line, and takes the header last,
  // prefixed so it reads as the file's.
  it('a file group and the first sub-group of its split carry the module docstring; a later sub-group reads its own members first and takes the header only as `in <file>: …`', () => {
    assert.match(_hp2(index, '[file] mod.py', [stmt, plain]), /^mod\.py -- turns a ledger of entries/);
    assert.match(_hp2(index, '[file] mod.py / state', [stmt], null, { first: true }), /^mod\.py -- turns a ledger/);
    assert.equal(_hp2(index, '[file] mod.py / state', [stmt]), 'One line per entry and the total.');
    assert.match(_hp2(index, '[file] mod.py / plain', [plain], null, { calls: false }), /^in mod\.py: mod\.py -- turns a ledger/);
    assert.equal(_hp2(index, '[file] mod.py / plain', [plain], null, { calls: false, hasCalls: true }), '', 'the builder adds its calls line before the borrowed header');
  });
  it('a class group carries the class docstring, ahead of the file header', () => {
    assert.equal(_hp2(index, '[class] Ledger', [post]), 'Holds the entries of one day.');
  });
  it('a piece of a split class reads its members first and takes the class doc last, as `in class X: …`; the first piece carries it', () => {
    assert.equal(_hp2(index, '[class] Ledger / post', [post], null, { calls: false, first: true }), 'Holds the entries of one day.');
    assert.equal(_hp2(index, '[class] Ledger / post', [post], null, { calls: false }), 'in class Ledger: Holds the entries of one day.');
    assert.equal(_hp2(index, '[file] mod.py / post', [post], null, { calls: false }), 'in class Ledger: Holds the entries of one day.', 'a file piece whose members are one class\'s methods borrows the class doc before the file header');
  });
  it('a token group reads its namesake\'s docstring first, whether or not the file has a header, and only when the namesake is a member', () => {
    assert.equal(_hp2(noHeader, 'state (statement)', [stmt, plain]), 'One line per entry and the total. Then more.');
    assert.equal(_hp2(index, 'state (statement)', [stmt, plain]), 'One line per entry and the total. Then more.');
    // A piece of a split token group without the namesake never reads it by
    // name (Bram: 25 pieces of `worklist (…)` all carried one function's
    // body comment); with nothing of its own it borrows the file header.
    const asked = [];
    const spy = { ...index, commentsFor: (t) => { asked.push(t); return []; } };
    assert.match(_hp2(spy, 'state (statement) / plain', [plain], null, { calls: false }), /^in mod\.py: mod\.py -- turns a ledger/);
    assert.ok(!asked.includes('statement'), `read by name: ${asked.join(', ')}`);
  });
  // Part D (sr_gh: 595 of 1,298 records carried an Apache banner's
  // continuation lines as their purpose).
  it('an Apache banner\'s continuation lines are not a purpose', () => {
    const LIC = ['# Licensed under the Apache License, Version 2.0 (the "License");', '# you may not use this file except in compliance with the License.', '# You may obtain a copy of the License at', '#', '#     http://www.apache.org/licenses/LICENSE-2.0', '#', '# Unless required by applicable law or agreed to in writing, software', '# distributed under the License is distributed on an "AS IS" BASIS,', '# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.', '# See the License for the specific language governing permissions and', '# limitations under the License.', '', 'def plain(x):', '    y = x', '    return y'];
    const lic = { _ensureFunctionIndex() {}, functionIndex: { 'src/lic.py': { plain: fn(13, 15) } }, fileLines: new Map([['src/lic.py', LIC]]), commentsFor: () => [] };
    assert.equal(_hp2(lic, '[file] lic.py', [{ file: 'src/lic.py', name: 'plain', bare: 'plain', start: 13, end: 15 }], null, { calls: false }), '');
  });
  it('with nothing of its own, a group takes the first sentence of its dominant members\' docs; a residue still lists its members', () => {
    assert.equal(_hp2(noHeader, '[file] mod.py', [plain, stmt]), 'One line per entry and the total.');
    assert.match(_hp2(noHeader, '[file] mod.py / rest', [plain], { file: 'src/mod.py', total: 3, taken: 2 }), /^the remainder of mod\.py after other seeds took 2 of its 3 functions/);
    assert.equal(_fs2('--- Step 1: do it --- Then more.'), 'Step 1: do it --- Then more.');
  });
  it('a member with no doc of its own is read by span for its body comments, never by name; without stored lines the digest read stands (build-mechanisms-reads-by-span)', () => {
    // Ten blank lines first, so the file's leading comments (line 12) fall
    // past the header window and the member path is what answers.
    const JS = [...Array(10).fill(''), 'function plain(x) {', '  // totals the chunks', '  return x;', '}', '', 'function other(y) {', '  // another body', '  return y;', '}'];
    const calls = [];
    const commentsFor = (t) => { calls.push(t); return t === 'plain' ? [{ line: 12, text: 'via digest' }] : []; };
    const js = { _ensureFunctionIndex() {}, functionIndex: { 'src/m.js': { plain: fn(11, 14), other: fn(16, 19) } }, fileLines: new Map([['src/m.js', JS]]), commentsFor };
    const mem = { file: 'src/m.js', name: 'plain', bare: 'plain', start: 11, end: 14 };
    assert.equal(_hp2(js, '[file] m.js', [mem], null, { calls: false }), 'totals the chunks');
    assert.deepEqual(calls, [], 'no digest read by name when the lines are there');
    const noLines = { ...js, fileLines: new Map() };
    assert.equal(_hp2(noLines, '[file] m.js', [mem], null, { calls: false }), 'via digest', 'a fake without lines still reads through the digest');
    assert.ok(calls.includes('plain'), `the digest was asked for the member: ${calls.join(', ')}`);
  });
  it('a stub without a resolver gets no calls line, and calls: false never asks', () => {
    assert.equal(_hp2(noHeader, '[file] mod.py', [plain]), '');
    assert.equal(_hp2(noHeader, '[file] mod.py', [plain], null, { calls: false }), '');
  });
});

// class-mix-112f-share-and-mirror-echo (2026-12-24). --claim-class all drafts a method, a machine
// and a medium claim from ONE group; the three share every anchor, so the chart's echo detection
// flagged the second and third as probable echoes of the first: a mirror set told it duplicates
// itself. And the run footer's class mix now carries the "means for" count of the population.
import { expandClassMirrors as _ecm, chartEchoes as _ce, classMixLine as _cml } from '../src/commands/pseudo-claims.js';
describe('a mirror set is not an echo of itself', () => {
  const r = (file, name) => ({ filepath: file, name });
  const big = { label: '[file] render.js', resolved: [r('src/render.js', 'a'), r('src/render.js', 'b'), r('src/render.js', 'c')] };
  const small = { label: 'render ~ paint', resolved: [r('src/render.js', 'd'), r('src/render.js', 'e')] };
  const other = { label: 'parse', resolved: [r('src/parse.js', 'f'), r('src/parse.js', 'g')] };

  it('one group under --claim-class all: three sections, no echo flag', () => {
    const sections = _ecm([big], 'all');
    assert.deepEqual(sections.map((s) => s.label), ['[file] render.js [method]', '[file] render.js [system]', '[file] render.js [crm]']);
    assert.deepEqual(sections.map((s) => s._group), [0, 0, 0]);
    assert.equal(_ce(sections).size, 0);
    // the defect, shown: without the group mark the second and third are flagged
    assert.equal(_ce(sections.map(({ _group, ...s }) => s)).size, 2);
  });
  it('under --claim-class both as well', () => {
    assert.equal(_ce(_ecm([big, other], 'both')).size, 0);
  });
  it('two groups sharing a dominant file are still flagged, in the default mode and in all mode', () => {
    const one = _ce(_ecm([big, small, other], 'method'));
    assert.deepEqual([...one.keys()], [1]);
    assert.equal(one.get(1).hostN, 1);
    assert.equal(one.get(1).file, 'src/render.js');
    // all mode: sections 0-2 are big's mirrors, 3-5 small's, 6-8 parse's. Each of small's
    // three is an echo of big's first; none of big's own, and none of parse's.
    const all = _ce(_ecm([big, small, other], 'all'));
    assert.deepEqual([...all.keys()].sort(), [3, 4, 5]);
    for (const k of [3, 4, 5]) assert.equal(all.get(k).hostN, 1);
  });
});

describe('the class-mix line carries the population\'s "means for" count as a text proxy', () => {
  it('names the share and says what it is not', () => {
    const line = _cml([{ class: 'method' }, { class: 'system' }, {}], 'auto');
    assert.match(line, /^_Statutory classes drafted: method 2, system 1 \(--claim-class auto\)\./);
    assert.match(line, /machine-class 18%/);
    assert.match(line, /8% of them contain the words "means for"/);
    assert.match(line, /not a finding that a limitation is read under 112\(f\)/);
    assert.match(line, /A run far from that mix is worth a second look, not a correction\._$/);
  });
});
