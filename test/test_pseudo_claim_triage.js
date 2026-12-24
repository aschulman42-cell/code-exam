// test_pseudo_claim_triage.js — deterministic first cut over pseudo-claims: signals, thresholds, keep sidecar
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
// pseudo-claim-triage: the deterministic first cut over a run's pseudo-claims.
//
// WHY THESE TESTS. Each fixture claim is built to trip exactly one signal --
// a bookend-only shape, no grounded anchor, a near-duplicate sibling, an echo
// of a bigger group over the same file, a dependent set that restates claim 1
// -- so a verdict can be traced to its reason and the reason to its rule.
// The thresholds themselves are pinned from the population (see the module
// header), NOT from these fixtures; a fixture is a demonstration that a rule
// fires, not a calibration point.
//
// The eyeball-picks fixture (test/fixtures/pseudo-claim-picks.json) is EMPTY
// by design: the picks are read off blind after the cut exists, and the last
// describe below is the harness that will hold them.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TRIAGE_THRESHOLDS, claimStems, jaccard, dependentBody, dependentSignal,
  triageClaims, formatTriage, keepSidecar, formatKeepFile,
} from '../src/core/pseudo-claim-triage.js';
import { shapeReport } from '../src/commands/pseudo-claims.js';
import { detectClaims } from '../src/commands/synonymize.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const shape = (claim, deps) => shapeReport(claim, deps, 'litigated');

const anchor = (file, func) => ({ file, func, start: 1, end: 20, kind: 'func', element: '' });

// A seven-claim run. Numbers are the sidecar's `n`; labels are group labels.
function fixture() {
  return {
    format: 'ce-pseudo-claim-anchors', version: 1, note: 'fixture', claims: [
      {
        n: 1, label: 'shard (partitionShards)',
        claim: 'A method for indexing a corpus of source files, comprising: partitioning the corpus into overlapping shards according to a hash of each identifier; assigning each shard a rarity weight derived from cross-corpus document frequency; ranking the shards by the rarity weight; merging the ranked shards by interleaving members whose weights fall within a tolerance; and emitting the merged shards as an anchor list.',
        grounded: [anchor('src/shard.js', 'partitionShards'), anchor('src/shard.js', 'rarityWeight'), anchor('src/shard.js', 'mergeShards')], dropped: [],
      },
      {
        n: 2, label: '[cmd] --serve',
        claim: 'A method comprising: receiving a request from a client; storing the request in a memory; transmitting a response to the client; and displaying the response on a display.',
        grounded: [anchor('src/api.js', 'handleRequest'), anchor('src/api.js', 'respond')], dropped: [],
      },
      {
        n: 3, label: 'planner (buildPlan)',
        claim: 'A method for planning an examination, comprising: enumerating the entry points of a program; ordering the entry points by fan-out; allocating an inspection budget to each entry point in proportion to its fan-out; and pruning entry points whose budget falls below a floor.',
        grounded: [], dropped: [{ file: 'src/plan.js', func: 'buildPlan', reason: 'not in index' }],
      },
      {
        n: 4, label: 'graph (layoutGraph)',
        claim: 'A method for rendering a call graph, comprising: traversing the graph from a root node depth-first; collapsing cycles into a single node labelled with the cycle members; laying out the collapsed graph in ranked layers by longest path; and colouring each node by its module.',
        grounded: [anchor('src/graph.js', 'layoutGraph'), anchor('src/graph.js', 'collapseCycles')], dropped: [],
      },
      {
        n: 5, label: '[file] graph.js',
        claim: 'A method for rendering a call graph, comprising: traversing the graph from an entry node depth-first; collapsing cycles into a single node labelled with the cycle members; laying out the collapsed graph in ranked layers by longest path; and shading each node by its module.',
        grounded: [anchor('src/graph.js', 'layoutGraph'), anchor('src/graph.js', 'shadeNodes')], dropped: [],
      },
      {
        n: 6, label: 'verify (verifyAnchors)',
        claim: 'A method for validating an anchor list, comprising: resolving each anchor against the function index; rejecting anchors whose line span exceeds the function body; and recording each rejected anchor with the reason.',
        grounded: [anchor('src/shard.js', 'verifyAnchors')], dropped: [],
      },
      {
        n: 7, label: 'renames (detectRenames)',
        claim: 'A method for detecting renamed functions, comprising: hashing the normalized body of each function; pairing functions whose hashes collide across two indexes; scoring each pair by the edit distance of their call sequences; and reporting pairs above a threshold as renames.',
        grounded: [anchor('src/rename.js', 'detectRenames'), anchor('src/rename.js', 'pairByHash')], dropped: [],
        dependents: [
          { n: 2, text: 'The method of claim 1, wherein the hashes are the hashes of the normalized body.' },
          { n: 3, text: 'The method of claim 1, wherein the pairs are the pairs whose hashes collide.' },
          { n: 4, text: 'The method of claim 1, wherein the threshold is a threshold.' },
        ],
      },
    ],
  };
}

