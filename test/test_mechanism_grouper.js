// test_mechanism_grouper.js — #284 candidate emitter: seeds, group splitting, vendored-subtree exclusion
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
// test_mechanism_grouper.js — #284 B1 candidate-emitter (src/core/mechanism-grouper.js).
//
// class-seed fixes on a FABRICATED index — deterministic, no indexer; asserts the
// exact behaviors the dozen-wide validation fixed (leaf-merge /
// parent-disambiguation, namespace-record merge, gtest/junit class reject,
// noise-file exclusion). Recall scoring against a real corpus stays a DEV path
// (`--pseudo-claims --ground-truth <gt.lst>` on a local index) — no large vendored
// corpus is committed for it.

import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { groupMechanisms, isOverBroadNamespace, parseAnchorHeader, enumerateFuncs, splitDocSections, docAnchorsForGroup, formatAnchors, dominantFile, echoPairs, GROUPER_DEFAULTS, subTokens, subTokenPartition, splitOversizedGroup, detectVendoredSubtrees, copyrightHolder, isUnderVendored, docHeaderOf } from '../src/core/mechanism-grouper.js';
import { vendoredExclusionLines, coverFileLabels, docCommentOf, outboundCalls } from '../src/core/mechanism-grouper.js';
import { catalogLabelFlag, purposeWithAliases } from '../src/core/mechanism-grouper.js';
import { collectAnchorGroups, parseMinRank, filterGroupsByMinRank, packDisclosure, parseLineAnchor, groundAnchors, formatClaimChart, claimPreambleSnippet, formatChartToc } from '../src/commands/pseudo-claims.js';

