// test_gui_launch_args.js — `ce --gui` accepts every option of the GUI server and passes it on, from the server's own list; the exceptions are named
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// gui-launch-reads-server-options (2026-12-31). The launcher kept three lists of the server's
// options by hand; they drifted from the server's (`--gemini-key` and `--exports-catalog`
// refused, `--port=9000` taken and dropped). The tests go through the pure function, because
// an accepted option starts a server and opens a browser; one real run uses an option known
// to be refused.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SERVER_OPTIONS, SERVER_VALUE_OPTIONS, SERVER_FLAG_OPTIONS, SERVER_INDEX_OPTIONS, parseServerArgs } from '../src/core/server-args.js';
import { guiLaunchArgv, LAUNCHER_REFUSES, LAUNCHER_ONLY, GUI_LAUNCH_OPTIONS } from '../src/core/gui-launch-args.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const after = (argv, flag) => { const i = argv.indexOf(flag); return i < 0 ? undefined : argv[i + 1]; };
const all = (argv, flag) => argv.flatMap((t, i) => (t === flag ? [argv[i + 1]] : []));

describe('one list: the server\'s', () => {
  it('the two kinds together are the whole list', () => {
    assert.deepEqual([...SERVER_VALUE_OPTIONS, ...SERVER_FLAG_OPTIONS], SERVER_OPTIONS);
    assert.ok(SERVER_INDEX_OPTIONS.includes('--index-path') && SERVER_INDEX_OPTIONS.includes('--ndx'));
  });

  it('every server option is passed on, or is refused by name with what to do instead', () => {
    for (const o of SERVER_OPTIONS) {
      const isValue = SERVER_VALUE_OPTIONS.includes(o);
      const r = guiLaunchArgv(isValue ? ['--gui', o, 'VAL'] : ['--gui', o]);
      assert.deepEqual(r.unknown, [], `${o} is a server option and ce --gui calls it unknown`);
      if (LAUNCHER_REFUSES[o]) { assert.equal(r.refused.length, 1, o); assert.ok(r.refused[0].reason.length > 20); continue; }
      assert.deepEqual(r.refused, [], o);
      if (o === '--port') assert.equal(after(r.serverArgv, '--port'), 'VAL');
      else if (SERVER_INDEX_OPTIONS.includes(o)) assert.deepEqual(all(r.serverArgv, '--index-path'), ['VAL'], o);
      else if (isValue) assert.equal(after(r.serverArgv, o), 'VAL', `${o} is accepted and its value does not reach the server`);
      else assert.ok(r.serverArgv.includes(o), `${o} is accepted and does not reach the server`);
    }
  });

  it('what is passed on is something the server\'s own parser accepts', () => {
    const r = guiLaunchArgv(['--gui', '--gemini-key', 'K', '--exports-catalog', 'c.json', '--air-gapped', '--ndx', '.a', '--load-index', '.b', '--context-size=8192']);
    const parsed = parseServerArgs(r.serverArgv, { existsSync: () => false });
    assert.equal(parsed.error, null);
    assert.equal(parsed.args.geminiKey, 'K');
    assert.equal(parsed.args.catalogPath, 'c.json');
    assert.equal(parsed.args.airGapped, true);
    assert.deepEqual(parsed.args.indexPaths, ['.a', '.b']);
    assert.equal(parsed.args.contextSize, 8192);
    assert.equal(parsed.args.host, '127.0.0.1');
  });

  it('no launcher option is also a server option, and the accepted list has no refused one', () => {
    for (const o of Object.keys(LAUNCHER_ONLY)) assert.ok(!SERVER_OPTIONS.includes(o), `${o} is in both lists`);
    for (const o of Object.keys(LAUNCHER_REFUSES)) { assert.ok(SERVER_OPTIONS.includes(o), o); assert.ok(!GUI_LAUNCH_OPTIONS.includes(o), o); }
  });
});

