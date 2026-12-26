// test_server_args.js — the GUI server's own options: either spelling of each, a value after a space or '=', and a refusal (not a silent drop) for an option it does not know
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// #357: `node src/server.js --air_gapped` started a CONNECTED server, because the
// parser matched `--air-gapped` exactly and dropped whatever it did not know.
// The parser now lives in src/core/server-args.js, where it can be imported
// (src/server.js starts the HTTP server on import). The last group starts the
// real server, since the refusal is only worth something if the launch obeys it.
import { describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseServerArgs, closestServerOption, SERVER_OPTIONS, overviewCloudModel } from '../src/core/server-args.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const none = { existsSync: () => false };
const parse = (...argv) => parseServerArgs(argv, none);

describe('the server reads the air-gap options in either spelling', () => {
  for (const spelling of ['--air-gapped', '--air_gapped', '--AIR-GAPPED']) {
    it(`${spelling} turns the air-gap on`, () => {
      const r = parse(spelling);
      assert.strictEqual(r.error, null);
      assert.strictEqual(r.args.airGapped, true);
    });
  }
  it('--allow_connected is read as --allow-connected', () => {
    const r = parse('--air_gapped', '--allow_connected');
    assert.strictEqual(r.error, null);
    assert.deepStrictEqual([r.args.airGapped, r.args.allowConnected], [true, true]);
  });
  it('with neither option the air-gap is off', () => {
    const r = parse('--port', '3111');
    assert.deepStrictEqual([r.args.airGapped, r.args.allowConnected], [false, false]);
  });
});

describe('an option the server does not know stops the launch', () => {
  it('a misspelt --air-gapped is refused with exit code 2 and the hint', () => {
    const r = parse('--air-gaped', '--index-path', '.x');
    assert.strictEqual(r.error.code, 2);
    assert.match(r.error.message, /Unknown option '--air-gaped'\. Did you mean '--air-gapped'\?/);
    assert.match(r.error.message, /Not starting/);
    assert.strictEqual(r.args.airGapped, false, 'and it is not quietly read as the real one either');
  });
  it('the hint follows the nearest option, in the spelling the user typed', () => {
    assert.match(parse('--airgapped').error.message, /'--airgapped'\. Did you mean '--air-gapped'\?/);
    assert.match(parse('--allow_conected').error.message, /'--allow_conected'\. Did you mean '--allow-connected'\?/);
    assert.match(parse('--contex-size', '8192').error.message, /Did you mean '--context-size'\?/);
  });
  it('an option nothing like a known one is refused with no guess', () => {
    const r = parse('--build-index', 'src');
    assert.strictEqual(r.error.code, 2);
    assert.match(r.error.message, /Unknown option '--build-index'\.\n/);
    assert.strictEqual(closestServerOption('--build-index'), null);
  });
  it('every unknown option is named, and the known ones are listed', () => {
    const r = parse('--air-gaped', '--no-such');
    assert.match(r.error.message, /'--air-gaped'/);
    assert.match(r.error.message, /'--no-such'/);
    for (const o of SERVER_OPTIONS) assert.ok(r.error.message.includes(o), `${o} is listed`);
  });
  it('a short option is refused too', () => {
    assert.strictEqual(parse('-p', '3000').error.code, 2);
  });
  it('an unknown option written with = is named without its value', () => {
    assert.match(parse('--api-kee=sk-secret-value').error.message, /Unknown option '--api-kee'\./);
    assert.ok(!parse('--api-kee=sk-secret-value').error.message.includes('sk-secret-value'), 'the value is not echoed');
  });
});

describe('options that take a value', () => {
  it('a value follows after a space or an =', () => {
    assert.strictEqual(parse('--port', '3111').args.port, 3111);
    assert.strictEqual(parse('--port=3111').args.port, 3111);
    assert.strictEqual(parse('--context_size=16384').args.contextSize, 16384);
    assert.strictEqual(parse('--host', '0.0.0.0').args.host, '0.0.0.0');
  });
  it('the defaults are a loopback host, port 3000, and no keys', () => {
    const { args } = parse();
    assert.deepStrictEqual([args.host, args.port, args.apiKey, args.openaiKey, args.geminiKey], ['127.0.0.1', 3000, null, null, null]);
  });
  it('a value-taking option followed by another option does not swallow it', () => {
    const r = parse('--model-path', '--air-gapped');
    assert.strictEqual(r.args.airGapped, true, 'the air-gap survives');
    assert.strictEqual(r.args.modelPath, null);
    assert.match(r.warnings.join('\n'), /--model-path requires a value; flag ignored/);
    assert.strictEqual(r.error, null);
  });
  it('each key and model option lands in its own field, in either spelling', () => {
    const { args } = parse('--api_key', 'A', '--openai-key', 'B', '--gemini_key', 'C', '--claude-model', 'm1', '--openai_model', 'm2', '--gemini-model', 'm3', '--temperature', '0.3');
    assert.deepStrictEqual([args.apiKey, args.openaiKey, args.geminiKey, args.claudeModel, args.openaiModel, args.geminiModel, args.temperature], ['A', 'B', 'C', 'm1', 'm2', 'm3', 0.3]);
  });
  it('the on/off options', () => {
    const { args } = parse('--flash_attention', '--reproducible', '--provenance');
    assert.deepStrictEqual([args.flashAttention, args.reproducible, args.provenance], [true, true, true]);
  });
});

