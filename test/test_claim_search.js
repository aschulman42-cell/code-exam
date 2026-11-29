// test_claim_search.js — --no-claim-filter: the vocab-concordance options decision at all three call sites
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
// #301 — `--no-claim-filter`: send the codebase's own vocabulary instead of its
// intersection with patent-ese.
//
// MEASURED 2026-08-10 on US 8,752,101 x .AndroidX_Media_ExoPlayer3. The target
// function's parameters are `bufferedDurationUs` / `availableDurationUs`; inside
// it /Duration/ appears on 9 lines and /remaining/ on none. The claim says
// "remaining time" and "available reproduction time", so `duration` is not a
// claim keyword — and the filter removed it, for 196 characters of budget:
//
//   FILTERED   8354 chars -> `duration` ABSENT
//   UNFILTERED 8550 chars -> `duration` PRESENT
//
// Never shown the word, the extractor guessed `bufferDuration` (one missing
// "ed"), the function scored 6/13 against a quorum of 7, and the implementation
// was excluded by ONE TERM.
//
// These tests pin the OPTIONS DECISION, which is the part that has repeatedly
// been applied to only some of the three call sites. The behavioural comparison
// is a live run against a real index and is recorded in the commit, not here.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { vocabConcordanceOptions, extractFirstClaim, termExtractionKey, extractClaimTerms } from '../src/commands/claim.js';
import { PROVIDERS } from '../src/core/providers.js';

// #311 step 3 (issue-311-dep-claim-input): the local-model first-claim cut used to call every claim
// numbered >= 2 "dependent". It now classifies through dep-claims.js and reports what it dropped.
describe('extractFirstClaim classifies what it skips', () => {
  it('two independent claims in one file: the second is reported as an INDEPENDENT claim dropped, not a dependent', () => {
    const text = '1. A method comprising heating a substrate.\n\n8. An apparatus comprising a heater and a substrate holder.\n\n15. A method of cooling a substrate.';
    const r = extractFirstClaim(text);
    assert.equal(r.selected, 1);
    assert.equal(r.skipped, 2);
    assert.equal(r.skippedDependent, 0);
    assert.equal(r.skippedIndependent, 2, 'the old code called these dependents');
    assert.ok(r.text.includes('heating a substrate') && !r.text.includes('heater'));
  });
  it('a mixed file counts dependents and independents apart', () => {
    const text = '1. A method comprising heating a substrate.\n2. The method of claim 1, wherein the substrate is silicon.\n3. An apparatus comprising a heater.';
    const r = extractFirstClaim(text);
    assert.equal(r.skipped, 2);
    assert.equal(r.skippedDependent, 1);
    assert.equal(r.skippedIndependent, 1);
  });
  it('a single claim is returned untouched with nothing skipped', () => {
    const text = '1. A method comprising:\n    step A;\n    step B.';
    const r = extractFirstClaim(text);
    assert.equal(r.text, text);
    assert.equal(r.skipped, 0);
    assert.equal(r.skippedIndependent, 0);
  });
});

const KW = new Set(['transmission', 'reproduction', 'storage']);

