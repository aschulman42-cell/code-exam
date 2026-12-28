// Copyright (c) 2026 Andrew Schulman. All rights reserved.
// test_bom_catalog.js — --bom --platform-catalog: externals a catalogued library provides are classed "platform"; --all-headers catalogues a whole header tree
//
// bom-classify-from-platform-catalog (2026-12-27). The files below are written
// by hand for the test. What happens on real code (the Windows samples against
// a Windows SDK catalog, ExoPlayer against an Android one) is recorded in
// docs/CODEEXAM_KNOWN_LIMITATIONS.md.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { classifyImports, bomReport, bomSurface, platformAskable } from '../src/core/imports.js';
import { cCatalogEntries, classifyCAgainstCatalog, WHOLE_TREE_WHY } from '../src/core/exports-c.js';
import { buildCatalogEntry, mergeCatalog, catalogPlatformClassifier, CATALOG_VERSION } from '../src/core/import-join.js';

const CE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function fakeIndex(files, indexPath = '.fake') {
  const fileLines = new Map();
  for (const [fp, text] of Object.entries(files)) fileLines.set(fp, text.split('\n'));
  return { fileLines, indexPath, files: fileLines, functionIndex: {} };
}

/** A platform's header tree: nothing in it carries an export marker, and one header has a system name. */
function sdk() {
  return {
    'Kit/um/widget.h': '#pragma once\nint WidgetOpen(void);\n',
    'Kit/um/Gadget.h': '#pragma once\nint GadgetOpen(void);\n',
    'Kit/um/windows.h': '#pragma once\n#include "widget.h"\n',
    'Kit/shared/basics.h': '#pragma once\ntypedef int BASIC;\n',
    'Kit/shared/marked.h': '#pragma once\n__declspec(dllimport) int Marked(void);\n',
  };
}

/** A program that uses it, and a few things the platform does not provide. */
function app() {
  return {
    'app/main.c': [
      '#include <windows.h>',
      '#include <widget.h>',
      '#include <Widget.h>',
      '#include <WIDGET.H>',
      '#include <gadget.h>',
      '#include <basics.h>',
      '#include <elsewhere.h>',
      '#include <stdio.h>',
      '#include "local.h"',
      '#pragma comment(lib, "widget.lib")',
      'int main(void) { return 0; }',
    ].join('\n'),
    'app/other.c': '#include <Widget.h>\n#include <Widget.h>\n#include <Elsewhere.h>\n',
    'app/local.h': '#pragma once\n',
  };
}

const catalogOf = (index, opts = {}) => { const c = { version: CATALOG_VERSION, libraries: {} }; mergeCatalog(c, buildCatalogEntry(index, { indexName: index.indexPath, ...opts })); return c; };

describe('a whole header tree in the catalog (--all-headers)', () => {
  const sdkIndex = fakeIndex(sdk(), '.sdk');

  it('by default only a header with a marker or a published location is listed', () => {
    const libs = cCatalogEntries(sdkIndex, { indexName: '.sdk' });
    const all = Object.values(libs).flatMap((e) => Object.keys(e.headers));
    assert.deepEqual(all, ['marked.h']);
  });

  it('with allHeaders every header is listed, the unmarked ones as published on that say-so, and the entry says it is a whole tree', () => {
    const libs = cCatalogEntries(sdkIndex, { indexName: '.sdk', allHeaders: true });
    assert.deepEqual(Object.keys(libs).sort(), ['c:.sdk/shared', 'c:.sdk/um']);
    const um = libs['c:.sdk/um'];
    assert.equal(um.wholeTree, true);
    assert.deepEqual(Object.keys(um.headers).sort(), ['Gadget.h', 'widget.h', 'windows.h']);
    assert.deepEqual([um.headers['widget.h'].tier, um.headers['widget.h'].why], ['promoted', WHOLE_TREE_WHY]);
    const marked = libs['c:.sdk/shared'].headers['marked.h'];
    assert.equal(marked.tier, 'declared', 'a marked header keeps its own evidence');
    assert.match(marked.why, /carries an export marker/);
    assert.equal(um.exportCount, 3);
  });

  it('a system name (windows.h) is answered by a whole tree and by nothing else', () => {
    const whole = catalogOf(sdkIndex, { allHeaders: true });
    const v = classifyCAgainstCatalog(whole, { lang: 'c', module: 'windows.h' });
    assert.deepEqual([v.verdict, v.header], ['resolved', 'Kit/um/windows.h']);
    // The same header in an ordinary codebase, published under include/: its own copy, not the platform's.
    const copy = catalogOf(fakeIndex({ 'proj/include/windows.h': '#pragma once\n', 'proj/include/api.h': '#pragma once\n' }, '.proj'));
    assert.ok(copy.libraries['c:.proj/include'].headers['windows.h'], 'it is catalogued');
    assert.equal(classifyCAgainstCatalog(copy, { lang: 'c', module: 'windows.h' }), null);
    assert.equal(classifyCAgainstCatalog(copy, { lang: 'c', module: 'api.h' }).verdict, 'resolved');
  });
});

