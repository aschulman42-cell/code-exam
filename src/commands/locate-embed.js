// locate-embed.js — --claim-locate --embed-candidates: per claim element, the functions --semantic-search lists first, offered to the locator's pick beside the names its own search found
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// claim-locate-embedding-candidates (2026-11-29). EXPERIMENTAL, off by default.
//
// --claim-locate finds candidates for a claim element by NAME: a model guesses the
// code words the element would wear and the symbol table is searched for them. #359
// (2026-11-03) found that this does not discriminate ("the locator's unit is a name;
// the claim's unit is a mechanism") and proposed a first stage that scores the element
// against the index's mechanisms by a text scorer. That stage was built as
// --embed-distance and --semantic-search and never joined to the locator. This file is
// the join, in its smallest form: for each element AS WRITTEN (no rewording; the
// 2026-11-16 test in CODEEXAM_MECHANISMS_TESTS.md decided a shortlist is made from the
// limitation as written), the first n functions --semantic-search would list, by that
// command's own ranking code (rankFused, searchRows), so a reader can reproduce any
// element's candidates with `ce --semantic-search "<the element>"`.
//
// They are ADDED to the name candidates, never in place of them: the two have different
// blind spots (a badly named function; a function whose text does not sound like the
// claim). The model's pick then chooses among both, and every target records which
// search surfaced it.
//
// What is known against it before any run: an embedding finds a claim's AREA of the
// code and does not tell one element's code from another's (the "other limitation"
// control of 2026-11-16). `crowding` below is printed on every run so that shows.
//
// claim-locate.js imports this file dynamically: embed-distance.js imports
// claim-locate.js, so a static import would close a cycle, and a locate run without
// the option should not load the embedding code at all.

import { openEmbedder, embedAll, missingInCache, cut, cosine } from '../core/embed.js';
import { loadMechanismsIndex, foldRecords } from '../core/mechanisms-index.js';
import { buildCorpus, FUSE_ARM, FUSE_LABEL_WEIGHT } from '../core/function-text.js';
import { embedCacheFile, entryEmbedPlan, entryCandidates, functionTexts, rankFused, CHUNK } from './embed-distance.js';
import { chooseSearchModel, searchRows, nextFunctions, NEXT_FOR_ROWS, TOP_UP_MAX, PREFERRED_EMBED_MODEL } from './semantic-search.js';
import { isTestSymbol, isTestEntry } from '../core/test-paths.js';

/** Candidates per element when --embed-candidates is given bare. */
export const EMBED_CANDIDATES_DEFAULT = 8;
/** The most it takes: the name search's own window, so the embedding can at most double it. */
export const EMBED_CANDIDATES_MAX = 25;

const nf = (n) => Number(n).toLocaleString('en-US');
const slash = (p) => String(p || '').replace(/\\/g, '/');

/** --embed-candidates' value: bare (true) is the default; else a whole number 1..MAX. { n } or { error }. */
export function parseEmbedCandidates(v) {
  if (v === true || v == null) return { n: EMBED_CANDIDATES_DEFAULT };
  const s = String(v).trim();
  const n = Number(s);
  if (!/^\d+$/.test(s) || n < 1 || n > EMBED_CANDIDATES_MAX) {
    return { error: `--embed-candidates takes a whole number from 1 to ${EMBED_CANDIDATES_MAX}, the functions the embedding adds per claim element (bare, it is ${EMBED_CANDIDATES_DEFAULT}); got "${v}"` };
  }
  return { n };
}

/**
 * A function id of the embedding corpus (`file@name`, forward slashes) to the locator's
 * symbol for it, or null. The pool is the locator's symbol table after its own gates
 * (pseudo-source held back), so a function the locator would not offer by name is not
 * offered by embedding either.
 */
export function symbolLookup(pool) {
  const by = new Map();
  for (const s of pool || []) { const k = `${slash(s.filepath)}@${s.name}`; if (!by.has(k)) by.set(k, s); }
  return (id) => by.get(id) || null;
}

/**
 * The most functions one search row gives: the one it shows and the two --semantic-search
 * prints under it (nextFunctions). embed-candidates-members-per-group (2026-12-04): a row
 * shows one function of its group, and on 212 self-test claims 35% of the functions the
 * claims were written from sat in one of an element's first 8 groups behind the function
 * shown. With three per row the same count of 8 offered 77% of them against 62%; raising
 * the count to 50 with one per row offered 67%.
 */
export const EMBED_MEMBERS_PER_ROW = 3;

