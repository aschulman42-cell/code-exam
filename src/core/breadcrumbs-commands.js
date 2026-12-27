// breadcrumbs-commands.js — extracts telemetry breadcrumbs and the CLI/route/GUI-action command catalog from indexed lines
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * breadcrumbs-commands.js — Two extractor methods pulled out of
 * CodeSearchIndex.js in Issue #18 Phase 2 (theme #6, the third of the
 * big-5 targets).
 *
 *   extractBreadcrumbs(idx, showProgress) — walks function bodies for
 *     telemetry/trace breadcrumb patterns: funcName("string_label"),
 *     console.log("[TAG] ..."), tagged-event identifiers.
 *
 *   extractCommandCatalog(idx, showProgress) — walks the function index
 *     for command-handler shapes (objects with name/description/isEnabled
 *     fields), extracts the catalog, classifies each gate via
 *     _classifyCommandGate (imported from ./CSI-helpers.js).
 *
 * Internal references that became idx.X: _findContainingFunctionFromBounds,
 * _getFuncBoundaries, fileLines.
 */

import { eprint, eprogress } from '../utils.js';
import { _classifyCommandGate } from './CSI-helpers.js';

// ========================================================================
// Telemetry breadcrumbs: extract trace points from indexed lines
// ========================================================================

/**
 * Extract telemetry breadcrumbs / trace points from the codebase.
 * Detects patterns like:
 *   funcName("string_label")  — timing markers, trace points
 *   console.log("[TAG] ...")  — tagged log messages
 *   n("prefix_event_name")   — telemetry/analytics events
 *
 * Returns { markers: [...], events: [...] } sorted by line number.
 * Markers are timing/trace points (small set, ordered).
 * Events are telemetry calls (larger set, categorized by prefix).
 */
