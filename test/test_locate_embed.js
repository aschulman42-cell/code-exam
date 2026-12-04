// test_locate_embed.js — --claim-locate --embed-candidates: the candidates the embedding adds per element, how they join the name candidates, what the pick is shown and what the targets file records; with the option absent nothing changes
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// claim-locate-embedding-candidates (2026-11-29; #359's first stage joined to the locator).
// No model and no embedder here: the arm is a function of ranked rows, which are planted.
// Whether the arm finds better code is a measurement on real claims, in its own item.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CodeSearchIndex } from '../src/core/CodeSearchIndex.js';
import {
  EMBED_CANDIDATES_DEFAULT, EMBED_CANDIDATES_MAX, parseEmbedCandidates, embeddingCandidates,
  symbolLookup, crowding, embeddingSummary,
} from '../src/commands/locate-embed.js';
import {
  candidatesForElement, buildSelectPrompt, buildTargetsFileBody, buildTargetsProvenance, targetsChecksum,
} from '../src/commands/claim-locate.js';
import { symbolTokens } from '../src/core/symbol-verify.js';

const ENTRY = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'index.js');
const sym = (filepath, name, start = 1) => ({ filepath, name, bare: name.replace(/^.*::/, ''), start, end: start + 9, tokens: symbolTokens(name) });
// A search row as --semantic-search's searchRows makes it: the function that scored and its groups.
const row = (rank, file, name, group = null, score = 1 - rank / 100) => ({ rank, score, fnId: `${file}@${name}`, fn: { file, name }, groups: group ? [group] : [] });

describe('--embed-candidates takes a count', () => {
  it('bare is the default; a whole number from 1 to the maximum is itself', () => {
    assert.deepEqual(parseEmbedCandidates(true), { n: EMBED_CANDIDATES_DEFAULT });
    assert.deepEqual(parseEmbedCandidates('5'), { n: 5 });
    assert.deepEqual(parseEmbedCandidates(String(EMBED_CANDIDATES_MAX)), { n: EMBED_CANDIDATES_MAX });
    assert.equal(EMBED_CANDIDATES_DEFAULT, 8);
  });
  it('anything else is refused with what it takes', () => {
    for (const bad of ['0', '-3', '2.5', 'many', String(EMBED_CANDIDATES_MAX + 1), '']) {
      const r = parseEmbedCandidates(bad);
      assert.match(r.error, /--embed-candidates takes a whole number from 1 to \d+/, bad);
    }
  });
});