describe('the bill of materials with a catalog', () => {
  const whole = catalogOf(fakeIndex(sdk(), '.sdk'), { allHeaders: true });
  const platform = catalogPlatformClassifier(whole, { file: 'sdk.json' });
  const user = fakeIndex(app(), '.app');

  it('without a catalog nothing is platform, and the report counts what a catalog could be asked about', () => {
    const { rows, summary } = classifyImports(user);
    assert.equal(summary.platform, undefined);
    assert.equal(summary.external, 10, 'eight angle includes not on a list, one linker input... and windows.h and stdio.h are stdlib');
    assert.equal(platformAskable(rows), 9, 'the linker input is not something a header catalog answers');
    assert.equal(bomReport(user).platform, null);
    assert.equal(bomReport(user).platformAskable, 9);
  });

  it('an external include that a catalogued library publishes becomes platform, with the library and its index as the reason', () => {
    const { rows, summary } = classifyImports(user, { platform });
    assert.equal(summary.platform, 7);
    assert.equal(summary.external, 3, 'elsewhere.h twice, and the linker input');
    const w = rows.find((r) => r.module === 'widget.h');
    assert.deepEqual([w.cls, w.platformLibrary, w.platformIndex], ['platform', 'um', '.sdk']);
    assert.equal(w.clsSource, '`Kit/um/widget.h` of `um`, catalogued from .sdk');
  });

  it('what a built-in list already placed is left where it was', () => {
    const { rows, summary } = classifyImports(user, { platform });
    assert.equal(rows.find((r) => r.module === 'windows.h').cls, 'stdlib');
    assert.equal(rows.find((r) => r.module === 'stdio.h').cls, 'stdlib');
    const plain = classifyImports(user).summary;
    for (const k of ['internal', 'stdlib', 'third-party', 'vendored']) assert.equal(summary[k], plain[k], k);
    assert.equal(summary.platform + summary.external, plain.external);
  });

  it('a C/C++ include is one row whatever its letter case, in the spelling used most', () => {
    const rep = bomReport(user, { platform, catalogFile: 'sdk.json' });
    const widget = rep.platform.rows.find((e) => e.pkg.toLowerCase() === 'widget.h');
    assert.deepEqual([widget.pkg, widget.count, widget.spellings, widget.library], ['Widget.h', 5, 3, 'um']);
    assert.equal(rep.platform.rows.filter((e) => e.pkg.toLowerCase() === 'widget.h').length, 1);
    const ext = rep.surface.find((e) => e.pkg.toLowerCase() === 'elsewhere.h');
    assert.deepEqual([ext.count, ext.spellings], [2, 2]);
    assert.ok(!rep.surface.some((e) => e.cls === 'platform'), 'platform rows are not in the external surface');
    assert.equal(rep.platform.total, 3);
    assert.equal(rep.platform.catalog, 'sdk.json');
  });

  it('rows of other languages keep their case', () => {
    const rows = [{ cls: 'external', lang: 'java', module: 'org.Foo.Bar', file: 'a', line: 1 }, { cls: 'external', lang: 'java', module: 'org.foo.Bar', file: 'a', line: 2 }];
    assert.equal(bomSurface(rows).length, 2);
  });
});

