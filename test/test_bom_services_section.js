// test_bom_services_section.js — the "services reached over the network" section of --bom: which URLs make a row, which are only counted, and that the package counts do not move
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// bom-services-section (2026-12-29). Measured first on ten indexes: only a URL in a request
// call, or assigned to a URL-like name or beside an environment variable, was reliably a
// service (34 of 39 and 6 of 6 by hand). A URL in a comment, a document or an ordinary
// string is counted and not listed.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractServices } from '../src/core/referenced-resources.js';
import { bomReport } from '../src/core/imports.js';
import { doBom } from '../src/commands/imports.js';
import { doCensusImports } from '../src/commands/census.js';

const index = (files) => {
  const fileLines = new Map(Object.entries(files).map(([k, v]) => [k, v.split('\n')]));
  return { fileLines, files: fileLines, indexPath: '.t', functionIndex: {} };
};
const out = (fn) => { const lines = []; const o = console.log; console.log = (...a) => lines.push(a.join(' ')); try { fn(); } finally { console.log = o; } return lines.join('\n'); };
const hosts = (s) => s.rows.map((r) => r.host);

describe('which URLs are a service', () => {
  it('a URL in a request call is a row, with the call that reached it', () => {
    const s = extractServices(index({ 'a.js': "const r = await fetch('https://api.acme.io/v2/things');\n", 'setup.sh': 'curl -fsSL https://get.tool.dev/install.sh | sh\n' }));
    assert.deepEqual(hosts(s).sort(), ['api.acme.io', 'get.tool.dev']);
    const a = s.rows.find((r) => r.host === 'api.acme.io');
    assert.equal(a.evidence, 'called'); assert.equal(a.how, 'fetch'); assert.deepEqual(a.paths, ['/v2/things']); assert.equal(a.sites, 1);
    assert.equal(s.rows.find((r) => r.host === 'get.tool.dev').how, 'curl');
  });

  it('a URL assigned to a URL-like name, or beside an environment variable, is a row', () => {
    const s = extractServices(index({
      'a.py': 'BASE_URL = "https://api.deepsea.com/v1"\nclient = Client(base_url="https://openrouter.example-real.ai/api/v1")\n',
      'b.js': "const u = opts.u || process.env.X_URL || 'https://svc.widgets.net/messages';\n",
    }));
    assert.deepEqual(hosts(s).sort(), ['api.deepsea.com', 'openrouter.example-real.ai', 'svc.widgets.net']);
    assert.ok(s.rows.every((r) => r.evidence === 'configured'));
  });

  it('a URL in a comment, a document or an ordinary string is counted, not listed', () => {
    const s = extractServices(index({
      'a.js': "// see https://en.wikipedia.org/wiki/Thing\nconst help = 'Docs: https://docs.acme.io/guide';\n/* https://blog.acme.io/post */\n",
      'README.md': 'Visit https://acme.io and https://api.acme.io/v1/x for more.\n',
      'c.py': '# https://arxiv.org/abs/1234\n',
    }));
    assert.deepEqual(s.rows, []);
    assert.equal(s.leftOut.hosts, 6);
  });

  it('an ordinary string is a row only when the URL is API-shaped, and says that is all it has', () => {
    const s = extractServices(index({ 'a.py': 'ENDPOINTS = [\n    "https://api.acme.io/v1/messages",\n    "https://pod.proxy.net/v1/chat/completions",\n    "https://acme.io/pricing",\n]\n' }));
    assert.deepEqual(hosts(s).sort(), ['api.acme.io', 'pod.proxy.net']);
    assert.ok(s.rows.every((r) => r.evidence === 'api-shaped'));
    assert.equal(s.leftOut.hosts, 1);
  });

  it('a URL under a name that says it is for a person to open is counted, not listed', () => {
    const s = extractServices(index({ 'a.js': "export const CE_REPO_URL = 'https://github.com/acme/tool';\nconst _MEMORY_DOCS_URL = 'https://docs.acme.io/concepts/memory';\nconst API_URL = 'https://api.acme.io';\n" }));
    assert.deepEqual(hosts(s), ['api.acme.io']);
    assert.equal(s.leftOut.hosts, 2);
  });

  // The three wrong rows of the first run (2026-12-29), each by its cause, not by its host.
  it('a URL that does not begin its string is prose around a link, not a setting (a User-Agent, a message)', () => {
    const s = extractServices(index({ 'a.js': "const UA = args.ua || 'Mozilla/5.0 (compatible; Tool/0.1; +https://github.com/acme/tool)';\nconst apiUrl = args.u || 'https://api.acme.io/v1';\n" }));
    assert.deepEqual(hosts(s), ['api.acme.io']);
    assert.equal(s.leftOut.hosts, 1);
  });

  it('a URL in a string inside a string, or in a Python docstring, is an example in prose', () => {
    const s = extractServices(index({
      'a.py': 'HELP = (\n    "pass it in the `url` parameter (e.g., instruction=\'Go to Google\', url=\'https://google.com\').\\n"\n)\n',
      'b.py': 'def f():\n    """Navigate.\n\n    1. First navigation: url="https://search.acme.io", command_type="navigate"\n    """\n    base_url = "https://api.acme.io/v1"\n',
      'c.py': "def g():\n    '''One line: url=\"https://one.acme.io\" '''\n    api_url = 'https://two.acme.io'\n",
    }));
    assert.deepEqual(hosts(s).sort(), ['api.acme.io', 'two.acme.io']);
    assert.equal(s.leftOut.hosts, 3);
  });

  it('a URL under a name that says it identifies something (an extension, a namespace, a schema) is not an address', () => {
    const s = extractServices(index({ 'a.py': 'A2UI_EXTENSION_URI = "https://a2ui.acme.org/a2a-extension/a2ui/v0.8"\nXML_NAMESPACE_URI = "https://ns.acme.org/2024/x"\nSCHEMA_URL = "https://json.acme.org/draft-07/schema"\nTOKEN_URI = "https://auth.acme.io/token"\n' }));
    assert.deepEqual(hosts(s), ['auth.acme.io']);
    assert.equal(s.leftOut.hosts, 3);
  });

  it('placeholders are neither rows nor counted: localhost, example.com and its subdomains, templates, addresses', () => {
    const s = extractServices(index({ 'a.js': "fetch('http://localhost:8080/x'); fetch('https://api.example.com/v1'); fetch(`https://${host}/v1`); fetch('http://127.0.0.1/a'); const url = 'https://mcp.example.org/api';\n" }));
    assert.deepEqual(s.rows, []); assert.equal(s.leftOut.hosts, 0);
  });

  it('a host is one row under its strongest evidence, with every site and up to three paths', () => {
    const s = extractServices(index({ 'a.js': "// https://api.acme.io/docs\nconst apiUrl = 'https://api.acme.io/v1/a';\nfetch('https://api.acme.io/v1/b');\nfetch('https://api.acme.io/v1/c');\nfetch('https://api.acme.io/v1/d');\n" }));
    assert.equal(s.rows.length, 1);
    const r = s.rows[0];
    assert.equal(r.evidence, 'called'); assert.equal(r.sites, 4, 'the comment is not a site'); assert.equal(r.paths.length, 3); assert.equal(r.morePaths, 1);
    assert.equal(r.eg.file, 'a.js'); assert.equal(r.eg.line, 3);
    assert.deepEqual(r.at.map((s) => s.line), [2, 3, 4, 5], 'every site, for the list that opens a row');
  });

  it('test, vendored and generated files are not read', () => {
    const s = extractServices(index({ 'test/a.test.js': "fetch('https://api.acme.io/v1/x');\n", 'pkg/cmd/agent_test.go': 'var u = http.Get("https://api.acme.io/v1/x")\n', 'src/foo.test.js': "fetch('https://api.acme.io/v1/x');\n", 'node_modules/x/i.js': "fetch('https://api.acme.io/v1/x');\n" }));
    assert.deepEqual(s.rows, []);
  });
});

