// server-args.js — the GUI server's own command-line options: either spelling of each, a value after a space or '=', and a refusal for any option it does not know
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// Moved out of server.js (2026-12-25, issue-357-air-gap-image-and-key-fixes) so it can be
// tested: server.js starts the HTTP server on import. Until then the parser was an else-if
// chain that matched `--air-gapped` exactly and dropped any option it did not know without
// a word, so `node src/server.js --air_gapped` (or `--air-gaped`) started a CONNECTED
// server that the user believed was air-gapped. `ce --gui` has refused unknown options
// since #247; this is the direct launch, which docs/GETTING_STARTED.md gives for --host.
//
// Fail closed: an unknown option is an error, not a warning. A stray flag that used to be
// ignored now stops the launch, and the message names it.

import fs from 'node:fs';
import { resolveProvider } from './providers.js';

/** Options that take a value: canonical spelling -> the result field, and how to read it. */
const VALUE_OPTIONS = {
  '--index-path': { push: 'indexPaths' }, '--ndx': { push: 'indexPaths' }, '--index': { push: 'indexPaths' },
  '--exports-catalog': { set: 'catalogPath' }, '--catalog': { set: 'catalogPath' },
  '--port': { set: 'port', read: (v) => parseInt(v) || 3000 },
  '--host': { set: 'host' },
  '--model-path': { set: 'modelPath' }, '--model': { set: 'modelPath' }, '--local-model': { set: 'modelPath' },
  '--claude-model': { set: 'claudeModel' },
  '--api-key': { set: 'apiKey' }, '--key': { set: 'apiKey' },
  '--llm': { llm: true },
  '--gemini-key': { set: 'geminiKey' }, '--gemini-model': { set: 'geminiModel' },
  '--openai-key': { set: 'openaiKey' }, '--openai-model': { set: 'openaiModel' },
  '--temperature': { set: 'temperature', read: (v) => parseFloat(v) || 0.0 },
  '--context-size': { set: 'contextSize', read: (v) => parseInt(v) || null },
};

/** Options that are on or off. */
const FLAG_OPTIONS = {
  // #306 F67: --context-size was accepted all along while its sibling, which governs
  // whether the requested size FITS, was not.
  '--flash-attention': 'flashAttention',
  // local-chat-determinism: temperature 0 and a fixed seed. "reproducible", not
  // "deterministic": the claim is empirical and scoped to an environment.
  '--reproducible': 'reproducible',
  '--air-gapped': 'airGapped',
  '--allow-connected': 'allowConnected',
  // #215 Phase 2: GUI saves get the provenance header.
  '--provenance': 'provenance',
};

/** Every option the server knows, in its canonical spelling. */
export const SERVER_OPTIONS = [...Object.keys(VALUE_OPTIONS), ...Object.keys(FLAG_OPTIONS)];
/**
 * The same list in its two kinds, for a caller that must know whether a token after an option is its value:
 * the `ce --gui` launcher (src/core/gui-launch-args.js) takes what it accepts and passes on from these, so that
 * there is one list of the server's options and not a second kept by hand.
 */
export const SERVER_VALUE_OPTIONS = Object.keys(VALUE_OPTIONS);
export const SERVER_FLAG_OPTIONS = Object.keys(FLAG_OPTIONS);
/** The spellings of the repeatable index option. */
export const SERVER_INDEX_OPTIONS = SERVER_VALUE_OPTIONS.filter((o) => VALUE_OPTIONS[o].push === 'indexPaths');

function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]; row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length];
}

/** The known option nearest a mistyped one, or null when nothing is near. */
export function closestServerOption(token) {
  const t = String(token).toLowerCase().replace(/_/g, '-');
  let best = null, bestD = Infinity;
  for (const o of SERVER_OPTIONS) { const d = distance(t, o); if (d < bestD) { bestD = d; best = o; } }
  return bestD <= Math.max(2, Math.floor(t.length / 4)) ? best : null;
}

/**
 * Read the server's options from `argv` (the tokens after the script name).
 * Returns { args, warnings, error }: `error` is { message, code } when the
 * launch must be refused (the caller prints it and exits with `code`), and
 * `warnings` are lines for stderr. Nothing here prints or exits.
 *
 * - `_` and `-` are interchangeable in an option's name (#239), and its case is ignored.
 * - A value follows its option after a space or an '='.
 * - A value-taking option followed by another option is warned about and
 *   ignored, and does NOT swallow the next token: without that, `--llm
 *   --air-gapped` took --air-gapped as the value of --llm and the server ran
 *   with the air-gap off.
 * - An option that is not known is an error (exit 2), with the nearest known
 *   option as a hint.
 * - A token that is not an option is an index path.
 */
