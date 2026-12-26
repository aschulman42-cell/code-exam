// option-table.js — the one reader of the option table in src/argparse.js for the tests that hold --help and docs/cli.md to it
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// test_help_flags.js and test_cli_md_options.js both ask "is every registered option
// covered?". They read the table here so they cannot come to read it differently.
// The table is read as text, not imported: argparse.js does not export it.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * The rows of the table: ['key', 'type', ['--current', ...], ['--deprecated', ...]?].
 * `aliases` are the current spellings; a row with none has only a deprecated
 * spelling, which warns and names its replacement, and needs no entry anywhere.
 */
export function readOptionRows() {
  const src = readFileSync(path.join(ROOT, 'src', 'argparse.js'), 'utf8');
  return [...src.matchAll(/^\s*\['([a-z0-9_]+)',\s*'([a-z_]+)',\s*\[([^\]]*)\](?:,\s*\[([^\]]*)\])?/gm)].map((m) => ({
    key: m[1],
    type: m[2],
    aliases: [...m[3].matchAll(/'(--?[^']+)'/g)].map((a) => a[1]),
    deprecated: [...(m[4] || '').matchAll(/'(--?[^']+)'/g)].map((a) => a[1]),
  }));
}

/**
 * Registered and kept out of --help on purpose. Each needs its reason; silence
 * is not a reason. docs/cli.md has no such list: it gives these a short entry.
 */
export const HIDDEN_OPTIONS = {
  skip_semantic: 'does nothing; accepted so scripts from before the semantic index was removed still run (#322)',
  use_tree_sitter: 'names the default parser; accepted for old recipes, and --regex-parser is the documented opt-out',
};