describe('the candidates the embedding gives one element', () => {
  const pool = [sym('src/a.js', 'near'), sym('src/a.js', 'nearer', 20), sym('src/b.js', 'B::far', 5), sym('src/c.js', 'other')];
  const symOf = symbolLookup(pool);
  const g = { id: 'm7', label: '[file] a.js' };

  it('the first n rows that are functions of the pool, in rank order, each with its rank and group', () => {
    const rows = [row(1, 'src/a.js', 'nearer', g), row(2, 'src/a.js', 'near', g), row(3, 'src/b.js', 'B::far'), row(4, 'src/c.js', 'other')];
    const c = embeddingCandidates(rows, { n: 3, symOf });
    assert.deepEqual(c.map((x) => x.sym.name), ['nearer', 'near', 'B::far']);
    assert.deepEqual(c.map((x) => x.rank), [1, 2, 3]);
    assert.deepEqual(c[0].group, { id: 'm7', label: '[file] a.js' });
    assert.equal(c[2].group, null);
    assert.equal(c[0].sym, pool[1], 'the pool\'s own symbol object, so later steps treat it like any candidate');
  });

  it('a row with no function, or whose function is not in the pool, is passed over and does not use up the count', () => {
    const rows = [{ rank: 1, score: 0.9, fn: null, fnId: null, groups: [g] }, row(2, 'src/gone.js', 'held_back'), row(3, 'src/a.js', 'near', g), row(4, 'src/c.js', 'other')];
    assert.deepEqual(embeddingCandidates(rows, { n: 2, symOf }).map((x) => [x.sym.name, x.rank]), [['near', 3], ['other', 4]]);
  });

  // embed-candidates-members-per-group (2026-12-04): a row shows one function of its group,
  // and the function a claim was written from is often the group's second or third.
  const withNext = (r, ...names) => ({ ...r, next: names.map(([file, name], i) => ({ fn: { id: `${file}@${name}`, file, name }, cos: 0.5 - i / 10 })) });

  it('a row\'s further functions follow the one it shows, before the next row, each saying which it is', () => {
    const rows = [withNext(row(1, 'src/a.js', 'nearer', g), ['src/a.js', 'near'], ['src/b.js', 'B::far']), row(2, 'src/c.js', 'other')];
    const c = embeddingCandidates(rows, { n: 4, symOf });
    assert.deepEqual(c.map((x) => [x.sym.name, x.rank, x.member]), [['nearer', 1, 1], ['near', 1, 2], ['B::far', 1, 3], ['other', 2, 1]]);
    assert.equal(c[1].score, 0.5, 'a further function carries its own nearness to the element');
  });

  it('the count still holds, and a row gives three functions at most', () => {
    const big = [sym('src/a.js', 'f1'), sym('src/a.js', 'f2', 20), sym('src/a.js', 'f3', 40), sym('src/a.js', 'f4', 60), sym('src/c.js', 'other')];
    const of = symbolLookup(big);
    const rows = [withNext(row(1, 'src/a.js', 'f1'), ['src/a.js', 'f2'], ['src/a.js', 'f3'], ['src/a.js', 'f4']), row(2, 'src/c.js', 'other')];
    assert.deepEqual(embeddingCandidates(rows, { n: 2, symOf: of }).map((x) => x.sym.name), ['f1', 'f2']);
    assert.deepEqual(embeddingCandidates(rows, { n: 8, symOf: of }).map((x) => x.sym.name), ['f1', 'f2', 'f3', 'other']);
  });

  it('a function is offered once, where it first appears; one outside the pool is passed over', () => {
    const rows = [withNext(row(1, 'src/a.js', 'nearer'), ['src/c.js', 'other'], ['src/gone.js', 'held_back']), row(2, 'src/c.js', 'other'), row(3, 'src/a.js', 'near')];
    assert.deepEqual(embeddingCandidates(rows, { n: 5, symOf }).map((x) => [x.sym.name, x.rank]), [['nearer', 1], ['other', 1], ['near', 3]]);
  });

  it('a Windows path in the index and a forward-slash path in the vectors are the same file', () => {
    const lookup = symbolLookup([sym('src\\win\\a.js', 'f')]);
    assert.equal(lookup('src/win/a.js@f').name, 'f');
    assert.equal(lookup('src/win/a.js@nope'), null);
  });
});