export function parseServerArgs(argv, { existsSync = fs.existsSync } = {}) {
  const tokens = [...(argv || [])];
  const args = {
    indexPaths: [], port: 3000, host: '127.0.0.1', modelPath: null, apiKey: null, temperature: 0.0,
    catalogPath: null, airGapped: false, allowConnected: false, contextSize: null, flashAttention: false,
    reproducible: false, openaiKey: null, openaiModel: null, geminiKey: null, geminiModel: null,
    defaultEngine: null, provenance: false,
  };
  const warnings = [];
  const unknown = [];
  let error = null;

  for (let i = 0; i < tokens.length; i++) {
    const tok = String(tokens[i]);
    if (!tok.startsWith('-')) { args.indexPaths.push(tok); continue; }
    const eq = tok.indexOf('=');
    const shown = eq > 0 ? tok.slice(0, eq) : tok;
    const name = shown.toLowerCase().replace(/_/g, '-');

    if (Object.hasOwn(FLAG_OPTIONS, name)) {
      if (eq > 0) warnings.push(`[args] ${shown} takes no value; "${tok.slice(eq + 1)}" ignored`);
      args[FLAG_OPTIONS[name]] = true;
      continue;
    }
    const def = Object.hasOwn(VALUE_OPTIONS, name) ? VALUE_OPTIONS[name] : null;
    if (!def) { unknown.push(shown); continue; }

    let v = null;
    if (eq > 0) v = tok.slice(eq + 1);
    else {
      const next = tokens[i + 1];
      if (next === undefined || String(next).startsWith('-')) { warnings.push(`[args] ${shown} requires a value; flag ignored`); continue; }
      v = String(next); i++;
    }
    if (def.llm) {
      // --llm <provider> sets which engine the Chat and Workspace controls start on.
      // #246: resolved through the one provider registry; an unknown name is an error,
      // never coerced to Claude.
      const norm = v.toLowerCase();
      const { provider, error: provErr } = resolveProvider(norm, { allowDefault: false });
      if (provider) args.defaultEngine = provider.id;
      else if (!error) {
        const ex = norm.endsWith('.gguf') ? ` (e.g. --model-path ${v})` : '';
        error = {
          code: 1,
          message: (norm === 'local' || norm.endsWith('.gguf'))
            ? `ERROR: --llm selects a CLOUD provider, not a local model. For the local engine, start with --model-path <gguf>${ex} or pick Local in the Chat / Workspace Engine dropdown.`
            : `ERROR: ${provErr}`,
        };
      }
    } else if (def.push) args[def.push].push(v);
    else args[def.set] = def.read ? def.read(v) : v;
  }

  // An unknown option outranks every other problem: the launch is not what was asked for.
  if (unknown.length) {
    const lines = unknown.map((u) => { const c = closestServerOption(u); return `Unknown option '${u}'.${c ? ` Did you mean '${c}'?` : ''}`; });
    lines.push(`The server's options: ${SERVER_OPTIONS.join(', ')}. An underscore may stand for a hyphen in any of them.`);
    lines.push('Not starting: an option that is not understood is not ignored.');
    error = { code: 2, message: lines.join('\n') };
  }

  // Only default to .code_search_index if it actually exists.
  if (args.indexPaths.length === 0 && existsSync('.code_search_index')) args.indexPaths.push('.code_search_index');

  // A --model-path without an explicit --llm implies the local engine is the intended
  // default: seed the GUI's engine controls to Local so they match the loaded model.
  if (args.modelPath && args.defaultEngine === null) args.defaultEngine = 'local';

  return { args, warnings, error };
}

/**
 * Which cloud model the GUI's Overview by AI runs: what the request named, then
 * the server's default for that engine, then (Claude only) CE_AI_OVERVIEW_MODEL.
 * Undefined leaves the choice to the engine's own default. The route used to
 * skip the server's --claude-model, so the Overview ran a different model from
 * the Chat and Analyze beside it; the command line already read
 * `--claude-model` first (src/index.js).
 */
export function overviewCloudModel({ engine, requested, serverLLM = {}, env = process.env } = {}) {
  if (requested) return requested;
  if (engine === 'openai') return serverLLM.defaultOpenAIModel || undefined;
  if (engine === 'gemini') return serverLLM.defaultGeminiModel || undefined;
  return serverLLM.defaultClaudeModel || env.CE_AI_OVERVIEW_MODEL || undefined;
}