const byN = (result, n) => result.claims.find((c) => c.n === n);

describe('triage: the primitives', () => {
  it('stems are content words, stemmed; jaccard is symmetric and 0-1', () => {
    const a = claimStems('partitioning the corpus into overlapping shards');
    const b = claimStems('partition the corpus into shards that overlap');
    assert.ok(a.has('partit') && a.has('corpu') && a.has('shard'), [...a].join(' '));
    assert.equal(jaccard(a, b), jaccard(b, a));
    assert.ok(jaccard(a, b) > 0.5 && jaccard(a, b) <= 1);
    assert.equal(jaccard(new Set(), new Set()), 0);
  });

  it('dependentBody strips the "of claim N" reference; dependentSignal counts what is new', () => {
    assert.equal(dependentBody('The method of claim 12, wherein the weight is squared.'), ', wherein the weight is squared.');
    const c1 = claimStems('ranking the shards by the rarity weight');
    const fresh = dependentSignal(c1, { n: 2, text: 'The method of claim 1, wherein the rarity weight is squared before ranking.' });
    assert.equal(fresh.fresh, 1, JSON.stringify(fresh));
    assert.deepEqual(fresh.freshWords, ['squar']);
    const empty = dependentSignal(c1, { n: 3, text: 'The method of claim 1, wherein the shards are ranked by the weight.' });
    assert.equal(empty.fresh, 0, JSON.stringify(empty));
  });
});

