// test_cli_md_options.js — docs/cli.md has an entry for every registered option, and no entry for an option that is no longer registered
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// docs/cli.md calls itself the reference for every option. On 2026-12-25 it had
// no heading for 140 of 317, because nothing failed when an option was registered
// and the page was not touched. This is the thing that fails. Its twin for --help
// is in test_help_flags.js; both read the table through helpers/option-table.js.
//
// An option is covered when one of its current spellings is named in a `###` or
// `####` heading of the page. A family that shares one meaning may share one
// heading that names every member. Nothing is exempt: an option kept out of --help
// still gets a short entry here saying what it is. The test checks that an entry exists; whether
// the entry is right is a reader's job.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { readOptionRows, ROOT } from './helpers/option-table.js';
import { SERVER_OPTIONS } from '../src/core/server-args.js';

const page = readFileSync(path.join(ROOT, 'docs', 'cli.md'), 'utf8').replace(/\r\n/g, '\n');
const rows = readOptionRows();
// Not preceded by a letter, digit or hyphen, so the "-lines" of `<min-lines>` is not read as an option.
const FLAG = /(?<![\w-])--?[A-Za-z0-9][A-Za-z0-9-]*/g;
// The reference part of the page ends where its two closing sections begin: they
// record past irregularities and name options that were since removed.
const referenceEnd = page.indexOf('\n## COUPLINGS');
const headings = (text) => [...text.matchAll(/^#{3,4} (.*)$/gm)].map((m) => m[1]);
const named = (hs) => { const s = new Set(); for (const h of hs) for (const f of h.match(FLAG) || []) s.add(f); return s; };

describe('docs/cli.md has an entry for every registered option', () => {
  const inHeadings = named(headings(page));

  it('the table and the page are read', () => {
    assert.ok(rows.length > 250, `only ${rows.length} rows read; the table's shape changed and this test reads nothing`);
    assert.ok(inHeadings.size > 150, `only ${inHeadings.size} options found in headings; the page's shape changed`);
    assert.ok(inHeadings.has('--build-index') && inHeadings.has('--extract'), 'known entries are found');
    assert.ok(referenceEnd > 0, 'the page still has its COUPLINGS section, which marks the end of the reference');
  });

  it('each option with a current spelling is named in a heading', () => {
    const missing = rows
      .filter((r) => r.aliases.length)
      .filter((r) => !r.aliases.some((a) => inHeadings.has(a)))
      .map((r) => r.aliases[0]);
    assert.deepEqual(missing, [], `docs/cli.md has no entry for ${missing.length} option(s): ${missing.join(', ')}. `
      + 'Add a `#### `--flag <arg>`` entry (Does / Good for / Couples with / Verified against) in the section of the command it belongs to; '
      + 'an option that shares one meaning with a family may be added to that family\'s heading. '
      + 'There is no hidden list for this page: an option kept out of --help (HIDDEN_OPTIONS) still gets a short entry here saying what it is.');
  });

  // The GUI server has options the command line does not register (--exports-catalog, --host, ...). Until
  // 2026-12-31 they had no entry anywhere, because this test read the command line's table only.
  it('each option of the GUI server is named in a heading', () => {
    const missing = SERVER_OPTIONS.filter((o) => !inHeadings.has(o));
    assert.deepEqual(missing, [], `docs/cli.md has no entry for the GUI server option(s) ${missing.join(', ')} (src/core/server-args.js). Add one under "The GUI".`);
  });

  it('no heading in the reference names an option that is not registered', () => {
    const known = new Set(rows.flatMap((r) => [...r.aliases, ...r.deprecated]));
    known.add('--help'); known.add('-h');   // handled before the table is read
    for (const o of SERVER_OPTIONS) known.add(o);   // the GUI server's own options, which --gui passes on
    const stale = [...named(headings(page.slice(0, referenceEnd)))].filter((f) => !known.has(f));
    assert.deepEqual(stale, [], `docs/cli.md has a heading for ${stale.join(', ')}, which src/argparse.js does not register. `
      + 'The option was renamed or removed: rename or remove its entry.');
  });

});
