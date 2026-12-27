// test_command_catalog.js — the command catalog's CLI rows and their option-to-handler joins on small in-memory indexes: four-element argparse rows, a one-line dispatch beside another option's, a call ten lines into a block, a modifier option, `await import`, and one answer whatever order the files are indexed in
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CodeSearchIndex } from '../src/core/CodeSearchIndex.js';
import { extractCommandCatalog } from '../src/core/breadcrumbs-commands.js';

/** An in-memory index: files in the order given, with a function index naming `functions` per file. */
function indexOf(files, functions = {}) {
  const idx = new CodeSearchIndex({ indexPath: '.__test_command_catalog__' });
  idx.fileLines = new Map(Object.entries(files).map(([p, src]) => [p, src.split('\n')]));
  idx.functionIndex = {};
  for (const [file, names] of Object.entries(functions)) {
    idx.functionIndex[file] = {};
    const lines = idx.fileLines.get(file) || [];
    for (const name of names) {
      const at = lines.findIndex((l) => new RegExp(`function\\s+${name}\\b`).test(l));
      idx.functionIndex[file][name] = { start: at + 1, end: at + 1 };
    }
  }
  idx._ensureFunctionIndex = () => {};
  return idx;
}

const row = (cat, name) => cat.cliOptions.find((o) => o.name === name);
const handlerOf = (cat, name) => { const r = row(cat, name); return r && r.handler ? r.handler.handlerFunc : undefined; };

const ARGS = [
  'const defs = [',
  "  ['overview',      'flag',           ['--overview']],",
  "  ['stats',         'flag',           ['--stats']],",
  "  ['list_files',    'optional_value', ['--files'], ['--list-files']],",
  "  ['list_alpha',    'flag',           [], ['--list-functions-alpha']],",
  "  ['build_index',   'value',          ['--build-index']],",
  "  ['cpu',           'flag',           ['--cpu']],",
  "  ['api_key',       'value',          ['--api-key']],",
  "  ['search',        'value',          ['--search']],",
  '];',
].join('\n');

const HELPERS = [
  'function formatOverview(o) { return o; }',
  'function buildOverview(i) { return i; }',
  'function doStats(i) { return i; }',
  'function doListFiles(i) { return i; }',
  'function doSearch(i) { return i; }',
  'function buildIndex(p) { return p; }',
  'function loadModel(p) { return p; }',
].join('\n');
const HELPER_NAMES = ['formatOverview', 'buildOverview', 'doStats', 'doListFiles', 'doSearch', 'buildIndex', 'loadModel'];

const MAIN = [
  "import { parseArgs } from './argparse.js';",
  'const args = parseArgs();',
  "if (args.api_key) { const m = await import('./keys.js'); m.set(args.api_key); }",
  'if (model && !args.cpu) {',
  '  await loadModel(model);',
  '}',
  'if (args.build_index) {',
  '  const a = 1;',
  '  const b = 2;',
  '  const c = 3;',
  '  const d = 4;',
  '  const e = 5;',
  '  const f = 6;',
  '  const g = 7;',
  '  const h = 8;',
  '  const i = 9;',
  '  const stats = await index.buildIndex(args.build_index, { a, b });',
  '}',
  'if (args.overview)                          console.log(formatOverview(buildOverview(index)));',
  'if (args.stats)                             doStats(index, args);',
  'if (args.list_files)                        doListFiles(index, args);',
  'if (args.search)                            doSearch(index, args);',
].join('\n');

const base = () => indexOf({ 'src/argparse.js': ARGS, 'src/helpers.js': HELPERS, 'src/index.js': MAIN }, { 'src/helpers.js': HELPER_NAMES });

describe('command catalog: argparse rows', () => {
  it('catalogs a row that carries a fourth element, the deprecated aliases', () => {
    const cat = extractCommandCatalog(base(), false);
    const r = row(cat, 'list_files');
    assert.ok(r, 'the four-element row is in the catalog');
    assert.deepEqual(r.flags, ['--files', '--list-files']);
    assert.deepEqual(r.deprecatedFlags, ['--list-files']);
  });
  it('catalogs a row whose only flags are deprecated ones', () => {
    const r = row(extractCommandCatalog(base(), false), 'list_alpha');
    assert.ok(r);
    assert.deepEqual(r.flags, ['--list-functions-alpha']);
  });
  it('leaves a three-element row as it was', () => {
    const r = row(extractCommandCatalog(base(), false), 'stats');
    assert.deepEqual(r.flags, ['--stats']);
    assert.equal(r.deprecatedFlags, undefined);
  });
});