describe('triage: every verdict names its rule', () => {
  const result = triageClaims(fixture(), { shapeReport: shape });

  it('a sound, distinctive claim is KEEP with no penalty', () => {
    const c = byN(result, 1);
    assert.equal(c.tier, 'KEEP', JSON.stringify(c));
    assert.ok(c.score <= 0, `score ${c.score}: ${c.reasons.join('; ')}`);
    assert.ok(c.signals.mechanism >= 4, `mechanism ${c.signals.mechanism}`);
  });

  it('shape without mechanism is a hard DROP', () => {
    const c = byN(result, 2);
    assert.equal(c.tier, 'DROP');
    assert.ok(c.hard);
    assert.ok(c.reasons.some((r) => /shape without mechanism/.test(r)), c.reasons.join('; '));
  });

  it('no grounded anchor is a hard DROP: it cannot be charted back', () => {
    const c = byN(result, 3);
    assert.equal(c.tier, 'DROP');
    assert.ok(c.reasons.some((r) => /no grounded anchor/.test(r)), c.reasons.join('; '));
  });

  it('of a near-duplicate pair the less distinctive (or later) one DROPs and names the survivor', () => {
    const keep = byN(result, 4), drop = byN(result, 5);
    assert.ok(keep.signals.maxSim >= TRIAGE_THRESHOLDS.dupSim, `similarity ${keep.signals.maxSim}`);
    assert.equal(drop.tier, 'DROP');
    assert.ok(drop.reasons.some((r) => r.startsWith('near-duplicate of graph (layoutGraph)')), drop.reasons.join('; '));
    assert.notEqual(keep.tier, 'DROP');
    assert.ok(keep.reasons.some((r) => /near-duplicate pair with \[file\] graph\.js/.test(r) && /kept/.test(r)), keep.reasons.join('; '));
  });

  it('an echo (smaller cut of a bigger group\'s dominant file) is REVIEW, not DROP: it is a different cut, not a duplicate', () => {
    const c = byN(result, 6);
    assert.equal(c.signals.echoOf, 'shard (partitionShards)');
    assert.ok(c.reasons.some((r) => r.startsWith('echo of shard (partitionShards)')), c.reasons.join('; '));
    assert.equal(c.tier, 'REVIEW', `score ${c.score}: ${c.reasons.join('; ')}`);
  });

  it('a dependent set that restates claim 1 costs a point and a reason, and does NOT sink claim 1', () => {
    const c = byN(result, 7);
    assert.equal(c.signals.dependents, 3);
    assert.equal(c.signals.depWeak, 3, JSON.stringify(c.signals));
    assert.ok(c.reasons.some((r) => /3 of 3 dependents add <= 2 new words/.test(r)), c.reasons.join('; '));
    assert.equal(c.tier, 'KEEP', `score ${c.score}: ${c.reasons.join('; ')}`);
  });

  it('tier counts add up and the result keeps sidecar order', () => {
    assert.deepEqual(result.claims.map((c) => c.n), [1, 2, 3, 4, 5, 6, 7]);
    assert.equal(result.tiers.KEEP + result.tiers.REVIEW + result.tiers.DROP, 7);
    assert.deepEqual(result.tiers, { KEEP: 3, REVIEW: 1, DROP: 3 });
  });

  it('without a shape (old sidecar, no shapeReport) the mechanism rules stay silent rather than guessing', () => {
    const r = triageClaims(fixture());
    const c = byN(r, 2);
    assert.equal(c.signals.mechanism, null);
    assert.ok(!c.reasons.some((x) => /mechanism/.test(x)), c.reasons.join('; '));
  });

  it('a stored shape is used as-is; the sidecar does not have to be re-scored', () => {
    const f = fixture();
    f.claims[0].shape = shape(f.claims[0].claim, null);
    const r = triageClaims(f); // no shapeReport passed
    assert.equal(byN(r, 1).signals.mechanism, f.claims[0].shape.mechanism);
  });
});

