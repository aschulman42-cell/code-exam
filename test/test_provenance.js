// test_provenance.js — the command line recorded in a saved artifact's provenance header never carries a key: every key option is masked, in both spellings and both value forms
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// #357: --gemini-key was not in the masked set, so a Gemini key given on the
// command line was written whole into every saved artifact's header. The last
// test reads the option table, so a key option added later without a mask fails here.
import { describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizedCommandLine } from '../src/core/provenance.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = 'AIzaSy-not-a-real-key-0123456789';
const line = (...args) => sanitizedCommandLine(['node', 'ce', ...args]);

describe('sanitizedCommandLine masks every key', () => {
  for (const flag of ['--gemini-key', '--gemini_key', '--openai-key', '--openai_key', '--api-key', '--api_key', '--key']) {
    it(`${flag} <value> is masked`, () => {
      const out = line('--gui', flag, SECRET, '--port', '3000');
      assert.ok(!out.includes(SECRET), out);
      assert.strictEqual(out, `ce --gui ${flag} *** --port 3000`);
    });
    it(`${flag}=<value> is masked`, () => {
      const out = line(`${flag}=${SECRET}`, '--search', 'x');
      assert.ok(!out.includes(SECRET), out);
      assert.strictEqual(out, `ce ${flag}=*** --search x`);
    });
  }
  it('an option that is not a key is left as typed', () => {
    assert.strictEqual(line('--search', 'gemini-key', '--gemini-model', 'gemini-2.5-pro'), 'ce --search gemini-key --gemini-model gemini-2.5-pro');
  });
  it('a key option followed by another option masks nothing that is not a key', () => {
    assert.strictEqual(line('--gemini-key', '--air-gapped'), 'ce --gemini-key --air-gapped');
  });
  it('every option in the option table whose name ends in "key" is masked', () => {
    const table = fs.readFileSync(path.join(ROOT, 'src', 'argparse.js'), 'utf8');
    const keyFlags = [...table.matchAll(/^\s*\['[a-z0-9_]+',\s*'value',\s*\[([^\]]*)\]/gm)]
      .flatMap((m) => [...m[1].matchAll(/'(--[a-z0-9-]+)'/g)].map((x) => x[1]))
      .filter((f) => /key$/.test(f));
    assert.ok(keyFlags.length >= 3, `found ${keyFlags.join(', ')}`);
    for (const f of keyFlags) assert.ok(!line(f, SECRET).includes(SECRET), `${f} is not masked`);
  });
});