describe('command catalog: option-to-handler joins', () => {
  it('takes the call on a one-line dispatch, not the next option\'s do-call', () => {
    const cat = extractCommandCatalog(base(), false);
    assert.equal(handlerOf(cat, 'overview'), 'formatOverview');
    assert.equal(handlerOf(cat, 'stats'), 'doStats');
  });
  it('still finds a call ten lines into the option\'s own block', () => {
    assert.equal(handlerOf(extractCommandCatalog(base(), false), 'build_index'), 'buildIndex');
  });
  it('gives a modifier tested inside another condition no handler of its own', () => {
    const cat = extractCommandCatalog(base(), false);
    assert.equal(handlerOf(cat, 'cpu'), null);
    assert.ok(row(cat, 'cpu').handler, 'where it is tested is still recorded');
  });
  it('never takes await import( as a handler', () => {
    assert.equal(handlerOf(extractCommandCatalog(base(), false), 'api_key'), null);
  });
  it('does not run past the end of a block into the next option\'s dispatch', () => {
    const main = ['if (args.cpu) {', '  quiet = true;', '}', 'if (args.stats) doStats(index, args);'].join('\n');
    const cat = extractCommandCatalog(indexOf({ 'src/argparse.js': ARGS, 'src/helpers.js': HELPERS, 'src/index.js': main }, { 'src/helpers.js': HELPER_NAMES }), false);
    assert.equal(handlerOf(cat, 'cpu'), null);
    assert.equal(handlerOf(cat, 'stats'), 'doStats');
  });
  it('passes over another option\'s guard nested in the block, and prefers the option tested alone', () => {
    const main = [
      'if (args.stats && args.search) {',
      '  doSearch(index, args);',
      '}',
      'if (args.stats) {',
      '  if (args.search) doSearch(index, args);',
      '  else doStats(index, args);',
      '}',
      'if (args.overview || args.list_files) {',
      '  doListFiles(index, args);',
      '}',
    ].join('\n');
    const cat = extractCommandCatalog(indexOf({ 'src/argparse.js': ARGS, 'src/helpers.js': HELPERS, 'src/index.js': main }, { 'src/helpers.js': HELPER_NAMES }), false);
    assert.equal(handlerOf(cat, 'stats'), 'doStats');
    assert.equal(row(cat, 'stats').handler.line, 4);
    assert.equal(handlerOf(cat, 'search'), 'doSearch');
    assert.equal(handlerOf(cat, 'overview'), 'doListFiles');
    assert.equal(handlerOf(cat, 'list_files'), 'doListFiles');
  });
  it('reads a dispatch table row', () => {
    const main = ['for (const [key, title, fn] of [', "  ['list_files', 'files', doListFiles],", "  ['stats', 'stats', doStats],", ']) if (args[key]) fn(index, args);'].join('\n');
    const cat = extractCommandCatalog(indexOf({ 'src/argparse.js': ARGS, 'src/helpers.js': HELPERS, 'src/index.js': main }, { 'src/helpers.js': HELPER_NAMES }), false);
    assert.equal(handlerOf(cat, 'list_files'), 'doListFiles');
    assert.equal(handlerOf(cat, 'stats'), 'doStats');
  });
  it('resolves a Python elif dispatch', () => {
    const py = ['parser.add_argument("--scan", action="store_true")', '', '', '', '', '', '', 'parser.add_argument("--report", action="store_true")', '', '', '', '', '', '', 'if args.scan:', '    do_scan(args)', 'elif args.report:', '    do_report(args)'].join('\n');
    const cat = extractCommandCatalog(indexOf({ 'tool.py': py }), false);
    assert.equal(handlerOf(cat, 'scan'), 'do_scan');
    assert.equal(handlerOf(cat, 'report'), 'do_report');
  });
});

describe('command catalog: one answer whatever the file order', () => {
  // A GUI file that mentions the option's word in an if, and a second file that tests it in passing.
  const GUI = ["function loadOverviewInto(el) { return el; }", "if (tab === 'overview') {", '  await loadOverviewInto(el);', '}', "if (tab === 'stats') {", '  await loadOverviewInto(el);', '}'].join('\n');
  const CHAT = ['function chatSessionOptions(a) { return a; }', 'if (opts.x && args.overview) {', '  await chatSessionOptions(args);', '}'].join('\n');
  const files = { 'src/argparse.js': ARGS, 'src/helpers.js': HELPERS, 'src/index.js': MAIN, 'public/gui.js': GUI, 'src/chat.js': CHAT };
  const fns = { 'src/helpers.js': HELPER_NAMES, 'public/gui.js': ['loadOverviewInto'], 'src/chat.js': ['chatSessionOptions'] };
  const inOrder = (order) => extractCommandCatalog(indexOf(Object.fromEntries(order.map((f) => [f, files[f]])), fns), false);
  const joins = (cat) => Object.fromEntries(cat.cliOptions.map((o) => [o.name, o.handler ? `${o.handler.handlerFunc}@${o.handler.filepath}:${o.handler.line}` : null]));

  it('gives the same joins with the dispatch file first, last or in the middle', () => {
    const a = joins(inOrder(['src/argparse.js', 'src/helpers.js', 'src/index.js', 'public/gui.js', 'src/chat.js']));
    const b = joins(inOrder(['public/gui.js', 'src/chat.js', 'src/argparse.js', 'src/helpers.js', 'src/index.js']));
    const c = joins(inOrder(['src/chat.js', 'src/index.js', 'public/gui.js', 'src/helpers.js', 'src/argparse.js']));
    assert.deepEqual(b, a);
    assert.deepEqual(c, a);
  });
  it('prefers the file that dispatches the most options over one that only mentions the word', () => {
    const cat = inOrder(['public/gui.js', 'src/chat.js', 'src/argparse.js', 'src/helpers.js', 'src/index.js']);
    assert.equal(handlerOf(cat, 'overview'), 'formatOverview');
    assert.equal(row(cat, 'overview').handler.filepath, 'src/index.js');
    assert.equal(handlerOf(cat, 'stats'), 'doStats');
  });
});