/**
 * One element's candidates from its search rows (searchRows of --semantic-search: one row
 * per function that scored, best first, with `next`, the row's further functions): rows in
 * order, from each the function it shows and then its further functions, EMBED_MEMBERS_PER_ROW
 * at most, until `n` functions of the pool are taken; a function is taken once. As
 * [{ sym, rank, member, score, group }]. `rank` is the row's rank in the search, so it can be
 * found again there; `member` is 1 for the function the row shows, 2 or 3 for a further one;
 * `group` is the row's smallest mechanism, or null.
 */
export function embeddingCandidates(rows, { n = EMBED_CANDIDATES_DEFAULT, symOf }) {
  const out = [];
  const seen = new Set();
  for (const r of rows || []) {
    if (out.length >= n) break;
    if (!r.fn || !r.fnId) continue;
    const g = (r.groups || [])[0] || null;
    const ofRow = [{ id: r.fnId, score: r.score }, ...(r.next || []).map((x) => ({ id: x.fn && x.fn.id, score: x.cos }))].slice(0, EMBED_MEMBERS_PER_ROW);
    ofRow.forEach((m, i) => {
      if (out.length >= n || !m.id) return;
      const sym = symOf(m.id);
      if (!sym) return;
      const k = `${slash(sym.filepath)}@${sym.name}`;
      if (seen.has(k)) return;
      seen.add(k);
      out.push({ sym, rank: r.rank, member: i + 1, score: m.score, group: g ? { id: g.id, label: g.label } : null });
    });
  }
  return out;
}

/**
 * How much the elements of one claim were offered the same functions: of the distinct
 * functions the embedding offered, how many went to half or more of the elements (and at
 * least two). High crowding means the embedding found the claim's area and not each
 * element's code. `byElement`: Map(element -> candidates).
 */
export function crowding(byElement) {
  const count = new Map();
  for (const list of byElement.values()) for (const c of new Set((list || []).map((x) => `${slash(x.sym.filepath)}@${x.sym.name}`))) count.set(c, (count.get(c) || 0) + 1);
  const elements = byElement.size;
  const need = Math.max(2, Math.ceil(elements / 2));
  return { distinct: count.size, crowded: [...count.values()].filter((k) => k >= need).length, elements };
}

/** The closing lines of a locate run with the option on: what the embedding added and what came of it. */
export function embeddingSummary({ discovery, found, byElement }) {
  const key = (s) => `${slash(s.filepath)}@${s.name}`;
  const added = (discovery || []).reduce((a, p) => a + (p.embedAdded || 0), 0);
  const shared = (discovery || []).reduce((a, p) => a + (p.embedShared || 0), 0);
  const withArm = (discovery || []).filter((p) => p.embedAdded != null).length;
  // how a located symbol was offered: only by the embedding, by both, or by name alone
  const how = new Map();
  for (const p of discovery || []) for (const h of p.hits || []) {
    if (!h.sym) continue;
    const k = key(h.sym);
    const v = h.arm === 'embedding' ? 'embedding' : (h.embedding ? 'both' : 'name');
    // a symbol offered for two elements: the name search having found it anywhere wins
    if (!how.has(k) || (how.get(k) === 'embedding' && v !== 'embedding')) how.set(k, v);
  }
  const picked = (found || []).filter((r) => r.match && !r.viaNavigation);
  const onlyEmb = picked.filter((r) => how.get(key(r.match)) === 'embedding');
  const c = crowding(byElement);
  const L = [];
  L.push(`Embedding candidates: ${nf(added)} added over ${nf(withArm)} element(s), ${nf(shared)} more also found by name.`);
  L.push(`  Of ${nf(picked.length)} symbol(s) the model picked, ${nf(onlyEmb.length)} ${onlyEmb.length === 1 ? 'was' : 'were'} offered only by the embedding${onlyEmb.length ? `: ${onlyEmb.map((r) => r.match.name).join(', ')}` : ''}.`);
  L.push(`  ${nf(c.crowded)} of ${nf(c.distinct)} distinct function(s) were offered to half or more of the elements${c.elements < 2 ? ' (one element: nothing to compare)' : c.crowded ? '; where that share is high the embedding is finding the claim\'s area of the code, not each element\'s' : ''}.`);
  L.push('  Experimental: measured to help on claims drafted from the code; on real claims the evidence is thin and mixed (docs/CODEEXAM_CLAIM_CHARTS_TESTS.md, 2026-12-04). Each element\'s list can be seen with --semantic-search "<the element>".');
  return L;
}

/**
 * Everything the option needs, opened once: { problem } (a message naming the command that
 * fixes it; nothing was loaded) or { model, note, topUp, rank(texts), dispose() }.
 * `rank` returns, per text, the search rows --semantic-search would print for it.
 *
 * Builds nothing but the few texts --semantic-search itself tops up (TOP_UP_MAX): an index
 * with no mechanisms or no embeddings is a message, never a long embedding run inside a
 * locate. `index` is the locator's loaded index, read for the function texts the cached
 * vectors are keyed by, so nothing is loaded twice.
 */