// grouper-echo-flag-fold Phase 1: dominant-file detection + echo pairing +
// TOC annotation. Observe-only — nothing here drops or folds a group.
describe('echo flag (dominant file + pairs)', () => {
  const g = (label, files) => ({ label, members: files.map((f) => ({ file: f, name: 'x' })) });

  it('finds the dominant file at the 0.6 boundary inclusive', () => {
    assert.equal(dominantFile(g('a', ['a.js', 'a.js', 'a.js', 'b.js', 'c.js'])), 'a.js'); // 3/5 = 0.6
    assert.equal(dominantFile(g('a', ['a.js', 'a.js', 'b.js', 'c.js', 'd.js'])), null);   // 2/5 spread
    assert.equal(dominantFile({ label: 'e', members: [] }), null);
  });
  it('accepts chart-side anchors (filepath) and never counts doc anchors', () => {
    const chartGroup = { label: 'c', members: [
      { filepath: 'x.js', name: 'f1' }, { filepath: 'x.js', name: 'f2' },
      { filepath: 'README.md', kind: 'lines', start: 1, end: 10 },
    ] };
    assert.equal(dominantFile(chartGroup), 'x.js'); // 2/2 code members; doc excluded
  });
  it('pairs same-dominant-file groups, smaller flagged toward larger', () => {
    const host = g('big (main)', ['j.js', 'j.js', 'j.js', 'j.js']);
    const echo = g('[file] j.js', ['j.js', 'j.js']);
    const spread = g('catalog', ['a.js', 'b.js', 'c.js', 'd.js', 'e.js']);
    const pairs = echoPairs([echo, host, spread]);
    assert.equal(pairs.length, 1);
    assert.equal(pairs[0].host.label, 'big (main)');
    assert.equal(pairs[0].echo.label, '[file] j.js');
    assert.equal(pairs[0].file, 'j.js');
  });
  it('a 3+ cluster yields one pair per non-host; hosts never re-echo', () => {
    const a = g('a', ['f.c', 'f.c', 'f.c']);
    const b = g('b', ['f.c', 'f.c']);
    const c = g('c', ['f.c']);
    const pairs = echoPairs([c, b, a]);
    assert.equal(pairs.length, 2);
    assert.ok(pairs.every((p) => p.host.label === 'a'));
  });
  it('renders the TOC echo suffix on flagged rows only', () => {
    const toc = formatChartToc([
      { n: 1, label: 'big (main)', priority: 3, preamble: 'A method' },
      { n: 2, label: '[file] j.js', priority: 2, preamble: 'A method', echoOf: { hostN: 1, hostLabel: 'big (main)' } },
    ]).join('\n');
    assert.match(toc, /2\. \[P2\] \[file\] j\.js — "A method" — likely echo of #1 big \(main\)/);
    assert.doesNotMatch(toc, /1\. \[P3\] big \(main\).*likely echo/);
  });
});

// chart-toc-rank-display: preamble snippets as claim names + the contents table.
describe('chart TOC and rank display', () => {
  it('extracts the preamble clause up to the first colon, collapsed and truncated', () => {
    assert.equal(claimPreambleSnippet('A method for streaming parsing,\n  comprising: steps.'), 'A method for streaming parsing, comprising');
    assert.equal(claimPreambleSnippet(''), '');
    const long = claimPreambleSnippet('A method ' + 'very '.repeat(40) + 'long: x.');
    assert.ok(long.length <= 90 && long.endsWith('…'));
  });
  it('formats TOC rows with rank, label, and quoted preamble; label-only rows degrade cleanly', () => {
    const lines = formatChartToc([
      { n: 1, label: '[cmd] --candidates', priority: 3, preamble: 'A method for drafting pseudo-claims, comprising' },
      { n: 2, label: '[file] air-gapped.js', priority: null, preamble: '' },
    ]);
    assert.equal(lines[0], '## Contents');
    assert.equal(lines[2], '1. [P3] [cmd] --candidates — "A method for drafting pseudo-claims, comprising"');
    assert.equal(lines[3], '2. [file] air-gapped.js');
  });
});

describe('mechanism-grouper class-seed fixes', () => {
  const mk = (base, s) => ({ type: 'method', base_name: base, start: s, end: s + 9 }); // 10 lines >= minLines
  const cls = (base) => ({ type: 'class', base_name: base, start: 1, end: 2 });
  // No vocabulary on this stub, so extractConcepts yields no token seeds (caught
  // in multiSeedGroups) and every method flows to the class seed — exactly what we
  // want to exercise in isolation.
  const index = {
    _ensureFunctionIndex() {},
    functionIndex: {
      // Two DIFFERENT nested Builder classes — must NOT merge into one "Builder".
      'src/dialog.cpp': { 'AlertDialog::Builder': cls('Builder'), 'AlertDialog::Builder::setTitle': mk('setTitle', 10), 'AlertDialog::Builder::setMessage': mk('setMessage', 20), 'AlertDialog::Builder::setIcon': mk('setIcon', 30) },
      'src/uri.cpp': { 'Uri::Builder': cls('Builder'), 'Uri::Builder::appendPath': mk('appendPath', 10), 'Uri::Builder::appendQuery': mk('appendQuery', 20), 'Uri::Builder::build': mk('build', 30) },
      // ONE class recorded inconsistently (namespaced + bare) — must MERGE.
      'src/paint.cpp': { 'blink::Painter': cls('Painter'), 'blink::Painter::paintBackground': mk('paintBackground', 10), 'blink::Painter::paintBorder': mk('paintBorder', 20), 'Painter::paintText': mk('paintText', 30) },
      // A gtest-style class whose NAME ends in Test — must be rejected (file is not noise).
      'src/harness.cpp': { 'RenderTest': cls('RenderTest'), 'RenderTest::runA': mk('runA', 10), 'RenderTest::runB': mk('runB', 20), 'RenderTest::runC': mk('runC', 30) },
      // A test-suffixed FILE — must be excluded wholesale by the noise pre-filter.
      'src/widget_test.cpp': { 'WidgetTest::a': mk('a', 10), 'WidgetTest::b': mk('b', 20), 'WidgetTest::c': mk('c', 30) },
    },
  };
  const result = groupMechanisms(index, { indexName: 'synthetic', mode: 'multi' });
  const labels = result.groups.map((g) => g.label);

  it('does NOT merge different nested Builders into one bogus [class] Builder', () => {
    assert.ok(!labels.includes('[class] Builder'), `unexpected merged Builder group; labels=${labels.join(' | ')}`);
  });
  it('disambiguates nested classes by parent (AlertDialog::Builder vs Uri::Builder)', () => {
    assert.ok(labels.includes('[class] AlertDialog::Builder'), `missing AlertDialog::Builder; labels=${labels.join(' | ')}`);
    assert.ok(labels.includes('[class] Uri::Builder'), `missing Uri::Builder; labels=${labels.join(' | ')}`);
  });
  it('merges namespace-inconsistent records of one class (blink::Painter + bare Painter)', () => {
    const g = result.groups.find((x) => x.label === '[class] Painter');
    assert.ok(g, `missing merged Painter group; labels=${labels.join(' | ')}`);
    assert.equal(g.members.length, 3);
  });
  it('rejects gtest/junit harness classes (name ends in Test)', () => {
    assert.ok(!labels.includes('[class] RenderTest'), `RenderTest not rejected; labels=${labels.join(' | ')}`);
  });
  it('excludes noise (test-suffixed) files entirely', () => {
    const files = result.groups.flatMap((g) => g.members.map((m) => m.file));
    assert.ok(!files.some((f) => f.includes('widget_test')), 'widget_test.cpp leaked into a group');
    assert.ok(result.noiseFns >= 3, `expected the test file counted as noise; noiseFns=${result.noiseFns}`);
  });
});

// Over-broad namespace rejection (#284 small-corpus fix): an over-cap token is a
// namespace to reject ONLY if it ALSO cross-cuts many files. A concentrated
// mechanism token is kept even when it owns a big fraction of a SMALL corpus —
// which is what stops the grouper returning 0 groups on a small repo. (End-to-end
// validated on a real 3-file zlib corpus: 0 -> 1 group. Not committed as an e2e
// test — a tiny synthetic corpus doesn't surface concepts, and vendoring real
// source is the bloat we removed — so the decision helper is the regression guard.)
describe('over-broad namespace rejection', () => {
  it('keeps a concentrated over-cap token, rejects a spread-out one', () => {
    assert.equal(isOverBroadNamespace(23, 14, 1, 3), false);    // deflate-like: >cap but 1 file -> keep (the fixed misfire)
    assert.equal(isOverBroadNamespace(6, 3, 1, 3), false);      // small-corpus dominant token, concentrated -> keep
    assert.equal(isOverBroadNamespace(185, 160, 30, 26), true); // namespace: >cap AND many files -> reject
    assert.equal(isOverBroadNamespace(10, 14, 20, 3), false);   // under cap -> keep regardless of spread
    assert.equal(isOverBroadNamespace(50, 20, 3, 3), false);    // over cap but fileCount == spreadCap (not >) -> keep
  });
});

// #284 signal-rich gather knobs (--use-docs / --catalog-seed): --use-docs is
// opt-in (default off), the catalog seed is default ON (asserted below), and
// both FAIL OPEN — on a stub index with no files/fileLines
// the doc-vocabulary and command-catalog paths throw internally, are caught,
// and the class seed still produces the same groups as with the flags off.
// (Live-corpus behavior is validated by the measurement runs against the
// scoring harness, not by fixtures — same discipline as the recall dev path.)
describe('signal-rich gather knobs fail open on stub indexes', () => {
  const mk = (base, s) => ({ type: 'method', base_name: base, start: s, end: s + 9 });
  const cls = (base) => ({ type: 'class', base_name: base, start: 1, end: 2 });
  const stub = {
    _ensureFunctionIndex() {},
    functionIndex: {
      'src/uri.cpp': { 'Uri::Builder': cls('Builder'), 'Uri::Builder::appendPath': mk('appendPath', 10), 'Uri::Builder::appendQuery': mk('appendQuery', 20), 'Uri::Builder::build': mk('build', 30) },
    },
  };
  it('the EXPERIMENTAL gather knobs stay off; the catalog seed is now ON', () => {
    // catalogSeed flipped to default-ON (see the command-catalog suite below):
    // it takes CE file coverage 43% -> 60% and is an exact no-op on a codebase
    // with no command surface (.sr_gh, .dspy both produce 0 [cmd] groups).
    // useDocs and literalSeed remain opt-in — both were measured to dilute as
    // well as promote, and neither has a comparable no-op guarantee.
    assert.equal(GROUPER_DEFAULTS.useDocs, false);
    assert.equal(GROUPER_DEFAULTS.catalogSeed, true);
    assert.equal(GROUPER_DEFAULTS.literalSeed, false);
  });
  it('produces identical groups with the flags on (paths fail open)', () => {
    const base = groupMechanisms(stub, { indexName: 's', mode: 'multi' });
    const flagged = groupMechanisms(stub, { indexName: 's', mode: 'multi', useDocs: true, catalogSeed: true, literalSeed: true });
    assert.deepEqual(flagged.groups.map((g) => g.label), base.groups.map((g) => g.label));
    assert.equal(flagged.groups.length, 1); // the Builder class group survives either way
  });
});

// LITERAL seed (issue-289-literal-seed): rare shared literals cluster the
// unassigned residue — membership by CONTAINING the literal (line-range
// bucketing), union across shared literals, rarity/word/spread bounds.
describe('literal seed clustering', () => {
  const fn = (base, s, e) => ({ type: 'function', base_name: base, start: s, end: e });
  // Three cross-file functions joined by two rare literals (a->b, a->c) plus
  // one function sharing only an over-spread literal. No vocabulary and no
  // classes on this stub, so token/class seeds produce nothing.
  const mkIndex = (table) => ({
    _ensureFunctionIndex() {},
    functionIndex: {
      'src/gate.js': { assertLocalOnly: fn('assertLocalOnly', 10, 20), unrelated: fn('unrelated', 30, 40) },
      'src/check.js': { startupCheck: fn('startupCheck', 5, 15) },
      'src/prov.js': { buildHeader: fn('buildHeader', 8, 18) },
    },
    ensureStringTable() { return table; },
  });
  const TABLE = [
    { value: 'air-gapped mode: no egress permitted', count: 2, locations: [
      { filepath: 'src/gate.js', line: 12 }, { filepath: 'src/check.js', line: 7 }] },
    { value: 'air-gapped provenance banner', count: 2, locations: [
      { filepath: 'src/gate.js', line: 15 }, { filepath: 'src/prov.js', line: 10 }] },
    // Over-spread: 11 containing functions would exceed maxLitSpread=10 — but
    // easier to exercise via count guard: huge count is skipped outright.
    { value: 'a common shared message everywhere', count: 99, locations: [
      { filepath: 'src/gate.js', line: 33 }, { filepath: 'src/check.js', line: 9 }] },
    // Too short / no word — never seeds.
    { value: '%s: %d\n', count: 5, locations: [
      { filepath: 'src/gate.js', line: 34 }, { filepath: 'src/check.js', line: 10 }] },
  ];

  it('unions functions sharing rare literals into one [lit] group', () => {
    const result = groupMechanisms(mkIndex(TABLE), { indexName: 's', mode: 'multi', literalSeed: true });
    const lit = result.groups.find((g) => g.label.startsWith('[lit]'));
    assert.ok(lit, `no [lit] group; labels=${result.groups.map((g) => g.label).join(' | ')}`);
    assert.equal(lit.members.length, 3); // assertLocalOnly + startupCheck + buildHeader
    assert.ok(!lit.members.some((m) => m.bare === 'unrelated'), 'over-spread/format literals must not recruit');
  });
  it('labels the group with a quoted, rarest shared literal', () => {
    const result = groupMechanisms(mkIndex(TABLE), { indexName: 's', mode: 'multi', literalSeed: true });
    const lit = result.groups.find((g) => g.label.startsWith('[lit]'));
    assert.match(lit.label, /^\[lit\] "air-gapped/);
  });
  it('stays inert when the flag is off', () => {
    const result = groupMechanisms(mkIndex(TABLE), { indexName: 's', mode: 'multi' });
    assert.ok(!result.groups.some((g) => g.label.startsWith('[lit]')));
  });
  it('does not form a group below minComm (single shared literal, 2 fns)', () => {
    const result = groupMechanisms(mkIndex([TABLE[0]]), { indexName: 's', mode: 'multi', literalSeed: true });
    assert.ok(!result.groups.some((g) => g.label.startsWith('[lit]')), 'a 2-member component must not pass minComm=3');
  });
});

// BODY-MATCH rescue (issue-289-body-match-token-seed): cutoff tokens whose
// NAME-match failed retry membership by body containment. Uses the
// conceptsList test-injectable (the extractConcepts `entries`/`catalog`
// precedent) so the stub controls the cutoff.
describe('body-match token rescue', () => {
  const fn = (base, s, e) => ({ type: 'function', base_name: base, start: s, end: e });
  // 'gapped' name-matches only 2 candidates (sub-minComm orphans); bodies
  // mention it in 2 more functions across files (a string + a call site).
  // 'deflate' name-matches 3 candidates (a real group — never rescued, so
  // its body mention inside checkStuff must NOT recruit checkStuff).
  const mkIndex = () => ({
    _ensureFunctionIndex() {},
    functionIndex: {
      'src/gate.js': { setAirGapped: fn('setAirGapped', 1, 5), assertLocal: fn('assertLocal', 10, 16) },
      'src/check.js': { airGappedStartupCheck: fn('airGappedStartupCheck', 1, 8), checkStuff: fn('checkStuff', 20, 26) },
      'src/zip.js': { deflateInit: fn('deflateInit', 1, 6), deflateRun: fn('deflateRun', 10, 15), deflateEnd: fn('deflateEnd', 20, 25) },
    },
    fileLines: new Map([
      ['src/gate.js', [
        'function setAirGapped(v) {', ' state = v;', ' return state;', ' // gate', '}',
        '', '', '', '',
        'function assertLocal(url) {', " throw new Error('air-gapped mode: no egress');", ' // guard', ' return;', ' //', ' //', '}',
      ]],
      ['src/check.js', [
        'function airGappedStartupCheck() {', ' probe();', ' //', ' //', ' //', ' //', ' //', '}',
        '', '', '', '', '', '', '', '', '', '', '',
        'function checkStuff() {', ' if (isAirGapped()) skip();', ' deflate(buf);', ' //', ' //', ' //', '}',
      ]],
      ['src/zip.js', [
        'function deflateInit() {', ' a();', ' b();', ' c();', ' d();', '}',
        '', '', '',
        'function deflateRun() {', ' a();', ' b();', ' c();', ' d();', '}',
        '', '', '', '',
        'function deflateEnd() {', ' a();', ' b();', ' c();', ' d();', '}',
      ]],
    ]),
  });
  const CONCEPTS = [{ concept: 'gapped', example: 'setAirGapped' }, { concept: 'deflate', example: 'deflateInit' }];

  it('rescues a sub-minComm token via body containment, reclaiming its name orphans', () => {
    const result = groupMechanisms(mkIndex(), { indexName: 's', mode: 'multi', bodyMatchSeed: true, conceptsList: CONCEPTS });
    const body = result.groups.find((g) => g.label.startsWith('[body] gapped'));
    assert.ok(body, `no [body] gapped group; labels=${result.groups.map((g) => g.label).join(' | ')}`);
    const bares = body.members.map((m) => m.bare).sort();
    // 2 name-orphans reclaimed + assertLocal (string) + checkStuff (call site)
    assert.deepEqual(bares, ['airGappedStartupCheck', 'assertLocal', 'checkStuff', 'setAirGapped']);
  });
  it('never rescues a token that formed a real name group', () => {
    const result = groupMechanisms(mkIndex(), { indexName: 's', mode: 'multi', bodyMatchSeed: true, conceptsList: CONCEPTS });
    const deflate = result.groups.find((g) => g.label === 'deflate (deflateInit)');
    assert.ok(deflate, 'deflate name group must survive');
    assert.equal(deflate.members.length, 3); // checkStuff's body mention of deflate must NOT recruit it there
  });
  it('rejects a rescue exceeding maxBodySpread outright', () => {
    const result = groupMechanisms(mkIndex(), { indexName: 's', mode: 'multi', bodyMatchSeed: true, conceptsList: CONCEPTS, maxBodySpread: 3 });
    assert.ok(!result.groups.some((g) => g.label.startsWith('[body]')), 'a 4-hit rescue must be rejected at cap 3');
  });
  it('stays inert when the flag is off, and fails open without fileLines', () => {
    const off = groupMechanisms(mkIndex(), { indexName: 's', mode: 'multi', conceptsList: CONCEPTS });
    assert.ok(!off.groups.some((g) => g.label.startsWith('[body]')));
    const bare = mkIndex(); delete bare.fileLines;
    const on = groupMechanisms(bare, { indexName: 's', mode: 'multi', bodyMatchSeed: true, conceptsList: CONCEPTS });
    assert.ok(!on.groups.some((g) => g.label.startsWith('[body]')));
  });
});

// #291 Part A: inline test functions (Rust #[test] family) are dropped at
// candidate enumeration — the file-level noise filter can't see test modules
// inside lib.rs, which is how a scope-leaked test "class" became a drafted
// claim on writing tests in the Bram field test.
describe('test-attributed candidate filter (#291 A)', () => {
  const stub = {
    _ensureFunctionIndex() {},
    functionIndex: {
      'src/lib.rs': {
        real_mechanism: { type: 'function', base_name: 'real_mechanism', start: 1, end: 8 },
        'IfEmpty::leaked_test_fn': { type: 'method', base_name: 'leaked_test_fn', start: 12, end: 20 },
        'IfEmpty::tokio_test_fn': { type: 'method', base_name: 'tokio_test_fn', start: 24, end: 30 },
      },
    },
    fileLines: new Map([['src/lib.rs', [
      'fn real_mechanism() {', ' a();', ' b();', ' c();', ' d();', ' e();', ' f();', '}',
      '', '',
      '#[test]',
      'fn leaked_test_fn() {', ' assert!(x);', ' //', ' //', ' //', ' //', ' //', ' //', '}',
      '', '',
      '#[tokio::test]',
      'fn tokio_test_fn() {', ' assert!(y);', ' //', ' //', ' //', ' //', '}',
    ]]]),
  };
  it('drops #[test]/#[tokio::test] functions and counts them', () => {
    const { funcs, testFns } = enumerateFuncs(stub, {});
    assert.deepEqual(funcs.map((f) => f.bare), ['real_mechanism']);
    assert.equal(testFns, 2);
  });
  it('fails open without fileLines', () => {
    const bare = { _ensureFunctionIndex() {}, functionIndex: stub.functionIndex };
    const { funcs } = enumerateFuncs(bare, {});
    assert.equal(funcs.length, 3);
  });
  it('a function with a generic name is no candidate for drafting; the cover keeps a long one, marked (function-text-embedding-gaps-and-gui, part B), and since mechanisms-cover-short-and-repeated-definitions a short one and a class with no methods too', () => {
    const idx = { _ensureFunctionIndex() {}, functionIndex: { 'src/tool.js': {
      main: { start: 1, end: 40, type: 'function' },          // generic name, long
      init: { start: 41, end: 42, type: 'function' },         // generic name, under four lines
      parseArguments: { start: 50, end: 60, type: 'function' },
      Tool: { start: 70, end: 200, type: 'class' },           // a class entry: its methods are the candidates
    } } };
    assert.deepEqual(enumerateFuncs(idx, {}).funcs.map((f) => f.bare), ['parseArguments'], 'candidate discovery is unchanged');
    const cover = enumerateFuncs(idx, { cover: true }).funcs;
    assert.deepEqual(cover.map((f) => f.bare), ['main', 'init', 'parseArguments', 'Tool']);
    assert.equal(cover[0].intrinsic, true);
    assert.equal(cover[0].short, undefined, 'a long generic-named function is not a short one');
    assert.equal(cover[2].intrinsic, undefined);
    // the short one and the class with no methods: kept for the count, read by no seed
    assert.deepEqual([cover[1].intrinsic, cover[1].short], [true, true]);
    assert.deepEqual([cover[3].intrinsic, cover[3].classDecl, cover[3].short], [true, true, undefined]);
    const counted = enumerateFuncs(idx, { cover: true });
    assert.deepEqual([counted.shortFns, counted.bareClasses, counted.classDecls], [1, 1, 0]);
    assert.deepEqual(enumerateFuncs(idx, { cover: true, coverShort: false }).funcs.map((f) => f.bare), ['main', 'parseArguments'], 'coverShort: false is the cover as it was');
  });

  // mechanisms-cover-short-and-repeated-definitions (2026-12-23). On the Grokking Deep Learning
  // notebooks the cover read "186 of 186 functions (100%), 8 of 8 files" over an index of 316
  // functions in 13 files: a function under four lines was in no record, and five chapters
  // whose functions are all short (relu, tanh, softmax) had no row.
  describe('the cover keeps functions under four lines without making rows for them', () => {
    const fn = (start, lines, extra = {}) => ({ start, end: start + lines - 1, type: 'function', ...extra });
    const big = {}; for (let i = 0; i < 20; i++) big[`${['load', 'save', 'parse', 'render'][i % 4]}Widget${i}`] = fn(1 + i * 10, 8);
    const idx = { _ensureFunctionIndex() {}, functionIndex: {
      'src/activations.py': { relu: fn(1, 2), tanh: fn(4, 2), softmax: fn(7, 3) },                       // short ones only
      'src/net.py': { 'Net::computeLoss': fn(2, 9, { type: 'method' }), 'Net::applyGradients': fn(12, 9, { type: 'method' }), 'Net::size': fn(22, 2, { type: 'method' }), Net: { start: 1, end: 24, type: 'class' }, helper: fn(30, 2) },
      'src/shapes.py': { 'Dot::area': fn(2, 2, { type: 'method' }), 'Dot::name': fn(5, 2, { type: 'method' }), Dot: { start: 1, end: 7, type: 'class' }, Point: { start: 10, end: 14, type: 'class' } },
      'src/widgets.js': { ...big, tiny1: fn(400, 1), tiny2: fn(402, 2), tiny3: fn(405, 3) },
    } };
    const run = (opts = {}) => groupMechanisms(idx, { mode: 'cover', indexName: 't', ...opts });
    const r = run(), old = run({ coverShort: false });
    const byLabel = (res) => new Map(res.groups.map((g) => [g.label, g]));
    const names = (g) => g.members.map((m) => m.name).sort();

    it('every function is in a record and every file has one; the counts say what was kept', () => {
      const held = new Set(r.groups.flatMap((g) => [...g.ids]));
      assert.equal(held.size, r.funcs.length);
      assert.equal(r.funcs.length, 3 + 4 + 3 + 23, 'the functions, and the one class with no methods');
      assert.deepEqual([r.shortFns, r.bareClasses, r.classDecls], [3 + 2 + 2 + 3, 1, 2]);
      assert.equal(new Set(r.groups.flatMap((g) => g.members.map((m) => m.file))).size, 4);
      assert.equal(new Set(old.groups.flatMap((g) => g.members.map((m) => m.file))).size, 2, 'before: two of the four files had no record');
    });

    it('a file of short functions gets its file record, and a class of short methods gets no record of its own', () => {
      assert.deepEqual(names(byLabel(r).get('[file] activations.py')), ['relu', 'softmax', 'tanh']);
      assert.deepEqual(names(byLabel(r).get('[file] shapes.py')), ['Dot::area', 'Dot::name', 'Point']);
      assert.equal(byLabel(r).has('[class] Dot'), false);
    });

    it('no record is lost or re-cut: the same labels over the same long functions, the short ones beside them', () => {
      const long = (g) => g.members.filter((m) => !m.short && !m.classDecl).map((m) => m.id).sort();
      for (const [label, g] of byLabel(old)) assert.deepEqual(long(byLabel(r).get(label)), g.members.map((m) => m.id).sort(), label);
      const added = [...byLabel(r).keys()].filter((l) => !byLabel(old).has(l)).sort();
      assert.deepEqual(added, ['[file] activations.py', '[file] shapes.py', '[file] widgets.js / other'], 'two files of short functions, and the piece the short ones of a cut file sit in');
      // widgets.js is over the split cap by its long functions alone and is cut as it was; its short ones sit in / other
      const pieces = [...byLabel(r).keys()].filter((l) => l.startsWith('[file] widgets.js'));
      assert.ok(pieces.length >= 2, pieces.join(' | '));
      const home = r.groups.filter((g) => g.members.some((m) => m.name === 'tiny1'));
      assert.deepEqual(home.map((g) => g.label), ['[file] widgets.js / other']);
      assert.equal(r.groups.filter((g) => (g.tags || []).includes('giant')).length, old.groups.filter((g) => (g.tags || []).includes('giant')).length, 'short functions make no record giant');
    });

    it('a one-class file still folds: the class record and the file record hold the same functions, short ones included', () => {
      const c = byLabel(r).get('[class] Net'), f = byLabel(r).get('[file] net.py');
      assert.deepEqual(names(c), ['Net::applyGradients', 'Net::computeLoss', 'Net::size', 'helper']);
      assert.deepEqual(names(f), names(c));
    });
  });
});

// issue-289-doc-anchor-enrichment: heading-bounded doc sections attach to
// groups as path@L anchors, concept-gated and score-thresholded.
describe('doc-anchor enrichment (issue-289)', () => {
  const DOC = [
    '# Detecting AI/ML',                       // L1
    '',
    'CE detects AI/ML constructs mechanically.',
    'The AI/ML detectors include listModels and listKernels.',
    'AI/ML hits roll up into the Hunch score.',
    '',
    '## Unrelated appendix',                   // L7
    'Nothing about the topic here.',
    'Filler line.',
    'More filler.',
  ];
  const idx = {
    fileLines: new Map([
      ['DETECTING_AI_ML.md', DOC],
      ['README.md', ['# Readme', 'General text.', 'More general text.', 'Even more.']],
      ['src/code.js', ['function x() {}']],
    ]),
  };
  const members = [{ bare: 'listModels' }, { bare: 'listKernels' }];

  it('splits heading-bounded sections with the tiny-section skip', () => {
    const secs = splitDocSections(DOC);
    assert.deepEqual(secs.map((s) => [s.start, s.end]), [[1, 10], [7, 10]]);
  });
  it('attaches the matching doc section to a class-shaped concept ("AI/ML" via normalization)', () => {
    const anchors = docAnchorsForGroup(idx, '[class] _AIMLMethods', members);
    assert.equal(anchors.length, 1, `anchors=${anchors.join(' | ')}`);
    assert.match(anchors[0], /^DETECTING_AI_ML\.md@L1-10$/);
  });
  it('never double-attaches a parent section and its overlapping child', () => {
    const anchors = docAnchorsForGroup(idx, '[class] _AIMLMethods', members, { docMinScore: 3 });
    // With a low threshold both DETECTING sections (L1-10 parent, L7-10 child
    // would not qualify — but any same-file second pick must not overlap the
    // first. At most one anchor per overlapping range.
    const perFile = {};
    for (const a of anchors) { const f = a.split('@')[0]; perFile[f] = (perFile[f] || 0) + 1; }
    for (const [f, n] of Object.entries(perFile)) assert.ok(n <= 1 || f !== 'DETECTING_AI_ML.md', `overlapping picks in ${f}`);
  });
  it('attaches nothing without a concept hit (member names alone cannot attach)', () => {
    const anchors = docAnchorsForGroup(idx, '[class] Unrelated', members);
    assert.deepEqual(anchors, []);
  });
  it('fails open without fileLines', () => {
    assert.deepEqual(docAnchorsForGroup({}, '[class] _AIMLMethods', members), []);
  });
  it('emits doc anchors FIRST in formatAnchors when docAnchorsFor is supplied', () => {
    const result = { groups: [{ label: '[class] _AIMLMethods', ids: new Set(), members: [{ file: 'src/a.js', name: 'listModels', bare: 'listModels' }] }], noiseFiles: 0, noiseFns: 0, mode: 'multi' };
    const text = formatAnchors(result, { indexName: 't', docAnchorsFor: () => ['DETECTING_AI_ML.md@L1-10'] });
    const lines = text.split('\n').filter(Boolean);
    const hdr = lines.findIndex((l) => l.startsWith('# [class] _AIMLMethods'));
    assert.equal(lines[hdr + 1], 'DETECTING_AI_ML.md@L1-10');
    assert.equal(lines[hdr + 2], 'src/a.js@listModels');
  });
});

// issue-286-doc-line-anchors: `path@L<start>[-<end>]` anchors on any indexed
// file — the docs-as-evidence channel. Grammar, grounding contract, and chart
// rendering; end-to-end resolution is verified live via a dry run.
describe('doc line anchors (issue-286)', () => {
  const docIndex = {
    fileLines: new Map([
      ['bram-main/docs/apis.md', ['# APIs', '', 'worklist routes:', '- resolve', '- mutate', '- commit', 'notes', 'more notes', 'end']],
      ['other/apis.md', ['dupe']],
    ]),
  };

  it('parses both range and single-line forms, rejecting garbage', () => {
    assert.deepEqual(parseLineAnchor('docs/apis.md@L3-6'), { file: 'docs/apis.md', start: 3, end: 6 });
    assert.deepEqual(parseLineAnchor('docs/apis.md@L7'), { file: 'docs/apis.md', start: 7, end: 7 });
    assert.equal(parseLineAnchor('a.js@func'), null);
    assert.equal(parseLineAnchor('a.md@L0'), null);
    assert.equal(parseLineAnchor('a.md@L9-3'), null);
  });
  it('grounds an in-bounds doc cite via exact or unique-suffix path', () => {
    const { grounded, dropped } = groundAnchors(docIndex, [{ file: 'bram-main/docs/apis.md', func: 'L3-6', line: 0, element: 'worklist routes' }]);
    assert.equal(dropped.length, 0);
    assert.deepEqual(grounded[0], { file: 'bram-main/docs/apis.md', func: '', start: 3, end: 6, element: 'worklist routes', kind: 'lines' });
  });
  it('drops out-of-bounds ranges and unindexed or ambiguous doc paths', () => {
    const { grounded, dropped } = groundAnchors(docIndex, [
      { file: 'bram-main/docs/apis.md', func: 'L50-60', line: 0, element: 'x' },
      { file: 'missing.md', func: 'L1-2', line: 0, element: 'y' },
      { file: 'apis.md', func: 'L1-2', line: 0, element: 'z' }, // suffix matches two files
    ]);
    assert.equal(grounded.length, 0);
    assert.equal(dropped.length, 3);
    assert.match(dropped[0].reason, /out of bounds/);
    assert.match(dropped[1].reason, /not in index/);
    assert.match(dropped[2].reason, /ambiguous/);
  });
  it('renders doc cites as path@L range with a (doc) marker in the chart', () => {
    const lines = formatClaimChart('A method, comprising: storing worklist routes in a manifest.', [
      { file: 'bram-main/docs/apis.md', func: '', start: 3, end: 6, element: 'worklist routes manifest', kind: 'lines' },
    ]);
    const body = lines.join('\n');
    assert.match(body, /`bram-main\/docs\/apis\.md@L3-6` \(doc\)/);
  });
});

// #291 Part B: pack-budget omissions disclose in the lean artifact.
describe('packDisclosure (#291 B)', () => {
  it('is empty when nothing was dropped or truncated', () => {
    assert.equal(packDisclosure({ resolved: [1, 2], truncatedAnchors: [], droppedForBudget: 0 }), '');
  });
  it('reports omitted and truncated counts against the resolved total', () => {
    const d = packDisclosure({ resolved: new Array(121), truncatedAnchors: ['a', 'b'], droppedForBudget: 113 });
    assert.match(d, /packed 8 of 121 resolved anchor/);
    assert.match(d, /113 omitted for the pack budget/);
    assert.match(d, /2 truncated/);
  });
});

// parseAnchorHeader: the inverse of the formatAnchors / --rank emit grammar.
// The MECHANISM hint keeps label + purpose; the `(N fns)` count, `[P…]` tag
// (with its ranker note), and bare trailing tier tags are the annotations
// stripped so triage metadata never reaches the drafter as mechanism identity.
describe('parseAnchorHeader', () => {
  it('parses a ranked header — em-dash inside the note, purpose after', () => {
    const h = parseAnchorHeader('# [class] CodeSearchIndex  (79 fns)  [P3 codebase-specific/keep — Core index building — and graphs.]  — * Core data structure for Code Exam');
    assert.deepEqual(h, { label: '[class] CodeSearchIndex', priority: 3, fold: 'keep', purpose: '* Core data structure for Code Exam' });
  });
  it('keeps parens that belong to the label (token namesake), carrying fold', () => {
    const h = parseAnchorHeader('# catalog (exportCatalogJson)  (12 fns)  [P1 standard-pattern/split — six catalogs]  — exporters and reporting');
    assert.equal(h.label, 'catalog (exportCatalogJson)');
    assert.equal(h.priority, 1);
    assert.equal(h.fold, 'split'); // #291 Part C
  });
  it('parses an unranked header (no tag) with purpose', () => {
    const h = parseAnchorHeader('# dupes (structDupes)  (5 fns)  — struct-dupes detection');
    assert.deepEqual(h, { label: 'dupes (structDupes)', priority: null, fold: null, purpose: 'struct-dupes detection' });
  });
  it('strips a bare trailing tier tag from a hand-tagged header', () => {
    const h = parseAnchorHeader('# Claim 1 — multisect search [P3]');
    assert.deepEqual(h, { label: 'Claim 1 — multisect search', priority: 3, fold: null, purpose: '' });
  });
  it('treats [unscored] as no priority and keeps the purpose', () => {
    const h = parseAnchorHeader('# census (censusImports)  (4 fns)  [unscored]  — import census');
    assert.deepEqual(h, { label: 'census (censusImports)', priority: null, fold: null, purpose: 'import census' });
  });
  it('passes a plain header through whole', () => {
    const h = parseAnchorHeader('# Claim 2 — census');
    assert.deepEqual(h, { label: 'Claim 2 — census', priority: null, fold: null, purpose: '' });
  });
});

// collectAnchorGroups consumes parseAnchorHeader: groups carry the CLEAN label
// + purpose (annotation-free), banner lines with no anchors are dropped.
describe('collectAnchorGroups header hygiene', () => {
  const tmp = path.join(os.tmpdir(), `ce_test_anchors_${process.pid}.lst`);
  fs.writeFileSync(tmp, [
    '# mechanism-ranker  index=.X  group-by=multi  2 groups — RANKED by m (observe-only)',
    '',
    '# [class] CodeSearchIndex  (79 fns)  [P3 codebase-specific/keep — Core — index.]  — * Core data structure',
    'a.js@f',
    '# Claim 1 — multisect [P3]',
    'b.js@g',
  ].join('\n'), 'utf8');
  after(() => { try { fs.unlinkSync(tmp); } catch { /* */ } });

  it('yields clean labels/purposes and drops the banner', () => {
    const groups = collectAnchorGroups(`@${tmp}`);
    assert.equal(groups.length, 2);
    assert.equal(groups[0].label, '[class] CodeSearchIndex');
    assert.equal(groups[0].purpose, '* Core data structure');
    assert.deepEqual(groups[0].specs, ['a.js@f']);
    assert.equal(groups[1].label, 'Claim 1 — multisect');
    assert.equal(groups[1].purpose, '');
  });
  it('inline specs form one label-less group', () => {
    assert.deepEqual(collectAnchorGroups('a.js@f;b.js@g'), [{ label: null, priority: null, fold: null, purpose: '', specs: ['a.js@f', 'b.js@g'] }]);
  });
  it('carries the parsed priority for the --min-rank consumer', () => {
    const tmp2 = path.join(os.tmpdir(), `ce_test_rank_${process.pid}.lst`);
    fs.writeFileSync(tmp2, '# top (x)  (3 fns)  [P3 codebase-specific/keep — kernel]  — core\na.js@f\n# low (y)  (3 fns)  [P0 standard-pattern/merge — ui]  — chrome\nb.js@g\n', 'utf8');
    try {
      const groups = collectAnchorGroups(`@${tmp2}`);
      assert.deepEqual(groups.map((g) => g.priority), [3, 0]);
    } finally { try { fs.unlinkSync(tmp2); } catch { /* */ } }
  });
});

// --min-rank (pseudo-claims-min-rank): draft-time floor over parsed [P..]
// tags. Default P2 only when tags are present; untagged groups always draft.
describe('min-rank draft filter', () => {
  const g = (priority) => ({ priority });
  const ranked = [g(3), g(2), g(1), g(0), g(null)];
  const unranked = [g(null), g(null), g(null)];

  it('parses both spellings and rejects garbage', () => {
    assert.equal(parseMinRank('P2'), 2);
    assert.equal(parseMinRank('p0'), 0);
    assert.equal(parseMinRank('3'), 3);
    assert.equal(parseMinRank(null), null);
    assert.ok(Number.isNaN(parseMinRank('4')));
    assert.ok(Number.isNaN(parseMinRank('high')));
  });
  it('defaults to P2 on a tagged list, keeping untagged groups', () => {
    const r = filterGroupsByMinRank(ranked, null);
    assert.equal(r.floor, 2);
    assert.deepEqual(r.groups.map((x) => x.priority), [3, 2, null]);
    assert.equal(r.dropped, 2);
  });
  it('does not filter an unranked list by default', () => {
    const r = filterGroupsByMinRank(unranked, null);
    assert.equal(r.dropped, 0);
    assert.equal(r.groups.length, 3);
  });
  it('honors an explicit floor, untagged still drafting', () => {
    const r = filterGroupsByMinRank(ranked, 'P3');
    assert.deepEqual(r.groups.map((x) => x.priority), [3, null]);
  });
  it('explicit 0 drafts everything', () => {
    const r = filterGroupsByMinRank(ranked, '0');
    assert.equal(r.groups.length, 5);
    assert.equal(r.dropped, 0);
  });
});

// ---------------------------------------------------------------------------
// grouper-split-oversized: partition a too-large group on the LOCAL vocabulary
// of its own member names.
//
// WHY NOT RECURSION. The first implementation re-ran groupMechanisms over the
// group's members and split NOTHING: 15 of 15 oversized sr_gh groups came back
// `indivisible`, and disabling the class seed did not help. Re-running a
// clustering algorithm over one of its own output clusters reproduces that
// cluster -- the features that made those functions group together are still
// their dominant shared features. Local sub-tokens are a different feature
// space, one the parent grouping did not use.
//
// MEASURED on .sr_gh: 23 groups -> 67, only 2 still oversized (both correctly
// declined as `no-reduction`), and `--group-max 0` reproduces the pre-split
// candidates file byte-for-byte.

describe('sub-token splitting of oversized groups', () => {
  const mk = (label, names) => ({
    label,
    ids: new Set(names.map((n, i) => `${label}#${i}`)),
    members: names.map((n, i) => ({ id: `${label}#${i}`, bare: n, file: 'x.py', name: n })),
  });
  const O = { ...GROUPER_DEFAULTS, groupMax: 5 };

  it('splits snake_case and camelCase, strips leading underscores', () => {
    assert.deepEqual(subTokens('_build_lr_scheduler'), ['build', 'scheduler']);
    assert.deepEqual(subTokens('forwardBackwardBatch'), ['forward', 'backward', 'batch']);
    assert.deepEqual(subTokens('__init__'), ['init']);
  });

  it('drops tokens too short or too generic to carry a mechanism', () => {
    // The stop list is deliberately short -- frequency bounds do most of the
    // filtering, and an over-eager list would suppress real mechanisms.
    assert.deepEqual(subTokens('get_x'), []);
    assert.ok(subTokens('load_checkpoint').includes('checkpoint'));
    assert.ok(subTokens('run_training').includes('run'), 'run can be the substance of a limitation');
  });

  it('partitions on shared sub-tokens', () => {
    const g = mk('C', ['build_optimizer', 'build_scheduler', 'build_module',
      'save_checkpoint', 'load_checkpoint', 'delete_checkpoint']);
    const parts = subTokenPartition(g, { ...O, minComm: 3 });
    const labels = parts.map((p) => p.label).sort();
    assert.deepEqual(labels, ['build', 'checkpoint']);
    assert.equal(parts.reduce((n, p) => n + p.members.length, 0), 6, 'every member placed');
  });

  // mechanisms-record-quality, Part A (Bram's cover, 2026-11-04: `[file]
  // lib.rs / only / other`, `/ with`, `/ are`, `/ from`, twelve records named
  // by an English function word; sr_gh `/ should`, `/ with`). Function words
  // and id-shaped tokens never seed a sub-group; verbs and nouns that can be
  // the substance of a limitation (run, load, init, test) still do.
  it('English function words never name a sub-group: a group whose only shared tokens are only/with is indivisible', () => {
    assert.deepEqual(subTokens('alpha_only'), ['alpha']);
    assert.deepEqual(subTokens('run_with_care'), ['run', 'care']);
    assert.deepEqual(subTokens('should_retry_when_busy'), ['retry', 'busy']);
    const g = mk('[file] lib.rs', ['alpha_only', 'beta_only', 'gamma_only', 'delta_with', 'eps_with', 'zeta_with']);
    assert.deepEqual(subTokenPartition(g, { ...O, minComm: 3 }), []);
  });

  it('an id-shaped token (a hex run, a digit string) never names a sub-group; a word with a digit in it still can', () => {
    assert.deepEqual(subTokens('ses_e7a003fefffec_a'), ['ses']);
    assert.deepEqual(subTokens('step_2026_run'), ['step', 'run']);
    assert.deepEqual(subTokens('quantize_int8_path'), ['quantize', 'int8', 'path']);
    const g = mk('C', ['ses_e7a003fefffec_a', 'ses_e7a003fefffec_b', 'ses_e7a003fefffec_c', 'build_x', 'build_y', 'build_z']);
    const labels = subTokenPartition(g, { ...O, minComm: 3 }).map((p) => p.label);
    assert.ok(labels.includes('build') && !labels.includes('e7a003fefffec'), labels.join(', '));
  });

  // Part B: the harvester gives a split file's header to one piece, the first
  // sub-group, through nested splits; the grouper marks it so the harvester
  // needs no state of its own.
  it('the first sub-group of a split is marked the file header\'s bearer, through a nested split; its siblings are not', () => {
    const g = mk('[file] big.js', ['build_run_a', 'build_run_b', 'build_run_c', 'build_load_x', 'build_load_y', 'build_load_z', 'save_p', 'save_q', 'save_r']);
    const r = splitOversizedGroup(null, g, new Map(), { ...O, groupMax: 5 });
    // Equal-sized pieces keep the order their first member set, so `run`
    // (build_run_a is the first member) precedes `load`.
    assert.deepEqual(r.groups.map((s) => s.label), ['[file] big.js / build / run', '[file] big.js / build / load', '[file] big.js / save']);
    assert.deepEqual(r.groups.map((s) => !!s.splitFirst), [true, false, false]);
  });

  it('a token in nearly every member does not discriminate, so it is not a seed', () => {
    // It is what makes this ONE group; seeding on it would reproduce the parent.
    const g = mk('C', ['do_thing_a', 'do_thing_b', 'do_thing_c', 'do_thing_d']);
    assert.deepEqual(subTokenPartition(g, { ...O, minComm: 3 }), []);
  });

  it('ORPHANS go to a residual sub-group, they are not discarded', () => {
    // The first cut rejected any split leaving >40% unassigned, which was only
    // sound if orphans were dropped. Keeping them turned four rejected splits
    // into accepted ones on the sr_gh run.
    const g = mk('C', ['build_a', 'build_b', 'build_c', 'zeta', 'omega', 'kappa']);
    const parts = subTokenPartition(g, { ...O, minComm: 3 });
    const other = parts.find((p) => p.label === 'other');
    assert.ok(other, 'leftovers must survive');
    assert.equal(other.members.length, 3);
  });

  it('is DETERMINISTIC — two runs of --candidates must produce the same file', () => {
    const g = mk('C', ['alpha_run', 'beta_run', 'gamma_run', 'alpha_load', 'beta_load', 'gamma_load']);
    const a = subTokenPartition(g, { ...O, minComm: 3 }).map((p) => `${p.label}:${p.members.length}`);
    const b = subTokenPartition(g, { ...O, minComm: 3 }).map((p) => `${p.label}:${p.members.length}`);
    assert.deepEqual(a, b);
  });

  it('leaves a group at or under groupMax completely alone', () => {
    const g = mk('C', ['build_a', 'build_b', 'build_c']);
    const r = splitOversizedGroup(null, g, new Map(), { ...O, groupMax: 5 });
    assert.equal(r.groups.length, 1);
    assert.equal(r.split, null, 'no report line for a group that was never a candidate');
  });

  it('groupMax 0 disables splitting entirely — prior artifacts stay reproducible', () => {
    const g = mk('C', ['build_a', 'build_b', 'build_c', 'save_x', 'save_y', 'save_z']);
    for (const groupMax of [0, Infinity]) {
      const r = splitOversizedGroup(null, g, new Map(), { ...O, groupMax });
      assert.equal(r.groups.length, 1, `groupMax ${groupMax} must not split`);
    }
  });

  it('DECLINES rather than chunking when the group will not divide', () => {
    // Methods 1-11 of a class are not a mechanism. One oversized coherent group
    // beats three incoherent ones, so the fallback is "emit intact", never
    // "chunk by declaration order".
    const g = mk('C', ['aaa_x', 'bbb_y', 'ccc_z', 'ddd_w', 'eee_v', 'fff_u']);
    const r = splitOversizedGroup(null, g, new Map(), { ...O, groupMax: 5 });
    assert.equal(r.groups.length, 1);
    assert.equal(r.groups[0].members.length, 6, 'emitted intact, nothing dropped');
    assert.equal(r.split.reason, 'indivisible');
  });

  it('declines a "split" whose largest part is nearly the whole parent', () => {
    // Peeling off one small group and relabelling the rest is not a division.
    const g = mk('C', ['build_a', 'build_b', 'build_c', 'build_d', 'build_e',
      'build_f', 'build_g', 'zzz_1', 'zzz_2', 'zzz_3']);
    const r = splitOversizedGroup(null, g, new Map(), { ...O, groupMax: 5, splitMaxShare: 0.8 });
    if (r.groups.length === 1) assert.equal(r.split.reason, 'no-reduction');
    else assert.ok(r.groups.every((x) => x.members.length < 10));
  });

  it('sub-group labels name their parent, so [class] inflation stays visible', () => {
    const g = mk('[class] Trainer', ['build_a', 'build_b', 'build_c',
      'save_x', 'save_y', 'save_z']);
    const r = splitOversizedGroup(null, g, new Map(), { ...O, groupMax: 5 });
    assert.ok(r.groups.length > 1, 'this fixture should split');
    for (const s of r.groups) {
      assert.ok(s.label.startsWith('[class] Trainer / '),
        `sub-group lost its parent: ${s.label}`);
    }
  });

  it('reports the split so two runs are comparable', () => {
    const g = mk('C', ['build_a', 'build_b', 'build_c', 'save_x', 'save_y', 'save_z']);
    const r = splitOversizedGroup(null, g, new Map(), { ...O, groupMax: 5 });
    assert.ok(r.split && r.split.into, 'a split must be reported');
    assert.equal(r.split.n, 6);
    assert.ok(r.split.into.length >= 2);
  });

  it('recursion is bounded — nothing loops on an unsplittable remainder', () => {
    const names = [];
    for (let i = 0; i < 40; i += 1) names.push(`build_thing${i}`);
    const g = mk('C', names);
    const r = splitOversizedGroup(null, g, new Map(), { ...O, groupMax: 5, splitMaxDepth: 2 });
    assert.ok(Array.isArray(r.groups) && r.groups.length >= 1);
  });

  it('every member of a split parent survives somewhere', () => {
    // The item exists to raise coverage; a split that loses members would be
    // working against its own purpose.
    const g = mk('C', ['build_a', 'build_b', 'build_c', 'save_x', 'save_y', 'save_z', 'lone_wolf']);
    const r = splitOversizedGroup(null, g, new Map(), { ...O, groupMax: 5 });
    const seen = new Set(r.groups.flatMap((x) => x.members.map((m) => m.id)));
    assert.equal(seen.size, 7, 'no member may vanish in a split');
  });
});

// ---------------------------------------------------------------------------
// candidates-claim-worthiness: exclude third-party subtrees from CANDIDATE
// DISCOVERY (not from the index).
//
// MEASURED on .sr_gh: 98 of 156 grounded anchors (63%) landed in a vendored
// copy of ByteDance's verl RL framework, so 23 claims about a chain-of-thought
// faithfulness repo were about PPO batching and FSDP sharding. After exclusion
// the groups are FaithfulnessEvaluator / AgentTranscript / BaseAgent / Prompt.
//
// EVERY SIMPLER SIGNAL WAS REFUTED FIRST, which is why the rule is a
// conjunction and the tests below pin each half:
//   - path names miss `train/verl/` (not a conventional vendor directory)
//   - "differs from the project's dominant holder" is BACKWARDS on .sr_gh
//     (381/449 headered files ARE ByteDance)
//   - copyright alone is absent on .CE_081726 (0 headers in 159 files)
//   - a nested manifest alone over-triggers on the project's own sub-app

describe('third-party subtree detection', () => {
  const idx = (files) => ({ fileLines: new Map(Object.entries(files)) });
  const CR = (who) => [`# Copyright 2024 ${who}`, '#', '# Licensed under Apache 2.0', 'code'];

  it('flags a NESTED package root whose files have their own dominant holder', () => {
    const v = detectVendoredSubtrees(idx({
      'proj/src/main.py': ['def main(): pass'],
      'proj/train/setup.py': CR('Bytedance Ltd'),
      'proj/train/verl/a.py': CR('Bytedance Ltd'),
      'proj/train/verl/b.py': CR('Bytedance Ltd'),
      'proj/train/verl/c.py': CR('Bytedance Ltd'),
    }));
    assert.equal(v.length, 1);
    assert.equal(v[0].root, 'proj/train');
    assert.match(v[0].holder, /Bytedance/);
  });

  it('does NOT flag a nested manifest with no copyright headers', () => {
    // Absence of the signal is not evidence of third-party origin. This is the
    // project's own sub-app (.sr_gh's w2s_research/web_ui/frontend).
    const v = detectVendoredSubtrees(idx({
      'proj/web/package.json': ['{"name":"ui"}'],
      'proj/web/a.js': ['export const a = 1;'],
      'proj/web/b.js': ['export const b = 2;'],
      'proj/web/c.js': ['export const c = 3;'],
    }));
    assert.deepEqual(v, []);
  });

  it('does NOT flag copyright headers without a nested manifest', () => {
    const v = detectVendoredSubtrees(idx({
      'proj/a.py': CR('Acme Inc'), 'proj/b.py': CR('Acme Inc'), 'proj/c.py': CR('Acme Inc'),
    }));
    assert.deepEqual(v, []);
  });

  it('does NOT flag a manifest at the index root — that IS the project', () => {
    const v = detectVendoredSubtrees(idx({
      'setup.py': CR('Acme Inc'), 'a.py': CR('Acme Inc'), 'b.py': CR('Acme Inc'), 'c.py': CR('Acme Inc'),
    }));
    assert.deepEqual(v, []);
  });

  // grouper-vendored-root-single-top-folder (2026-10-19, .CE101826): in a zip
  // index every path sits under the archive's top folder, so the root
  // manifest has a slash, the whole project became a "nested" package root
  // with one holder (the file-headers sweep), and the grouper had nothing to
  // group. A manifest directory that holds EVERY indexed file is the project,
  // zip or parent-folder index alike; manifests nested under it are judged as
  // before.
  it('does NOT flag a zip-prefixed single top folder holding every file — that IS the project', () => {
    const v = detectVendoredSubtrees(idx({
      'code-exam-main.zip!code-exam-main/package.json': ['{"name":"code-exam"}'],
      'code-exam-main.zip!code-exam-main/src/a.js': CR('Andrew Schulman'),
      'code-exam-main.zip!code-exam-main/src/b.js': CR('Andrew Schulman'),
      'code-exam-main.zip!code-exam-main/src/c.js': CR('Andrew Schulman'),
      'code-exam-main.zip!code-exam-main/test/d.js': CR('Andrew Schulman'),
    }));
    assert.deepEqual(v, []);
  });

  it('does NOT flag a plain single top folder holding every file (a parent-folder index)', () => {
    const v = detectVendoredSubtrees(idx({
      'proj/setup.py': CR('Acme Inc'), 'proj/a.py': CR('Acme Inc'), 'proj/b.py': CR('Acme Inc'), 'proj/c.py': CR('Acme Inc'),
    }));
    assert.deepEqual(v, []);
  });

  it('under a single top folder, a nested manifest with its own holder is still flagged — and only it', () => {
    const v = detectVendoredSubtrees(idx({
      'proj/setup.py': CR('Acme Inc'),
      'proj/src/main.py': CR('Acme Inc'),
      'proj/src/util.py': CR('Acme Inc'),
      'proj/src/cli.py': CR('Acme Inc'),
      'proj/train/setup.py': CR('Bytedance Ltd'),
      'proj/train/verl/a.py': CR('Bytedance Ltd'),
      'proj/train/verl/b.py': CR('Bytedance Ltd'),
      'proj/train/verl/c.py': CR('Bytedance Ltd'),
    }));
    assert.deepEqual(v.map((x) => x.root), ['proj/train']);
  });

  it('does NOT flag a subtree with no dominant holder', () => {
    const v = detectVendoredSubtrees(idx({
      'proj/x/setup.py': CR('One Corp'), 'proj/x/a.py': CR('Two Corp'),
      'proj/x/b.py': CR('Three Corp'), 'proj/x/c.py': CR('Four Corp'),
    }));
    assert.deepEqual(v, []);
  });

  it('computes the share over HEADERED files, not all files', () => {
    // .sr_gh: 866 files under train/, only 449 headered. Dividing by 866 puts a
    // genuine 85% detection at 44% and misses it entirely.
    // One project file outside the subtree: a manifest directory holding every
    // indexed file is the project itself (grouper-vendored-root-single-top-folder).
    const files = { 'p/main.py': ['def main(): pass'], 'p/t/setup.py': CR('Vendor Co') };
    for (let i = 0; i < 3; i += 1) files[`p/t/h${i}.py`] = CR('Vendor Co');
    for (let i = 0; i < 40; i += 1) files[`p/t/plain${i}.py`] = ['x = 1'];
    const v = detectVendoredSubtrees(idx(files));
    assert.equal(v.length, 1, '4 headered of 44 files must still flag');
    assert.equal(v[0].headered, 4);
    assert.equal(v[0].files, 44);
  });

  it('copyrightHolder normalizes affiliate boilerplate to one holder', () => {
    assert.match(copyrightHolder(['# Copyright 2024 Bytedance Ltd. and/or its affiliates']), /^Bytedance Ltd$/);
    assert.match(copyrightHolder(['/* Copyright (c) 2019-2023 Acme, Inc. All rights reserved. */']), /Acme/);
    assert.equal(copyrightHolder(['function f() {}']), null);
    assert.equal(copyrightHolder(null), null);
  });

  it('only looks at the first 25 lines — a mid-file mention is not a header', () => {
    const lines = new Array(40).fill('code');
    lines[35] = '// Copyright 2024 Somebody Else';
    assert.equal(copyrightHolder(lines), null);
  });

  it('isUnderVendored matches a subtree and tolerates backslash paths', () => {
    const v = [{ root: 'proj/train' }];
    assert.ok(isUnderVendored('proj/train/verl/a.py', v));
    assert.ok(isUnderVendored(['proj', 'train', 'verl', 'b.py'].join(String.fromCharCode(92)), v));
    assert.equal(isUnderVendored('proj/src/main.py', v), null);
    assert.equal(isUnderVendored('proj/trainer/x.py', v), null, 'prefix must be a path boundary');
  });

  it('a malformed index does not throw — detection fails open', () => {
    assert.deepEqual(detectVendoredSubtrees({}), []);
    assert.deepEqual(detectVendoredSubtrees({ fileLines: null }), []);
  });

  it('the exclusion lines are one source for the candidates file and the --filter path', () => {
    assert.deepEqual(vendoredExclusionLines({ groups: [] }), []);
    assert.deepEqual(vendoredExclusionLines({ vendored: [] }), []);
    const lines = vendoredExclusionLines({
      vendored: [{ root: 'proj/train', holder: 'Bytedance Ltd', holderFiles: 381, headered: 449, files: 866 }],
      vendorFiles: 866, vendorFns: 2667,
    });
    assert.equal(lines.length, 2);
    assert.match(lines[0], /^# excluded \(third-party\): proj\/train  866 files  \[Bytedance Ltd, 381\/449 headered\]  --include-vendored to keep$/);
    assert.match(lines[1], /^# 2667 function\(s\) in 866 file\(s\) excluded from candidate discovery/);
  });
});

// ---------------------------------------------------------------------------
// catalog-seed-default-on: group by COMMAND, not by substring.
//
// asus-CC traced why CE's own pseudo-claims never see pseudo-claims.js (#314):
// token seeding groups on a SUBSTRING of the bare function name, and `claim`
// sweeps 35 functions into one blob -- including `_printDisclaimer`
// ("dis-CLAIM-er"), `claimUp` (a different sense), and `claimsCostGate`. The
// sub-token splitter cannot divide it, because the token that UNITES the group
// is a feature noun while the tokens that would DISTINGUISH members are verbs
// that cross-cut every feature.
//
// Their conclusion was that grouping by command is "a seed CE does not have".
// CE has it -- it was opt-in and off.
//
// MEASURED, .CE_081726:  41 -> 62 groups, files 40/92 (43%) -> 55/92 (60%),
// top-file share of grouped functions 28% -> 20%.
// MEASURED, .sr_gh and .dspy: 0 [cmd] groups, byte-identical output.

describe('command-catalog seed defaults', () => {
  it('is ON by default, and CAPPED so a big command surface cannot flood', () => {
    // The cap is what makes default-on safe without sampling every corpus: the
    // seed previously iterated EVERY cli option, so a codebase with 200
    // commands could emit 200 groups. Mirrors `classes`.
    assert.equal(GROUPER_DEFAULTS.catalogSeed, true);
    assert.ok(Number.isInteger(GROUPER_DEFAULTS.catalogMax) && GROUPER_DEFAULTS.catalogMax > 0,
      'an uncapped seed is the over-proliferation risk that blocks defaulting it on');
  });

  it('fails open on a stub index — no catalog, no groups, no throw', () => {
    // Same contract as the token seed. A stub index without fileLines must not
    // break grouping; it just contributes nothing.
    const idx = { functionIndex: {}, fileLines: new Map() };
    const r = groupMechanisms(idx, { indexName: 'stub' });
    assert.ok(Array.isArray(r.groups));
  });

  it('opting out reproduces the pre-default grouping exactly', () => {
    // --no-catalog-seed must reproduce every candidates file generated before
    // the default flipped, or prior artifacts stop being comparable.
    const idx = { functionIndex: {}, fileLines: new Map() };
    const on = groupMechanisms(idx, { indexName: 'stub' });
    const off = groupMechanisms(idx, { indexName: 'stub', catalogSeed: false });
    assert.deepEqual(on.groups.map((g) => g.label), off.groups.map((g) => g.label));
  });
});

describe('the catalog cap reports what it skipped', () => {
  it('threads the counters out of BOTH seed paths', () => {
    // catalogCapped was a dead store: multiSeedGroups returned a bare array, so
    // the count could not reach groupMechanisms or formatAnchors and nothing
    // printed it. The cap was the one bound in the candidates header that was
    // silent -- and the one most likely working unobserved, since it exists
    // BECAUSE the large-command-surface corpora went unsampled.
    const idx = { functionIndex: {}, fileLines: new Map() };
    for (const mode of ['multi', 'concept']) {
      const r = groupMechanisms(idx, { indexName: 'stub', mode });
      assert.equal(typeof r.catalogMade, 'number', `${mode}: catalogMade missing`);
      assert.equal(typeof r.catalogCapped, 'number', `${mode}: catalogCapped missing`);
    }
  });

  it('says NOTHING when the cap did not fire', () => {
    // A line reading "0 skipped" on every run trains the reader to skip it, and
    // this one has to be noticed the first time it appears. Same rule as
    // `# Repaired:` in the synonymize provenance.
    const out = formatAnchors({ groups: [], noiseFiles: 0, noiseFns: 0, mode: 'multi',
      catalogMade: 3, catalogCapped: 0 }, { indexName: 'x' });
    assert.ok(!/catalog seed:/.test(out));
  });

  it('names the count when it DID fire, and says what the count is not', () => {
    // The first wording said "197 command(s) DROPPED" at --catalog-max 5. CE has
    // ~202 CLI options and only 21 ever form a group; the rest fail handler
    // resolution or minComm regardless. The counter tallies options NOT
    // EVALUATED, and claiming they were groups foregone overstated it ~10x.
    const out = formatAnchors({ groups: [], noiseFiles: 0, noiseFns: 0, mode: 'multi',
      catalogMade: 5, catalogCapped: 197 }, { indexName: 'x' });
    assert.match(out, /5 command group\(s\) formed/);
    assert.match(out, /197 further command\(s\) NOT EVALUATED/);
    assert.match(out, /not the number of groups foregone/,
      'the caveat is the point: without it the number reads ~10x its real weight');
    assert.ok(!/DROPPED/.test(out), 'the overstated wording must not come back');
  });
});

// candidate-file-seed-doc-header (2026-08-29): the file seed is on by default
// for files that OPEN with a comment describing the module, any size; the old
// size-gated all-files seed is `--file-seed`; `--no-file-seed` is off. The
// header must count what it seeded and what it skipped.
describe('docHeaderOf: a leading comment that describes the module', () => {
  const DOC = 'air-gapped.js -- refuses every outbound network call once --air-gapped is set, and scrubs API keys from the process environment so a local model run can be shown to have touched nothing outside the machine.';
  it('reads a JS block comment, a // run, a # run, a Python docstring and an HTML comment', () => {
    assert.equal(docHeaderOf(['/**', ' * ' + DOC, ' */', 'export function a() {}']).kind, 'doc');
    assert.equal(docHeaderOf(['// ' + DOC.slice(0, 90), '// ' + DOC.slice(90), 'function a() {}']).kind, 'doc');
    assert.equal(docHeaderOf(['#!/usr/bin/env python3', '# -*- coding: utf-8 -*-', '# ' + DOC, 'import os']).kind, 'doc');
    assert.equal(docHeaderOf(['"""', DOC, '"""', 'import os']).kind, 'doc');
    assert.equal(docHeaderOf(['<!-- ' + DOC + ' -->', '<html>']).kind, 'doc');
  });
  it('a license-only header is "license", not a doc header, and a short or absent one is "none"', () => {
    const lic = ['/*', ' * Copyright (c) 2019 Example Corp. All rights reserved.', ' * Licensed under the Apache License, Version 2.0; you may not use this file except in compliance.', ' */', 'int main() {}'];
    assert.equal(docHeaderOf(lic).kind, 'license');
    assert.equal(docHeaderOf(['// utils', 'export const x = 1;']).kind, 'none');
    assert.equal(docHeaderOf(['export const x = 1;']).kind, 'none');
    assert.equal(docHeaderOf(null).kind, 'none');
    assert.equal(docHeaderOf([]).kind, 'none');
  });
  it('a license header followed by a real description still counts as doc', () => {
    const both = ['/*', ' * Copyright (c) 2019 Example Corp. Licensed under the MIT License.', ' *', ' * ' + DOC, ' */', 'int main() {}'];
    assert.equal(docHeaderOf(both).kind, 'doc');
  });
  it('respects the minimum length', () => {
    assert.equal(docHeaderOf(['/** ' + DOC + ' */'], { min: 10 }).kind, 'doc');
    assert.equal(docHeaderOf(['/** ' + DOC + ' */'], { min: 10000 }).kind, 'none');
  });
});

describe('file seed modes: doc-header (default), all, off', () => {
  // Four files, each with three candidate functions whose names share no token
  // (so no concept or class seed forms a group) and no classes or commands.
  const fn = (s) => ({ type: 'function', start: s, end: s + 9 });
  const DOC = '/** parity-fixture.js -- a module whose header states its purpose at length so the doc-header gate admits it. */';
  const LIC = '/* Copyright (c) 2020 Someone. Licensed under the Apache License, Version 2.0. All rights reserved. */';
  const mkIndex = () => ({
    _ensureFunctionIndex() {},
    functionIndex: {
      'src/doc.js':   { alphaQuux: fn(2), bravoZorp: fn(14), charlieWibble: fn(26) },
      'src/lic.js':   { deltaFrob: fn(2), echoSnarf: fn(14), foxtrotBlim: fn(26) },
      'src/small.js': { golfNarg: fn(2), hotelPlonk: fn(14), indiaGrup: fn(26) },
      'src/big.js':   Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`juliet${i}Vex${i}`, fn(2 + 12 * i)])),
    },
    fileLines: new Map([
      ['src/doc.js', [DOC, ...Array(40).fill('x;')]],
      ['src/lic.js', [LIC, ...Array(40).fill('x;')]],
      ['src/small.js', ['const y = 1;', ...Array(40).fill('x;')]],
      ['src/big.js', ['const z = 1;', ...Array(320).fill('x;')]],
    ]),
  });
  const fileGroups = (r) => r.groups.map((g) => g.label).filter((l) => l.startsWith('[file]')).sort();
  it('default (doc-header): only the doc-headed file seeds, any size; the skips are counted', () => {
    const r = groupMechanisms(mkIndex(), { catalogSeed: false });
    assert.deepEqual(fileGroups(r), ['[file] doc.js']);
    assert.equal(r.fileSeedMode, 'doc-header');
    assert.equal(r.fileSeeded, 1);
    assert.equal(r.fileLicenseOnly, 1, 'lic.js is counted as license-only, apart from "no header"');
    assert.equal(r.fileNoHeader, 2, 'small.js and big.js have no header');
    const out = formatAnchors(r, { indexName: 'x' });
    assert.match(out, /# file seed \(doc-header\): 1 group\(s\) from files whose leading comment describes the module; 2 file\(s\) skipped \(no such header\), 1 license-only header\(s\) rejected/);
  });
  it('all (--file-seed): every file under the size cap seeds, headers or not; the big one is skipped and counted', () => {
    const r = groupMechanisms(mkIndex(), { catalogSeed: false, fileSeed: 'all' });
    assert.deepEqual(fileGroups(r), ['[file] doc.js', '[file] lic.js', '[file] small.js']);
    assert.equal(r.fileTooBig, 1);
    assert.match(formatAnchors(r, { indexName: 'x' }), /# file seed \(all files <= 20 candidates\): 3 group\(s\); 1 file\(s\) over the cap skipped/);
  });
  it('`true` is the old spelling of all', () => {
    assert.deepEqual(fileGroups(groupMechanisms(mkIndex(), { catalogSeed: false, fileSeed: true })), ['[file] doc.js', '[file] lic.js', '[file] small.js']);
  });
  it('off (--no-file-seed): no [file] groups, and the header says nothing about the seed', () => {
    const r = groupMechanisms(mkIndex(), { catalogSeed: false, fileSeed: false });
    assert.deepEqual(fileGroups(r), []);
    assert.doesNotMatch(formatAnchors(r, { indexName: 'x' }), /# file seed/);
  });
  it('a stub index without fileLines fails open: nothing seeds under the default, nothing throws', () => {
    const bare = mkIndex(); delete bare.fileLines;
    assert.deepEqual(fileGroups(groupMechanisms(bare, { catalogSeed: false })), []);
  });
});

// file-seed-residue-groups (2026-10-25): in doc-header mode the majority rule
// refused exactly the big modules other seeds had half-claimed, so the rest of
// the module landed in no group (on .CE_082826, pseudo-claims.js: 11 of 29
// left unassigned, no [file] group). The header already says the file is a
// module; a residue that reaches minComm seeds under a label that says it is
// a residue. 'all' mode keeps the majority rule (small cohesive files, opt-in).
describe('file seed residues: a doc-headed file other seeds partly claimed', () => {
  const fn = (s) => ({ type: 'function', start: s, end: s + 9 });
  const DOC = '/** residue-fixture.js -- a module whose header states its purpose at length so the doc-header gate admits it. */';
  // res.js: a class Zorb with four methods (the class seed takes them) and
  // three plain functions (the residue). res2.js: the same with a two-function
  // residue, below minComm. (A stub index has no vocabulary, so the token seed
  // cannot play the earlier seed here; the class seed can.)
  const mkIndex = () => ({
    _ensureFunctionIndex() {},
    functionIndex: {
      'src/res.js': { Zorb: { type: 'class', start: 1, end: 48 }, 'Zorb::alpha': fn(2), 'Zorb::bravo': fn(14), 'Zorb::charlie': fn(26), 'Zorb::delta': fn(38), kiloNarg: fn(50), limaPlonk: fn(62), mikeGrup: fn(74) },
      'src/res2.js': { Quxx: { type: 'class', start: 1, end: 48 }, 'Quxx::alpha': fn(2), 'Quxx::bravo': fn(14), 'Quxx::charlie': fn(26), 'Quxx::delta': fn(38), novemberFrob: fn(50), oscarSnarf: fn(62) },
    },
    fileLines: new Map([
      ['src/res.js', [DOC, ...Array(90).fill('x;')]],
      ['src/res2.js', [DOC, ...Array(80).fill('x;')]],
    ]),
  });
  const labels = (r) => r.groups.map((g) => g.label).sort();
  const members = (r, label) => { const g = r.groups.find((x) => x.label === label); return g ? g.members.map((m) => m.name).sort() : null; };
  it('doc-header: the residue seeds as "[file] X / rest", counted apart from whole-file seeds, and the header says so', () => {
    const r = groupMechanisms(mkIndex(), { catalogSeed: false });
    assert.ok(labels(r).some((l) => /^\[class\] Zorb/.test(l)), 'the class seed claimed the four Zorb methods: ' + labels(r).join(' | '));
    assert.deepEqual(members(r, '[file] res.js / rest'), ['kiloNarg', 'limaPlonk', 'mikeGrup']);
    assert.equal(r.fileResidue, 1);
    assert.equal(r.fileSeeded, 0, 'no whole-file seed here');
    assert.ok(!labels(r).some((l) => l.startsWith('[file] res2.js')), 'a two-function residue is below minComm and does not seed');
    const out = formatAnchors(r, { indexName: 'x' });
    assert.match(out, /# file seed \(doc-header\): 1 group\(s\) from files whose leading comment describes the module, 1 of them residues \(\/ rest\) of files other seeds partly claimed; /);
  });
  it('all (--file-seed): the majority rule stays, so the three-of-seven residue does not seed', () => {
    const r = groupMechanisms(mkIndex(), { catalogSeed: false, fileSeed: 'all' });
    assert.ok(!labels(r).some((l) => l.startsWith('[file] res.js')), labels(r).join(' | '));
    assert.equal(r.fileResidue || 0, 0);
  });
  it('a doc-headed file nothing else claimed still seeds whole, under the plain label', () => {
    const idx = mkIndex();
    idx.functionIndex['src/whole.js'] = { papaWibble: fn(2), quebecZorp: fn(14), romeoQuux: fn(26) };
    idx.fileLines.set('src/whole.js', [DOC, ...Array(40).fill('x;')]);
    const r = groupMechanisms(idx, { catalogSeed: false });
    assert.deepEqual(members(r, '[file] whole.js'), ['papaWibble', 'quebecZorp', 'romeoQuux']);
    assert.equal(r.fileSeeded, 1);
    assert.equal(r.fileResidue, 1);
    assert.match(formatAnchors(r, { indexName: 'x' }), /2 group\(s\) from files whose leading comment describes the module, 1 of them residues/);
  });
});

// catalog-seed-handler-flag-label (2026-10-25): when several options dispatch
// to one handler, the group used to take the alphabetically first flag
// ("[cmd] --candidates" for doPseudoClaims, which --candidates,
// --pseudo-claims, --rank and --ground-truth all reach), and the label is the
// drafter's mechanism hint. The label flag is now the one whose tokens best
// match the handler's name; the others ride in the purpose as aliases.
describe('catalog seed: the label flag follows the handler name when options share a handler', () => {
  it('picks the flag with the most tokens in common with the handler name', () => {
    const r = catalogLabelFlag(['--candidates', '--pseudo-claims', '--rank', '--ground-truth'], 'doPseudoClaims');
    assert.equal(r.flag, '--pseudo-claims');
    assert.deepEqual(r.aliases, ['--candidates', '--ground-truth', '--rank'], 'aliases are the rest, sorted');
  });
  it('splits the handler name on case and underscores, case-insensitively', () => {
    assert.equal(catalogLabelFlag(['--emit-harness', '--harness'], 'emit_harness_files').flag, '--emit-harness');
    assert.equal(catalogLabelFlag(['--claim-chart', '--chart'], 'doClaimChart').flag, '--claim-chart');
  });
  it('ties fall back to the alphabetical rule, so runs stay deterministic', () => {
    const r = catalogLabelFlag(['--zeta', '--alpha'], 'doSomethingElse');
    assert.equal(r.flag, '--alpha');
    assert.deepEqual(r.aliases, ['--zeta']);
  });
  it('a single option is unchanged and carries no aliases', () => {
    const r = catalogLabelFlag(['--candidates'], 'doPseudoClaims');
    assert.equal(r.flag, '--candidates');
    assert.deepEqual(r.aliases, []);
  });
  it('the aliases reach the purpose, after the harvested text, and a group without them is untouched', () => {
    assert.equal(purposeWithAliases({ aliases: ['--candidates', '--rank'] }, 'drafts illustrative claims'), 'drafts illustrative claims (also --candidates, --rank)');
    assert.equal(purposeWithAliases({ aliases: ['--candidates'] }, ''), '(also --candidates)');
    assert.equal(purposeWithAliases({}, 'drafts'), 'drafts');
    assert.equal(purposeWithAliases({ aliases: [] }, 'drafts'), 'drafts');
  });
  it('formatAnchors writes the aliases into the header, on the group and on its split sub-groups', () => {
    const m = (name) => ({ id: 'a.js@' + name, file: 'a.js', name, bare: name, start: 1, end: 5 });
    const r = {
      mode: 'multi', noiseFiles: 0, noiseFns: 0, splits: [],
      groups: [
        { label: '[cmd] --pseudo-claims', ids: new Set(['a.js@x', 'a.js@y', 'a.js@z']), members: [m('x'), m('y'), m('z')], aliases: ['--candidates', '--rank'] },
        { label: '[cmd] --pseudo-claims / other', ids: new Set(['a.js@q', 'a.js@r', 'a.js@s']), members: [m('q'), m('r'), m('s')], aliases: ['--candidates', '--rank'] },
        { label: '[cmd] --digest', ids: new Set(['a.js@d', 'a.js@e', 'a.js@f']), members: [m('d'), m('e'), m('f')] },
      ],
    };
    const out = formatAnchors(r, { indexName: 'x', purposeFor: (label) => (label.startsWith('[cmd] --pseudo') ? 'drafts claims' : '') });
    assert.match(out, /^# \[cmd\] --pseudo-claims  \(3 fns\)  — drafts claims \(also --candidates, --rank\)$/m);
    assert.match(out, /^# \[cmd\] --pseudo-claims \/ other  \(3 fns\)  — drafts claims \(also --candidates, --rank\)$/m);
    assert.match(out, /^# \[cmd\] --digest  \(3 fns\)$/m);
    const h = parseAnchorHeader('# [cmd] --pseudo-claims  (3 fns)  — drafts claims (also --candidates, --rank)');
    assert.equal(h.label, '[cmd] --pseudo-claims');
    assert.match(h.purpose, /also --candidates, --rank/);
  });
});

// catalog-seed-call-depth (2026-10-25): the catalog seed took a handler plus
// its DIRECT callees, so "[cmd] --pseudo-claims" never held the grouper or the
// pack builder's internals and no draft could recite the mechanism whole. The
// seed now walks callees to a bounded depth under a member cap, counts the
// reachable functions an earlier seed already took, and [cmd] groups are not
// split by sub-token. A stub index has no command catalog or call graph, so
// both are injectable for tests (the conceptsList precedent).
describe('catalog seed: callee depth, the closure cap, taken count, no split', () => {
  const fn = (s) => ({ type: 'function', start: s, end: s + 9 });
  const CALLS = {
    doPseudoClaims: ['computeCandidateGroups', 'buildPack'],
    computeCandidateGroups: ['groupMechanisms'],
    buildPack: ['fenceFor'],
    groupMechanisms: ['enumerateFuncs'],
  };
  const FILE = { doPseudoClaims: 'src/index.js', computeCandidateGroups: 'src/pc.js', buildPack: 'src/pc.js', fenceFor: 'src/pc.js', fenceOpen: 'src/pc.js', fenceClose: 'src/pc.js', groupMechanisms: 'src/grouper.js', enumerateFuncs: 'src/grouper.js', unrelatedAlpha: 'src/other.js' };
  const mkIndex = () => {
    const functionIndex = {};
    let s = 2;
    for (const [name, file] of Object.entries(FILE)) { (functionIndex[file] = functionIndex[file] || {})[name] = fn(s); s += 12; }
    return {
      _ensureFunctionIndex() {},
      functionIndex,
      fileLines: new Map(Object.keys(functionIndex).map((file) => [file, ['const x = 1;', ...Array(200).fill('x;')]])),
      findFunctionMatches(name) { return FILE[name] ? [{ filepath: FILE[name], name, start: 1, end: 9 }] : []; },
    };
  };
  const catalog = [{ name: 'pseudo-claims', flags: ['--pseudo-claims'], handler: { handlerFunc: 'doPseudoClaims', callees: CALLS.doPseudoClaims } }];
  const calleesOf = (name) => (CALLS[name] || []).map((c) => ({ name: c, resolved_def: { filepath: FILE[c], name: c }, ambiguous: false }));
  const opts = (extra = {}) => ({ fileSeed: false, catalogSeed: true, catalogOptions: catalog, calleesOf, ...extra });
  const cmd = (r) => r.groups.find((g) => g.label === '[cmd] --pseudo-claims');
  const names = (g) => g.members.map((m) => m.name).sort();
  it('depth 1 is the old membership: the handler and its direct callees', () => {
    const g = cmd(groupMechanisms(mkIndex(), opts({ catalogDepth: 1 })));
    assert.ok(g, 'a [cmd] group formed');
    assert.deepEqual(names(g), ['buildPack', 'computeCandidateGroups', 'doPseudoClaims']);
  });
  it('depth 2 (the default) adds the callees of the callees and stops there', () => {
    const r = groupMechanisms(mkIndex(), opts());
    assert.equal(GROUPER_DEFAULTS.catalogDepth, 2);
    assert.deepEqual(names(cmd(r)), ['buildPack', 'computeCandidateGroups', 'doPseudoClaims', 'fenceFor', 'groupMechanisms']);
    assert.ok(!names(cmd(r)).includes('enumerateFuncs'), 'depth 3 is not reached');
    assert.equal(r.catalogDepth, 2);
    assert.equal(cmd(r).catalog.reached, 5);
    assert.equal(cmd(r).catalog.taken, 0);
  });
  it('the closure cap holds, keeping the handler and its direct callees first', () => {
    const g = cmd(groupMechanisms(mkIndex(), opts({ catalogClosureMax: 4 })));
    assert.equal(g.members.length, 4);
    assert.deepEqual(names(g), ['buildPack', 'computeCandidateGroups', 'doPseudoClaims', 'groupMechanisms'], 'depth-2 members join in callee order until the cap');
  });
  it('a reachable function an earlier seed took is counted, not re-grouped', () => {
    // A concept token "fence" groups fenceFor, fenceOpen, fenceClose before the catalog seed runs.
    const r = groupMechanisms(mkIndex(), opts({ conceptsList: [{ concept: 'fence' }] }));
    assert.ok(r.groups.some((g) => /^fence/.test(g.label) && g.members.some((m) => m.name === 'fenceFor')), 'the token seed took fenceFor: ' + r.groups.map((g) => g.label).join(' | '));
    const g = cmd(r);
    assert.ok(!names(g).includes('fenceFor'));
    assert.equal(g.catalog.taken, 1);
    assert.equal(r.catalogTaken, 1);
  });
  it('a [cmd] group over groupMax is not split; the header says what the seed did', () => {
    const r = groupMechanisms(mkIndex(), opts({ groupMax: 2 }));
    const g = cmd(r);
    assert.ok(g && g.members.length === 5, 'whole: ' + r.groups.map((x) => x.label + ':' + x.members.length).join(' | '));
    assert.ok(!r.groups.some((x) => x.label.startsWith('[cmd] --pseudo-claims /')), 'no sub-token split of a command group');
    const out = formatAnchors(r, { indexName: 'x' });
    assert.match(out, /^# catalog closure: 1 command group\(s\) \(callees to depth 2, closure cap 40\); 0 reachable function\(s\) already taken by earlier seeds$/m);
    assert.doesNotMatch(out, /^# split: \[cmd\]/m);
  });
  it('a stub without a catalog or callees still fails open', () => {
    const r = groupMechanisms(mkIndex(), { fileSeed: false, catalogSeed: true });
    assert.ok(!cmd(r));
  });
});

// residue-mechanism-hint (2026-10-25): a residue group carries what it is, so
// the purpose harvester can describe the remainder rather than the module.
describe('residue groups carry what they are', () => {
  const fn = (s) => ({ type: 'function', start: s, end: s + 9 });
  const DOC = '/** residue-fixture.js -- a module whose header states its purpose at length so the doc-header gate admits it. */';
  const mkIndex = () => ({
    _ensureFunctionIndex() {},
    functionIndex: { 'src/res.js': { Zorb: { type: 'class', start: 1, end: 48 }, 'Zorb::alpha': fn(2), 'Zorb::bravo': fn(14), 'Zorb::charlie': fn(26), 'Zorb::delta': fn(38), kiloNarg: fn(50), limaPlonk: fn(62), mikeGrup: fn(74) } },
    fileLines: new Map([['src/res.js', [DOC, ...Array(90).fill('x;')]]]),
  });
  it('a "/ rest" group records its file, its candidate count and how many other seeds took', () => {
    const r = groupMechanisms(mkIndex(), { catalogSeed: false });
    const g = r.groups.find((x) => x.label === '[file] res.js / rest');
    assert.ok(g, r.groups.map((x) => x.label).join(' | '));
    assert.deepEqual(g.residue, { file: 'src/res.js', total: 7, taken: 4 });
    assert.equal(r.groups.find((x) => x.label.startsWith('[class] Zorb')).residue, undefined);
  });
  it('the record survives a sub-token split', () => {
    const m = (name) => ({ id: 'a.js@' + name, file: 'a.js', name, bare: name, start: 1, end: 12 });
    const members = ['build_a', 'build_b', 'build_c', 'save_x', 'save_y', 'save_z'].map(m);
    const group = { label: '[file] a.js / rest', ids: new Set(members.map((x) => x.id)), members, residue: { file: 'a.js', total: 9, taken: 3 } };
    const r = splitOversizedGroup(null, group, new Map(), { ...GROUPER_DEFAULTS, groupMax: 3, minComm: 3 });
    assert.ok(r.groups.length >= 2, 'split happened: ' + r.groups.map((x) => x.label).join(' | '));
    for (const sg of r.groups) assert.deepEqual(sg.residue, { file: 'a.js', total: 9, taken: 3 }, sg.label);
  });
  it('formatAnchors hands the group itself to purposeFor', () => {
    const m = (name) => ({ id: 'a.js@' + name, file: 'a.js', name, bare: name, start: 1, end: 5 });
    const r = { mode: 'multi', noiseFiles: 0, noiseFns: 0, splits: [], groups: [{ label: '[file] a.js / rest', ids: new Set(['a.js@x', 'a.js@y', 'a.js@z']), members: [m('x'), m('y'), m('z')], residue: { file: 'a.js', total: 5, taken: 2 } }] };
    let seen = null;
    formatAnchors(r, { indexName: 'x', purposeFor: (label, members, g) => { seen = g; return ''; } });
    assert.deepEqual(seen && seen.residue, { file: 'a.js', total: 5, taken: 2 });
  });
});

// mechanisms-index-prebuild-cli-gui (2026-11-03): cover mode is the grouper
// as a persisted index of every function; drafting modes are untouched.
describe('cover mode: every function in at least one record, records overlap, labels, tags', () => {
  const fn = (s) => ({ type: 'function', start: s, end: s + 9 });
  const DOC = '/** cover-fixture.js -- a module whose header states its purpose at length so the doc-header gate admits it. */';
  const LIC = '/* Copyright (c) 2020 Someone. Licensed under the Apache License, Version 2.0. All rights reserved. */';
  const mkIndex = () => ({
    _ensureFunctionIndex() {},
    functionIndex: {
      'src/doc.js':   { alphaQuux: fn(2), bravoZorp: fn(14), charlieWibble: fn(26) },
      'src/lic.js':   { deltaFrob: fn(2), echoSnarf: fn(14), foxtrotBlim: fn(26) },
      'src/one.js':   { golfNarg: fn(2) },
      'src/res.js':   { Zorb: { type: 'class', start: 1, end: 48 }, 'Zorb::alpha': fn(2), 'Zorb::bravo': fn(14), 'Zorb::charlie': fn(26), 'Zorb::delta': fn(38), kiloNarg: fn(50), limaPlonk: fn(62), mikeGrup: fn(74) },
      'pkg/__init__.py':   { oneInit: fn(2) },
      'other/__init__.py': { twoInit: fn(2) },
      'test/x_test.js':    { testThing: fn(2), testOther: fn(14) },
      'src/big.js':   Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`juliet${i}Vex${i}`, fn(2 + 12 * i)])),
    },
    fileLines: new Map([
      ['src/doc.js', [DOC, ...Array(40).fill('x;')]],
      ['src/lic.js', [LIC, ...Array(40).fill('x;')]],
      ['src/one.js', ['const y = 1;', ...Array(12).fill('x;')]],
      ['src/res.js', [DOC, ...Array(90).fill('x;')]],
      ['pkg/__init__.py', Array(12).fill('x = 1')],
      ['other/__init__.py', Array(12).fill('x = 1')],
      ['test/x_test.js', Array(30).fill('x;')],
      ['src/big.js', ['const z = 1;', ...Array(320).fill('x;')]],
    ]),
  });
  const labels = (r) => r.groups.map((g) => g.label).sort();
  const members = (r, label) => { const g = r.groups.find((x) => x.label === label); return g ? g.members.map((m) => m.name).sort() : null; };
  it('every candidate function is in at least one group; files seed whole, header or not, any size, one function or many', () => {
    const r = groupMechanisms(mkIndex(), { mode: 'cover', catalogSeed: false });
    assert.equal(r.mode, 'cover');
    const covered = new Set(r.groups.flatMap((g) => [...g.ids]));
    assert.equal(covered.size, r.funcs.length, 'coverage 100%');
    assert.ok(r.funcs.length >= 40, String(r.funcs.length));
    for (const l of ['[file] doc.js', '[file] lic.js', '[file] one.js', '[file] res.js', '[file] x_test.js']) assert.ok(labels(r).includes(l), l + ' in ' + labels(r).join(' | '));
    assert.deepEqual(members(r, '[file] one.js'), ['golfNarg']);
    assert.ok(!labels(r).some((l) => / \/ rest/.test(l)), 'no residues in a cover');
  });
  it('records overlap: the class record holds every method and the file record holds the whole file', () => {
    const r = groupMechanisms(mkIndex(), { mode: 'cover', catalogSeed: false });
    assert.deepEqual(members(r, '[class] Zorb'), ['Zorb::alpha', 'Zorb::bravo', 'Zorb::charlie', 'Zorb::delta']);
    assert.deepEqual(members(r, '[file] res.js'), ['Zorb::alpha', 'Zorb::bravo', 'Zorb::charlie', 'Zorb::delta', 'kiloNarg', 'limaPlonk', 'mikeGrup']);
  });
  it('same-basename files get distinct labels; the drafting modes keep the bare basename', () => {
    const r = groupMechanisms(mkIndex(), { mode: 'cover', catalogSeed: false });
    assert.deepEqual(members(r, '[file] pkg/__init__.py'), ['oneInit']);
    assert.deepEqual(members(r, '[file] other/__init__.py'), ['twoInit']);
    const m = coverFileLabels(['a/x.js', 'b/x.js', 'c/y.js', 'd/e/z.js', 'f/e/z.js', 'g/e/z.js']);
    assert.deepEqual([...m.entries()], [['a/x.js', 'a/x.js'], ['b/x.js', 'b/x.js'], ['c/y.js', 'y.js'], ['d/e/z.js', 'd/e/z.js'], ['f/e/z.js', 'f/e/z.js'], ['g/e/z.js', 'g/e/z.js']]);
    const d = groupMechanisms(mkIndex(), { catalogSeed: false, fileSeed: 'all' });
    assert.ok(!labels(d).some((l) => l.includes('/__init__')), labels(d).join(' | '));
  });
  it('tags: a test file\'s record is test, an unsplittable oversized file is giant and indivisible, the project\'s own records carry none', () => {
    const r = groupMechanisms(mkIndex(), { mode: 'cover', catalogSeed: false });
    const tag = (l) => r.groups.find((g) => g.label === l).tags;
    assert.deepEqual(tag('[file] x_test.js'), ['test']);
    assert.deepEqual(tag('[file] doc.js'), []);
    const big = r.groups.find((g) => g.label.startsWith('[file] big.js'));
    assert.ok(big, labels(r).join(' | '));
    assert.equal(big.members.length, 25, 'kept intact: no three names share a sub-token, so a split would shatter it into singletons');
    assert.deepEqual(big.tags, ['giant', 'indivisible']);
  });
  it('drafting mode is byte-identical to before: the partition, the residue, the caps', () => {
    const r = groupMechanisms(mkIndex(), { catalogSeed: false });
    assert.equal(r.mode, 'multi');
    assert.deepEqual(members(r, '[file] res.js / rest'), ['kiloNarg', 'limaPlonk', 'mikeGrup']);
    assert.equal(members(r, '[file] one.js'), null, 'below minComm');
    assert.equal(members(r, '[file] x_test.js'), null, 'a noise file is out');
    const ids = r.groups.flatMap((g) => [...g.ids]);
    assert.equal(new Set(ids).size, ids.length, 'a partition');
    assert.ok(r.groups.every((g) => g.tags === undefined));
  });
});

describe('the doc readers: descriptive header text and a symbol\'s own doc', () => {
  it('descriptive drops license sentences, rule lines, bare URLs, author lines and doc-tool tags', () => {
    const h = docHeaderOf(['/**', ' * foo.js — does the thing at length so the gate admits it, which needs eighty characters.', ' * https://example.org/x', ' * Co-authored with Someone.', ' * Copyright (c) 2020 Someone. Licensed under the MIT License.', ' * ====', ' * @module foo', ' */', 'x;']);
    assert.equal(h.kind, 'doc');
    assert.equal(h.descriptive, 'foo.js — does the thing at length so the gate admits it, which needs eighty characters.');
    assert.match(h.text, /Copyright/);
    assert.equal(docHeaderOf(['x;']).descriptive, '');
  });
  it('reads the JSDoc above, a /// run through attributes, and a Python docstring after a multi-line signature; a one-line def never borrows the next docstring', () => {
    const js = ['/**', ' * Adds two numbers.', ' * @param a', ' */', 'function add(a, b) {', '  return a + b;', '}'];
    assert.deepEqual(docCommentOf(js, 5, 7), { kind: 'comment', text: 'Adds two numbers.' });
    const rs = ['#[derive(Debug)]', '/// Parses a frame.', '#[inline]', 'fn parse() {}'];
    assert.deepEqual(docCommentOf(rs, 4), { kind: 'comment', text: 'Parses a frame.' });
    const py = ['x = 1', '', 'def f(', '    a: int,', ') -> int:', '    """Multi-line signature,', '    docstring after."""', '    return a', '', 'def g(x): return x', 'def h():', '    """H doc."""', '    pass'];
    assert.deepEqual(docCommentOf(py, 3, 8), { kind: 'docstring', text: 'Multi-line signature, docstring after.' });
    assert.deepEqual(docCommentOf(py, 10, 10), { kind: 'none', text: '' });
    assert.deepEqual(docCommentOf(py, 11, 13), { kind: 'docstring', text: 'H doc.' });
    assert.deepEqual(docCommentOf(null, 1), { kind: 'none', text: '' });
    assert.deepEqual(docCommentOf(['// Copyright (c) 2020 X. All rights reserved.', 'function a() {}'], 2), { kind: 'none', text: '' }, 'a license line alone is no doc');
  });
  it('outboundCalls fails open on a stub index', () => {
    assert.deepEqual(outboundCalls({}, [{ file: 'a.js', name: 'f', bare: 'f' }]), []);
  });
});