describe('command catalog: GUI actions', () => {
  const HTML = [
    '<div class="menu">',
    '  <button data-action="search-fast">Fast search</button> <button data-action="help">Help</button>',
    '  <button data-action="reset-layout">Reset</button>',
    '</div>',
    '<div class="accordion-section" data-section="overview"></div>',
    '<div class="accordion-section" data-section="stats"></div>',
  ].join('\n');
  const MENU = [
    'function openReadme() { return 1; }',
    'function showSearchDialog(a) { return a; }',
    'function handleMenuAction(action) {',
    '  switch (action) {',
    "    case 'help':",
    '      openReadme();',
    '      break;',
    "    case 'search-fast': {",
    "      const label = 'Fast';",
    '      const r = await showSearchDialog(label);',
    '      break;',
    '    }',
    '  }',
    '}',
    "for (const btn of document.querySelectorAll('button[data-action]')) btn.addEventListener('click', () => handleMenuAction(btn.dataset.action));",
  ].join('\n');
  const LAYOUT = ['function resetLayout() { return 1; }', "const resetBtn = document.querySelector('[data-action=\"reset-layout\"]');", 'resetBtn.addEventListener(\'click\', resetLayout);'].join('\n');
  const TOURS = ["const steps = [{ sel: '.accordion-section[data-section=\"overview\"]', open: true }];"].join('\n');
  // Server-side code that happens to compare against the same words.
  const SERVER = ['function doHelp() { return 1; }', "if (cmd === 'help') doHelp();", "if (cmd === 'stats') doHelp();", "const opts = ['overview', 'flag'];"].join('\n');
  // The catalog's own kind of source: the attribute inside a regex, a template and a comment.
  const NOISE = [
    '/**',
    ' *   - HTML data-* attributes: data-action="name", data-section="name"',
    ' */',
    'const m = line.match(/data-action="([^"]+)"/);',
    'const s = document.querySelector(`.accordion-section[data-section="${sectionId}"]`);',
  ].join('\n');
  const files = { 'public/index.html': HTML, 'public/menu-bar.js': MENU, 'public/layout.js': LAYOUT, 'public/tours.js': TOURS, 'src/server.js': SERVER, 'src/catalog.js': NOISE };
  const fns = { 'public/menu-bar.js': ['openReadme', 'showSearchDialog', 'handleMenuAction'], 'public/layout.js': ['resetLayout'], 'src/server.js': ['doHelp'] };
  const build = (order = Object.keys(files), drop = []) => extractCommandCatalog(indexOf(Object.fromEntries(order.filter((f) => !drop.includes(f)).map((f) => [f, files[f]])), fns), false);
  const act = (cat, name) => cat.guiActions.find((a) => a.name === name);
  const names = (cat) => cat.guiActions.map((a) => a.name).sort();

  it('lists every action and section of the markup, two on one line included', () => {
    assert.deepEqual(names(build()), ['help', 'overview', 'reset-layout', 'search-fast', 'stats']);
  });
  it('drops a regex source, a template placeholder and a word in a comment', () => {
    const got = names(build());
    for (const bad of ['([^', '${sectionId}', 'name']) assert.ok(!got.includes(bad), `${bad} is not an action`);
  });
  it('cites the markup that defines an action, not a script that mentions it', () => {
    const cat = build(['public/tours.js', 'public/layout.js', 'public/menu-bar.js', 'src/server.js', 'src/catalog.js', 'public/index.html']);
    assert.equal(act(cat, 'overview').filepath, 'public/index.html');
    assert.equal(act(cat, 'reset-layout').filepath, 'public/index.html');
  });
  it('joins an action to the client-side case that dispatches it, and names the call in that case', () => {
    const cat = build();
    assert.equal(act(cat, 'help').handler.filepath, 'public/menu-bar.js');
    assert.equal(act(cat, 'help').handler.line, 5);
    assert.equal(act(cat, 'help').handler.handlerFunc, 'openReadme');
    assert.equal(act(cat, 'search-fast').handler.handlerFunc, 'showSearchDialog');
  });
  it('falls back to the script that selects the control when nothing dispatches on its name', () => {
    const h = act(build(), 'reset-layout').handler;
    assert.equal(h.filepath, 'public/layout.js');
    assert.equal(h.line, 2);
  });
  it('gives no handler when the only matches are server-side code or a plain list', () => {
    assert.equal(act(build(), 'stats').handler, undefined);
    assert.equal(act(build(undefined, ['public/tours.js']), 'overview').handler, undefined);
  });
  it('gives the same rows and joins whatever the file order', () => {
    const view = (cat) => cat.guiActions.map((a) => `${a.name}|${a.type}|${a.filepath}:${a.line}|${a.handler ? `${a.handler.filepath}:${a.handler.line}:${a.handler.handlerFunc}` : '-'}`);
    const a = view(build());
    assert.deepEqual(view(build(['src/server.js', 'src/catalog.js', 'public/tours.js', 'public/menu-bar.js', 'public/index.html', 'public/layout.js'])), a);
    assert.deepEqual(view(build(['public/layout.js', 'public/index.html', 'src/catalog.js', 'public/menu-bar.js', 'src/server.js', 'public/tours.js'])), a);
  });
  it('says so when scripts drive a page but no markup is in the index', () => {
    const cat = build(undefined, ['public/index.html']);
    assert.match(cat.guiNote, /No HTML in this index/);
    assert.match(cat.guiNote, /--build-index .*--add-extensions \.html,\.htm/);
    assert.ok(act(cat, 'reset-layout'), 'a name seen only in a script selector is still listed');
  });
  it('counts the HTML an archive build recorded as skipped', () => {
    const idx = indexOf(Object.fromEntries(Object.entries(files).filter(([f]) => f !== 'public/index.html')), fns);
    idx.skippedExtensions = { '.html': 3 };
    assert.match(extractCommandCatalog(idx, false).guiNote, /^3 HTML file\(s\) were not indexed/);
  });
  it('has no note when the markup is indexed, or when nothing in the index drives a page', () => {
    assert.equal(build().guiNote, null);
    assert.equal(extractCommandCatalog(base(), false).guiNote, null);
  });
});