describe('the section in --bom', () => {
  const files = { 'package.json': '{"name":"app","dependencies":{"left-pad":"1.0.0"}}', 'a.js': "import pad from 'left-pad';\nimport fs from 'node:fs';\nconst apiUrl = process.env.API || 'https://api.acme.io/v1/messages';\n// https://en.wikipedia.org/wiki/Padding\n" };

  it('lists the service apart, counts what it left out, and leaves the package counts as they were', () => {
    const withUrl = bomReport(index(files));
    const without = bomReport(index({ ...files, 'a.js': "import pad from 'left-pad';\nimport fs from 'node:fs';\n" }));
    assert.deepEqual(withUrl.summary, without.summary, 'a URL changes no package count');
    assert.equal(withUrl.sites, without.sites);
    assert.deepEqual(withUrl.surface, without.surface);
    assert.deepEqual(withUrl.services.rows.map((r) => r.host), ['api.acme.io']);
    assert.equal(withUrl.services.leftOut.hosts, 1);
    assert.deepEqual(without.services.rows, []);
  });

  it('prints the section after the packages, with the class word service and the left-out line', () => {
    const text = out(() => doBom(index(files), {}));
    assert.match(text, /\n {2}service +\d+ host\(s\) — reached by URL, no package; inferred from the code's strings, not from a manifest/);
    assert.match(text, /\nServices reached over the network \(not loaded; inferred from URLs\) — 1 host\(s\):/);
    assert.match(text, /\n +1 +configured +api\.acme\.io +\/v1\/messages +a\.js:3/);
    assert.match(text, /1 more host\(s\) appear only in comments, documents or other strings: --referenced-resources/);
    assert.ok(text.indexOf('Services reached over the network') > text.indexOf('External surface'), 'after the package rows');
  });

  it('says what it reads in at most three lines, and names the page that has the rest', () => {
    const text = out(() => doBom(index(files), {}));
    const block = text.slice(text.indexOf('\nCoverage:') + 1).split('\n');
    const end = block.findIndex((l, i) => i > 0 && (l === '' || /^(No HTML|\d+ HTML|  Tip)/.test(l)));
    assert.ok(end > 0 && end <= 3, `Coverage is ${end} line(s)`);
    assert.match(block.slice(0, end).join(' '), /docs\/CODEEXAM_IMPORTS_EXPORTS_BOM\.md, "What --bom reads"/);
    assert.ok(block.slice(0, end).every((l) => l.length <= 130));
  });

  it('sets what is particular to this index apart from the Coverage note: a blank line, a heading, indented lines', () => {
    const text = out(() => doBom(index(files), {}));
    assert.match(text, /"What --bom reads"\.\n\nIn this index:\n {2}No HTML in this index/);
    const none = out(() => doBom(index({ 'a.py': 'import os\n' }), {}));
    assert.doesNotMatch(none, /In this index:/, 'no heading when there is nothing to say of the index');
    assert.match(none, /"What --bom reads"\.(\n|$)/);
  });

  it('--census-imports says what it reads in three lines too, and sets the index\'s own lines apart', () => {
    const text = out(() => doCensusImports(index(files), {}));
    const block = text.slice(text.indexOf('\nCoverage:') + 1).split('\n');
    assert.equal(block.findIndex((l) => l === ''), 3, 'three lines, then a blank');
    assert.match(block[2], /docs\/CODEEXAM_IMPORTS_EXPORTS_BOM\.md, "What --census-imports reads"/);
    assert.match(text, /"What --census-imports reads"\.\n\nIn this index:\n {2}No HTML in this index/);
  });

  it('says nothing of services when the code names none', () => {
    const text = out(() => doBom(index({ 'package.json': files['package.json'], 'a.js': "import pad from 'left-pad';\n" }), {}));
    assert.doesNotMatch(text, /Services reached over the network/);
    assert.doesNotMatch(text, /\n {2}service /);
  });
});