describe('Java/Kotlin against a catalog', () => {
  const lib = fakeIndex({
    'src/org/json/JSONObject.java': 'package org.json;\npublic class JSONObject { }\n',
    'src/org/xmlpull/v1/XmlPullParser.java': 'package org.xmlpull.v1;\npublic interface XmlPullParser { }\n',
  }, '.platform-java');
  const cat = catalogOf(lib);
  const platform = catalogPlatformClassifier(cat, { file: 'p.json' });
  const user = fakeIndex({
    'app/A.java': 'package app;\nimport org.json.JSONObject;\nimport org.json.JSONArray;\nimport org.xmlpull.v1.XmlPullParser;\nimport com.other.Thing;\npublic class A { }\n',
  }, '.app-java');

  it('an import of a package a catalogued library declares is platform, whether or not the catalog holds that type', () => {
    const { rows, summary } = classifyImports(user, { platform });
    const by = Object.fromEntries(rows.map((r) => [r.module + (r.name ? '.' + r.name : ''), r.cls]));
    assert.equal(summary.platform, 3);
    assert.equal(summary.external, 1);
    assert.ok(Object.entries(by).some(([k, v]) => /JSONArray/.test(k) && v === 'platform'), 'JSONArray is not in the catalog; its package is');
    const r = rows.find((x) => x.cls === 'platform' && /xmlpull/.test(x.module));
    assert.match(r.clsSource, /^package `org\.xmlpull\.v1` of `org\.xmlpull`, catalogued from \.platform-java$/);
  });
});

describe('--bom --platform-catalog and --all-headers, end to end on the command line', () => {
  it('writes a whole-tree catalog, classes from it, and says what to do when none is given', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-bomcat-'));
    try {
      const w = (rel, text) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
      for (const [fp, text] of Object.entries(sdk())) w('sdksrc/' + fp, text);
      for (const [fp, text] of Object.entries(app())) w('appsrc/' + fp, text);
      const ce = (...a) => spawnSync(process.execPath, [path.join(CE_ROOT, 'src', 'index.js'), ...a], { cwd: dir, encoding: 'utf8', timeout: 180000 });
      for (const n of ['sdksrc', 'appsrc']) assert.equal(ce('--build-index', n, '--index-path', '.' + n).status, 0);

      const plain = ce('--index-path', '.appsrc', '--bom').stdout;
      assert.doesNotMatch(plain, /^\s+platform\s/m);
      assert.match(plain, /9 of the external site\(s\) are C\/C\+\+ includes or Java\/Kotlin imports that a catalog of the platform's own libraries could be asked about/);
      assert.match(plain, /--bom --platform-catalog <file>/);
      assert.match(plain, /2 C\/C\+\+ target\(s\) are written in more than one letter case/);

      const emit = ce('--index-path', '.sdksrc', '--exports', '--emit-catalog', 'sdk.json', '--all-headers');
      assert.equal(emit.status, 0, (emit.stderr || '').slice(0, 600));
      assert.match(emit.stderr, /--all-headers: \.sdksrc catalogued whole, 5 header\(s\) in 2 directories; 4 of them carry no export marker/);
      const cat = JSON.parse(fs.readFileSync(path.join(dir, 'sdk.json'), 'utf8'));
      assert.equal(Object.values(cat.libraries).every((e) => e.wholeTree), true);

      const bom = ce('--index-path', '.appsrc', '--bom', '--platform-catalog', 'sdk.json').stdout;
      assert.match(bom, /platform\s+7 site\(s\) — provided by a library in sdk\.json \(2 libraries, catalogued from \.sdksrc\)/);
      assert.match(bom, /external\s+3 site\(s\) — outside this index and the stated lists and the catalog/);
      assert.match(bom, /Platform — 3 distinct target\(s\) that a catalogued library provides/);
      assert.match(bom, /by library: um \(2 targets, 6 sites\); shared \(1 target, 1 site\)/);
      assert.match(bom, /5\s+platform\s+Widget\.h\s+`.*um\/widget\.h` of `um`, catalogued from \.sdksrc\s+\[3 spellings\]/);
      assert.match(bom, /"platform" is by name/);
      assert.doesNotMatch(bom, /could be asked about/);

      // The join reads the same catalog: windows.h, a system name, is now answered by the whole tree.
      const im = ce('--index-path', '.appsrc', '--imports', 'sdk.json').stdout;
      assert.match(im, /windows\.h/);

      assert.match(ce('--index-path', '.appsrc', '--bom', '--platform-catalog', 'nosuch.json').stdout, /No catalog at: nosuch\.json \(--platform-catalog\)/);
      assert.match(ce('--index-path', '.sdksrc', '--exports', '--all-headers').stdout, /--all-headers applies when a catalog is written/);
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best-effort cleanup */ }
    }
  });
});