describe('command catalog: GUI controls beyond data-action and data-section', () => {
  const HTML = [
    '<button data-action="search-regex">Regex Search</button>',
    '<button class="pane-tab active" data-tab="analysis">Analysis</button> <button class="pane-tab" data-tab="chat">Chat</button>',
    '<div class="workspace-handle" id="workspace-toggle">',
    '  <span>Claim / Multisect Workspace</span>',
    '</div>',
    '<div id="plain-box"><span>Just a box</span></div>',
    '<button id="ws-browse-model" class="btn-secondary" title="Browse for GGUF model">Browse GGUFs</button>',
    '<label><input type="checkbox" id="ws-vocab-tight"> Vocab-Tight</label>',
    '<button id="chat-send" class="pane-action" title="Send message">&#10148;</button>',
    '<input type="text" id="console-input" placeholder="Type command">',
    '<label for="chat-engine">Engine</label> <select id="chat-engine"><option value="a">A</option></select>',
    '<input type="hidden" id="csrf" value="x">',
    '<a href="/docs">Docs</a>',
  ].join('\n');
  const APP = [
    'function openModelBrowser() { return 1; }',
    'function sendChatMessage() { return 1; }',
    'function toggleWorkspace() { return 1; }',
    'function switchTab(t) { return t; }',
    'function setup() {',
    "  $('#workspace-toggle').addEventListener('click', (e) => {",
    '    toggleWorkspace();',
    '  });',
    "  $('#ws-browse-model').addEventListener('click', openModelBrowser);",
    "  const vocabTight = $('#ws-vocab-tight')?.checked || false;",
    "  const send = document.getElementById('chat-send');",
    "  send.addEventListener('click', sendChatMessage);",
    "  for (const tab of $$('.pane-tab')) tab.addEventListener('click', () => {",
    "    if (tab.dataset.tab === 'chat') switchTab('chat');",
    '  });',
    "  $('#plain-box').textContent = 'x';",
    '}',
  ].join('\n');
  const files = { 'public/index.html': HTML, 'public/app.js': APP };
  const fns = { 'public/app.js': ['openModelBrowser', 'sendChatMessage', 'toggleWorkspace', 'switchTab', 'setup'] };
  const cat = () => extractCommandCatalog(indexOf(files, fns), false);
  const act = (c, name) => c.guiActions.find((a) => a.name === name);

  it('labels a control with the text a user sees', () => {
    const c = cat();
    assert.equal(act(c, 'search-regex').label, 'Regex Search');
    assert.equal(act(c, 'ws-browse-model').label, 'Browse GGUFs');
    assert.equal(act(c, 'ws-vocab-tight').label, 'Vocab-Tight');
    assert.equal(act(c, 'chat-send').label, 'Send message');
    assert.equal(act(c, 'console-input').label, 'Type command');
    assert.equal(act(c, 'chat-engine').label, 'Engine');
  });
  it('lists a control named by another data attribute, each one on the line', () => {
    const c = cat();
    assert.equal(act(c, 'analysis').type, 'tab');
    assert.equal(act(c, 'analysis').label, 'Analysis');
    assert.equal(act(c, 'chat').type, 'tab');
  });
  it('lists buttons, checkboxes, inputs and selects that have an id, by kind', () => {
    const c = cat();
    assert.equal(act(c, 'ws-browse-model').type, 'button');
    assert.equal(act(c, 'ws-vocab-tight').type, 'checkbox');
    assert.equal(act(c, 'console-input').type, 'input');
    assert.equal(act(c, 'chat-engine').type, 'select');
  });
  it('lists a plain element only when a script attaches a listener to it, labeled from the line under it', () => {
    const c = cat();
    assert.equal(act(c, 'workspace-toggle').label, 'Claim / Multisect Workspace');
    assert.equal(act(c, 'plain-box'), undefined);
  });
  it('leaves out a hidden input and a link with no id', () => {
    const c = cat();
    assert.equal(act(c, 'csrf'), undefined);
    assert.ok(!c.guiActions.some((a) => a.label === 'Docs'));
  });
  it('joins a control to the listener a script attaches by id, directly or through a variable', () => {
    const c = cat();
    assert.equal(act(c, 'ws-browse-model').handler.handlerFunc, 'openModelBrowser');
    assert.equal(act(c, 'workspace-toggle').handler.handlerFunc, 'toggleWorkspace');
    assert.equal(act(c, 'chat-send').handler.handlerFunc, 'sendChatMessage');
    assert.equal(act(c, 'chat-send').handler.line, 12);
    assert.equal(act(c, 'chat-send').handler.kind, 'dispatch');
  });
  it('marks a control a script only reads as used there, not handled', () => {
    const h = act(cat(), 'ws-vocab-tight').handler;
    assert.equal(h.kind, 'selector');
    assert.equal(h.line, 10);
  });
  it('joins a tab to the comparison that dispatches on its value', () => {
    const h = act(cat(), 'chat').handler;
    assert.equal(h.line, 14);
    assert.equal(h.handlerFunc, 'switchTab');
  });
});