describe('index paths and the default engine', () => {
  it('--index-path repeats, its two aliases are read, and a bare token is an index path', () => {
    assert.deepStrictEqual(parse('--index-path', '.A', '--ndx', '.B', '--index=.C', '.D').args.indexPaths, ['.A', '.B', '.C', '.D']);
  });
  it('with no path, .code_search_index is used only when it exists', () => {
    assert.deepStrictEqual(parse().args.indexPaths, []);
    assert.deepStrictEqual(parseServerArgs([], { existsSync: (p) => p === '.code_search_index' }).args.indexPaths, ['.code_search_index']);
  });
  it('--llm names a cloud provider; a model path alone makes Local the default', () => {
    assert.strictEqual(parse('--llm', 'gemini').args.defaultEngine, 'gemini');
    assert.strictEqual(parse('--model-path', 'm.gguf').args.defaultEngine, 'local');
    assert.strictEqual(parse('--model-path', 'm.gguf', '--llm', 'claude').args.defaultEngine, 'claude');
  });
  it('--llm with a local model or an unknown provider is an error with exit code 1', () => {
    const local = parse('--llm', 'local');
    assert.strictEqual(local.error.code, 1);
    assert.match(local.error.message, /--llm selects a CLOUD provider/);
    assert.strictEqual(parse('--llm', 'nosuchprovider').error.code, 1);
  });
});

describe('which cloud model the GUI Overview by AI runs', () => {
  const llm = { defaultClaudeModel: 'claude-opus-x', defaultOpenAIModel: 'gpt-x', defaultGeminiModel: 'gemini-x' };
  it('claude: the request, then the server --claude-model, then CE_AI_OVERVIEW_MODEL', () => {
    assert.strictEqual(overviewCloudModel({ engine: 'claude', requested: 'asked', serverLLM: llm, env: { CE_AI_OVERVIEW_MODEL: 'env-m' } }), 'asked');
    // The route skipped the server default: Chat and Analyze ran --claude-model
    // and the Overview beside them ran something else (cli-findings-left-open).
    assert.strictEqual(overviewCloudModel({ engine: 'claude', requested: '', serverLLM: llm, env: { CE_AI_OVERVIEW_MODEL: 'env-m' } }), 'claude-opus-x');
    assert.strictEqual(overviewCloudModel({ engine: 'claude', requested: '', serverLLM: { ...llm, defaultClaudeModel: null }, env: { CE_AI_OVERVIEW_MODEL: 'env-m' } }), 'env-m');
    assert.strictEqual(overviewCloudModel({ engine: 'claude', requested: '', serverLLM: { ...llm, defaultClaudeModel: null }, env: {} }), undefined);
  });
  it('openai and gemini: the request, then the server default for that engine', () => {
    assert.strictEqual(overviewCloudModel({ engine: 'openai', requested: '', serverLLM: llm, env: { CE_AI_OVERVIEW_MODEL: 'env-m' } }), 'gpt-x');
    assert.strictEqual(overviewCloudModel({ engine: 'gemini', requested: '', serverLLM: llm, env: {} }), 'gemini-x');
    assert.strictEqual(overviewCloudModel({ engine: 'gemini', requested: 'asked', serverLLM: llm, env: {} }), 'asked');
  });
  it('the route in src/server.js chooses through it', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'server.js'), 'utf8');
    assert.match(src, /const cloudModel = overviewCloudModel\(\{ engine: cloudEngine, requested: q\.model, serverLLM, env: process\.env \}\)/);
  });
});

describe('the real server obeys the refusal', () => {
  it('node src/server.js --air-gaped exits 2 with the hint and never starts', () => {
    const r = spawnSync(process.execPath, ['src/server.js', '--air-gaped', '--port', '1'], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
    assert.strictEqual(r.status, 2, r.stderr.slice(0, 500));
    assert.match(r.stderr, /Unknown option '--air-gaped'\. Did you mean '--air-gapped'\?/);
    assert.ok(!/listening|running at|http:\/\/127/i.test(r.stdout + r.stderr), 'no server was started');
  });
});