export async function openEmbeddingArm({ index, ndx, embedModel = null, cpu = false, includeTests = false }) {
  let data = null;
  try { data = loadMechanismsIndex({ indexPath: ndx }, { cache: false }); } catch { data = null; }
  const all = data && data.records && data.records.length ? foldRecords(data.records) : null;
  if (!all) return { problem: `${ndx} has no mechanisms.json, the groups of functions the embedding ranks. Build it (no model needed), then the embeddings, then run this again:\n  ce --ndx ${ndx} --build-mechanisms\n  ce --ndx ${ndx} --build-embeddings` };
  const chosen = chooseSearchModel(ndx, embedModel);
  if (chosen.problem) return { problem: chosen.problem };
  const { model } = chosen;

  const plan = entryEmbedPlan(all);
  index._ensureFunctionIndex?.();
  const corpus = buildCorpus(index.functionIndex || {}, (f) => index.fileLines.get(f));
  const fnPlan = functionTexts(all, corpus);
  const files = ['label+members', `label+members_chunks${CHUNK}`, `function-text-${FUSE_ARM}`].map((k) => embedCacheFile(ndx, model.base, k));
  const missing = missingInCache(files[0], plan.whole, model.doc) + (plan.extra.length ? missingInCache(files[1], plan.extra, model.doc) : 0) + missingInCache(files[2], fnPlan.texts, model.doc);
  if (missing > TOP_UP_MAX) {
    const total = plan.whole.length + plan.extra.length + fnPlan.texts.length;
    return { problem: `the ${model.name} embeddings of ${ndx} are behind the index: ${nf(missing)} of ${nf(total)} texts are not embedded (the index or its mechanisms changed since they were built). Bring them up to date, then run this again:\n  ce --ndx ${ndx} --build-embeddings${embedModel ? ` --embed-model ${embedModel}` : model.name === PREFERRED_EMBED_MODEL ? '' : ` --embed-model ${model.name}`}` };
  }

  let embedder;
  try { embedder = await openEmbedder(model.path, { cpu }); } catch (e) { return { problem: e.message }; }
  const fnById = new Map(corpus.fns.map((f) => [f.id, f]));
  const markedTest = new Set();
  for (const e of all) for (const m of e.members || []) if (m.test === true) markedTest.add(`${slash(m.file)}@${m.name}`);
  const isTestFn = (id) => { const f = fnById.get(id); return !!f && isTestSymbol({ name: f.name, filepath: f.file, test: f.test === true || markedTest.has(id) }); };

  return {
    model, note: chosen.note, topUp: missing,
    async rank(texts) {
      const whole = await embedAll(embedder.ctx, plan.whole, files[0], { prefix: model.doc, quiet: true, notice: 'group names new since the build' });
      const more = plan.extra.length ? await embedAll(embedder.ctx, plan.extra, files[1], { prefix: model.doc, quiet: true, notice: 'group name chunks new since the build' }) : new Map();
      const fnVecs = await embedAll(embedder.ctx, fnPlan.texts, files[2], { prefix: model.doc, quiet: true, compact: true, notice: 'function texts new since the build' });
      // The same exclusions --semantic-search makes: groups that are test code, and test
      // functions inside groups that are not, unless tests are included.
      let cands = entryCandidates(all, plan, whole, more);
      cands.forEach((c, i) => { c.fnIds = includeTests ? fnPlan.ids[i] : fnPlan.ids[i].filter((id) => !isTestFn(id)); });
      if (!includeTests) cands = cands.filter((c) => !isTestEntry(c.entry));
      const qvs = await embedAll(embedder.ctx, texts.map((t, i) => ({ key: `q${i}`, text: cut(String(t)) })), null, { prefix: model.query, quiet: true });
      return texts.map((_, i) => {
        const qv = qvs.get(`q${i}`);
        const rows = searchRows(rankFused(qv, cands, fnVecs, FUSE_LABEL_WEIGHT), (id) => fnById.get(id));
        // a row's further functions, as --semantic-search prints them under its first rows
        const scoreOf = (id) => { const v = fnVecs.get(id); return v ? cosine(qv, v) : null; };
        for (const r of rows.slice(0, NEXT_FOR_ROWS)) r.next = nextFunctions(r, scoreOf, (id) => fnById.get(id));
        return rows;
      });
    },
    async dispose() { try { await embedder.dispose(); } catch { /* already gone */ } },
  };
}