// #372 fold 6 (issue-372-gui-to-code-table-and-command-catalog, 2026-12-26). On a
// one-page browser app with a small Node server the catalog listed 25 controls
// and joined none of them to code: the script is inline in the HTML, controls
// are fetched through a one-line helper, routes are methods of one object, and
// nothing joined a listener to the route it calls or a route to its function.
describe('command catalog: a one-page app with an inline script, a helper and routes as object methods', async () => {
  const { formatGuiActionRow, catalogSummaryLine } = await import('../src/core/breadcrumbs-commands.js');
  const PAGE = [
    '<main>',
    '<label for="claim">Claim</label>',
    '<textarea id="claim" rows="3" placeholder="Enter patent # (&amp; claim nos.), or attach a file"></textarea>',
    '<button id="filebtn" type="button" style="display: inline-flex">',
    '<svg aria-hidden="true" width="16" height="16"><path d="M13 7.5 8 12.5"></path></svg>',
    'File</button>',
    '<input id="dir" placeholder="Code base &amp; directory">',
    '<input id="targets" placeholder="Path text">',
    '<select id="model"></select>',
    '<label><input id="opt-vocab" type="checkbox" disabled title="Not wired yet"> Vocab</label>',
    '<button id="browse" type="button">Browse</button>',
    '<button id="go" type="button"><svg width="16"></svg> Generate chart</button>',
    '<button id="copy" type="button">Copy</button>',
    '<button id="ghost" type="button">Ghost</button>',
    '<p>Docs say: <code>$("ghost").addEventListener("click", generate)</code></p>',
    '</main>',
    '<script>',
    'const $ = (id) => document.getElementById(id);',
    'async function post(url, data) {',
    '  const res = await fetch(url, { method: "POST", body: JSON.stringify(data || {}) });',
    '  return res.json();',
    '}',
    'async function refreshScope() {',
    '  const r = await post("/api/scope", inputs());',
    '  $("md").textContent = r.files;',
    '}',
    'for (const id of ["dir", "targets"]) {',
    '  $(id).addEventListener("input", () => { clearTimeout(t); t = setTimeout(refreshScope, 700); });',
    '}',
    '$("model").addEventListener("change", refreshScope);',
    '$("browse").addEventListener("click", async () => {',
    '  try {',
    '    const r = await post("/api/browse");',
    '    $("dir").value = r.dir;',
    '  } catch (err) { show(err); }',
    '});',
    '$("go").addEventListener("click", async () => {',
    '  $("go").disabled = true;',
    '  const r = await post("/api/generate", inputs());',
    '  paint(r);',
    '});',
    '$("copy").addEventListener("click", () => navigator.clipboard.writeText($("md").textContent));',
    '</script>',
  ].join('\n');
  const SERVER = [
    'function scope(dir) { return dir; }',
    'function browseFolder() { return 1; }',
    'function generate(input) { return input; }',
    'function legacy(req) { return req; }',
    'const routes = {',
    '  async "/api/browse"() {',
    '    return { dir: await browseFolder() };',
    '  },',
    '  async "/api/scope"({ dir, target }) {',
    '    const sel = await scope(dir, target);',
    '    return { files: sel.length };',
    '  },',
    '  async "/api/generate"(input) {',
    '    return generate(input);',
    '  },',
    "  '/api/legacy': legacy,",
    "  '/api/flag': true,",
    '};',
  ].join('\n');
  const TOOLS = [
    'function toolDefs(chartSchema) {',
    '  return [',
    '    {',
    '      name: "list_files",',
    '      description:',
    '        "List the source files available to you, as relative paths with sizes in bytes.",',
    '    },',
    '    {',
    '      name: "read_file",',
    '      description:',
    '        `Read lines of one file. At most ${READ_MAX} lines come back per call.`,',
    '    },',
    '    {',
    '      name: "submit_chart",',
    '      description: "Hand in the finished claim chart. Call this exactly once.",',
    '    },',
    '  ];',
    '}',
    'function explore() {',
    '  const counts = { list_files: 0, read_file: 0 };',
    '  const run = {',
    '    async list_files({ path_contains }) {',
    '      return 1;',
    '    },',
    '    async read_file({ path }) {',
    '      return 2;',
    '    },',
    '  };',
    '  for (const c of calls) {',
    '    if (c.name === "submit_chart") { chart = c.input; }',
    '    else out = run[c.name](c.input);',
    '  }',
    '}',
  ].join('\n');
  const files = { 'index.html': PAGE, 'server.mjs': SERVER, 'explore.mjs': TOOLS };
  const fns = { 'index.html': ['post', 'refreshScope'], 'server.mjs': ['scope', 'browseFolder', 'generate', 'legacy'], 'explore.mjs': ['toolDefs', 'explore'] };
  const cat = extractCommandCatalog(indexOf(files, fns), false);
  const act = (name) => cat.guiActions.find((a) => a.name === name);
  const lineOf = (file, text) => files[file].split('\n').findIndex((l) => l.includes(text)) + 1;

  it('A: joins a control to a listener in the page\'s own script, fetched through a one-line id helper', () => {
    const go = act('go');
    assert.ok(go && go.handler, 'go has a handler');
    assert.equal(go.handler.filepath, 'index.html');
    assert.equal(go.handler.line, lineOf('index.html', '$("go").addEventListener'));
    assert.equal(go.handler.kind, 'dispatch');
    assert.equal(act('model').handler.handlerFunc, 'refreshScope');
  });
  it('A: a listener attached in a loop over an array of ids handles each of them', () => {
    for (const id of ['dir', 'targets']) {
      assert.ok(act(id).handler, id + ' has a handler');
      assert.equal(act(id).handler.line, lineOf('index.html', '$(id).addEventListener'));
    }
  });
  it('A: text in the markup that looks like script is not read as script', () => {
    assert.equal(act('ghost').handler, undefined);
  });
  it('B: routes written as quoted-path methods or keys of an object are routes; a key with a plain value is not', () => {
    assert.deepEqual(cat.routes.map((r) => r.path).sort(), ['/api/browse', '/api/generate', '/api/legacy', '/api/scope']);
  });
  it('C: a route names the function its body calls', () => {
    const r = (p) => cat.routes.find((x) => x.path === p);
    assert.deepEqual(r('/api/generate').serverFuncs, ['generate']);
    assert.deepEqual(r('/api/browse').serverFuncs, ['browseFolder']);
    assert.deepEqual(r('/api/scope').serverFuncs, ['scope']);
    assert.deepEqual(r('/api/legacy').serverFuncs, ['legacy']);
  });
  it('C: a control is joined to the route its listener sends, directly or through the function it runs', () => {
    assert.equal(act('go').route.path, '/api/generate');
    assert.equal(act('go').route.line, lineOf('index.html', 'post("/api/generate"'));
    assert.equal(act('go').route.server.filepath, 'server.mjs');
    assert.equal(act('go').route.server.line, lineOf('server.mjs', '"/api/generate"'));
    assert.equal(act('browse').route.path, '/api/browse');
    assert.equal(act('model').route.path, '/api/scope');
    assert.equal(act('model').route.via, 'refreshScope');
    assert.equal(act('dir').route.path, '/api/scope', 'through setTimeout(refreshScope, 700)');
  });
  it('C: a control whose listener reaches no route says so; one with no listener is neither', () => {
    assert.equal(act('copy').noRoute, true);
    assert.equal(act('copy').route, undefined);
    assert.equal(act('ghost').noRoute, undefined);
  });
  it('D: visible text after an icon, a label-for before a placeholder, and entities decoded', () => {
    assert.equal(act('filebtn').label, 'File');
    assert.equal(act('go').label, 'Generate chart');
    assert.equal(act('claim').label, 'Claim');
    assert.equal(act('dir').label, 'Code base & directory');
  });
  it('F: a disabled control says so', () => {
    assert.equal(act('opt-vocab').disabled, true);
    assert.equal(act('go').disabled, undefined);
  });
  it('E: a tool whose description is a template literal is listed', () => {
    assert.deepEqual(cat.commands.map((c) => c.name).filter((n) => /_/.test(n)).sort(), ['list_files', 'read_file', 'submit_chart']);
    assert.match(cat.commands.find((c) => c.name === 'read_file').description, /^Read lines of one file\. At most \$\{READ_MAX\} lines/);
  });
  it('G: a tool is joined to the code that runs it: an object method, or a comparison on its name', () => {
    const tool = (n) => cat.commands.find((c) => c.name === n);
    assert.equal(tool('list_files').handler.line, lineOf('explore.mjs', 'async list_files('));
    assert.equal(tool('read_file').handler.line, lineOf('explore.mjs', 'async read_file('));
    assert.equal(tool('submit_chart').handler.line, lineOf('explore.mjs', 'c.name === "submit_chart"'));
    assert.equal(tool('list_files').handler.filepath, 'explore.mjs');
  });
  it('Part 3: one row per control reads control, page handler, route, server function', () => {
    assert.equal(formatGuiActionRow(act('go')),
      '  Generate chart  — go (button)  → index.html:' + lineOf('index.html', '$("go").addEventListener') +
      '  ⇒ /api/generate  → generate  server.mjs:' + lineOf('server.mjs', '"/api/generate"') + '  [index.html:' + lineOf('index.html', 'id="go"') + ']');
    assert.match(formatGuiActionRow(act('model')), /model \(select\)  → refreshScope  index\.html:\d+  ⇒ \/api\/scope \(in refreshScope\)  → scope  server\.mjs:\d+/);
    assert.match(formatGuiActionRow(act('copy')), /Copy  — copy \(button\)  → index\.html:\d+  \(no route found\)/);
    assert.match(formatGuiActionRow(act('ghost')), /Ghost  — ghost \(button\)  \(no handler found\)/);
    assert.match(formatGuiActionRow(act('opt-vocab')), /opt-vocab \(checkbox, disabled\)/);
  });
  it('Part 3: the summary counts commands and other switch/case values as the sections do', () => {
    const c = { cliOptions: [], commands: [{ tier: 'primary' }, { tier: 'primary' }, { tier: 'secondary' }], routes: [1], guiActions: [] };
    assert.equal(catalogSummaryLine(c), 'Command catalog: 0 CLI options, 2 commands, 1 other switch/case value, 1 route, 0 GUI actions (4 total)');
  });
});