export function extractBreadcrumbs(idx, showProgress = true) {
  const markers = [];  // timing/trace points: { label, filepath, line, func }
  const events = [];   // telemetry events: { name, filepath, line, func }

  // Detect common tracing function patterns
  // Pass 1: find which function names are used as trace/timing calls
  // (e.g. Bq is used for Bq("label") timing markers in cli.js)
  // We detect these heuristically: a short-named function called many times
  // with a single string argument that looks like a label (snake_case, no spaces)
  const callCounts = Object.create(null); // funcName → count of calls with string arg
  const callSamples = Object.create(null); // funcName → sample string args

  for (const [filepath, lines] of idx.fileLines) {
    const funcBounds = idx._getFuncBoundaries(filepath);

    for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
      const line = lines[lineIdx];
      const lineNum = lineIdx + 1;

      // Pattern 1: shortFunc("snake_case_label") — timing/trace markers
      const markerRe = /\b([a-zA-Z_$][\w$]{0,4})\(\s*["']([a-z][a-z0-9_]+)["']\s*\)/g;
      let m;
      while ((m = markerRe.exec(line)) !== null) {
        const funcName = m[1];
        const label = m[2];
        // Must look like a trace label: snake_case with at least two underscores
        // (filters out HTTP headers like "charset", "authorization", "boundary")
        if ((label.match(/_/g) || []).length < 2) continue;
        if (label.length < 8) continue;
        callCounts[funcName] = (callCounts[funcName] || 0) + 1;
        if (!callSamples[funcName]) callSamples[funcName] = [];
        if (callSamples[funcName].length < 5) callSamples[funcName].push(label);
      }

      // Pattern 2: n("prefix_event_name", ...) — telemetry events
      // (common pattern: short func name + string starting with a prefix)
      const eventRe = /\bn\(\s*["']([a-z][a-z0-9_]+)["']/g;
      while ((m = eventRe.exec(line)) !== null) {
        const evName = m[1];
        if (!evName.includes('_') || evName.length < 5) continue;
        const func = idx._findContainingFunctionFromBounds(funcBounds, lineNum);
        events.push({
          name: evName,
          filepath, line: lineNum,
          func: func || null,
        });
      }

      // Pattern 3: console.log("[TAG] ...") or console.warn("[TAG] ...")
      const logRe = /console\.(log|warn|error|info)\(\s*["']\[([A-Z][A-Z_ ]*)\]\s*([^"']{0,60})/g;
      while ((m = logRe.exec(line)) !== null) {
        const func = idx._findContainingFunctionFromBounds(funcBounds, lineNum);
        markers.push({
          label: `[${m[2]}] ${m[3]}`.trim(),
          type: 'log-' + m[1],
          filepath, line: lineNum,
          func: func || null,
        });
      }

      // Pattern 4: y("[TAG] ...") — debug/verbose logging wrapper
      const yLogRe = /\by\(\s*["']\[([A-Z][A-Z_ ]*)\]\s*([^"']{0,60})/g;
      while ((m = yLogRe.exec(line)) !== null) {
        const func = idx._findContainingFunctionFromBounds(funcBounds, lineNum);
        markers.push({
          label: `[${m[1]}] ${m[2]}`.trim(),
          type: 'debug',
          filepath, line: lineNum,
          func: func || null,
        });
      }

      // Pattern 5: General trace/debug prints with lifecycle words
      // printf("Entering %s...", ...), print("Starting init"), TRACE("init complete")
      // fprintf(stderr, "Loading configuration..."), etc.
      const lifecyclePrintRe = /(?:printf|fprintf|print|puts|TRACE|DPRINTF|LOG|DBG|debug|warn|eprint|eprogress)\s*\(\s*(?:stderr\s*,\s*)?["']([^"']{5,80})["']/g;
      while ((m = lifecyclePrintRe.exec(line)) !== null) {
        const msg = m[1].replace(/%[sdifcpx]/g, '').trim();
        // Must contain a lifecycle/phase word
        if (!/\b(init|start|end|enter|exit|begin|finish|done|complete|load|clos|open|connect|disconnect|shutdown|cleanup|setup|ready|running|stopping|creating|destroy|parsing|process|handl|dispatch|accept|listen|bind|registr|configur)\w*/i.test(msg)) continue;
        // Skip very generic messages
        if (msg.length < 8) continue;
        const func = idx._findContainingFunctionFromBounds(funcBounds, lineNum);
        markers.push({
          label: msg.slice(0, 60),
          type: 'print',
          filepath, line: lineNum,
          func: func || null,
        });
      }

      // Pattern 6: C/C++ DEBUG/TRACE macros: DPRINTF(("message")), TRACE_ENTER, etc.
      const macroRe = /\b(?:TRACE_?(?:ENTER|EXIT|MSG)?|DEBUG_?(?:PRINT|MSG)?|LOG_?(?:DEBUG|INFO|WARN|ERROR)?|D?PRINTF)\s*\(\s*\(?["']([^"']{5,80})["']/g;
      while ((m = macroRe.exec(line)) !== null) {
        const msg = m[1].replace(/%[sdifcpx]/g, '').trim();
        if (msg.length < 5) continue;
        const func = idx._findContainingFunctionFromBounds(funcBounds, lineNum);
        markers.push({
          label: msg.slice(0, 60),
          type: 'macro',
          filepath, line: lineNum,
          func: func || null,
        });
      }
    }
  }

  // Identify the trace/timing function: the short-named function called most often
  // with snake_case string labels. Must have 10+ calls to qualify.
  // Select trace functions: must have 5+ calls where labels contain lifecycle
  // words like _start, _end, _after, _before, _initialized, _loaded, _complete
  const lifecycleRe = /_(start|end|before|after|initialized|loaded|complete|begin|finish|done|init|created|resolved|configured|determined|error)/;
  const traceFuncs = Object.entries(callCounts)
    .filter(([name, count]) => {
      if (count < 5) return false;
      const samples = callSamples[name] || [];
      const lifecycleLabels = samples.filter(s => lifecycleRe.test(s));
      return lifecycleLabels.length >= 2; // at least 2 samples look like lifecycle markers
    })
    .sort((a, b) => b[1] - a[1]);

  if (traceFuncs.length > 0 && showProgress) {
    console.log(`Detected trace functions: ${traceFuncs.slice(0, 3).map(([name, count]) => name + '(' + count + ')').join(', ')}`);
  }

  // Now extract markers from the top trace function(s)
  const traceNames = new Set(traceFuncs.slice(0, 3).map(([name]) => name));
  if (traceNames.size > 0) {
    for (const [filepath, lines] of idx.fileLines) {
      const funcBounds = idx._getFuncBoundaries(filepath);
      for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
        const line = lines[lineIdx];
        const lineNum = lineIdx + 1;
        const re = /\b([a-zA-Z_$][\w$]{0,4})\(\s*["']([a-z][a-z0-9_]+)["']\s*\)/g;
        let m;
        while ((m = re.exec(line)) !== null) {
          if (!traceNames.has(m[1])) continue;
          const func = idx._findContainingFunctionFromBounds(funcBounds, lineNum);
          markers.push({
            label: m[2],
            type: 'trace',
            traceFn: m[1],
            filepath, line: lineNum,
            func: func || null,
          });
        }
      }
    }
  }

  // Sort markers by line number (execution order)
  markers.sort((a, b) => a.line - b.line);

  // Deduplicate and categorize events by prefix
  const eventCategories = Object.create(null);
  for (const ev of events) {
    const prefix = ev.name.split('_').slice(0, 1)[0];
    if (!eventCategories[prefix]) eventCategories[prefix] = [];
    if (!eventCategories[prefix].some(e => e.name === ev.name && e.line === ev.line)) {
      eventCategories[prefix].push(ev);
    }
  }

  if (showProgress) {
    console.log(`Breadcrumbs: ${markers.length} trace markers, ${events.length} telemetry events`);
  }

  return { markers, events, eventCategories, traceFunctions: traceFuncs.slice(0, 5) };
}


/**
 * Extract a command catalog from the indexed codebase.
 * Detects multiple patterns:
 *   - Argparse/option arrays: ['name', 'type', ['--flag', '-alias']]
 *   - Switch/if dispatch: case 'command': / if (x.startsWith('/command'))
 *   - HTML data-* attributes: data-action="name", data-section="name"
 *   - Route tables: routes['/api/path'] or app.get('/path', handler)
 *   - Event registrations: addEventListener('event', handler)
 *
 * Returns { commands: [...], routes: [...], guiActions: [...], events: [...] }
 */
// digest-perf-command-catalog (#90): the catalog is immutable for a loaded
// index, but every class/file digest cross-references it — without this memo
// each digest re-paid the full whole-index scan (~70s on text-heavy
// .plugins_from_gh). WeakMap so a replaced index releases its entry.
const _catalogCache = new WeakMap();

// Lines longer than this are skipped by the per-line pattern battery and the
// handler-resolution scans. Command/route/flag definition lines are short; a
// multi-KB markdown or minified line is never one, and the backtracking-prone
// patterns blow up on them (same guard practice as the AI/ML detectors).
const MAX_SCAN_LINE = 500;

// GUI actions: the attributes and tags read, what counts as a name, and the files
// that define controls (markup) as against scripts that only mention them.
const GUI_ATTR = /data-(action|section)=["']([^"']+)["']/g;
const GUI_NAME = /^[A-Za-z0-9][\w.:-]*$/;
const GUI_COMMENT_LINE = /^\s*(?:\/\/|\/?\*|#|<!--)/;
const GUI_MARKUP_FILE = /\.(?:html?|xhtml|vue|svelte|jsx|tsx|erb|ejs|hbs|jinja2?|tmpl|php|cshtml|razor)$/i;
const GUI_HTML_FILE = /\.(?:html?|xhtml)$/i;
const GUI_DOM_USE = /\b(?:getElementById|querySelector(?:All)?|addEventListener)\s*\(/;
const GUI_SCRIPT_FILE = /\.(?:[cm]?jsx?|tsx?)$/i;
const GUI_QUOTED = /(['"`])([A-Za-z0-9][\w.:-]*)\1/g;

const GUI_TAG = /<([A-Za-z][\w-]*)\b([^<>]*)>/g;
const GUI_CONTROL_TAG = /^(?:button|a|input|select|textarea|summary)$/;
const GUI_VOID_TAG = /^(?:input|img|br|hr)$/;
const GUI_DATA_ATTR = /\bdata-([a-z][\w-]*)=["']([^"']+)["']/g;
const GUI_LABEL_FOR = /<label\b[^>]*\bfor=["']([^"']+)["'][^>]*>([^<]+)/g;
const GUI_ID_REF = /#([A-Za-z][\w-]*)|getElementById\(\s*['"]([\w-]+)['"]/g;
const guiAttr = (attrs, k) => { const m = attrs.match(new RegExp('(?:^|\\s)' + k + '=(["\'])(.*?)\\1')); return m ? m[2].trim() : null; };
// Visible text of a markup fragment, without tags, entities, or the arrows and glyphs at its ends.
const guiText = (t) => t.replace(/<[^>]*>/g, ' ').replace(/&#?\w+;/g, ' ').replace(/\s+/g, ' ')
  .replace(/^[^\x21-\x7E\p{L}\p{N}]+|[^\x21-\x7E\p{L}\p{N}]+$/gu, '').trim();
const kebab = (s) => s.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
// An attribute's text as a user reads it: the few entities markup needs written out.
const GUI_ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const guiDecode = (t) => (t == null ? t : t.replace(/&(#?\w+);/g, (m, k) => GUI_ENTITY[k]
  ?? (/^#\d+$/.test(k) ? String.fromCodePoint(Number(k.slice(1))) : m)).trim());
// A one-line helper that fetches an element by id: const $ = (id) => document.getElementById(id),
// function byId(id) { return document.getElementById(id); }, or querySelector('#' + id).
const GUI_ID_HELPER = new RegExp(
  '(?:(?:const|let|var)\\s+([\\w$]+)\\s*=\\s*(?:function\\s*)?\\(?\\s*([A-Za-z_$][\\w$]*)\\s*\\)?\\s*(?:=>)?\\s*\\{?\\s*(?:return\\s+)?' +
  '|function\\s+([\\w$]+)\\s*\\(\\s*([A-Za-z_$][\\w$]*)\\s*\\)\\s*\\{\\s*return\\s+)' +
  'document\\.(?:getElementById\\(\\s*([A-Za-z_$][\\w$]*)\\s*\\)|querySelector\\(\\s*[\'"]#[\'"]\\s*\\+\\s*([A-Za-z_$][\\w$]*)\\s*\\))');
// Routes written as members of one object: async "/api/x"(input) {  or  '/api/x': handler,
const ROUTE_METHOD = /^\s*(?:async\s+)?(['"])(\/[^'"\s]*)\1\s*\(/;
const ROUTE_KEY = /^\s*(['"])(\/[^'"\s]*)\1\s*:\s*(?:(async\b|function\b|\()|([A-Za-z_$][\w$.]*)\s*,?\s*$)/;
// Files that are not code: a name in one of them dispatches nothing.
const BT_CH = String.fromCharCode(96);
const NOT_CODE_FILE = /\.(?:md|markdown|txt|json|ya?ml|lock|csv|tsv|log|toml|ini|svg|xml)$/i;

/** For each line of an HTML file, whether it is inside an inline <script> block (not one with src). */
function inlineScriptMask(lines) {
  const mask = new Array(lines.length).fill(false);
  let open = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i] || '';
    if (!open) {
      const m = /<script\b([^>]*)>/i.exec(l);
      if (!m || /\bsrc\s*=/i.test(m[1]) || /<\/script>/i.test(l.slice(m.index))) continue;
      const type = /\btype\s*=\s*["']([^"']+)["']/i.exec(m[1]);
      if (type && !/javascript|module|babel/i.test(type[1])) continue;   // a template or JSON island
      open = true;
    } else if (/<\/script>/i.test(l)) open = false;
    else mask[i] = true;
  }
  return mask;
}

/** The catalog's opening line. Commands are counted as the listing shows them: primary, and other switch/case values. */
export function catalogSummaryLine(catalog) {
  const n = (k, one, many) => k + ' ' + (k === 1 ? one : many);
  const primary = catalog.commands.filter((c) => c.tier === 'primary').length;
  const other = catalog.commands.length - primary;
  const total = catalog.cliOptions.length + catalog.commands.length + catalog.routes.length + catalog.guiActions.length;
  return 'Command catalog: ' + n(catalog.cliOptions.length, 'CLI option', 'CLI options') + ', ' + n(primary, 'command', 'commands') + ', ' +
    (other ? n(other, 'other switch/case value', 'other switch/case values') + ', ' : '') +
    n(catalog.routes.length, 'route', 'routes') + ', ' + n(catalog.guiActions.length, 'GUI action', 'GUI actions') + ' (' + total + ' total)';
}

/**
 * One GUI control as a row: label and id, the page code that handles it, the
 * route that code sends, and what the route calls on the server. A join that
 * was not made is said, never guessed (#372).
 */
export function formatGuiActionRow(a, { ascii = false, full = false } = {}) {
  const to = ascii ? '->' : '→';
  const sends = ascii ? '=>' : '⇒';
  const label = full && a.labelFull ? a.labelFull : a.label;
  let out = '  ' + (label ? label + '  — ' : '') + a.name + ' (' + a.type + (a.disabled ? ', disabled' : '') + ')';
  const h = a.handler;
  if (h) {
    // A listener names the function it runs. The function the listener line happens to sit in (or
    // under, at the top level of a script) is where it is attached, not what handles the control.
    // The same holds for a case in a dispatcher: the dispatcher handles every control alike.
    const fn = h.handlerFunc || (h.kind === 'dispatch' ? null : h.func);
    out += (h.kind === 'selector' ? '  used at ' : '  ' + to + ' ') + (fn ? fn + '  ' : '') + h.filepath + ':' + h.line;
  } else if (a.byId && a.markup) out += '  (no handler found)';
  if (a.route) {
    // (in f): the function that holds the call; (via api.x): the member of an object that builds the path.
    const seg = (r) => {
      const how = [r.via ? 'in ' + r.via : null, r.by ? 'via ' + r.by : null].filter(Boolean).join(', ');
      const sv = r.server;
      const calls = sv ? (sv.call || sv.funcs.join(', ')) : '';
      return sends + ' ' + r.path + (how ? ' (' + how + ')' : '') +
        (sv ? '  ' + to + ' ' + (calls ? calls + '  ' : '') + sv.filepath + ':' + sv.line : '  (no such route found in the index)');
    };
    // The other routes the same code sends, up to two; which of them a run sends is not read.
    out += '  ' + seg(a.route) + (a.route.also || []).map((r) => '  also ' + seg(r)).join('') + (a.route.more ? '  (+' + a.route.more + ' more)' : '');
  } else if (a.routeMany) out += '  ' + sends + ' one of ' + a.routeMany.count + ' routes' + (a.routeMany.via ? ' (in ' + a.routeMany.via + ')' : '');
  else if (a.noRoute) out += '  (no route found)';
  return out + '  [' + a.filepath + ':' + a.line + ']';
}

/**
 * The catalog as printed: one { title, total, rows } per section that has rows.
 *   full    text is printed whole (the command line's -v); otherwise a long description is cut, and marked as cut
 *   filter  a row is kept when the text is anywhere in the row as it reads in full (any case), so a route
 *           finds the controls that send it and a function finds the controls it handles
 *   compact the MCP form: no [file:line] on a command, option help cut like a description
 * The command line and the MCP tool both print from here, so the two cannot drift (#372).
 */
export function catalogSections(catalog, { ascii = false, full = false, filter = null, compact = false } = {}) {
  const to = ascii ? '->' : '→';
  const mark = ascii ? '...' : '…';
  const clip = (s, n, whole) => (whole || s.length <= n ? s : s.slice(0, n - mark.length) + mark);
  const cmd = (c, whole) => {
    const desc = c.descriptionFull || c.description;
    return '  ' + c.name + (desc ? '  — ' + clip(desc, 60, whole) : '') +
      (c.handler ? '  ' + to + ' ' + (c.handler.func || c.handler.inFunc || (c.handler.filepath || '').split(/[\\/]/).pop()) + ':' + c.handler.line : '') +
      (compact ? '' : '  [' + c.filepath + ':' + c.line + ']');
  };
  const opt = (o, whole) => '  ' + o.flags.join(', ') + '  [' + o.type + ']' + (o.help ? '  ' + (compact ? clip(o.help, 60, whole) : o.help) : '') +
    (!compact && o.handler && o.handler.handlerFunc ? '  ' + to + ' ' + o.handler.handlerFunc : '');
  const route = (r) => '  ' + r.path + (r.serverCall || (r.serverFuncs && r.serverFuncs.length) ? '  ' + to + ' ' + (r.serverCall || r.serverFuncs.join(', ')) : '') + '  [' + r.filepath + ':' + r.line + ']';
  const gui = (a, whole) => formatGuiActionRow(a, { ascii, full: whole });
  const want = filter ? String(filter).toLowerCase() : null;
  const out = [];
  for (const [title, items, fmt] of [
    ['CLI Options', catalog.cliOptions, opt],
    ['Commands', catalog.commands.filter((c) => c.tier === 'primary'), cmd],
    ['Other switch/case values', catalog.commands.filter((c) => c.tier !== 'primary'), cmd],
    ['API Routes', catalog.routes, route],
    ['GUI Actions', catalog.guiActions, gui],
  ]) {
    const kept = want ? items.filter((it) => fmt(it, true).toLowerCase().includes(want)) : items;
    if (kept.length) out.push({ title, total: items.length, rows: kept.map((it) => fmt(it, full)) });
  }
  return out;
}

/** How many leading directories two paths share: a control's handler usually lives beside its page. */
function sharedDirs(a, b) {
  const x = a.split(/[\\/]/).slice(0, -1); const y = b.split(/[\\/]/).slice(0, -1);
  let n = 0;
  while (n < x.length && n < y.length && x[n] === y[n]) n++;
  return n;
}

export function extractCommandCatalog(idx, showProgress = true) {
  const cached = _catalogCache.get(idx);
  if (cached) return cached;
  const catalog = {
    cliOptions: [],    // --flag options from argparse-like definitions
    commands: [],      // /slash-commands from dispatch tables
    routes: [],        // API routes / URL handlers
    guiActions: [],    // GUI actions from data-* attributes
    events: [],        // Event handler registrations
  };

  const guiSeen = { dom: false };
  const idHelpers = new Set();               // names of one-line fetch-by-id helpers, e.g. $
  const guiLabelFor = Object.create(null);   // 'file|id' -> text of <label for="id">, for a control with no text of its own
  for (const [filepath, lines] of idx.fileLines) {
    const funcBounds = idx._getFuncBoundaries(filepath);

    for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
      const line = lines[lineIdx];
      if (!line || line.length > MAX_SCAN_LINE) continue;
      const lineNum = lineIdx + 1;
      const func = idx._findContainingFunctionFromBounds(funcBounds, lineNum);

      // --- Pattern 1a: JS argparse option definitions ---
      // ['option_name', 'type', ['--flag', '--alias']]
      // ['option_name', 'type', ['--flag'], ['--deprecated-flag']]: the fourth
      // element lists forms that still resolve, with a warning; the third may
      // then be empty.
      const argMatch = line.match(/\[\s*'(\w+)'\s*,\s*'(\w+)'\s*,\s*\[([^\]]*)\]\s*(?:,\s*\[([^\]]*)\]\s*)?\]/);
      if (argMatch) {
        const quotedIn = (t) => (t || '').match(/'([^']+)'/g)?.map(s => s.slice(1, -1)) || [];
        const deprecated = quotedIn(argMatch[4]);
        const aliases = [...quotedIn(argMatch[3]), ...deprecated];
        if (aliases.some(a => a.startsWith('--') || a.startsWith('-'))) {
          catalog.cliOptions.push({
            name: argMatch[1],
            type: argMatch[2],
            flags: aliases,
            ...(deprecated.length ? { deprecatedFlags: deprecated } : {}),
            filepath, line: lineNum, func,
          });
        }
      }

      // --- Pattern 1b: Python argparse.add_argument ---
      // parser.add_argument(\n    '--flag', '-alias', ...
      if (line.includes('add_argument(')) {
        // Look at this line and next few for the flag names
        const snippet = lines.slice(lineIdx, Math.min(lineIdx + 6, lines.length)).join(' ');
        const flags = [];
        const flagRe = /['"](-{1,2}[\w-]+)['"]/g;
        let fm;
        while ((fm = flagRe.exec(snippet)) !== null) {
          if (fm[1].startsWith('-')) flags.push(fm[1]);
        }
        if (flags.length > 0) {
          // Extract help text if present
          const helpMatch = snippet.match(/help\s*=\s*['"]([^'"]{1,80})/);
          // Derive option name from the longest flag
          const mainFlag = flags.sort((a, b) => b.length - a.length)[0];
          const optName = mainFlag.replace(/^-+/, '').replace(/-/g, '_');
          catalog.cliOptions.push({
            name: optName,
            type: snippet.includes("action='store_true'") || snippet.includes('action="store_true"') ? 'flag' : 'value',
            flags,
            help: helpMatch ? helpMatch[1] : null,
            filepath, line: lineNum, func,
          });
        }
      }

      // --- Pattern 2: Slash-command dispatch ---
      // JS: query.startsWith('/command') or cmd === '/command'
      // Python: query.startswith('/command') or query == '/command'
      const cmdMatch = line.match(/(?:startsWith|startswith|={2,3})\s*\(?['"]\/(\w[\w-]*)/);
      if (cmdMatch) {
        const cmdName = '/' + cmdMatch[1];
        // Avoid duplicates from multiple patterns on same line
        if (!catalog.commands.some(c => c.name === cmdName && c.line === lineNum)) {
          catalog.commands.push({
            name: cmdName,
            filepath, line: lineNum, func,
          });
        }
      }

      // --- Pattern 3: Express/HTTP routes ---
      // routes['/api/path'] or app.get('/path' or app.post('/path'
      const routeMatch = line.match(/(?:routes\[|app\.(?:get|post|put|delete|use)\s*\(\s*)['"]([^'"]+)['"]/);
      if (routeMatch) {
        catalog.routes.push({
          path: routeMatch[1],
          filepath, line: lineNum, func,
        });
      } else if (line.includes('/') && !NOT_CODE_FILE.test(filepath)) {
        // Members of a routes object: a method named by its path, or a path key whose value is a function.
        const mm = ROUTE_METHOD.exec(line);
        const km = mm ? null : ROUTE_KEY.exec(line);
        if (mm) catalog.routes.push({ path: mm[2], filepath, line: lineNum, func });
        else if (km && (km[3] || !/^(?:true|false|null|undefined|NaN|Infinity)$/.test(km[4]))) {
          catalog.routes.push({ path: km[2], filepath, line: lineNum, func, direct: km[4] || null });
        }
      }
      if (line.includes('document.') && (line.includes('getElementById') || line.includes('querySelector'))) {
        const hm = GUI_ID_HELPER.exec(line);
        // The parameter must be the one handed to the lookup.
        if (hm && (hm[2] || hm[4]) === (hm[5] || hm[6])) idHelpers.add(hm[1] || hm[3]);
      }

      // --- Pattern 4: HTML data-action / data-section attributes ---
      // Every occurrence on the line, in markup or in a script's selector string. A value
      // that is not a plain attribute value (a regex source, a template placeholder) is
      // not a name, and an occurrence on a comment line defines nothing.
      if (line.includes('data-') && !GUI_COMMENT_LINE.test(line)) {
        const markup = GUI_MARKUP_FILE.test(filepath);
        let gm;
        GUI_ATTR.lastIndex = 0;
        while ((gm = GUI_ATTR.exec(line))) {
          if (!GUI_NAME.test(gm[2])) continue;
          catalog.guiActions.push({ name: gm[2], type: gm[1], markup, filepath, line: lineNum, func });
        }
      }
      // --- Pattern 4b: the page's controls, by what a user sees ---
      // In markup: a button, input, select, textarea, link or summary that carries an id or
      // a data-* name is a control, labeled by its visible text (else aria-label, title,
      // placeholder). Any other element with an id is kept only if a script later proves
      // to attach a listener to it. Opening tags that span lines are not read.
      if (GUI_MARKUP_FILE.test(filepath) && line.includes('<')) {
        let tm;
        GUI_TAG.lastIndex = 0;
        while ((tm = GUI_TAG.exec(line))) {
          const tag = tm[1].toLowerCase();
          const attrs = tm[2] || '';
          const interactive = GUI_CONTROL_TAG.test(tag);
          const id = guiAttr(attrs, 'id');
          const inputType = (guiAttr(attrs, 'type') || '').toLowerCase();
          if (tag === 'input' && inputType === 'hidden') continue;
          const datas = [];
          let dm;
          GUI_DATA_ATTR.lastIndex = 0;
          while ((dm = GUI_DATA_ATTR.exec(attrs))) if (GUI_NAME.test(dm[2])) datas.push([dm[1], dm[2]]);
          if (!id && !datas.length) continue;
          if (!interactive && !id && !datas.some(([k]) => k === 'action' || k === 'section')) continue;
          // Visible text: up to the element's closing tag, or, for a void element, to the next tag.
          const rest = line.slice(tm.index + tm[0].length);
          const close = rest.toLowerCase().indexOf('</' + tag);
          let inner = guiText(GUI_VOID_TAG.test(tag) ? rest.split('<')[0] : (close >= 0 ? rest.slice(0, close) : rest));
          // What a select or a textarea holds is its options or its starting value, not its name.
          if (tag === 'select' || tag === 'textarea') inner = null;
          // A button whose text follows an icon on later lines: read on to its closing tag.
          if (interactive && !GUI_VOID_TAG.test(tag) && close < 0 && !/[A-Za-z0-9]{2}/.test(inner)) {
            let more = rest;
            for (let j = lineIdx + 1; j < Math.min(lineIdx + 9, lines.length); j++) {
              const nl = lines[j] || '';
              if (nl.length > MAX_SCAN_LINE) break;
              const at = nl.toLowerCase().indexOf('</' + tag);
              more += ' ' + (at >= 0 ? nl.slice(0, at) : nl);
              if (at >= 0) { inner = guiText(more); break; }
            }
          }
          const labelSources = [['text', inner], ['aria-label', guiDecode(guiAttr(attrs, 'aria-label'))], ['title', guiDecode(guiAttr(attrs, 'title'))],
            ['placeholder', guiDecode(guiAttr(attrs, 'placeholder'))],
            ['value', /^(?:button|submit|reset)$/.test(inputType) ? guiDecode(guiAttr(attrs, 'value')) : null]];
          const labelHit = labelSources.find(([, t]) => t && /[A-Za-z0-9]{2}/.test(t)) || null;
          let label = labelHit ? labelHit[1] : null;
          const labelFrom = labelHit ? labelHit[0] : null;
          const disabled = /(?:^|\s)disabled(?:\s|=|$)/.test(attrs) || undefined;
          if (!label && !interactive && close < 0) {
            const under = guiText(lines[lineIdx + 1] || '');
            if (/[A-Za-z0-9]{2}/.test(under)) label = under;
          }
          // The row prints a long label cut; the whole of it is kept for -v and for --filter.
          const labelFull = label && label.length > 70 ? label : undefined;
          if (labelFull) label = label.slice(0, 67) + '...';
          const named = datas.filter(([k]) => k === 'action' || k === 'section');
          if (named.length) {
            // Already a row from Pattern 4: give it the label.
            for (const [k, v] of named) {
              const row = catalog.guiActions.findLast((a) => a.filepath === filepath && a.line === lineNum && a.name === v && a.type === k);
              if (row && label && !row.label) { row.label = label; if (labelFull) row.labelFull = labelFull; }
            }
          } else if (interactive && datas.length) {
            const [k, v] = datas[0];
            catalog.guiActions.push({ name: v, type: k, label, labelFull, labelFrom, disabled, markup: true, filepath, line: lineNum, func });
          } else if (id && GUI_NAME.test(id)) {
            const kind = !interactive ? 'element'
              : tag === 'input' ? (inputType === 'checkbox' || inputType === 'radio' ? inputType : /^(?:button|submit|reset)$/.test(inputType) ? 'button' : 'input')
              : tag === 'textarea' ? 'input' : tag === 'a' ? 'link' : tag;
            catalog.guiActions.push({ name: id, type: kind, label, labelFull, labelFrom, disabled, byId: true, needsListener: !interactive, markup: true, filepath, line: lineNum, func });
          }
        }
        if (line.includes('<label')) {
          let lm;
          GUI_LABEL_FOR.lastIndex = 0;
          while ((lm = GUI_LABEL_FOR.exec(line))) guiLabelFor[filepath + '|' + lm[1]] = guiText(lm[2]);
        }
      }
      // Does a script here drive a page? Decides whether a missing-HTML note is worth printing.
      if (!guiSeen.dom && GUI_SCRIPT_FILE.test(filepath) && GUI_DOM_USE.test(line)) guiSeen.dom = true;

      // --- Pattern 5: Declarative command registries ---
      // Objects with name + description fields: { name: "compact", description: "...", type: "local" }
      // Detect the 'name:' line and look ahead for description
      if (/^\s*name:\s*["']([^"']+)["']/.test(line)) {
        const nameMatch = line.match(/name:\s*["']([^"']+)["']/);
        if (nameMatch) {
          const cmdName = nameMatch[1];
          // Look ahead for description and type in next 5 lines
          const snippet = lines.slice(lineIdx, Math.min(lineIdx + 8, lines.length)).join('\n');
          // A description may be a template literal (`... ${N} ...`): its text is kept as written.
          // The first description after the name, whichever way it is quoted.
          const descMatch = snippet.match(/description:\s*(?:["']([^"']{10,})|`([^`]{10,}))/);
          const typeMatch = snippet.match(/type:\s*["']([^"']+)["']/);
          // Activation gate: capture isEnabled if present and classify it.
          // Lets the catalog distinguish always-on / hard-disabled /
          // flag-gated / env-gated / complex commands — useful both for
          // navigation ("what does this depend on?") and for the
          // forthcoming --latent-code catalog (#358). The value may
          // include commas INSIDE parens (e.g. `jA("flag", false)`),
          // so the capture allows one paren-level of internal commas
          // before stopping at the property-separator comma or newline.
          const isEnabledMatch = snippet.match(/isEnabled\s*:\s*((?:[^,(\n]|\([^)]*\))+)/);
          const gate = _classifyCommandGate(isEnabledMatch ? isEnabledMatch[1].trim() : null);
          // Only include if there's a description (distinguishes command objects from data)
          if (descMatch) {
            const descText = descMatch[1] || descMatch[2];
            catalog.commands.push({
              name: cmdName,
              type: typeMatch ? typeMatch[1] : 'command',
              description: descText.slice(0, 120),
              // The whole of a description longer than that, for -v and for --filter.
              descriptionFull: descText.length > 120 ? descText : undefined,
              gate,
              registry: true,
              filepath, line: lineNum, func,
            });
          }
        }
      }

      // --- Pattern 6: Win32 RC resource menu items ---
      // MENUITEM "&Save\tCtrl+S", IDM_FILE_SAVE
      const menuItemMatch = line.match(/MENUITEM\s+"(&?[^"]+)"\s*,\s*(\w+)/);
      if (menuItemMatch) {
        const menuText = menuItemMatch[1].replace(/&/g, '').replace(/\\t.*/, '').trim();
        const cmdId = menuItemMatch[2];
        if (menuText && menuText !== 'SEPARATOR') {
          catalog.commands.push({
            name: cmdId,
            description: menuText,
            type: 'menu',
            filepath, line: lineNum, func,
          });
        }
      }

      // --- Pattern 7: Win32 #define IDM_/IDC_ command constants ---
      // Stored for cross-referencing with MENUITEM and case dispatch (not added to catalog directly)
      const idmMatch = line.match(/#define\s+(IDM_\w+)\s+/);
      if (idmMatch) {
        if (!catalog._idmDefines) catalog._idmDefines = {};
        catalog._idmDefines[idmMatch[1]] = { filepath, line: lineNum };
      }

      // --- Pattern 8: Win32 POPUP menu group ---
      // POPUP "&File"
      const popupMatch = line.match(/^\s*POPUP\s+"(&?[^"]+)"/);
      if (popupMatch) {
        const menuName = popupMatch[1].replace(/&/g, '').trim();
        catalog.guiActions.push({
          name: menuName,
          type: 'menu-group',
          filepath, line: lineNum, func,
        });
      }

      // --- Pattern 9: Switch case statements ---
      // Only include values that look like commands or action names,
      // not file extensions, MIME types, language names, or data values
      const caseMatch = line.match(/case\s+['"]([^'"]+)['"]\s*:/);
      if (caseMatch) {
        const val = caseMatch[1];
        const isCommand = val.length >= 3 && val.length <= 40 && !/^\d+$/.test(val)
            && !val.startsWith('.')          // file extensions (.js, .py)
            && !val.includes('/')            // paths or MIME types
            && !/^(text|image|audio|video|application|font)\b/.test(val) // MIME types
            && !/^(error|warning|info|debug|trace)_/.test(val) // log/error levels
            && !/^(max|min|default|timeout|retry|limit)_/i.test(val) // config keys
            && !/^(utf|iso|euc|ascii|latin|shift|windows|gb|big|koi)/i.test(val) // encodings
            && !/_(enabled|disabled|count|size|mode|type|level|status|result)$/i.test(val) // config suffixes
            && (val.includes('-') || /^[a-z]+[A-Z]/.test(val) // command-like: hyphens or camelCase
                || /^(GET|POST|PUT|DELETE|PATCH)\b/.test(val)); // HTTP methods
        if (isCommand) {
          catalog.commands.push({
            name: val,
            type: 'case',
            filepath, line: lineNum, func,
          });
        }
      }
    }
  }

  // Deduplicate commands by name (keep first occurrence)
  const seenCmds = new Set();
  catalog.commands = catalog.commands.filter(c => {
    const key = c.name + '|' + (c.type || '');
    if (seenCmds.has(key)) return false;
    seenCmds.add(key);
    return true;
  });

  // Resolve CLI option handlers: find where args.option_name is tested and what
  // that test runs.
  // JS: if (args.hotspots) / args._explicit.has('hotspots')
  // Python: if args.hotspots: / elif args.hotspots:
  //
  // One pass over the index gathers every line that tests an option (#90: a
  // scan per option was quadratic); the choice among them is made afterwards,
  // so the join does not depend on the order files were indexed in. An option
  // used to take the first such line anywhere, which gave `--overview` three
  // different handlers on three builds of one tree.
  //
  // The choice, in order: a line whose condition opens with a positive test of
  // the option (`if (args.x`, `args._explicit.has('x')`, `case 'x':`) over any
  // other mention; the file that opens the most conditions that way (the
  // program's dispatch file) over a file that tests the option in passing;
  // then path and line. A line that only negates the option, or tests it
  // behind another condition, marks a modifier: where it is tested is kept,
  // and no handler is claimed for it.
  const optsByName = new Map();
  for (const opt of catalog.cliOptions) {
    if (!optsByName.has(opt.name)) optsByName.set(opt.name, []);
    optsByName.get(opt.name).push(opt);
  }
  const knownFuncs = new Set();
  for (const funcs of Object.values(idx.functionIndex || {})) {
    for (const full of Object.keys(funcs || {})) {
      const bare = full.replace(/@\d+$/, '');
      knownFuncs.add(bare);
      knownFuncs.add(bare.split(/[.:#]+/).pop());
    }
  }
  const reArgsDot = /(!\s*)?\bargs\.(\w+)/g;
  const reExplicit = /(!\s*)?(?:\bargs\.)?_explicit\.has\(\s*['"](\w+)['"]/g;
  const reQuoted = /['"](\w+)['"]/g;
  // The options a condition opens with: `if (args.a || args.b)` opens with
  // both, and `if (!args.hof && (args.a || args.b))` still does, since a
  // negated test in front only keeps another command out. `if (model &&
  // args.a)` opens with none.
  const reNeg = /^(?:!\s*|not\s+)args\.[\w.]+(?:\([^)]*\))?\s*(?:&&|and\b)/;
  const rePos = /^(?:typeof\s+)?(?:args\._explicit\.has\(\s*['"](\w+)['"]\s*\)|_explicit\.has\(\s*['"](\w+)['"]\s*\)|args\[\s*['"](\w+)['"]\s*\]|args\.(\w+)(?:\.length)?(?![\w.(]))/;
  const reOr = /^\s*(?:(?:[!=]==?|[<>]=?)\s*(?:'[^']*'|"[^"]*"|[\w.]+))?\s*\)*\s*(?:\|\||or\b)/;
  const leadNames = (trimmed) => {
    const out = [];
    const head = trimmed.match(/^(?:\}\s*)?(?:if|elif|else\s+if)\b/);
    if (!head) return out;
    let t = trimmed.slice(head[0].length);
    for (let guard = 0; guard < 40; guard++) {
      t = t.replace(/^[\s(]+/, '');
      const neg = t.match(reNeg);
      if (neg) { t = t.slice(neg[0].length); continue; }
      const pos = t.match(rePos);
      if (!pos) break;
      out.push(pos[1] || pos[2] || pos[3] || pos[4]);
      t = t.slice(pos[0].length);
      const or = t.match(reOr);
      if (!or) {
        // `if (args.a && args.b)`: a tested together with something else.
        if (/^\s*(?:(?:[!=]==?|[<>]=?)\s*(?:'[^']*'|"[^"]*"|[\w.]+))?\s*\)*\s*(?:&&|and\b)/.test(t)) out.joint = true;
        break;
      }
      t = t.slice(or[0].length);
    }
    return out;
  };
  // A dispatch table row: ['list_models', 'models', doListModels],
  const reTableRow = /^\[\s*['"](\w+)['"]\s*,.*,\s*([A-Za-z_$][\w$]*)\s*\]\s*,?$/;
  const reCase = /^case\s+['"](\w+)['"]\s*:/;
  const candsByName = new Map();   // option name -> [{ fp, li, tier }]
  const leadsByFile = new Map();   // file -> Set of option names it opens a condition with
  if (optsByName.size) {
    for (const [fp, flines] of idx.fileLines) {
      for (let li = 0; li < flines.length; li++) {
        const fline = flines[li];
        if (!fline || fline.length > MAX_SCAN_LINE) continue;
        // It has to look like a dispatch (if/elif/case), not just a reference
        const trimmed = fline.trim();
        const isDispatch = /^(?:\}\s*)?(if|elif|else if|case)\b/.test(trimmed) ||
                           trimmed.includes('_explicit.has');
        if (!isDispatch) {
          const row = trimmed.match(reTableRow);
          if (row && optsByName.has(row[1]) && (/^do[_A-Z]/.test(row[2]) || knownFuncs.has(row[2]))) {
            if (!candsByName.has(row[1])) candsByName.set(row[1], []);
            candsByName.get(row[1]).push({ fp, li, tier: 0, direct: row[2] });
            if (!leadsByFile.has(fp)) leadsByFile.set(fp, new Set());
            leadsByFile.get(fp).add(row[1]);
          }
          continue;
        }
        // tier 0: opens the condition, positive. 1: positive, behind another
        // condition. 2: negated. 3: the bare word in quotes (Python dict forms,
        // and, as noise, any `if (tab === 'x')`).
        const tiers = new Map();
        const note = (name, tier) => { if (optsByName.has(name) && (!tiers.has(name) || tier < tiers.get(name))) tiers.set(name, tier); };
        let mm;
        reQuoted.lastIndex = 0;
        while ((mm = reQuoted.exec(fline))) note(mm[1], 3);
        reExplicit.lastIndex = 0;
        while ((mm = reExplicit.exec(fline))) { if (optsByName.has(mm[2])) tiers.set(mm[2], mm[1] ? 2 : 1); }
        reArgsDot.lastIndex = 0;
        while ((mm = reArgsDot.exec(fline))) note(mm[2], mm[1] ? 2 : 1);
        const cm = trimmed.match(reCase);
        const leads = cm ? [cm[1]] : leadNames(trimmed);
        for (const leadName of leads) {
          if (optsByName.has(leadName)) tiers.set(leadName, 0);
        }
        for (const [name, tier] of tiers) {
          if (!candsByName.has(name)) candsByName.set(name, []);
          candsByName.get(name).push({ fp, li, tier, joint: tier === 0 && !!leads.joint });
          if (tier === 0) { if (!leadsByFile.has(fp)) leadsByFile.set(fp, new Set()); leadsByFile.get(fp).add(name); }
        }
      }
    }
  }
  const leadCount = (fp) => (leadsByFile.get(fp) || { size: 0 }).size;
  let maxLeads = 0;
  for (const set of leadsByFile.values()) if (set.size > maxLeads) maxLeads = set.size;
  // Never a handler: keywords, `await import(`, and stdlib or builtin calls.
  // Kept small and high-confidence; better to miss a handler than to tag the
  // wrong function.
  const CALL_NOISE = /^(?:if|for|while|switch|return|function|typeof|catch|await|import|require|write|log|warn|error|info|debug|then|stringify|parse|split|join|map|filter|forEach|readFile|readFileSync|writeFile|writeFileSync|exists|existsSync|stat|statSync|mkdir|rmdir|readdir|exit|has|get|set|push|includes|test|String|Number|Boolean|Array|Object|parseInt|parseFloat)$/;
  // With a function index, a handler is a function the index defines.
  const isHandlerName = (n) => !CALL_NOISE.test(n) && (knownFuncs.size === 0 || knownFuncs.has(n));
  const indentOf = (s) => s.length - s.trimStart().length;
  // What follows the condition on the guard line: `if (c) foo();` -> ` foo();`
  const afterCondition = (line) => {
    const t = line.trim();
    const cm = t.match(reCase);
    if (cm) return t.slice(cm[0].length);
    const open = t.indexOf('(');
    if (!/^(?:\}\s*)?(?:if|else\s+if)\b/.test(t) || open < 0 || /^(?:if|elif)\s+[^(]/.test(t)) {
      const colon = t.lastIndexOf(':');            // Python: `if args.x: do_x()`
      return /^(?:if|elif)\b/.test(t) && colon >= 0 ? t.slice(colon + 1) : '';
    }
    let depth = 0;
    for (let i = open; i < t.length; i++) {
      if (t[i] === '(') depth++;
      else if (t[i] === ')' && --depth === 0) return t.slice(i + 1);
    }
    return '';
  };
  // Priority 1: a do-prefixed call (`doFoo(` / `do_foo(`), the strongest
  // convention. Priority 2: on a one-line dispatch, the first call that can be
  // a handler; in a block, the first awaited one (`await x.buildIndex(`).
  // Mode 'do' stops after priority 1.
  const firstCall = (text, mode) => {
    const doMatch = text.match(/\b(do[_A-Z]\w+)\s*\(/);
    if (doMatch) return doMatch[1];
    if (mode === 'do') return null;
    const re = mode === 'await' ? /\bawait\s+(?:[\w$]+\.)*([\w$]+)\s*\(/g : /(?<![\w$])([A-Za-z_$][\w$]*)\s*\(/g;
    let m;
    while ((m = re.exec(text))) if (isHandlerName(m[1])) return m[1];
    return null;
  };
  const handlerNameAt = (flines, li, tier, inDispatchFile, name) => {
    if (tier === 2) return null;                   // only negated: a modifier
    const rest = afterCondition(flines[li]).replace(/^\s*\{/, '').trim();
    // A one-line dispatch is its own whole window: `if (args.x) foo(bar());`
    if (rest) return firstCall(rest, 'line');
    if (tier === 1) return null;                   // behind another condition, in that condition's block
    // The option's own block: the lines indented under the guard, 20 at most
    // (--build-index calls its handler ten lines down). The window used to be
    // a flat 20 lines and ran into the next option's dispatch.
    const guardIndent = indentOf(flines[li]);
    const body = [];
    for (let j = li + 1; j < Math.min(li + 20, flines.length); j++) {
      const l = flines[j];
      if (l == null || l.length > MAX_SCAN_LINE) continue;
      if (l.trim() && indentOf(l) <= guardIndent) break;
      // Another option's guard nested in this block is that option's
      // dispatch, not this one's: `if (args.emit_catalog) doEmitCatalog(..)`
      // inside the --exports block. Its line, and its block, are passed over.
      const nested = leadNames(l.trim());
      if (nested.length && !nested.includes(name) && nested.some((n) => optsByName.has(n))) {
        const nestIndent = indentOf(l);
        while (j + 1 < Math.min(li + 20, flines.length) && (!flines[j + 1] || !flines[j + 1].trim() || indentOf(flines[j + 1]) > nestIndent)) j++;
        continue;
      }
      body.push(l);
    }
    // The awaited-call fallback is trusted only in the dispatch file. In a
    // command's own file an option tested at the top of a block is a mode of
    // that command, and the first awaited call there is whatever the command
    // does next (`--loop-redraft` took the model-call closure `draft`).
    return firstCall(body.join(' '), inDispatchFile ? 'await' : 'do');
  };
  for (const [name, optList] of optsByName) {
    const all = candsByName.get(name);
    if (!all) continue;
    for (const opt of optList) {
      // Skip the argparse definition lines themselves
      const cands = all.filter((c) => !(c.fp === opt.filepath && Math.abs(c.li + 1 - opt.line) < 5));
      if (!cands.length) continue;
      cands.sort((a, b) => (a.tier === 0 ? 0 : 1) - (b.tier === 0 ? 0 : 1)
        || leadCount(b.fp) - leadCount(a.fp)
        || a.tier - b.tier
        || (a.fp < b.fp ? -1 : a.fp > b.fp ? 1 : 0)
        || (a.joint ? 1 : 0) - (b.joint ? 1 : 0)   // the option tested alone before the option tested with another
        || a.li - b.li);
      // In the chosen file, the first opening test that runs something: an
      // early `if (args.index_path || args.build_index) return false;` is not
      // where --build-index is dispatched.
      let c = cands[0];
      let handlerFunc = null;
      for (const k of cands) {
        if (k.fp !== c.fp || k.tier !== c.tier) break;
        const h = k.direct || handlerNameAt(idx.fileLines.get(k.fp), k.li, k.tier, leadCount(k.fp) === maxLeads, name);
        if (h) { c = k; handlerFunc = h; break; }
        if (c.tier !== 0) break;
      }
      opt.handler = {
        filepath: c.fp, line: c.li + 1,
        func: idx._findContainingFunctionFromBounds(idx._getFuncBoundaries(c.fp), c.li + 1),
        handlerFunc,
      };
    }
  }

  // Resolve slash-command handlers (Pattern 2). Same heuristic as the CLI
  // option handler resolution above: the registration line is an `if
  // (query.startsWith('/foo'))` guard, and the real handler is called in
  // the next ~20 lines. Without this, every `/command` mapped to its
  // CONTAINING function (typically a giant dispatchCommand-style switch),
  // so all clicks landed on the same line.
  for (const cmd of catalog.commands) {
    // Only slash-commands have this dispatch shape; other catalog entry
    // types (declarative descriptors, switch cases, MENUITEMs) handle
    // themselves elsewhere.
    if (!cmd.name || !cmd.name.startsWith('/')) continue;
    if (cmd.handler) continue;  // already resolved
    const flines = idx.fileLines.get(cmd.filepath);
    if (!flines || cmd.line < 1) continue;
    const startIdx = cmd.line - 1;  // 0-indexed
    const snippet = flines.slice(startIdx, Math.min(startIdx + 20, flines.length)).join(' ');
    // Same priority order as CLI option detection:
    //   1. doFoo() / await doFoo() — the strong convention signal
    //   2. await <ident>( or await <obj>.<method>( — generic awaited dispatch
    let handlerName = null;
    const doMatch = snippet.match(/\b(do[_A-Z]\w+)\s*\(|await\s+(do[_A-Z]\w+)\s*\(/);
    if (doMatch) {
      handlerName = doMatch[1] || doMatch[2];
    } else {
      const awaitMatch = snippet.match(/await\s+(?:\w+\.)?(\w+)\s*\(/);
      if (awaitMatch) {
        const candidate = awaitMatch[1];
        const NOISE = /^(?:write|log|warn|error|info|debug|then|catch|stringify|parse|split|join|map|filter|forEach|readFile|readFileSync|writeFile|writeFileSync|exists|existsSync|stat|statSync|mkdir|rmdir|readdir)$/;
        if (!NOISE.test(candidate)) handlerName = candidate;
      }
    }
    if (handlerName) {
      cmd.handler = {
        filepath: cmd.filepath,
        line: cmd.line,
        func: cmd.func,
        handlerFunc: handlerName,
      };
    }
  }

  // Resolve the handler of a tool or command declared in a registry ({ name, description }):
  // the code that runs when it is called. A method or a function-valued key of that name
  // (`async list_files(...) {`, `search: async (q) =>`), or a `case 'name':`, over a comparison on
  // the name (`c.name === "submit_chart"`). The declaring file first, then the same directory;
  // a match elsewhere is not taken. Without this a tool led to the line that describes it.
  {
    const want = new Map();
    for (const c of catalog.commands) {
      if (!c.registry || c.handler || !c.name || c.name.startsWith('/')) continue;
      if (!want.has(c.name)) want.set(c.name, []);
      want.get(c.name).push(c);
    }
    if (want.size) {
      const M_CASE = /\bcase\s+(['"])([^'"]+)\1\s*:/;
      const M_KEY = /^\s*(?:async\s+)?(?:(['"])([^'"]+)\1|([A-Za-z_$][\w$]*))\s*(?:\([^)]*\)\s*\{\s*$|:\s*(?:async\b|function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>))/;
      const M_CMP = /[=!]==?\s*(['"])([^'"]+)\1|(['"])([^'"]+)\3\s*[=!]==?/;
      const dirOf = (p) => p.split(/[\\/]/).slice(0, -1).join('/');
      const found = new Map();   // name -> [{fp, li, tier}]
      const note = (name, fp, li, tier) => { if (!want.has(name)) return; if (!found.has(name)) found.set(name, []); found.get(name).push({ fp, li, tier }); };
      const dirs = new Set([...want.values()].flat().map((c) => dirOf(c.filepath)));
      for (const [fp, flines] of idx.fileLines) {
        if (NOT_CODE_FILE.test(fp) || !dirs.has(dirOf(fp))) continue;
        const mask = GUI_HTML_FILE.test(fp) ? inlineScriptMask(flines) : null;
        for (let li = 0; li < flines.length; li++) {
          const fline = flines[li];
          if (!fline || fline.length > MAX_SCAN_LINE || (mask && !mask[li]) || GUI_COMMENT_LINE.test(fline)) continue;
          let m = M_CASE.exec(fline);
          if (m) note(m[2], fp, li, 0);
          m = M_KEY.exec(fline);
          if (m) note(m[2] || m[3], fp, li, 0);
          if (fline.includes('==')) { m = M_CMP.exec(fline); if (m) note(m[2] || m[4], fp, li, 1); }
        }
      }
      for (const [name, cmds] of want) {
        for (const c of cmds) {
          const list = (found.get(name) || []).filter((x) => !(x.fp === c.filepath && x.li + 1 === c.line));
          if (!list.length) continue;
          list.sort((x, y) => (x.tier - y.tier) || ((y.fp === c.filepath ? 1 : 0) - (x.fp === c.filepath ? 1 : 0))
            || (x.fp < y.fp ? -1 : x.fp > y.fp ? 1 : 0) || (x.li - y.li));
          const h = list[0];
          c.handler = {
            filepath: h.fp, line: h.li + 1,
            // The function the handling code sits in, for display. Not under func: the
            // dependency reports read func as the function that implements the command, and a
            // switch that dispatches thirty tools implements none of them in particular.
            inFunc: idx._findContainingFunctionFromBounds(idx._getFuncBoundaries(h.fp), h.li + 1),
            handlerFunc: null, kind: h.tier === 0 ? 'dispatch' : 'comparison',
          };
        }
      }
    }
  }

  // One row per GUI action name and kind, chosen the same way whatever the file order:
  // the markup that defines the control over a script that mentions it, then path, then line.
  {
    const best = Object.create(null);
    for (const a of catalog.guiActions) {
      if (a.type === 'menu-group') { best[a.name + '|' + a.type + '|' + a.filepath + '|' + a.line] = a; continue; }
      const key = a.name + '|' + a.type;
      const b = best[key];
      if (!b || (a.markup !== b.markup ? a.markup : (a.filepath !== b.filepath ? a.filepath < b.filepath : a.line < b.line))) best[key] = a;
    }
    catalog.guiActions = Object.values(best);
  }

  // Resolve GUI action handlers. One pass gathers every script line that either dispatches
  // on the name (case 'x':, === 'x', a quoted map key 'x':) or selects the control
  // ([data-action="x"]). A line that merely contains the word is not a candidate. A file
  // qualifies if it reads the attribute (dataset.action, data-action) or sits beside the
  // defining file; server-side code that compares against the same word does not. Among the
  // qualifying lines: dispatch over selection, the nearer file, the file that dispatches
  // the most names, then path and line.
  {
    // A control found by id is joined through the script lines that fetch it by that id
    // ('#id', getElementById('id')): a listener attached there, directly or to the variable
    // it is assigned to, handles it; any other mention only uses it.
    const byName = Object.create(null);
    const byId = Object.create(null);
    for (const a of catalog.guiActions) {
      if (a.type === 'menu-group') continue;
      // A <label for> is the control's visible name: it goes before a placeholder or a tooltip, after the control's own text.
      if (a.byId && guiLabelFor[a.filepath + '|' + a.name] && (!a.label || a.labelFrom === 'placeholder' || a.labelFrom === 'title')) {
        a.label = guiLabelFor[a.filepath + '|' + a.name];
        a.labelFrom = 'label';
      }
      ((a.byId ? byId : byName)[a.name] ||= []).push(a);
    }
    const wanted = Object.keys(byName).length + Object.keys(byId).length > 0;
    const attrLines = Object.create(null);   // attribute kind -> script lines that read it
    // A data-* value that is the id of another element (data-copy="left-body") points at
    // what the control acts on; it is not a name a script dispatches on.
    const isTarget = (a) => !a.byId && a.type !== 'action' && a.type !== 'section' && !!byId[a.name];
    const LISTENS =/\??\.addEventListener\s*\(|\.on[a-z]+\s*=(?!=)/;
    const cands = new Map();             // action -> [{fp, li, tier}]
    const reads = Object.create(null);   // fp -> Set of attribute kinds the file reads
    const leads = Object.create(null);   // fp -> number of dispatch lines
    // A reference through a fetch-by-id helper: $("go"); and one whose argument is a variable.
    const helperAlt = [...idHelpers].map((h) => h.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&')).join('|');
    const helperRef = helperAlt ? new RegExp('(?<![\\w$.])(?:' + helperAlt + ')\\(\\s*[\'"`]([\\w-]+)[\'"`]\\s*\\)', 'g') : null;
    const helperVar = new RegExp('(?<![\\w$.])(?:' + (helperAlt ? helperAlt + '|' : '') + 'document\\.getElementById)\\(\\s*([A-Za-z_$][\\w$]*)\\s*\\)');
    if (wanted) {
      for (const [fp, flines] of idx.fileLines) {
        // In an HTML file only its inline script is script; the markup around it is not.
        const scriptMask = GUI_HTML_FILE.test(fp) ? inlineScriptMask(flines) : null;
        if (scriptMask && !scriptMask.includes(true)) continue;
        for (let li = 0; li < flines.length; li++) {
          const fline = flines[li];
          if (!fline || fline.length > MAX_SCAN_LINE || (scriptMask && !scriptMask[li])) continue;
          if (fline.includes('data')) {
            for (const rd of fline.matchAll(/dataset\.([A-Za-z]\w*)|data-([a-z][\w-]*)/g)) {
              const k = rd[1] ? kebab(rd[1]) : rd[2];
              (reads[fp] ||= new Set()).add(k);
              // A generic read (dataset.copy, [data-copy], getAttribute('data-copy')), not a
              // selector for one particular value.
              const next = fline[rd.index + rd[0].length];
              if (!GUI_COMMENT_LINE.test(fline) && (rd[1] || next === ']' || next === "'" || next === '"')) (attrLines[k] ||= []).push({ fp, li });
            }
          }
          if (GUI_COMMENT_LINE.test(fline)) continue;
          if (fline.indexOf("'") < 0 && fline.indexOf('"') < 0 && fline.indexOf('`') < 0) continue;
          let qm;
          const idRefs = [];   // [id, index just past the reference]
          if (fline.includes('#') || fline.includes('getElementById')) {
            GUI_ID_REF.lastIndex = 0;
            while ((qm = GUI_ID_REF.exec(fline))) idRefs.push([qm[1] || qm[2], qm.index + qm[0].length]);
          }
          if (helperRef && fline.includes('(')) {
            helperRef.lastIndex = 0;
            while ((qm = helperRef.exec(fline))) idRefs.push([qm[1], qm.index + qm[0].length]);
          }
          // A listener attached to helper(v) where v runs over a literal array of ids:
          //   for (const id of ["dir", "targets"]) { $(id).addEventListener(...) }
          if (LISTENS.test(fline)) {
            const vm = helperVar.exec(fline);
            if (vm) {
              const v = vm[1].replace(/\$/g, '\\$');
              const loop = new RegExp('for\\s*\\(\\s*(?:const|let|var)\\s+' + v + '\\s+of\\s+\\[([^\\]]*)\\]|\\[([^\\]]*)\\]\\s*\\.forEach\\(\\s*(?:async\\s*)?\\(?\\s*' + v + '\\b');
              for (let j = li; j >= Math.max(0, li - 3); j--) {
                const lm = loop.exec(flines[j] || '');
                if (!lm) continue;
                for (const sm of (lm[1] || lm[2] || '').matchAll(/['"`]([\w-]+)['"`]/g)) idRefs.push([sm[1], vm.index + vm[0].length]);
                break;
              }
            }
          }
          for (const [refId, refEnd] of idRefs) {
            const acts = byId[refId];
            if (!acts) continue;
            const after = fline.slice(refEnd);
            let at = li; let tier = 1;
            if (LISTENS.test(after)) tier = 0;
            else {
              const v = fline.match(/^\s*(?:const|let|var)\s+([\w$]+)\s*=/);
              if (v) {
                const use = new RegExp('(?<![\\w$.])' + v[1].replace(/\$/g, '\\$') + '(?:\\??\\.addEventListener\\s*\\(|\\.on[a-z]+\\s*=(?!=))');
                for (let j = li + 1; j < Math.min(li + 6, flines.length); j++) {
                  if (flines[j] && flines[j].length <= MAX_SCAN_LINE && use.test(flines[j])) { at = j; tier = 0; break; }
                }
              }
            }
            for (const a of acts) {
              if (!cands.has(a)) cands.set(a, []);
              cands.get(a).push({ fp, li: at, tier, byId: true });
            }
          }
          GUI_QUOTED.lastIndex = 0;
          while ((qm = GUI_QUOTED.exec(fline))) {
            const acts = byName[qm[2]];
            if (!acts) continue;
            const before = fline.slice(0, qm.index);
            const after = fline.slice(qm.index + qm[0].length);
            const sel = before.match(/data-([a-z][\w-]*)=$/);
            let tier = -1;
            if (sel) tier = 1;
            else if (/\bcase\s*$/.test(before) && /^\s*:/.test(after)) tier = 0;
            else if (/[=!]==?\s*$/.test(before) || /^\s*[=!]==?/.test(after)) tier = 0;
            else if (/^\s*:(?!:)/.test(after) && /(?:^|[{,])\s*$/.test(before)) tier = 0;
            if (tier < 0) continue;
            for (const a of acts) {
              if (sel && sel[1] !== a.type) continue;
              if (isTarget(a)) continue;
              if (fp === a.filepath && li + 1 === a.line && tier === 1) continue;
              if (!cands.has(a)) cands.set(a, []);
              cands.get(a).push({ fp, li, tier });
            }
            if (tier === 0) leads[fp] = (leads[fp] || 0) + 1;
          }
        }
      }
    }
    // The call a dispatch line leads to: on the line, or in the case body under it. Only a
    // call made at statement level counts, not one passed as an argument to another call
    // (`api.list({ n: getMaxResults() })` names nothing), and not a one- or two-letter helper.
    const callIn = (flines, li) => {
      const re = /(?<![.\w$])([A-Za-z_$][\w$]*)\s*\(/g;
      let depth = 0;
      for (let j = li; j < Math.min(li + 20, flines.length); j++) {
        let text = flines[j] || '';
        if (text.length > MAX_SCAN_LINE) continue;
        if (j > li && (/^\s*(?:case\b|default\s*:)/.test(text) || (text.trim() && text.search(/\S/) < flines[li].search(/\S/)))) break;
        if (j === li) text = text.replace(/^.*\bcase\b[^:]*:/, '');
        text = text.replace(/\s\/\/.*$/, '');   // a trailing comment calls nothing
        const depthAt = new Array(text.length + 1);
        for (let k = 0; k < text.length; k++) {
          depthAt[k] = depth;
          const ch = text[k];
          if (ch === '(') depth++;
          else if (ch === ')') depth = Math.max(0, depth - 1);
        }
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(text))) {
          if (depthAt[m.index] === 0 && m[1].length > 2 && knownFuncs.has(m[1]) && !CALL_NOISE.test(m[1])) return m[1];
        }
        if (j > li && depth === 0 && /^\s*(?:break\b|return\b)/.test(text)) break;
      }
      return null;
    };
    // The function a listener line runs: the one passed by name, else the first call in its body.
    let listenerNamed = false;   // set by listenerCall: the function was passed by name, not read from a body
    const listenerCall = (flines, li) => {
      const line = flines[li] || '';
      const named = line.match(/addEventListener\s*\(\s*['"][\w-]+['"]\s*,\s*([A-Za-z_$][\w$]*)\s*[,)]/) || line.match(/\.on[a-z]+\s*=\s*([A-Za-z_$][\w$]*)\s*;?\s*$/);
      listenerNamed = !!(named && knownFuncs.has(named[1]));
      if (listenerNamed) return named[1];
      const arrow = line.search(/=>|\bfunction\b/);
      if (arrow < 0) return null;
      const body = [line.slice(arrow).replace(/^(?:=>\s*\{?|function\s*\([^)]*\)\s*\{?)/, '')];
      const indent = line.search(/\S/);
      for (let j = li + 1; j < Math.min(li + 20, flines.length); j++) {
        const t = flines[j] || '';
        if (t.trim() && t.search(/\S/) <= indent) break;
        body.push(t);
      }
      return callIn(body, 0);
    };
    for (const [a, list] of cands) {
      const ok = list
        .map((c) => ({ ...c, near: sharedDirs(c.fp, a.filepath), reads: c.byId || !!(reads[c.fp] && reads[c.fp].has(a.type)) }))
        .filter((c) => c.reads || c.near > 0);
      if (!ok.length) continue;
      ok.sort((x, y) => (x.tier - y.tier) || (y.near - x.near) || ((y.reads ? 1 : 0) - (x.reads ? 1 : 0))
        || ((leads[y.fp] || 0) - (leads[x.fp] || 0)) || (x.fp < y.fp ? -1 : x.fp > y.fp ? 1 : 0) || (x.li - y.li));
      const c = ok[0];
      listenerNamed = false;
      a.handler = {
        filepath: c.fp, line: c.li + 1,
        func: idx._findContainingFunctionFromBounds(idx._getFuncBoundaries(c.fp), c.li + 1),
        handlerFunc: c.tier !== 0 ? null : c.byId ? listenerCall(idx.fileLines.get(c.fp), c.li) : callIn(idx.fileLines.get(c.fp), c.li),
        kind: c.tier === 0 ? 'dispatch' : 'selector',
      };
      if (listenerNamed) a.handler.named = true;
    }
    // A control named by a data-* attribute that nothing dispatches on by value: point at
    // the nearest script line that reads the attribute, where all such controls are handled.
    for (const a of catalog.guiActions) {
      if (a.handler || a.byId || a.type === 'menu-group' || !attrLines[a.type]) continue;
      const c = attrLines[a.type]
        .map((x) => ({ ...x, near: sharedDirs(x.fp, a.filepath) }))
        .filter((x) => x.fp !== a.filepath && x.near > 0)
        .sort((x, y) => (y.near - x.near) || (x.fp < y.fp ? -1 : x.fp > y.fp ? 1 : 0) || (x.li - y.li))[0];
      if (!c) continue;
      a.handler = { filepath: c.fp, line: c.li + 1, func: idx._findContainingFunctionFromBounds(idx._getFuncBoundaries(c.fp), c.li + 1), handlerFunc: null, kind: 'selector' };
    }
    // The chain past the control (#372): what a route calls on the server, and which route a
    // control's handler sends. Both are read from the code as written and neither is guessed:
    // a handler with no route string in reach is marked noRoute, which says only that.
    {
      // The lines of the block a line opens: on until the indentation returns.
      const blockFrom = (flines, li, cap = 400) => {
        const out = [li];
        const indent = (flines[li] || '').search(/\S/);
        for (let j = li + 1; j < Math.min(li + cap, flines.length); j++) {
          const t = flines[j] || '';
          if (t.trim() && t.search(/\S/) <= indent) break;
          out.push(j);
        }
        return out;
      };
      // Functions called at statement level in a block, in order, up to max.
      const callsIn = (flines, lis, max, skipTo = 0) => {
        const re = /(?<![.\w$])([A-Za-z_$][\w$]*)\s*\(/g;
        const names = [];
        let depth = 0;
        for (const j of lis) {
          let text = flines[j] || '';
          if (text.length > MAX_SCAN_LINE) continue;
          if (j === lis[0] && skipTo) text = text.slice(skipTo);
          text = text.replace(/\s\/\/.*$/, '');
          const depthAt = new Array(text.length + 1);
          for (let k = 0; k < text.length; k++) {
            depthAt[k] = depth;
            if (text[k] === '(') depth++;
            else if (text[k] === ')') depth = Math.max(0, depth - 1);
          }
          re.lastIndex = 0;
          let m;
          while ((m = re.exec(text))) {
            if (depthAt[m.index] === 0 && m[1].length > 2 && knownFuncs.has(m[1]) && !CALL_NOISE.test(m[1]) && !names.includes(m[1])) {
              names.push(m[1]);
              if (names.length >= max) return names;
            }
          }
          depth = 0;   // a call left open at a line's end does not hide the next statement
        }
        return names;
      };
      const routeAt = new Map();
      for (const r of catalog.routes) {
        const flines = idx.fileLines.get(r.filepath) || [];
        const text = flines[r.line - 1] || '';
        const at = text.indexOf(r.path);
        if (r.direct && knownFuncs.has(r.direct.split('.').pop())) r.serverFuncs = [r.direct.split('.').pop()];
        else {
          const named = at < 0 ? null : text.slice(at + r.path.length).match(/^['"]\s*,\s*([A-Za-z_$][\w$]*)\s*\)?\s*;?\s*$/);
          // routes['/api/x'] = factory('listX', SPEC): the route is what the factory returns. The call
          // is shown as written, with its first literal argument, which is what tells one such route
          // from the next. That the string names a function is not assumed.
          const made = at < 0 ? null : text.slice(at + r.path.length).match(/^['"]\s*\]\s*=\s*([A-Za-z_$][\w$]*)\(\s*(?:(['"])([^'"]*)\2\s*([,)]))?/);
          r.serverFuncs = named && knownFuncs.has(named[1]) ? [named[1]]
            : made && knownFuncs.has(made[1]) ? [made[1]]
            : null;
          if (made && knownFuncs.has(made[1]) && made[3] != null) r.serverCall = made[1] + "('" + made[3] + "'" + (made[4] === ',' ? ', …' : '') + ')';
          if (!r.serverFuncs) r._calls = callsIn(flines, blockFrom(flines, r.line - 1, 80), 12, at < 0 ? 0 : at + r.path.length + 1);
        }
        if (!routeAt.has(r.path)) routeAt.set(r.path, r);
      }
      // A function that a quarter or more of a file's routes call (four at least) is plumbing
      // (reading the query, sending the reply), not what any one route is for: it is not named.
      {
        const perFile = Object.create(null);
        for (const r of catalog.routes) (perFile[r.filepath] ||= []).push(r);
        for (const list of Object.values(perFile)) {
          const uses = Object.create(null);
          for (const r of list) for (const n of (r._calls || [])) uses[n] = (uses[n] || 0) + 1;
          const many = Math.max(4, Math.ceil(list.length / 4));
          for (const r of list) {
            if (!r._calls) continue;
            r.serverFuncs = r._calls.filter((n) => uses[n] < many).slice(0, 3);
            delete r._calls;
          }
        }
      }
      // Where a function the index knows starts: the same file first.
      const funcStart = (name, nearFp) => {
        const look = (fp) => {
          for (const [full, d] of Object.entries((idx.functionIndex || {})[fp] || {})) {
            if (full.replace(/@\d+$/, '').split('.').pop() === name && d && d.start > 0) return { fp, li: d.start - 1 };
          }
          return null;
        };
        const here = look(nearFp);
        if (here) return here;
        for (const fp of Object.keys(idx.functionIndex || {})) {
          if (fp === nearFp || sharedDirs(fp, nearFp) === 0 && fp.split(/[\\/]/).length > 1) continue;
          const hit = look(fp);
          if (hit) return hit;
        }
        return null;
      };
      // A page that builds its paths from short names gives no route string to read:
      //   export const api = {
      //     async get(endpoint, params) { ... fetch(a template: /api/ then the endpoint) ... },
      //     stats: (p) => api.get('stats', p),
      //   };
      // Read from the object itself: a member that calls fetch and holds a path template whose
      // first hole is its own first parameter is a sender (its prefix: /api/); a member whose
      // value calls a sender with a string literal builds prefix + literal. A call OBJ.member(
      // then sends that path, when the path is a route the catalog holds and the object is
      // declared under that name in the same directory tree. Nothing is matched by method name alone.
      const memberRoute = new Map();   // 'api.stats' -> { path, fp }
      const senderOf = new Map();      // 'api.get'   -> { prefix, fp }
      if (catalog.guiActions.some((a) => a.handler && a.handler.kind === 'dispatch') && routeAt.size) {
        const OBJ_OPEN = /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*\{\s*$/;
        const METHOD = /^\s+(?:async\s+)?([A-Za-z_$][\w$]*)\s*\(\s*([A-Za-z_$][\w$]*)?[^)]*\)\s*\{\s*$/;
        const WRAP = /^\s+([A-Za-z_$][\w$]*)\s*:\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)\(\s*(['"])([^'"]+)\4/;
        const HOLE = new RegExp(BT_CH + '(\\/[^' + BT_CH + '$\\s]*)\\$\\{\\s*([A-Za-z_$][\\w$]*)\\s*\\}');
        const wraps = [];
        for (const [fp, flines] of idx.fileLines) {
          if (NOT_CODE_FILE.test(fp)) continue;
          const mask = GUI_HTML_FILE.test(fp) ? inlineScriptMask(flines) : null;
          let obj = null;
          for (let li = 0; li < flines.length; li++) {
            const t = flines[li];
            if (!t || t.length > MAX_SCAN_LINE || (mask && !mask[li])) continue;
            if (!obj) { const om = OBJ_OPEN.exec(t); if (om) obj = om[1]; continue; }
            if (/^\}/.test(t)) { obj = null; continue; }
            const wm = WRAP.exec(t);
            if (wm) { if (wm[2] === obj) wraps.push({ obj, key: wm[1], sender: wm[3], lit: wm[5], fp }); continue; }
            const mm = METHOD.exec(t);
            if (!mm || !mm[2]) continue;
            const body = blockFrom(flines, li, 60).map((j) => flines[j] || '').join('\n');
            if (!/\bfetch\s*\(/.test(body)) continue;
            const hm = HOLE.exec(body);
            if (hm && hm[2] === mm[2]) senderOf.set(obj + '.' + mm[1], { prefix: hm[1], fp });
          }
        }
        for (const w of wraps) {
          const sd = senderOf.get(w.obj + '.' + w.sender);
          if (!sd || sd.fp !== w.fp) continue;
          const p = sd.prefix + w.lit;
          if (routeAt.has(p)) memberRoute.set(w.obj + '.' + w.key, { path: p, fp: w.fp });
        }
      }
      const dirOfFile = (p) => p.split(/[\\/]/).slice(0, -1).join('/');
      const sameTree = (x, y) => x === y || dirOfFile(x) === dirOfFile(y) || sharedDirs(x, y) > 0;
      const MEMBER_CALL = /(?<![\w$.])([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)\(\s*(?:(['"])([^'"]+)\3)?/g;
      const memberSend = (t, fp) => {
        if (!memberRoute.size && !senderOf.size) return null;
        MEMBER_CALL.lastIndex = 0;
        let m;
        while ((m = MEMBER_CALL.exec(t))) {
          const key = m[1] + '.' + m[2];
          const mr = memberRoute.get(key);
          if (mr && sameTree(mr.fp, fp)) return { path: mr.path, by: key };
          const sd = senderOf.get(key);
          if (sd && m[4] && sameTree(sd.fp, fp) && routeAt.has(sd.prefix + m[4])) return { path: sd.prefix + m[4], by: key };
        }
        return null;
      };
      const ROUTE_STR = /(['"`])(\/[^'"`\s?#$]*)(?:[?#][^'"`]*)?\1/g;
      // The first route a block sends: a known route's path as a string, or the path handed to fetch().
      // Failing that, the same in a function the block calls or passes by name, two steps at most.
      const sendIn = (fp, flines, lis, depth, seen) => {
        // Every distinct route the block sends, in order. The handler's own block gives its
        // first, with a count of the rest. A function the handler calls gives a route only when
        // it sends exactly one: a function that sends one of several (a loader that switches on
        // the open section) does not say which, and the first in it would be a false answer.
        const hits = [];
        const add = (h) => { if (!hits.some((x) => x.path === h.path)) hits.push(h); };
        for (const j of lis) {
          const t = flines[j] || '';
          if (t.length > MAX_SCAN_LINE) continue;
          if (t.indexOf('/') >= 0) {
            ROUTE_STR.lastIndex = 0;
            let m;
            while ((m = ROUTE_STR.exec(t))) {
              if (m[2].length > 1 && (routeAt.has(m[2]) || /\bfetch\s*\(\s*$/.test(t.slice(0, m.index)))) add({ path: m[2], filepath: fp, line: j + 1, via: null });
            }
          }
          if (t.indexOf('.') >= 0 && !GUI_COMMENT_LINE.test(t)) {
            const ms = memberSend(t, fp);
            if (ms) add({ path: ms.path, by: ms.by, filepath: fp, line: j + 1, via: null });
          }
        }
        if (hits.length && depth === 0) return { ...hits[0], rest: hits.slice(1), holder: { fp, flines, lis } };
        if (hits.length === 1) return { ...hits[0], holder: { fp, flines, lis } };
        if (hits.length > 1) return { many: hits.length, filepath: fp, line: hits[0].line, via: null };
        if (depth >= 2) return null;
        for (const j of lis) {
          const t = flines[j] || '';
          if (t.length > MAX_SCAN_LINE) continue;
          for (const m of t.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)\s*(?=[(,)])/g)) {
            const n = m[1];
            if (n.length < 3 || seen.has(n) || !knownFuncs.has(n) || CALL_NOISE.test(n)) continue;
            seen.add(n);
            const def = funcStart(n, fp);
            if (!def || (def.fp === fp && lis.includes(def.li))) continue;
            const dl = idx.fileLines.get(def.fp) || [];
            const r = sendIn(def.fp, dl, blockFrom(dl, def.li), depth + 1, seen);
            if (r) return { ...r, via: r.via || n };   // the function that holds the route string
          }
        }
        return null;
      };
      // A second route (#372): the code that holds the first route may also call a function that
      // sends another (a send function that streams through a helper). Only a call that is a
      // statement of that code counts, and only a route the called function sends as a statement
      // of its own. A function passed as a callback, or called inside one, runs on some later
      // event (a click on a row of the list just drawn) and is not what this control does.
      const levelsOf = (flines, lis) => {
        // paren depth before each character, carried across lines; base = the depth of the block's statements
        const depthAt = new Map();
        let depth = 0;
        for (const j of lis) {
          const t = flines[j] || '';
          const arr = new Array(t.length + 1);
          for (let k = 0; k < t.length; k++) {
            arr[k] = depth;
            if (t[k] === '(') depth++;
            else if (t[k] === ')') depth = Math.max(0, depth - 1);
          }
          arr[t.length] = depth;
          depthAt.set(j, arr);
        }
        let base = 0;
        if (lis.length > 1) base = depthAt.get(lis[1])[0];
        else {
          const t = flines[lis[0]] || '';
          const open = t.search(/=>|\{/);
          base = open < 0 ? 0 : depthAt.get(lis[0])[open];
        }
        // A function declared or assigned inside the block (a nested declaration, x.onclick = () => {)
        // runs when it is called, not as a statement of the block: its lines are left out, and on
        // any line what follows an arrow or the word function is too.
        const cut = new Map();
        let nestIndent = -1;
        for (let k = 1; k < lis.length; k++) {
          const j = lis[k];
          const t = flines[j] || '';
          const ind = t.search(/\S/);
          if (nestIndent >= 0) {
            if (!t.trim() || ind > nestIndent) { cut.set(j, 0); continue; }
            nestIndent = -1;
          }
          const fnAt = t.search(/=>|\bfunction\b/);
          if (fnAt >= 0) {
            cut.set(j, fnAt);
            if (/\{\s*$/.test(t)) nestIndent = ind;
          }
        }
        return { depthAt, base, cut };
      };
      const statementRoutes = (fp, flines, lis) => {
        const { depthAt, base, cut } = levelsOf(flines, lis);
        const live = (j, at) => !cut.has(j) || at < cut.get(j);
        const out = [];
        for (const j of lis.slice(lis.length > 1 ? 1 : 0)) {
          const t = flines[j] || '';
          if (t.length > MAX_SCAN_LINE || GUI_COMMENT_LINE.test(t)) continue;
          const d = depthAt.get(j);
          ROUTE_STR.lastIndex = 0;
          let m;
          while ((m = ROUTE_STR.exec(t))) {
            if (live(j, m.index) && d[m.index] <= base + 1 && m[2].length > 1 && (routeAt.has(m[2]) || /\bfetch\s*\(\s*$/.test(t.slice(0, m.index)))) out.push({ path: m[2], filepath: fp, line: j + 1 });
          }
          MEMBER_CALL.lastIndex = 0;
          while ((m = MEMBER_CALL.exec(t))) {
            if (d[m.index] !== base || !live(j, m.index)) continue;
            const key = m[1] + '.' + m[2];
            const mr = memberRoute.get(key);
            const sd = senderOf.get(key);
            if (mr && sameTree(mr.fp, fp)) out.push({ path: mr.path, by: key, filepath: fp, line: j + 1 });
            else if (sd && m[4] && sameTree(sd.fp, fp) && routeAt.has(sd.prefix + m[4])) out.push({ path: sd.prefix + m[4], by: key, filepath: fp, line: j + 1 });
          }
        }
        return out;
      };
      const statementCalls = (flines, lis) => {
        const { depthAt, base, cut } = levelsOf(flines, lis);
        const names = [];
        for (const j of lis.slice(lis.length > 1 ? 1 : 0)) {
          const t = flines[j] || '';
          if (t.length > MAX_SCAN_LINE || GUI_COMMENT_LINE.test(t)) continue;
          const d = depthAt.get(j);
          for (const m of t.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)\s*\(/g)) {
            if (d[m.index] === base && (!cut.has(j) || m.index < cut.get(j)) && m[1].length > 2 && knownFuncs.has(m[1]) && !CALL_NOISE.test(m[1]) && !names.includes(m[1])) names.push(m[1]);
          }
        }
        return names;
      };
      const MAX_ROUTES_SHOWN = 3;
      for (const a of catalog.guiActions) {
        const h = a.handler;
        if (!h || h.kind !== 'dispatch') continue;
        const flines = idx.fileLines.get(h.filepath) || [];
        const r = sendIn(h.filepath, flines, blockFrom(flines, h.line - 1), 0, new Set());
        if (!r) { if (a.byId) a.noRoute = true; continue; }
        if (r.many) { a.routeMany = { count: r.many, via: r.via, filepath: r.filepath, line: r.line }; continue; }
        const routeOf = (x) => {
          const sr = routeAt.get(x.path);
          const o = { path: x.path, filepath: x.filepath, line: x.line, via: x.via || null,
            server: sr ? { filepath: sr.filepath, line: sr.line, funcs: sr.serverFuncs || [] } : null };
          if (x.by) o.by = x.by;
          if (sr && sr.serverCall) o.server.call = sr.serverCall;
          return o;
        };
        a.route = routeOf(r);
        // The other routes: the rest of the handler's own code, then those of the functions the
        // holding code calls as statements.
        const others = (r.rest || []).slice();
        if (r.holder) {
          for (const n of statementCalls(r.holder.flines, r.holder.lis)) {
            const def = funcStart(n, r.holder.fp);
            if (!def || (def.fp === r.holder.fp && r.holder.lis.includes(def.li))) continue;
            const dl = idx.fileLines.get(def.fp) || [];
            for (const x of statementRoutes(def.fp, dl, blockFrom(dl, def.li))) others.push({ ...x, via: n });
          }
        }
        const also = [];
        for (const x of others) if (x.path !== r.path && !also.some((y) => y.path === x.path)) also.push(x);
        if (also.length) {
          a.route.also = also.slice(0, MAX_ROUTES_SHOWN - 1).map(routeOf);
          if (also.length > MAX_ROUTES_SHOWN - 1) a.route.more = also.length - (MAX_ROUTES_SHOWN - 1);
        }
        // A listener that sends the route from its own body is itself the handler: the first
        // function it happens to call (a status line, the sender) is not.
        if (h.handlerFunc && !r.via) h.handlerFunc = null;
      }
    }
    // A function read from the body of the handling code (its first call) and so read for four or
    // more controls is a shared helper (a list renderer, a pane switch), not the handler of any
    // of them: it is not named, and the row keeps its own line. A function passed to a listener
    // by name is the handler however many controls share it. The second call in a body is not
    // promoted: position does not say which call is the handler.
    {
      const uses = Object.create(null);
      for (const a of catalog.guiActions) {
        const h = a.handler;
        if (h && h.handlerFunc && !h.named) uses[h.handlerFunc] = (uses[h.handlerFunc] || 0) + 1;
      }
      for (const a of catalog.guiActions) {
        const h = a.handler;
        if (h && h.handlerFunc && !h.named && uses[h.handlerFunc] >= 4) { h.sharedHelper = h.handlerFunc; h.handlerFunc = null; }
      }
    }
    // An element that is not a control by its tag is one only if a script listens on it.
    catalog.guiActions = catalog.guiActions.filter((a) => !a.needsListener || (a.handler && a.handler.kind === 'dispatch'));
  }

  // What the GUI list could not see. Answered from the index alone, as the imports
  // report's HTML note is: an archive build records the extensions it skipped; otherwise,
  // scripts that drive a page with no markup in the index get the conditional form.
  {
    const skipped = idx.skippedExtensions || {};
    const nSkipped = ['.html', '.htm', 'html', 'htm'].reduce((n, k) => n + (Number(skipped[k]) || 0), 0);
    let hasHtml = false;
    for (const fp of idx.fileLines.keys()) if (GUI_HTML_FILE.test(fp)) { hasHtml = true; break; }
    const rebuild = 'rebuild with --build-index <source> --index-path <index> --add-extensions .html,.htm';
    if (nSkipped) {
      catalog.guiNote = nSkipped + ' HTML file(s) were not indexed at build (not in the default extensions), so the controls they define were not read; ' + rebuild + '.';
    } else if (!hasHtml && (guiSeen.dom || catalog.guiActions.some((a) => a.type !== 'menu-group'))) {
      const listed = catalog.guiActions.some((a) => a.type !== 'menu-group');
      catalog.guiNote = 'No HTML in this index, though scripts in it drive a page: controls defined in markup were not read' +
        (listed ? ', and each name listed here was seen only in a script. ' : '. ') +
        'If the source has HTML, ' + rebuild + '.';
    } else {
      catalog.guiNote = null;
    }
  }

  // Resolve Win32 MENUITEM handlers: find case IDM_*: in C++ dispatch functions
  for (const cmd of catalog.commands) {
    if (cmd.type !== 'menu') continue;
    const cmdId = cmd.name; // e.g. IDM_EDIT_PASTE
    for (const [fp, flines] of idx.fileLines) {
      if (fp === cmd.filepath) continue; // skip the .rc file
      for (let li = 0; li < flines.length; li++) {
        if (!flines[li] || flines[li].length > MAX_SCAN_LINE) continue;
        if (flines[li].includes('case ' + cmdId + ':') || flines[li].includes('case ' + cmdId + ' :')) {
          const handlerFunc = idx._findContainingFunctionFromBounds(
            idx._getFuncBoundaries(fp), li + 1
          );
          cmd.handler = {
            filepath: fp, line: li + 1,
            func: handlerFunc,
          };
          break;
        }
      }
      if (cmd.handler) break;
    }
  }

  // Deduplicate CLI options: group by name, keep all source files
  const optGroups = Object.create(null);
  for (const opt of catalog.cliOptions) {
    const key = opt.name;
    if (!optGroups[key]) {
      optGroups[key] = { ...opt, sources: [{ filepath: opt.filepath, line: opt.line }] };
    } else {
      optGroups[key].sources.push({ filepath: opt.filepath, line: opt.line });
      // Prefer the one with a handler
      if (opt.handler && !optGroups[key].handler) {
        optGroups[key].handler = opt.handler;
      }
      // Prefer the one with help text
      if (opt.help && !optGroups[key].help) {
        optGroups[key].help = opt.help;
      }
    }
  }
  catalog.cliOptions = Object.values(optGroups);

  // Deduplicate commands: group by name, keep distinct source locations
  const cmdGroups = Object.create(null);
  for (const cmd of catalog.commands) {
    const key = cmd.name;
    if (!cmdGroups[key]) {
      cmdGroups[key] = { ...cmd, sources: [{ filepath: cmd.filepath, line: cmd.line, func: cmd.func }] };
    } else {
      // Only add if from a different file
      const existing = cmdGroups[key].sources;
      if (!existing.some(s => s.filepath === cmd.filepath && s.line === cmd.line)) {
        existing.push({ filepath: cmd.filepath, line: cmd.line, func: cmd.func });
      }
    }
  }
  catalog.commands = Object.values(cmdGroups);

  // Deduplicate routes and GUI actions similarly
  const routeGroups = Object.create(null);
  for (const r of catalog.routes) {
    if (!routeGroups[r.path]) routeGroups[r.path] = r;
  }
  catalog.routes = Object.values(routeGroups);

  // (GUI actions were reduced to one row per name and kind before their handlers were resolved.)

  // Assign tiers to commands:
  // primary = looks like a user-facing command (has action-like description, slash-command, etc.)
  // secondary = case values, config data, signal docs, package metadata
  for (const cmd of catalog.commands) {
    const name = cmd.name || '';
    const desc = cmd.description || '';

    // Start with: has description or is a slash-command → candidate for primary
    if (!desc && !name.startsWith('/') && !cmd.help) {
      cmd.tier = 'secondary';
      continue;
    }

    // Demote non-command patterns to secondary:
    // Unix signals (SIGALRM, SIGINT, etc.)
    if (/^SIG[A-Z]{2,}$/.test(name)) { cmd.tier = 'secondary'; continue; }
    // ALL_CAPS names without descriptions (constants, placeholders like FILE, VERSION)
    // But keep if type is 'menu' (Win32 MENUITEM with IDM_ name + menu text description)
    if (/^[A-Z][A-Z0-9_ ]+$/.test(name) && cmd.type !== 'menu') { cmd.tier = 'secondary'; continue; }
    // AWS regions and config
    if (/^aws\b/.test(name) && (/region|Cape Town|Germany/i.test(desc))) { cmd.tier = 'secondary'; continue; }
    // Package/library metadata
    if (/\b(SDK|Client for|Library for|Module for|HTTP client|processing)\b/i.test(desc)) { cmd.tier = 'secondary'; continue; }
    // Package names starting with @ (npm scoped packages)
    if (name.startsWith('@')) { cmd.tier = 'secondary'; continue; }
    // Names that start with -- (embedded tool CLI options, not commands)
    if (name.startsWith('--')) { cmd.tier = 'secondary'; continue; }
    // Filesystem/URL paths detected as slash commands (/tmp, /var, /proc, /dev, /mnt, /v1, etc.)
    if (name.startsWith('/') && /^\/(?:tmp|var|proc|dev|mnt|usr|etc|sys|opt|bin|lib|home|root|private|callback|v\d)$/i.test(name)) { cmd.tier = 'secondary'; continue; }
    // Single-word generic parameter names (command, count, duration, definition, etc.)
    if (/^[a-z]+$/.test(name) && name.length <= 10 && /^(command|count|duration|definition|install|timeout|files|find)$/.test(name) && !name.startsWith('/')) {
      // Only demote if the description doesn't sound like a user-facing action
      if (!/^(Create|Show|List|Manage|Set|Get|Open|Clear|Enable|Toggle|View|Run|Submit|Export|Import|Search|Configure)\b/.test(desc)) {
        cmd.tier = 'secondary'; continue;
      }
    }

    cmd.tier = 'primary';
  }

  // Sort each section (primary first, then alphabetical within tier)
  catalog.cliOptions.sort((a, b) => a.name.localeCompare(b.name));
  catalog.commands.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier === 'primary' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  catalog.routes.sort((a, b) => a.path.localeCompare(b.path));
  catalog.guiActions.sort((a, b) => a.name.localeCompare(b.name) || a.type.localeCompare(b.type));

  if (showProgress) {
    console.log(catalogSummaryLine(catalog));
  }

  _catalogCache.set(idx, catalog);
  return catalog;
}