describe('triage: the artifacts', () => {
  const sidecar = fixture();
  const result = triageClaims(sidecar, { shapeReport: shape });

  it('the ranked table leads with the caveat, the counts, and KEEP rows first', () => {
    const md = formatTriage(result, { source: 'run.txt.anchors.json' });
    assert.match(md, /NOT legal analysis/);
    assert.match(md, /KEEP 3\*\*, REVIEW 1, DROP 3/);
    const rows = md.split('\n').filter((l) => /^\| \d+ \|/.test(l));
    assert.equal(rows.length, 7);
    assert.deepEqual(rows.map((l) => l.split('|')[2].trim()), ['KEEP', 'KEEP', 'KEEP', 'REVIEW', 'DROP', 'DROP', 'DROP']);
    assert.ok(rows.some((l) => /near-duplicate of graph/.test(l)));
  });

  it('the KEEP sidecar is renumbered, remembers the source number, and carries its verdict', () => {
    const keep = keepSidecar(sidecar, result, { source: 'run.txt.anchors.json', triagePath: 'run_triage.md' });
    assert.equal(keep.claims.length, 3);
    assert.deepEqual(keep.claims.map((c) => c.n), [1, 2, 3]);
    assert.deepEqual(keep.claims.map((c) => c.sourceN), [1, 4, 7]);
    assert.equal(keep.claims[0].triage.tier, 'KEEP');
    assert.equal(keep.triage.tiers.DROP, 3);
    assert.match(keep.note, /TRIAGE: the KEEP tier of run\.txt\.anchors\.json \(3 of 7\)/);
    assert.equal(keep.format, 'ce-pseudo-claim-anchors');
  });

  it('the keep file reads back through --synonymize as one claim per line, exactly the KEEP claims', () => {
    const keep = keepSidecar(sidecar, result, { source: 'run.txt.anchors.json', triagePath: 'run_triage.md' });
    const text = formatKeepFile(keep, { source: 'run.txt.anchors.json', triagePath: 'run_triage.md', keepPath: 'run_keep.txt', ceVersion: 'test', generatedAt: 'now' });
    const back = detectClaims(text);
    assert.equal(back.mode, 'marker');
    assert.deepEqual(back.claims, keep.claims.map((c) => c.claim));
    assert.match(text, /^# Claims:\s+3 \(the KEEP tier of 7 triaged; 1 REVIEW and 3 DROP left out\)$/m);
    assert.match(text, /^# Dependents: 3 drafted, NOT in this file/m);
  });
});

describe('triage: the blind eyeball-picks harness', () => {
  const picks = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', 'pseudo-claim-picks.json'), 'utf8'));

  it('the fixture has the schema the blind round fills in', () => {
    assert.ok(Array.isArray(picks.picks));
    assert.equal(typeof picks.runs, 'object');
  });

  it('every recorded pick still gets the tier it was read off with (KEEP, or a recorded known miss)', () => {
    const cache = new Map();
    for (const p of picks.picks) {
      assert.ok(p.label && p.run, `pick needs label + run: ${JSON.stringify(p)}`);
      const rel = picks.runs[p.run];
      assert.ok(rel, `run ${p.run} has no sidecar fixture in runs`);
      if (!cache.has(p.run)) {
        const sidecar = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', rel), 'utf8'));
        cache.set(p.run, triageClaims(sidecar, { shapeReport: shape }));
      }
      const c = cache.get(p.run).claims.find((x) => x.label === p.label);
      assert.ok(c, `pick ${p.label} not in ${p.run}`);
      if (p.knownMiss) assert.notEqual(c.tier, 'KEEP', `${p.label}: a known miss that now KEEPs -- promote it in the fixture`);
      else assert.equal(c.tier, p.expect || 'KEEP', `${p.label} (${p.run}): ${c.tier} -- ${c.reasons.join('; ')}`);
    }
  });
});

import { dependentFacetCount as _dfc, dependentSignal as _dsig } from '../src/core/pseudo-claim-triage.js';

describe('pseudo-dep-tightening: clause-level facet count', () => {
  it('a clean single-wherein dependent counts one facet', () => {
    assert.equal(_dfc('The method of claim 1, wherein said gizmo unit is a widget assembly.'), 1);
  });
  it('the OUTPUT_GCS_PATH-shaped bundle counts more than one', () => {
    const mega = 'The method of claim 1, wherein the per-execution environment variable overrides include an OUTPUT_GCS_PATH variable, a COMMAND variable, and, when input files are present, an INPUT_GCS_PATH variable, and wherein a container override and a task override carrying a timeout are composed into a RunJobRequest that is submitted to a cloud jobs client.';
    assert.ok(_dfc(mega) > 1, 'and-wherein join detected');
  });
  it('semicolon boundaries count as facets; enumeration inside one clause does not', () => {
    assert.equal(_dfc('The method of claim 1, wherein A is X; and the B is Y.'), 2);
    assert.equal(_dfc('The method of claim 1, wherein the type is one of alpha, beta, and gamma.'), 1, 'conservative: a species list is one facet');
  });
  it('dependentSignal carries the facet count', () => {
    const sig = _dsig(new Set(), { n: 2, text: 'The method of claim 1, wherein A is X, and wherein B is Y.' });
    assert.ok(sig.facets > 1);
  });
});

// file-seed-residue-groups: a doc-headed file's leftover after other seeds took
// part of it is labelled "[file] X / rest" by the grouper; the triage reads it
// as a split residue, same reason and points as "/ other".
describe('"/ rest" residues read as split residues', () => {
  const long = 'A method for rendering a call graph, comprising: traversing the graph from a root node depth-first; collapsing cycles into a single node labelled with the cycle members; laying out the nodes in ranks by depth; and emitting the ranked layout as an image.';
  const run = {
    format: 'ce-pseudo-claim-anchors', version: 1, note: 'fixture', claims: [
      { n: 1, label: 'graph (layoutGraph)', claim: long, grounded: [anchor('src/graph.js', 'layoutGraph'), anchor('src/graph.js', 'collapseCycles')], dropped: [] },
      { n: 2, label: '[file] shard.js / rest', claim: 'A method for weighting identifiers, comprising: counting the files each identifier appears in; assigning a rarity weight inversely proportional to the count; and storing the weights in a table.', grounded: [anchor('src/shard.js', 'rarityWeight'), anchor('src/shard.js', 'storeWeights')], dropped: [] },
      { n: 3, label: 'shard (partitionShards) / other', claim: 'A method for merging shards, comprising: reading each shard in turn; appending its entries to a merged table; and writing the merged table.', grounded: [anchor('src/merge.js', 'mergeShards')], dropped: [] },
    ],
  };
  const r = triageClaims(run);
  it('a "/ rest" label sets the split-residue signal and reason, as "/ other" does', () => {
    assert.equal(byN(r, 2).signals.splitResidue, true);
    assert.equal(byN(r, 3).signals.splitResidue, true);
    assert.ok(byN(r, 2).reasons.some((x) => /split residue/.test(x) && /\/ rest/.test(x)), byN(r, 2).reasons.join('; '));
  });
  it('a plain label does not', () => {
    assert.equal(byN(r, 1).signals.splitResidue, false);
    assert.ok(!byN(r, 1).reasons.some((x) => /split residue/.test(x)));
  });
});

// class-mix-112f-share-and-mirror-echo (2026-12-24): a --claim-class all run saves three claims
// per group, labelled `<group> [method]`, `[system]`, `[crm]`, each grounded on the same anchors.
// Triage scored the second and third as echoes of the first.
import { mirrorSource } from '../src/core/pseudo-claim-triage.js';
describe('triage: a mirror set is not an echo of itself', () => {
  const text = {
    method: 'A method for indexing a corpus of source files, comprising: partitioning the corpus into overlapping shards according to a hash of each identifier; assigning each shard a rarity weight; and merging shards whose weights fall below a threshold.',
    system: 'A system for indexing a corpus of source files, comprising: a processor; and a memory storing instructions that cause the processor to partition the corpus into overlapping shards according to a hash of each identifier, assign each shard a rarity weight, and merge shards whose weights fall below a threshold.',
    crm: 'A non-transitory computer-readable medium storing instructions that, when executed, cause a processor to: partition a corpus of source files into overlapping shards according to a hash of each identifier; assign each shard a rarity weight; and merge shards whose weights fall below a threshold.',
  };
  const g = () => [anchor('src/shard.js', 'partitionShards'), anchor('src/shard.js', 'rarityWeight'), anchor('src/shard.js', 'mergeShards')];
  const mirrors = (label) => ['method', 'system', 'crm'].map((cls, i) => ({ n: i + 1, label: `${label} [${cls}]`, class: cls, claim: text[cls], grounded: g(), dropped: [] }));

  it('mirrorSource reads the group from a class-labelled claim, and only from one', () => {
    assert.equal(mirrorSource({ label: 'shard (partitionShards) [crm]', class: 'crm' }), 'shard (partitionShards)');
    assert.equal(mirrorSource({ label: 'shard (partitionShards)', class: 'method' }), null);
    assert.equal(mirrorSource({ label: 'notes [method]' }), null, 'a label that merely ends in [method], with no class recorded');
  });
  it('no member of the set is an echo of another', () => {
    const res = triageClaims({ claims: mirrors('shard (partitionShards)') }, { shapeReport: shape });
    for (const c of res.claims) {
      assert.equal(c.signals.echoOf, null, `${c.label}: ${c.reasons.join('; ')}`);
      assert.ok(!c.reasons.some((x) => /^echo of/.test(x)), c.reasons.join('; '));
    }
  });
  it('a second group over the same file is still an echo of the first', () => {
    const second = { n: 4, label: 'shard ~ merge', class: 'method', claim: 'A method comprising: selecting shards whose rarity weights fall below a threshold; and merging the selected shards into a single shard.', grounded: [anchor('src/shard.js', 'mergeShards'), anchor('src/shard.js', 'pickShards')], dropped: [] };
    const res = triageClaims({ claims: [...mirrors('shard (partitionShards)'), second] }, { shapeReport: shape });
    const c = res.claims.find((x) => x.n === 4);
    assert.equal(c.signals.echoOf, 'shard (partitionShards) [method]');
  });
});
