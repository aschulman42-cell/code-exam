// gui-launch-args.js — what `ce --gui` accepts and what it passes to the GUI server, taken from the server's own list of options
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// gui-launch-reads-server-options (2026-12-31). Until then src/index.js kept three lists of
// the server's options by hand (on/off options accepted and passed on, value options
// accepted, value options passed on), and src/core/server-args.js kept the server's. They
// disagreed: `ce --gui --gemini-key K` and `ce --gui --exports-catalog f.json` were refused
// as unknown though the server takes both, and `--port=9000` passed the check and was then
// dropped. Earlier, `--flash-attention` had been accepted and not passed on (1b57947), so
// the run looked like it worked.
//
// Here the launcher accepts every option of the server and passes it on, except the ones
// named in LAUNCHER_REFUSES; and it has a few of its own, named in LAUNCHER_ONLY, which the
// server must not see. A server option added later is accepted by `ce --gui` with no edit.
// Pure: nothing here prints, exits, reads a file or starts a server, so it can be tested.

import { SERVER_VALUE_OPTIONS, SERVER_FLAG_OPTIONS, SERVER_INDEX_OPTIONS, closestServerOption } from './server-args.js';

/** Server options the launcher does not pass on, each with what to do instead. */
export const LAUNCHER_REFUSES = {
  '--host': 'ce --gui listens on 127.0.0.1 only. To listen on another address, start the server directly: node src/server.js --host <addr>',
};

/**
 * Options of the launcher itself; the server never sees them. `value` is true when the option takes a value,
 * 'optional' when it may. `how` says where each is handled.
 */
export const LAUNCHER_ONLY = {
  '--gui': { value: false, how: 'starts this launcher' },
  '--tour': { value: 'optional', how: 'the tour to start once the page loads (default first-run); rides in the URL' },
  '--cpu': { value: false, how: 'sets the GPU preference for the whole process before the server is loaded' },
  '--gpu': { value: 'optional', how: 'sets the GPU preference for the whole process before the server is loaded' },
  '--load-index': { value: true, how: 'passed to the server as --index-path' },
  '--local-reasoning': { value: true, how: 'read by the command-line parser, which sets CE_DISABLE_LOCAL_REASONING for the process; the GUI\'s local chat reads that' },
};

const VALUE = new Set(SERVER_VALUE_OPTIONS);
const FLAG = new Set(SERVER_FLAG_OPTIONS);
const INDEX = new Set(SERVER_INDEX_OPTIONS);

/** Every option `ce --gui` accepts, for a message or a test. */
export const GUI_LAUNCH_OPTIONS = [...Object.keys(LAUNCHER_ONLY), ...SERVER_VALUE_OPTIONS, ...SERVER_FLAG_OPTIONS].filter((o) => !LAUNCHER_REFUSES[o]);

/**
 * Read the raw command line of a `ce --gui` (or `ce --tour`) launch.
 *
 * Returns { serverArgv, unknown, refused, warnings, port, tourName }:
 * - `serverArgv`: what the server is started with. `--port` and `--host 127.0.0.1` first, then every accepted
 *   server option in the order given. An index option in any spelling (`--ndx`, `--index`, `--load-index`)
 *   arrives as `--index-path`, and all of them are kept (the server loads each).
 * - `unknown`: [{ token, hint }] for options neither the server nor the launcher knows.
 * - `refused`: [{ token, reason }] for server options the launcher does not pass on (`--host`).
 * - `warnings`: lines about a value option given no value; it is left out, as the server would leave it out.
 * - `tourName`: the name after `--tour`, 'first-run' when it has none, null when `--tour` was not given.
 *
 * As in the server's own parser: `_` and `-` are interchangeable in a name and its case is ignored; a value
 * follows after a space or an `=`; a value option followed by another option does not swallow it.
 * `firstRunIndex` is the index to load when the command line names none (the bundled demo), or null.
 */
export function guiLaunchArgv(rawArgv, { defaultPort = '8080', firstRunIndex = null } = {}) {
  const tokens = [...(rawArgv || [])].map(String);
  const passed = [];
  const unknown = [], refused = [], warnings = [];
  let port = String(defaultPort);
  let tourName = null;
  let gaveIndex = false;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!tok.startsWith('--')) continue;                    // a value already taken, or a positional the command line handles
    const eq = tok.indexOf('=');
    const shown = eq > 0 ? tok.slice(0, eq) : tok;
    const name = shown.toLowerCase().replace(/_/g, '-');
    const next = tokens[i + 1];
    const nextIsValue = next !== undefined && !next.startsWith('-');
    // The value of this option, if it has one: after '=', or the next token when that is not an option.
    const take = () => { if (eq > 0) return tok.slice(eq + 1); if (nextIsValue) { i++; return next; } return null; };

    if (LAUNCHER_REFUSES[name]) { take(); refused.push({ token: shown, reason: LAUNCHER_REFUSES[name] }); continue; }

    const own = Object.hasOwn(LAUNCHER_ONLY, name) ? LAUNCHER_ONLY[name] : null;
    if (own) {
      const v = own.value ? take() : null;
      if (name === '--tour') tourName = v || 'first-run';
      else if (name === '--load-index') {
        if (v === null) warnings.push(`${shown} requires a value; ignored`);
        else { passed.push('--index-path', v); gaveIndex = true; }
      }
      continue;
    }
    if (FLAG.has(name)) { if (!passed.includes(name)) passed.push(name); continue; }
    if (VALUE.has(name)) {
      const v = take();
      if (v === null) { warnings.push(`${shown} requires a value; ignored`); continue; }
      if (name === '--port') port = v;
      else if (INDEX.has(name)) { passed.push('--index-path', v); gaveIndex = true; }
      else passed.push(name, v);
      continue;
    }
    unknown.push({ token: shown, hint: closestServerOption(shown) });
  }

  // First run: no index named and none in the current directory, so the bundled demo index.
  if (!gaveIndex && firstRunIndex) passed.push('--index-path', firstRunIndex);
  return { serverArgv: ['--port', port, '--host', '127.0.0.1', ...passed], unknown, refused, warnings, port, tourName };
}