describe('joining the name candidates', () => {
  const pool = [sym('src/rate.js', 'selectBitrate', 10), sym('src/rate.js', 'bitrateTable', 40), sym('src/buf.js', 'shouldStart', 5), sym('src/buf.js', 'fillBuffer', 30), sym('tests/x_test.js', 'test_bitrate', 1)];
  const call = (embedCandidates) => candidatesForElement({ index: null, pool, limText: 'selecting a bitrate for the media', words: ['bitrate'], opts: embedCandidates === undefined ? {} : { embedCandidates } });

  it('with the option absent the result is what it was: no embedding fields, no marks', () => {
    const r = call(undefined);
    assert.deepEqual(r.hits.map((h) => h.sym.name).sort(), ['bitrateTable', 'selectBitrate']);
    assert.equal('embedOffered' in r, false);
    assert.ok(r.hits.every((h) => !('embedding' in h) && h.arm === undefined));
  });

  it('a function only the embedding found is added after the name candidates, marked as the embedding\'s', () => {
    const r = call([{ sym: pool[2], rank: 1, score: 0.8, group: { id: 'm3', label: '[file] buf.js' } }]);
    assert.deepEqual(r.hits.map((h) => h.sym.name).slice(-1), ['shouldStart']);
    const added = r.hits[r.hits.length - 1];
    assert.equal(added.arm, 'embedding');
    assert.deepEqual(added.embedding, { rank: 1, group: { id: 'm3', label: '[file] buf.js' } });
    assert.deepEqual([r.embedOffered, r.embedAdded, r.embedShared], [1, 1, 0]);
  });

  it('a function both found appears once, keeps its place, and is marked as found both ways', () => {
    const r = call([{ sym: pool[0], rank: 2, score: 0.7, group: null }, { sym: pool[3], rank: 5, score: 0.6, group: null }]);
    const names = r.hits.map((h) => h.sym.name);
    assert.equal(names.filter((n) => n === 'selectBitrate').length, 1);
    const both = r.hits.find((h) => h.sym.name === 'selectBitrate');
    assert.notEqual(both.arm, 'embedding');
    assert.deepEqual(both.embedding, { rank: 2, group: null });
    assert.equal(names[names.length - 1], 'fillBuffer');
    assert.deepEqual([r.embedOffered, r.embedAdded, r.embedShared], [2, 1, 1]);
  });

  it('the name candidates and their order are untouched by the additions', () => {
    const before = call(undefined).hits.map((h) => h.sym.name);
    const after = call([{ sym: pool[2], rank: 1, score: 0.8, group: null }]).hits.map((h) => h.sym.name);
    assert.deepEqual(after.slice(0, before.length), before);
  });

  it('the same function under a second name at the same lines is one function', () => {
    const twin = [sym('src/A.java', 'Outer::Inner::run', 50), sym('src/A.java', 'Inner::run', 50)];
    const r = candidatesForElement({ index: null, pool: twin.slice(0, 1), limText: 'running', words: ['run'], opts: { embedCandidates: [{ sym: twin[1], rank: 1, score: 0.9, group: null }] } });
    assert.equal(r.hits.length, 1);
    assert.equal(r.embedShared, 1);
  });

  it('an empty list from the embedding is a run with the option on that added nothing', () => {
    const r = call([]);
    assert.deepEqual([r.embedOffered, r.embedAdded, r.embedShared], [0, 0, 0]);
  });
});

describe('what the pick is shown', () => {
  const pe = [{ element: 1, text: 'selecting a bitrate', hits: [{ sym: sym('src/rate.js', 'selectBitrate') }, { sym: sym('src/buf.js', 'shouldStart'), arm: 'embedding' }] }];
  it('with the option absent the prompt is what it was', () => {
    const p = buildSelectPrompt(pe, {});
    assert.match(p, /found by searching its symbol table\./);
    assert.doesNotMatch(p, /wording|embedding|two ways/i);
  });
  it('with it on, the prompt says the names were found two ways and does not say which is which', () => {
    const p = buildSelectPrompt(pe, { embedding: true });
    assert.match(p, /by name, and by how near the element's wording is to the code's own names and comments/);
    assert.match(p, /1\. selectBitrate/);
    assert.match(p, /2\. shouldStart/);
    assert.doesNotMatch(p.split('ELEMENT 1')[1], /embedding/i, 'no per-candidate mark the model could lean on');
  });
});