describe('the options that were refused or dropped', () => {
  it('--gemini-key and --gemini-model pass through', () => {
    const r = guiLaunchArgv(['--gui', '--gemini-key', 'K', '--gemini_model', 'gemini-x']);
    assert.equal(after(r.serverArgv, '--gemini-key'), 'K');
    assert.equal(after(r.serverArgv, '--gemini-model'), 'gemini-x');
    assert.deepEqual(r.unknown, []);
  });

  it('--exports-catalog and --catalog pass through', () => {
    assert.equal(after(guiLaunchArgv(['--gui', '--exports-catalog', 'c.json']).serverArgv, '--exports-catalog'), 'c.json');
    assert.equal(after(guiLaunchArgv(['--gui', '--catalog', 'c.json']).serverArgv, '--catalog'), 'c.json');
  });

  it('a value written with = is taken: --port=9000 and --index-path=.x', () => {
    const r = guiLaunchArgv(['--gui', '--port=9000', '--index-path=.x', '--temperature=0.2']);
    assert.equal(r.port, '9000');
    assert.equal(after(r.serverArgv, '--port'), '9000');
    assert.deepEqual(all(r.serverArgv, '--index-path'), ['.x']);
    assert.equal(after(r.serverArgv, '--temperature'), '0.2');
  });

  it('the port is 8080 when none is given, and the host is always 127.0.0.1', () => {
    const r = guiLaunchArgv(['--gui']);
    assert.deepEqual(r.serverArgv, ['--port', '8080', '--host', '127.0.0.1']);
  });

  it('--host is refused, with what to run instead, and its value is not read as anything else', () => {
    const r = guiLaunchArgv(['--gui', '--host', '0.0.0.0', '--air-gapped']);
    assert.equal(r.refused.length, 1);
    assert.match(r.refused[0].reason, /node src\/server\.js --host/);
    assert.equal(after(r.serverArgv, '--host'), '127.0.0.1');
    assert.ok(r.serverArgv.includes('--air-gapped'));
    assert.ok(!r.serverArgv.includes('0.0.0.0'));
  });
});

describe('index options', () => {
  it('--load-index, --ndx, --index and --index-path all arrive as --index-path, every one kept, in order', () => {
    const r = guiLaunchArgv(['--gui', '--ndx', '.a', '--load-index', '.b', '--index', '.c', '--index_path', '.d', '--ndx', '.e']);
    assert.deepEqual(all(r.serverArgv, '--index-path'), ['.a', '.b', '.c', '.d', '.e']);
    assert.ok(!r.serverArgv.includes('--load-index') && !r.serverArgv.includes('--ndx'));
  });

  it('the first-run index is used only when no index is named', () => {
    assert.deepEqual(all(guiLaunchArgv(['--gui'], { firstRunIndex: 'demo.zip' }).serverArgv, '--index-path'), ['demo.zip']);
    assert.deepEqual(all(guiLaunchArgv(['--gui', '--ndx', '.a'], { firstRunIndex: 'demo.zip' }).serverArgv, '--index-path'), ['.a']);
    assert.deepEqual(all(guiLaunchArgv(['--gui'], { firstRunIndex: null }).serverArgv, '--index-path'), []);
  });
});

describe('values and mistakes', () => {
  it('a value option followed by another option does not swallow it', () => {
    const r = guiLaunchArgv(['--gui', '--llm', '--air-gapped']);
    assert.ok(r.serverArgv.includes('--air-gapped'), 'the air gap is on');
    assert.ok(!r.serverArgv.includes('--llm'));
    assert.match(r.warnings.join('\n'), /--llm requires a value/);
  });

  it('an on/off option given twice is passed once', () => {
    assert.equal(guiLaunchArgv(['--gui', '--air-gapped', '--air_gapped']).serverArgv.filter((t) => t === '--air-gapped').length, 1);
  });

  it('a typo is unknown, with the nearest option as a hint', () => {
    const r = guiLaunchArgv(['--gui', '--air-gaped', '--gemni-key', 'K', '--zzzzzzzz']);
    assert.deepEqual(r.unknown.map((u) => [u.token, u.hint]), [['--air-gaped', '--air-gapped'], ['--gemni-key', '--gemini-key'], ['--zzzzzzzz', null]]);
  });

  it('the launcher\'s own options are accepted and never reach the server', () => {
    const r = guiLaunchArgv(['--gui', '--tour', 'ce-source', '--cpu', '--gpu', 'vulkan', '--local-reasoning', 'off']);
    assert.deepEqual(r.unknown, []);
    assert.equal(r.tourName, 'ce-source');
    assert.deepEqual(r.serverArgv, ['--port', '8080', '--host', '127.0.0.1']);
  });

  it('--tour with no name is the first-run tour; no --tour is no tour', () => {
    assert.equal(guiLaunchArgv(['--tour']).tourName, 'first-run');
    assert.equal(guiLaunchArgv(['--tour', '--air-gapped']).tourName, 'first-run');
    assert.equal(guiLaunchArgv(['--gui']).tourName, null);
  });
});

describe('the real launcher', () => {
  const run = (...a) => spawnSync(process.execPath, [path.join(ROOT, 'src', 'index.js'), ...a], { encoding: 'utf8', timeout: 60000 });

  it('ce --gui --air-gaped stops with exit 2 and the hint, and starts nothing', () => {
    const r = run('--gui', '--air-gaped');
    assert.equal(r.status, 2);
    assert.match(r.stderr, /Unknown option '--air-gaped' with --gui\. Did you mean '--air-gapped'\?/);
  });

  it('ce --gui --host stops with exit 2 and says what to run instead', () => {
    const r = run('--gui', '--host', '0.0.0.0');
    assert.equal(r.status, 2);
    assert.match(r.stderr, /--host[\s\S]*node src\/server\.js --host <addr>/);
  });
});
