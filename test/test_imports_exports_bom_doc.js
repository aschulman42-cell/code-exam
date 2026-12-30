// test_imports_exports_bom_doc.js — docs/CODEEXAM_IMPORTS_EXPORTS_BOM.md exists, shows only options --help knows, and is linked from the pages that lead to it
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// docs-imports-exports-bom-guide (2026-12-29). The page is a how-to: an option it shows that
// --help does not know, or a page that should lead to it and does not, fails here.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const PAGE = 'docs/CODEEXAM_IMPORTS_EXPORTS_BOM.md';

describe('the imports, exports and bill of materials how-to', () => {
  it('shows only options that --help knows', () => {
    const help = read('src/argparse.js');
    const shown = new Set(read(PAGE).match(/--[a-z][a-z-]+/g));
    assert.ok(shown.size >= 15, 'the page names the reports it is about');
    const unknown = [...shown].filter((o) => !help.includes(`'${o}'`) && !new RegExp(`\\n  ${o}[ \\n]`).test(help));
    assert.deepEqual(unknown, [], 'options on the page that src/argparse.js does not define');
  });

  it('is linked from the README, the CLI overview, Getting Started, the long dependency page, --help and each of its eight entries in cli.md', () => {
    const name = 'CODEEXAM_IMPORTS_EXPORTS_BOM.md';
    for (const f of ['README.md', 'docs/CODEEXAM_CLI.md', 'docs/GETTING_STARTED.md', 'docs/CODEEXAM_MAPPING_DEPENDENCIES.md', 'src/argparse.js']) {
      assert.ok(read(f).includes(name), `${f} does not mention ${name}`);
    }
    const cli = read('docs/cli.md').replace(/\r\n/g, '\n');
    for (const h of ['--census-imports', '--bom', '--copyrights', '--exports [pkg]', '--imports <catalog.json>', '--imports-from <index>', '--emit-catalog <file>', '--used-by <catalog>']) {
      const at = cli.indexOf('#### `' + h);
      assert.ok(at >= 0, `no entry for ${h}`);
      assert.ok(cli.slice(at, at + 400).includes(name), `the ${h} entry does not open with a link to the page`);
    }
  });

  it('every page it links to exists', () => {
    for (const m of read(PAGE).matchAll(/\]\(([A-Za-z_.-]+\.md)(#[^)]*)?\)/g)) {
      assert.ok(fs.existsSync(path.join(ROOT, 'docs', m[1])), `${m[1]} is linked and does not exist`);
    }
  });
});