describe('what the targets file records', () => {
  const found = [
    { candidate: 'selectBitrate', verified: true, match: sym('src/rate.js', 'selectBitrate') },
    { candidate: 'shouldStart', verified: true, match: sym('src/buf.js', 'shouldStart') },
    { candidate: 'fillBuffer', verified: true, match: sym('src/buf.js', 'fillBuffer') },
  ];
  const discovery = [{ element: 1, text: 'selecting a bitrate', words: ['bitrate'], nameTotal: 1, embedAdded: 2, embedShared: 1, hits: [
    { sym: found[0].match, embedding: { rank: 3, group: { id: 'm9', label: '[file] rate.js' } } },
    { sym: found[1].match, arm: 'embedding', embedding: { rank: 1, group: { id: 'm3', label: '[file] buf.js' } } },
    { sym: found[2].match, arm: 'embedding', embedding: { rank: 2, group: null } },
  ] }];

  it('a target that was a further function of its row says so', () => {
    const d = [{ ...discovery[0], hits: [discovery[0].hits[0], { sym: found[1].match, arm: 'embedding', embedding: { rank: 1, member: 2, group: { id: 'm3', label: '[file] buf.js' } } }, discovery[0].hits[2]] }];
    assert.match(buildTargetsFileBody({ provenance: ['Targets-checksum: x'], found, discovery: d }), /# Found-by: embedding only \(rank 1 for this element, function 2 of that row; in m3 \[file\] buf\.js\)\nbuf\.js@shouldStart/);
  });
  const body = buildTargetsFileBody({ provenance: ['Targets-checksum: x'], found, discovery });

  it('a target only the embedding surfaced says so, with its rank and group; one found both ways says that', () => {
    assert.match(body, /# Found-by: embedding only \(rank 1 for this element; in m3 \[file\] buf\.js\)\nbuf\.js@shouldStart/);
    assert.match(body, /# Found-by: embedding only \(rank 2 for this element\)\nbuf\.js@fillBuffer/);
    assert.match(body, /# Found-by: name and embedding \(rank 3 for this element\)\nrate\.js@selectBitrate/);
    assert.match(body, /# Element-embedding: 2 added, 1 also found by name/);
  });

  it('the marks are comment lines, so the checksum is the one the same targets have without them', () => {
    const plain = buildTargetsFileBody({ provenance: ['Targets-checksum: x'], found, discovery: [{ ...discovery[0], embedAdded: undefined, embedShared: undefined, hits: discovery[0].hits.map((h) => ({ sym: h.sym })) }] });
    const sum = (b) => /# Targets-checksum: (\S+)/.exec(b)[1];
    assert.equal(sum(body), sum(plain));
    assert.equal(sum(body), targetsChecksum(['rate.js@selectBitrate', 'buf.js@shouldStart', 'buf.js@fillBuffer']));
    assert.doesNotMatch(plain, /Found-by|Element-embedding/);
  });

  // Seen on the first real run (.CE, 2026-11-29): the pooled pick filed setAirGapped under
  // element 2, the embedding had offered it for another element, and the file said nothing.
  it('a target the pick filed under one element and the embedding offered for another still says so, naming that element', () => {
    const a = sym('src/x.js', 'setFlag'), b = sym('src/x.js', 'other', 30);
    const disc = [
      { element: 1, text: 'one', words: ['w'], nameTotal: 1, embedAdded: 1, embedShared: 0, hits: [{ sym: b }, { sym: a, arm: 'embedding', embedding: { rank: 4, group: { id: 'm2', label: '[file] x.js' } } }] },
      { element: 2, text: 'two', words: ['w'], nameTotal: 1, embedAdded: 0, embedShared: 0, hits: [{ sym: b }] },
    ];
    const out = buildTargetsFileBody({ provenance: ['Targets-checksum: x'], found: [{ candidate: 'setFlag', verified: true, element: 2, match: a }], discovery: disc });
    assert.match(out, /# Element 2: two[\s\S]*# Found-by: embedding only \(rank 4 for element 1; in m2 \[file\] x\.js\)\nx\.js@setFlag/);
  });

  it('a target one element\'s name search found is not called embedding only because another element\'s embedding found it too', () => {
    const a = sym('src/x.js', 'setFlag');
    const disc = [
      { element: 1, text: 'one', words: ['w'], nameTotal: 1, embedAdded: 1, embedShared: 0, hits: [{ sym: a, arm: 'embedding', embedding: { rank: 2, group: null } }] },
      { element: 2, text: 'two', words: ['w'], nameTotal: 1, embedAdded: 0, embedShared: 0, hits: [{ sym: a }] },
    ];
    const out = buildTargetsFileBody({ provenance: ['Targets-checksum: x'], found: [{ candidate: 'setFlag', verified: true, element: 1, match: a }], discovery: disc });
    assert.match(out, /# Found-by: name and embedding \(rank 2 for this element\)\nx\.js@setFlag/);
  });

  it('the provenance names the option, its count and the embedding model, and says it is experimental', () => {
    const lines = buildTargetsProvenance({ engine: 'x', mode: 'm', generatedAt: 't', targets: [], embedding: { n: 8, model: 'embeddinggemma-300M-Q8_0' } });
    assert.match(lines[0], /--claim-locate --embed-candidates$/);
    assert.ok(lines.some((l) => /^Embedding-candidates: up to 8 per element, the functions --semantic-search lists first for the element as written, up to three from each of its rows \(embeddinggemma-300M-Q8_0\); experimental$/.test(l)), lines.join('\n'));
    const without = buildTargetsProvenance({ engine: 'x', mode: 'm', generatedAt: 't', targets: [] });
    assert.ok(without.every((l) => !/mbedding/.test(l)));
  });
});

describe('what the run says at the end', () => {
  const s = (n) => sym('src/x.js', n);
  it('crowding: the share of the embedding\'s functions offered to half or more of the elements', () => {
    const by = new Map([[1, [{ sym: s('a') }, { sym: s('b') }]], [2, [{ sym: s('a') }, { sym: s('c') }]], [3, [{ sym: s('a') }, { sym: s('d') }]], [4, [{ sym: s('e') }]]]);
    assert.deepEqual(crowding(by), { distinct: 5, crowded: 1, elements: 4 });
    assert.deepEqual(crowding(new Map([[1, [{ sym: s('a') }]]])), { distinct: 1, crowded: 0, elements: 1 }, 'one element cannot crowd');
  });

  it('the summary counts what was offered, shared, picked, and located only through the embedding', () => {
    const discovery = [
      { element: 1, embedAdded: 1, embedShared: 1, hits: [{ sym: s('a'), embedding: { rank: 1 } }, { sym: s('b'), arm: 'embedding', embedding: { rank: 2 } }] },
      { element: 2, embedAdded: 1, embedShared: 0, hits: [{ sym: s('c'), arm: 'embedding', embedding: { rank: 1 } }] },
    ];
    const found = [{ verified: true, match: s('a') }, { verified: true, match: s('b') }, { verified: true, match: s('z'), viaNavigation: 'b' }];
    const lines = embeddingSummary({ discovery, found, byElement: new Map([[1, [{ sym: s('a') }, { sym: s('b') }]], [2, [{ sym: s('c') }]]]) });
    const text = lines.join('\n');
    assert.match(text, /Embedding candidates: 2 added over 2 element\(s\), 1 more also found by name\./);
    assert.match(text, /Of 2 symbol\(s\) the model picked, 1 was offered only by the embedding: b\./);
    assert.match(text, /0 of 3 distinct function\(s\) were offered to half or more of the elements/);
  });
});

describe('the command, where no model is called', () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-locate-embed-'));
  const indexPath = path.join(work, '.le_ndx');
  const env = { ...process.env, ANTHROPIC_API_KEY: 'sk-not-a-key-nothing-is-sent' };
  const ce = (...args) => spawnSync(process.execPath, [ENTRY, '--index-path', indexPath, ...args], { cwd: work, encoding: 'utf8', env, timeout: 120000 });

  it('an index with no mechanisms: stops before any model call and names the two commands', async () => {
    const tree = path.join(work, 'tree');
    fs.mkdirSync(tree, { recursive: true });
    fs.writeFileSync(path.join(tree, 'a.js'), 'export function selectBitrate(a) {\n  const r = a + 1;\n  return r * 2;\n}\n');
    await new CodeSearchIndex({ indexPath }).buildIndex(tree, { showProgress: false });
    const r = ce('--claim-locate', 'A method comprising selecting a bitrate.', '--llm', 'claude', '--embed-candidates');
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /--embed-candidates: .*has no mechanisms\.json/);
    assert.match(r.stderr, /--build-mechanisms/);
    assert.match(r.stderr, /--build-embeddings/);
    assert.doesNotMatch(r.stdout + r.stderr, /Step 1|predicting code vocabulary/);
  });

  it('a count that is not a whole number in range is refused', () => {
    const r = ce('--claim-locate', 'A method comprising selecting a bitrate.', '--llm', 'claude', '--embed-candidates', '99');
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /--embed-candidates takes a whole number from 1 to/);
  });

  it('with --hunt it is refused, not ignored', () => {
    const r = ce('--claim-locate', 'A method comprising selecting a bitrate.', '--llm', 'claude', '--hunt', '--embed-candidates');
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /--embed-candidates applies to the discovery path only/);
  });

  it('without --claim-locate it says what it belongs to', () => {
    const r = ce('--classes', '--embed-candidates');
    assert.match(r.stderr, /--embed-candidates does nothing here: it is an option of --claim-locate/);
  });
});