// #372, second part (2026-12-26). CodeExam's own page builds each route from a short
// name through one object (api.get('stats') -> /api/stats), so 59 handled controls said
// "no route found"; 18 section rows all named the shared list renderer; and a route made
// by a factory (drilldownRoute('listArtifacts', ...)) named only the factory.
describe('command catalog: routes reached through an object of senders, shared helpers, and factory routes', async () => {
  const { formatGuiActionRow } = await import('../src/core/breadcrumbs-commands.js');
  const BT = String.fromCharCode(96), D = String.fromCharCode(36);
  const API = [
    'export const api = {',
    '  async get(endpoint, params = {}) {',
    '    const url = ' + BT + '/api/' + D + '{endpoint}?x=1' + BT + ';',
    '    const resp = await fetch(url);',
    '    return resp.json();',
    '  },',
    '  async post(endpoint, body) {',
    '    const resp = await fetch(' + BT + '/api/' + D + '{endpoint}' + BT + ', { method: "POST" });',
    '    return resp.json();',
    '  },',
    "  listArtifacts: (p) => api.get('list-artifacts', p),",
    "  listModels:    (p) => api.get('list-models', p),",
    "  buildIndex:    (p) => api.post('build-index', p),",
    "  ghost:         (p) => api.get('no-such-route', p),",
    '};',
  ].join('\n');
  const app = (extraCase) => [
    'function renderList(c, d) { return c; }',
    'function ownThing() { return 1; }',
    'function buildNow() {',
    '  return api.buildIndex({});',
    '}',
    'async function loadSection(sectionId) {',
    '  switch (el.dataset.section) {',
    "    case 'artifacts':",
    '      data = await api.listArtifacts({ max: 500 });',
    '      renderList(content, data.artifacts);',
    '      break;',
    "    case 'models':",
    '      data = await api.listModels({ max: 500 });',
    '      renderList(content, data.models);',
    '      break;',
    "    case 'kernels':",
    '      renderList(content, local.kernels);',
    '      break;',
    "    case 'datasets':",
    '      renderList(content, local.datasets);',
    '      break;',
    "    case 'notes':",
    '      renderList(content, local.notes);',
    '      break;',
    ...(extraCase ? ["    case 'extras':", '      renderList(content, local.extras);', '      break;'] : []),
    "    case 'plain':",
    '      ownThing();',
    '      break;',
    '  }',
    '}',
    "$('#build-ok').addEventListener('click', async () => { await api.buildIndex({ a: 1 }); });",
    "$('#build-fn').addEventListener('click', buildNow);",
    "$('#ghost-btn').addEventListener('click', async () => { await api.ghost(); });",
    "$('#other-btn').addEventListener('click', async () => { await other.buildIndex(); });",
    "$('#direct-btn').addEventListener('click', () => api.post('build-index', {}));",
  ].join('\n');
  const HTML = ['artifacts', 'models', 'kernels', 'datasets', 'notes', 'extras', 'plain']
    .map((n) => '<div class="sec" data-section="' + n + '">' + n[0].toUpperCase() + n.slice(1) + '</div>')
    .concat(['build-ok', 'build-fn', 'ghost-btn', 'other-btn', 'direct-btn'].map((n) => '<button id="' + n + '">' + n + ' button</button>')).join('\n');
  const SERVER = [
    'const drilldownRoute = (method, spec, key) => (req, res) => { res.end(key); };',
    'function makeBuild(spec) { return (req, res) => res.end(); }',
    "routes['/api/list-artifacts'] = drilldownRoute('listArtifacts', ARTIFACTS, 'artifacts');",
    "routes['/api/list-models'] = drilldownRoute('listModels');",
    "routes['/api/build-index'] = makeBuild(SPEC);",
  ].join('\n');
  const fns = { 'public/app.js': ['renderList', 'ownThing', 'buildNow', 'loadSection'], 'src/server.js': ['drilldownRoute', 'makeBuild'] };
  const build = (extraCase) => extractCommandCatalog(indexOf({ 'public/index.html': HTML, 'public/api.js': API, 'public/app.js': app(extraCase), 'src/server.js': SERVER }, fns), false);
  const cat = build(true);
  const act = (name, c = cat) => c.guiActions.find((a) => a.name === name);
  const lineOf = (text, c = true) => app(c).split('\n').findIndex((l) => l.includes(text)) + 1;

  it('follows a call on the object to the route its member builds', () => {
    const a = act('artifacts');
    assert.equal(a.route.path, '/api/list-artifacts');
    assert.equal(a.route.by, 'api.listArtifacts');
    assert.equal(a.route.line, lineOf('api.listArtifacts('));
    assert.equal(act('build-ok').route.path, '/api/build-index');
  });
  it('follows it through a function the handler runs, and a direct call on a sender', () => {
    assert.equal(act('build-fn').route.path, '/api/build-index');
    assert.equal(act('build-fn').route.via, 'buildNow');
    assert.equal(act('direct-btn').route.path, '/api/build-index');
    assert.equal(act('direct-btn').route.by, 'api.post');
  });
  it('shows no route when the built path is not a route, or the object is another one', () => {
    assert.equal(act('ghost-btn').route, undefined);
    assert.equal(act('ghost-btn').noRoute, true);
    assert.equal(act('other-btn').route, undefined);
  });
  it('does not name a helper that four or more controls share; each keeps its own line', () => {
    for (const n of ['kernels', 'datasets', 'notes', 'extras']) {
      assert.equal(act(n).handler.handlerFunc, null, n);
      assert.equal(act(n).handler.sharedHelper, 'renderList', n);
      assert.equal(act(n).handler.line, lineOf("case '" + n + "':"), n);
    }
    assert.equal(act('artifacts').handler.handlerFunc, null, 'the route is sent from the case body itself');
    assert.equal(act('plain').handler.handlerFunc, 'ownThing');
  });
  it('still names a helper that three controls share', () => {
    const c = build(false);
    for (const n of ['kernels', 'datasets', 'notes']) assert.equal(act(n, c).handler.handlerFunc, 'renderList', n);
  });
  it('still names a function passed to a listener by name, however many controls share it', () => {
    const page = ['a', 'b', 'c', 'd', 'e'].map((n) => '<button id="' + n + '">' + n.toUpperCase() + n + '</button>').join('\n');
    const js = ['function refresh() { return 1; }'].concat(['a', 'b', 'c', 'd', 'e'].map((n) => "$('#" + n + "').addEventListener('click', refresh);")).join('\n');
    const c = extractCommandCatalog(indexOf({ 'p/index.html': page, 'p/app.js': js }, { 'p/app.js': ['refresh'] }), false);
    for (const n of ['a', 'b', 'c', 'd', 'e']) assert.equal(act(n, c).handler.handlerFunc, 'refresh', n);
  });
  it('prints a route made by a factory as the call is written, and a call with no literal as its name', () => {
    const r = (p) => cat.routes.find((x) => x.path === p);
    assert.equal(r('/api/list-artifacts').serverCall, "drilldownRoute('listArtifacts', …)");
    assert.equal(r('/api/list-models').serverCall, "drilldownRoute('listModels')");
    assert.deepEqual(r('/api/list-artifacts').serverFuncs, ['drilldownRoute']);
    assert.equal(r('/api/build-index').serverCall, undefined);
    assert.deepEqual(r('/api/build-index').serverFuncs, ['makeBuild']);
  });
  it('a function that sends many routes gives a count; a few routes in reach are all shown', () => {
    const page = '<input id="filter" placeholder="filter text">\n<button id="both">Both of them</button>';
    const js = [
      'function reload(id) {',
      '  switch (id) {',
      "    case 'a': return api.listArtifacts({});",
      "    case 'b': return api.listModels({});",
      "    case 'c': return api.buildIndex({});",
      "    case 'd': return fetch('/api/extra');",
      '  }',
      '}',
      "$('#filter').addEventListener('input', () => { reload(current); });",
      "$('#both').addEventListener('click', async () => {",
      '  await api.listArtifacts({});',
      '  await api.buildIndex({});',
      '});',
    ].join('\n');
    const c = extractCommandCatalog(indexOf({ 'public/index.html': page, 'public/api.js': API, 'public/app.js': js, 'src/server.js': SERVER }, { 'public/app.js': ['reload'], 'src/server.js': ['drilldownRoute', 'makeBuild'] }), false);
    assert.equal(act('filter', c).route, undefined);
    assert.deepEqual({ count: act('filter', c).routeMany.count, via: act('filter', c).routeMany.via }, { count: 4, via: 'reload' });
    assert.match(formatGuiActionRow(act('filter', c)), /⇒ one of 4 routes \(in reload\)/);
    assert.equal(act('both', c).route.path, '/api/list-artifacts');
    assert.deepEqual(act('both', c).route.also.map((r) => r.path), ['/api/build-index']);
    assert.match(formatGuiActionRow(act('both', c)), /⇒ \/api\/list-artifacts \(via api\.listArtifacts\)  → drilldownRoute\('listArtifacts', …\)  src\/server\.js:3  also ⇒ \/api\/build-index \(via api\.buildIndex\)  → makeBuild  src\/server\.js:5/);
  });
  it('a function that sends a route and also calls another sender gives both', () => {
    const page = '<button id="send">Send message</button>';
    const js = [
      'async function runStream(q) {',
      "  const resp = await fetch('/api/list-models');",
      '  return resp;',
      '}',
      'async function sendMessage() {',
      '  if (streaming) return runStream(q);',
      '  return api.buildIndex({ q });',
      '}',
      "$('#send').addEventListener('click', sendMessage);",
    ].join('\n');
    const c = extractCommandCatalog(indexOf({ 'public/index.html': page, 'public/api.js': API, 'public/app.js': js, 'src/server.js': SERVER }, { 'public/app.js': ['runStream', 'sendMessage'], 'src/server.js': ['drilldownRoute', 'makeBuild'] }), false);
    const r = act('send', c).route;
    assert.deepEqual([r.path, r.via, r.by], ['/api/build-index', 'sendMessage', 'api.buildIndex']);
    assert.deepEqual(r.also.map((x) => [x.path, x.via]), [['/api/list-models', 'runStream']]);
    assert.equal(act('send', c).handler.handlerFunc, 'sendMessage');
    assert.match(formatGuiActionRow(act('send', c)), /⇒ \/api\/build-index \(in sendMessage, via api\.buildIndex\)  → makeBuild  src\/server\.js:5  also ⇒ \/api\/list-models \(in runStream\)  → drilldownRoute\('listModels'\)  src\/server\.js:4/);
  });
  it('a route sent on a later event is not a second route: a callback, a nested function, a function passed by name', () => {
    const page = '<button id="list">List things</button>';
    const js = [
      'function openFile(f) {',
      "  return fetch('/api/list-models');",
      '}',
      'function drawRows(el, rows) {',
      '  async function doLoad() {',
      '    await api.buildIndex({});',
      '  }',
      '  el.onclick = async () => {',
      '    await api.buildIndex({});',
      '  };',
      "  el.addEventListener('click', async () => {",
      '    await api.buildIndex({});',
      '  });',
      '}',
      "$('#list').addEventListener('click', async () => {",
      '  const data = await api.listArtifacts({});',
      '  drawRows(box, data, { onClick: (r) => openFile(r.file) });',
      '  later(openFile);',
      '});',
    ].join('\n');
    const c = extractCommandCatalog(indexOf({ 'public/index.html': page, 'public/api.js': API, 'public/app.js': js, 'src/server.js': SERVER }, { 'public/app.js': ['openFile', 'drawRows'], 'src/server.js': ['drilldownRoute', 'makeBuild'] }), false);
    assert.equal(act('list', c).route.path, '/api/list-artifacts');
    assert.equal(act('list', c).route.also, undefined);
  });
  it('a row dispatched by a case names no function unless one was found for it', () => {
    const c = extractCommandCatalog(indexOf({ 'public/index.html': HTML, 'public/api.js': API, 'public/app.js': app(true), 'src/server.js': SERVER },
      { ...fns, 'public/app.js': ['renderList', 'ownThing', 'buildNow', 'loadSection'] }), false);
    const a = act('kernels', c);
    a.handler.func = 'loadSection';
    assert.doesNotMatch(formatGuiActionRow(a), /loadSection/);
    assert.match(formatGuiActionRow(a), /→ public\/app\.js:\d+  \[/);
  });
  it('the row for a section reads: its own line, the route and what sends it, the factory call', () => {
    assert.equal(formatGuiActionRow(act('artifacts')),
      '  Artifacts  — artifacts (section)  → public/app.js:' + lineOf("case 'artifacts':") +
      "  ⇒ /api/list-artifacts (via api.listArtifacts)  → drilldownRoute('listArtifacts', …)  src/server.js:3  [public/index.html:1]");
    assert.match(formatGuiActionRow(act('build-fn')), /⇒ \/api\/build-index \(in buildNow, via api\.buildIndex\)  → makeBuild  src\/server\.js:5/);
  });
});

// --filter and -v on --command-catalog (#372, 2026-12-26). `ce --command-catalog --filter x` printed the
// same as without it, and a description was cut at 60 characters with nothing to say so
// ("...which tool to use for it: orientati  →").
describe('command catalog: --filter narrows the rows and -v prints text in full', async () => {
  const { catalogSections } = await import('../src/core/breadcrumbs-commands.js');
  const LONG = 'What the tool can do and which part to use for it: orientation first, then finding code, then reading it, then cross-reference, with zebra at the very end';
  const files = {
    'src/tools.js': ['const TOOLS = [', '  {', "    name: 'capabilities',", '    description: "' + LONG + '",', '  },', '  {', "    name: 'stats',", '    description: "Counts of files and functions.",', '  },', '];'].join('\n'),
    'public/index.html': '<button id="go-btn">Go</button> <button id="stop-btn">Stop</button>',
    'public/app.js': ["document.getElementById('go-btn').addEventListener('click', () => { fetch('/api/go'); });", "document.getElementById('stop-btn').addEventListener('click', () => { halt(); });", 'function halt() {}'].join('\n'),
    'src/server.js': ['function runGo() {}', 'const routes = {', "  '/api/go': (input) => runGo(input),", '};'].join('\n'),
  };
  const cat = extractCommandCatalog(indexOf(files, { 'public/app.js': ['halt'], 'src/server.js': ['runGo'] }), false);
  const sec = (opts, title) => catalogSections(cat, opts).find((s) => s.title === title);

  it('a cut description is marked as cut, and is whole with full', () => {
    const cut = sec({}, 'Commands').rows.find((r) => r.includes('capabilities'));
    assert.match(cut, /capabilities  — What the tool can do .{0,40}…/);
    assert.ok(!cut.includes('zebra'));
    const whole = sec({ full: true }, 'Commands').rows.find((r) => r.includes('capabilities'));
    assert.ok(whole.includes(LONG) && !whole.includes('…'));
    assert.ok(!sec({}, 'Commands').rows.find((r) => r.includes('stats')).includes('…'), 'a short description carries no mark');
  });

  it('the ASCII form marks a cut with three dots', () => {
    assert.match(sec({ ascii: true, compact: true }, 'Commands').rows.find((r) => r.includes('capabilities')), /\.\.\./);
  });

  it('a filter on a route keeps the route and the control that sends it, and drops the rest', () => {
    const out = catalogSections(cat, { filter: '/API/go' });
    assert.deepEqual(out.map((s) => s.title), ['API Routes', 'GUI Actions']);
    const gui = out.find((s) => s.title === 'GUI Actions');
    assert.equal(gui.rows.length, 1);
    assert.ok(gui.rows[0].includes('go-btn') && gui.total === 2);
  });

  it('a filter on a handler function finds the control it handles', () => {
    const gui = sec({ filter: 'halt' }, 'GUI Actions');
    assert.equal(gui.rows.length, 1);
    assert.ok(gui.rows[0].includes('stop-btn'));
  });

  it('a filter that matches only text beyond the cut still keeps the row, shown cut', () => {
    const rows = sec({ filter: 'zebra' }, 'Commands').rows;
    assert.equal(rows.length, 1);
    assert.ok(rows[0].includes('capabilities') && !rows[0].includes('zebra'));
  });

  it('a filter nothing matches gives no sections', () => {
    assert.deepEqual(catalogSections(cat, { filter: 'no-such-thing' }), []);
  });
});