describe('#301 vocabConcordanceOptions', () => {
  it('filters by claim keywords by default — unchanged shipped behaviour', () => {
    const r = vocabConcordanceOptions({ args: {}, localModelPath: null, claimKeywords: KW });
    assert.equal(r.unfiltered, false);
    assert.equal(r.options.claimKeywords, KW);
  });

  it('drops the filter under --no-claim-filter, which is the whole change', () => {
    const r = vocabConcordanceOptions({ args: { no_claim_filter: true }, localModelPath: null, claimKeywords: KW });
    assert.equal(r.unfiltered, true);
    assert.equal(r.options.claimKeywords, undefined,
      'passing the keywords is what severs the bridge — they must be absent, not empty');
  });

  it('reports which arm ran, so a log line cannot claim the wrong one', () => {
    // The first cut of this change printed "claim-filtered" while the flag was
    // set, on the command Andrew was running. The flag and the message now come
    // from the same value.
    assert.equal(vocabConcordanceOptions({ args: { no_claim_filter: true } }).unfiltered, true);
    assert.equal(vocabConcordanceOptions({ args: {} }).unfiltered, false);
  });

  it('keeps the local-model budget split intact', () => {
    const cloud = vocabConcordanceOptions({ args: {}, localModelPath: null, claimKeywords: KW }).options;
    const local = vocabConcordanceOptions({ args: {}, localModelPath: 'x.gguf', claimKeywords: KW }).options;
    assert.equal(cloud.maxSubTokens, 150);
    assert.equal(cloud.maxFuncNames, 40);
    assert.equal(local.maxSubTokens, 80);
    assert.equal(local.maxFuncNames, 0, 'local prompts carry no function names');
    assert.equal(cloud.topN, 15000);
    assert.equal(local.topN, 15000, 'topN is build-time only, not a prompt-budget knob');
  });

  it('tolerates a missing args object rather than throwing at a call site', () => {
    assert.equal(vocabConcordanceOptions({}).unfiltered, false);
    assert.equal(vocabConcordanceOptions({ args: null }).unfiltered, false);
  });
});

// The reason this helper exists at all. Three sites request the concordance and
// every previous change to its shape reached a subset:
//   aa2bdc9  missed claims-loop.js — optional chaining hid it from the audit grep
//   #301 v1  missed analyze.js, so --no-claim-filter did nothing on --claim-analyze
describe('#301 one definition, not three', () => {
  it('both cloud sites call the shared helper and neither builds its own options', async () => {
    const fs = await import('node:fs');
    for (const p of ['src/commands/claim.js', 'src/commands/analyze.js']) {
      const src = fs.readFileSync(p, 'utf8');
      assert.ok(src.includes('vocabConcordanceOptions({'), `${p} does not use the shared helper`);
      // A literal `claimKeywords,` shorthand in a formatVocabularyForPrompt call
      // is the old hand-rolled shape — that is what diverged.
      const call = src.indexOf('formatVocabularyForPrompt(');
      const window = src.slice(call, call + 400);
      assert.ok(!/^\s*claimKeywords,\s*$/m.test(window),
        `${p} still hand-rolls the options object`);
    }
  });
});

// The failure this file could not catch, and now can.
//
// The refactor to the shared helper left `vocabConcordanceOptions` out of
// analyze.js's import list. Every unit test still passed — the helper works in
// isolation — while the real command threw ReferenceError inside a `catch` that
// is silent without --verbose. The concordance vanished and the suite said green.
//
// A live run caught it. This asserts the import statically so a green suite
// means the call sites can actually reach what they call.
describe('#301 the shared helper is imported where it is used', () => {
  it('every file calling vocabConcordanceOptions also imports or defines it', async () => {
    const fs = await import('node:fs');
    for (const p of ['src/commands/claim.js', 'src/commands/analyze.js']) {
      const src = fs.readFileSync(p, 'utf8');
      if (!src.includes('vocabConcordanceOptions({')) continue;   // not a caller
      const defines = /export function vocabConcordanceOptions\b/.test(src);
      const imports = /import\s*\{[^}]*\bvocabConcordanceOptions\b[^}]*\}\s*from/s.test(src);
      assert.ok(defines || imports,
        `${p} calls vocabConcordanceOptions but neither defines nor imports it`);
    }
  });
});

// claim-search-reads-claude-key-file (2026-11-29). `ce --claim-search @claim.txt --llm claude`
// answered "No API key. Set ANTHROPIC_API_KEY environment variable or use --api-key KEY." with
// the key sitting in claude.txt, where --claim-locate, --analyze, the Overview by AI and the
// GUI all read it. The Claude branch of extractClaimTerms skipped the key file; the OpenAI and
// Gemini branch did not. One order for all three now: provider flag, --api-key, the
// environment, the key file.
describe('the key for cloud term extraction: one order for every provider', () => {
  const ENV = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY'];
  let saved, cwd, dir;
  before(() => {
    saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
    for (const k of ENV) delete process.env[k];
    cwd = process.cwd();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-claim-key-'));
    process.chdir(dir);
  });
  after(() => {
    process.chdir(cwd);
    for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* a handle may linger on Windows */ }
  });
  const clear = () => { for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f)); for (const k of ENV) delete process.env[k]; };

  it('Claude: the key in claude.txt is found when nothing else gives one (the reported case)', () => {
    clear();
    fs.writeFileSync('claude.txt', '  sk-from-file\n');
    assert.equal(termExtractionKey(PROVIDERS.claude, {}), 'sk-from-file');
  });

  it('Claude: the second file name works too, and the first wins when both are there', () => {
    clear();
    fs.writeFileSync('claude_key.txt', 'sk-second');
    assert.equal(termExtractionKey(PROVIDERS.claude, {}), 'sk-second');
    fs.writeFileSync('claude.txt', 'sk-first');
    assert.equal(termExtractionKey(PROVIDERS.claude, {}), 'sk-first');
  });

  it('the order: --api-key, then the environment, then the file', () => {
    clear();
    fs.writeFileSync('claude.txt', 'sk-from-file');
    process.env.ANTHROPIC_API_KEY = 'sk-from-env';
    assert.equal(termExtractionKey(PROVIDERS.claude, {}), 'sk-from-env');
    assert.equal(termExtractionKey(PROVIDERS.claude, { apiKey: 'sk-from-flag' }), 'sk-from-flag');
  });

  it('OpenAI and Gemini keep their order: the provider flag first, and their own files', () => {
    clear();
    fs.writeFileSync('openai.txt', 'sk-oa-file');
    fs.writeFileSync('gemini.txt', 'g-file');
    fs.writeFileSync('claude.txt', 'sk-claude-file');
    assert.equal(termExtractionKey(PROVIDERS.openai, {}), 'sk-oa-file');
    assert.equal(termExtractionKey(PROVIDERS.gemini, {}), 'g-file');
    assert.equal(termExtractionKey(PROVIDERS.openai, { apiKey: 'k-any', openaiKey: 'k-oa' }), 'k-oa');
    assert.equal(termExtractionKey(PROVIDERS.gemini, { apiKey: 'k-any', geminiKey: 'k-g' }), 'k-g');
    // another provider's flag is not this provider's key
    assert.equal(termExtractionKey(PROVIDERS.claude, { openaiKey: 'k-oa', geminiKey: 'k-g' }), 'sk-claude-file');
  });

  it('no key anywhere: every provider is refused in one form, naming its variable, its file and its option', async () => {
    clear();
    assert.equal(termExtractionKey(PROVIDERS.claude, {}), '');
    const c = await extractClaimTerms('A method comprising a step.', { provider: 'claude' });
    assert.equal(c.error, 'No Claude API key. Set ANTHROPIC_API_KEY, create claude.txt, or use --api-key.');
    const o = await extractClaimTerms('A method comprising a step.', { provider: 'openai' });
    assert.equal(o.error, 'No ChatGPT API key. Set OPENAI_API_KEY, create openai.txt, or use --openai-key/--api-key.');
    const g = await extractClaimTerms('A method comprising a step.', { provider: 'gemini' });
    assert.equal(g.error, 'No Gemini API key. Set GEMINI_API_KEY, create gemini.txt, or use --gemini-key/--api-key.');
  });

  it('end to end: with only claude.txt, the request goes out carrying that key (to a stub on this machine)', async () => {
    clear();
    fs.writeFileSync('claude.txt', 'sk-from-file');
    let seen = null;
    const server = http.createServer((req, res) => {
      seen = req.headers['x-api-key'];
      req.resume();
      req.on('end', () => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ content: [{ type: 'text', text: 'TIGHT: step\nBROAD: step' }], usage: { input_tokens: 1, output_tokens: 1 } })); });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
      const r = await extractClaimTerms('A method comprising a step.', { provider: 'claude', apiUrl: `http://127.0.0.1:${server.address().port}/v1/messages` });
      assert.equal(seen, 'sk-from-file', JSON.stringify(r).slice(0, 300));
    } finally { server.close(); }
  });
});
