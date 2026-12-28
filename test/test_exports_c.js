// Copyright (c) 2026 Andrew Schulman. All rights reserved.
// test_exports_c.js — C/C++ exports: headers by tier, marked names, libraries by directory, and the include join
//
// exports-catalog-c-cpp (2026-12-27). C has no declared library and no export
// keyword, so everything here is evidence in tiers, and each row says which:
//   A  a name carries an export marker (__declspec(dllexport|dllimport), a
//      visibility attribute, or a macro that expands to one), or a .def lists it;
//   B  the header is published: under an include/ directory, or named in a
//      build file's header list or install rule;
//   C  the header is included from outside its own directory.
// A library is the directory a header lives in, labelled by a build file where
// one names it. An include is joined to a header, never to a function of it.
// An include that matches several headers is "ambiguous", with the candidates.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  extractCExports, buildCJoinContext, classifyCInclude, cIncludeRows,
  cCatalogEntries, classifyCAgainstCatalog, annotateUsedByC, C_KEY, isCEntry, cExportKeys,
  cDynamicLoads, cDynamicNote, cLibraryLabels,
} from '../src/core/exports-c.js';
import { dynamicLoads } from '../src/core/imports.js';
import { buildCatalogEntry, mergeCatalog, annotateUsedBy, exportNames, CATALOG_VERSION } from '../src/core/import-join.js';

const CE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function fakeIndex(files, indexPath = '.fake') {
  const fileLines = new Map();
  for (const [fp, text] of Object.entries(files)) fileLines.set(fp, text.split('\n'));
  return { fileLines, indexPath, files: fileLines, functionIndex: {} };
}

/** A small library tree with one of each kind of evidence. */
function lib() {
  return {
    // Tier A: an export macro, defined through another macro, on declarations.
    'core/api.h': [
      '#ifdef _WIN32',
      '#  define MYLIB_EXPORT __declspec(dllexport)',
      '#else',
      '#  define MYLIB_EXPORT __attribute__((visibility("default")))',
      '#endif',
      '#define MYLIB_API MYLIB_EXPORT',
      'MYLIB_API int mylib_open(const char *path);',
      'MYLIB_API void mylib_close(int handle);',
      'extern MYLIB_API int mylib_version;',
      'struct MYLIB_API mylib_ctx;',
      'int mylib_internal_helper(int x);',
      'MYLIB_API int',
      'mylib_wrapped(int a,',
      '              int b);',
    ].join('\n'),
    'core/api.c': '#include "api.h"\n#include "detail.h"\nint mylib_open(const char *path) { return 1; }\n',
    'core/detail.h': 'int detail_only_here(void);\n',          // used only in its own directory: internal
    // Tier B: under include/.
    'include/mylib/public.h': '#include <string.h>\nint public_fn(void);\n',
    // Tier B: named in a Makefile header list.
    // SKIPHEADERS and noinst_HEADERS list headers that are NOT installed: not evidence of being public.
    'codec/Makefile': 'NAME = codec\nHEADERS = codec.h \\\n          version.h\nOBJS = codec.o\nSKIPHEADERS = private.h\nnoinst_HEADERS = private.h\n',
    // A list continued over more lines than any sane cap.
    'long/Makefile': 'HEADERS = ' + Array.from({ length: 60 }, (_, i) => `h${i}.h`).join(' \\\n    ') + '\n',
    'long/h59.h': 'int last_of_sixty(void);\n',
    'long/am/Makefile.am': 'pkginclude_HEADERS = pub.h\n',
    'long/am/pub.h': 'int pub(void);\n',
    'codec/codec.h': 'int codec_run(void);\n',
    'codec/version.h': '#define CODEC_VERSION 3\n',
    'codec/private.h': 'int codec_private(void);\n',
    'codec/codec.c': '#include "codec.h"\n#include "private.h"\n#include "util/bits.h"\n#include <zlib.h>\n',
    // Tier C: no marker, not published, included from another directory.
    'util/bits.h': 'int bits_count(unsigned x);\n',
    'util/bits.c': '#include "bits.h"\n',
    // A library a build file names.
    // A shared/static pair and its aliases are one library; the name is read once.
    'core/CMakeLists.txt': 'add_library(mylibcore SHARED api.c)\nadd_library(MYLIB::CORE ALIAS mylibcore)\nadd_library(mylibcorestatic STATIC api.c)\nadd_library(MYLIB::CORESTATIC ALIAS mylibcorestatic)\n',
    // Two different libraries in one build file name neither directory.
    'util/CMakeLists.txt': 'add_library(bits bits.c)\nadd_library(other other.c)\n',
    // A .def: names exported with no marker in any header.
    'win/mylib.def': 'LIBRARY "mylibwin"\nEXPORTS\n    DllCanUnloadNow     PRIVATE\n    MyExportedThing @2\n    ; a comment\n    Renamed = InternalName\n',
    'win/dllmain.c': '#include "../core/api.h"\n#include "resource.h"\nint x;\n',
    // The same header name in two directories.
    'win/resource.h': '#define IDI_APP 1\n',
    'tools/resource.h': '#define IDI_TOOL 2\n',
    'tools/tool.c': '#include "resource.h"\n#include <mylib/public.h>\n#include "api.h"\n',
    'apps/app.c': '#include "resource.h"\n#include <string.h>\n#include "missing_generated.h"\n',
    // <security.h> is a platform header on no list here; one program's own security.h must not catch it.
    'svc/security.h': 'int svc_check(void);\n',
    'svc/svc.c': '#include "security.h"\n',
    'apps/other.c': '#include <security.h>\n#include <mylib/public.h>\n#include <api.h>\n',
    // A compat header with a system name: an angle include of it is the system's, not ours.
    'compat/string.h': 'int compat_strlcpy(char *d, const char *s);\n',
    'compat/c.c': '#include "string.h"\n',
  };
}

describe('C exports: headers by tier', () => {
  const x = extractCExports(fakeIndex(lib(), '.lib'));
  const H = (p) => x.headers.get(p);

  it('finds export macros, including one defined through another', () => {
    assert.ok(x.macros.has('MYLIB_EXPORT'));
    assert.ok(x.macros.has('MYLIB_API'), 'a macro that expands to an export macro');
  });

  it('tier A: a header whose declarations carry a marker, with the marked names and no others', () => {
    const h = H('core/api.h');
    assert.equal(h.tier, 'declared');
    assert.deepEqual(h.names.map((n) => n.name).sort(), ['mylib_close', 'mylib_ctx', 'mylib_open', 'mylib_version', 'mylib_wrapped']);
    assert.equal(h.names.find((n) => n.name === 'mylib_open').line, 7);
    assert.equal(h.names.find((n) => n.name === 'mylib_wrapped').line, 12, 'a declaration wrapped over lines');
    assert.ok(!h.names.some((n) => n.name === 'mylib_internal_helper'), 'an unmarked prototype is not listed');
  });

  it('the reason for tier A reads as a sentence: one name "carries", and a keyword written out is not shown as a macro', () => {
    const x = extractCExports(fakeIndex({
      'a/one.h': '__declspec(dllimport) int only_one(void);\n',
      'a/two.h': '#define API __declspec(dllexport)\nAPI int p(void);\nAPI int q(void);\n',
    }));
    assert.equal(x.headers.get('a/one.h').why, '1 name carries an export marker (written out)');
    assert.equal(x.headers.get('a/two.h').why, '2 names carry an export marker (API)');
  });

  it('tier B: under include/, or named in a build file header list', () => {
    assert.equal(H('include/mylib/public.h').tier, 'promoted');
    assert.match(H('include/mylib/public.h').why, /include\//);
    assert.equal(H('codec/codec.h').tier, 'promoted');
    assert.equal(H('codec/version.h').tier, 'promoted', 'a continued line of the list');
    assert.match(H('codec/codec.h').why, /codec\/Makefile/);
    assert.equal(H('long/h59.h').tier, 'promoted', 'the sixtieth line of a continued list');
    assert.equal(H('long/am/pub.h').tier, 'promoted', 'automake pkginclude_HEADERS');
  });

  it('tier C: included from outside its own directory', () => {
    assert.equal(H('util/bits.h').tier, 'heuristic');
  });

  it('a header used only in its own directory, or never, has no tier', () => {
    assert.equal(H('core/detail.h').tier, null);
    assert.equal(H('codec/private.h').tier, null);
  });

  it('a library is a directory, labelled by the build file that names it', () => {
    assert.equal(x.libraries.get('core').label, 'mylibcore');
    assert.equal(x.libraries.get('win').label, 'mylibwin');
    assert.equal(x.libraries.get('util').label, null, 'two different targets name neither');
    // A build file names its own directory, and the include/ folder under it; not a directory further down.
    const y = extractCExports(fakeIndex({
      'CMakeLists.txt': 'add_library(top a.c)\n', 'include/top/t.h': 'int t(void);\n',
      'contrib/extra/e.h': 'int e(void);\n', 'contrib/user.c': '#include "extra/e.h"\n',
    }));
    assert.equal(y.libraries.get('include/top').label, 'top');
    assert.equal(y.libraries.get('contrib/extra').label, null);
    // An imported library is somebody else's; a target named by a variable is not read. Neither names the directory.
    const z = extractCExports(fakeIndex({
      'common/CMakeLists.txt': 'set(TARGET common)\nadd_library(${TARGET} STATIC a.cpp)\nadd_library(llguidance STATIC IMPORTED)\n',
      'common/c.h': 'int c(void);\n', 'tools/t.c': '#include "common/c.h"\n',
    }));
    assert.equal(z.libraries.get('common').label, null);
    assert.equal(x.fileLibrary.get('core/api.c'), 'core');
  });

  it('a library is named without the directory every exporting directory shares', () => {
    const pre = {}; for (const [fp, text] of Object.entries(lib())) pre['src.tar.gz!src-1.2/' + fp] = text;
    const y = extractCExports(fakeIndex(pre, '.pre'));
    assert.equal(y.root, 'src.tar.gz!src-1.2');
    assert.equal(y.libraries.get('src.tar.gz!src-1.2/core').name, 'core');
    assert.ok(cCatalogEntries(fakeIndex(pre, '.pre'), { indexName: '.pre' })[C_KEY + '.pre/core']);
    // Headers in the shared directory itself keep its name, so the library has one.
    const top = extractCExports(fakeIndex({ 'z-1.3/z.h': '#define Z_API __declspec(dllexport)\nZ_API int z(void);\n', 'z-1.3/contrib/mini/m.h': '#include "z.h"\nint m(void);\n', 'z-1.3/t/t.c': '#include "contrib/mini/m.h"\n' }));
    assert.equal(top.libraries.get('z-1.3').name, 'z-1.3');
    assert.equal(top.libraries.get('z-1.3/contrib/mini').name, 'z-1.3/contrib/mini');
  });

  it('a .def EXPORTS list gives names, with the private ones marked', () => {
    const d = x.libraries.get('win').defExports;
    assert.deepEqual(d.map((e) => e.name), ['DllCanUnloadNow', 'MyExportedThing', 'Renamed']);
    assert.ok(d[0].private); assert.ok(!d[1].private);
    assert.equal(d[1].file, 'win/mylib.def'); assert.equal(d[1].line, 4);
  });
});

describe('C include join, inside one index', () => {
  const ix = fakeIndex(lib(), '.lib');
  const ctx = buildCJoinContext(ix);
  const rows = cIncludeRows(ix);
  const v = (file, module) => classifyCInclude(ctx, rows.find((r) => r.file === file && r.module === module));

  it('a quoted include is taken relative to the including file first', () => {
    const a = v('core/api.c', 'api.h');
    assert.equal(a.verdict, 'resolved'); assert.equal(a.header, 'core/api.h'); assert.equal(a.sameLibrary, true);
  });

  it('an include by a path that ends at one header resolves to it, with tier and library', () => {
    const a = v('codec/codec.c', 'util/bits.h');
    assert.equal(a.verdict, 'resolved'); assert.equal(a.header, 'util/bits.h'); assert.equal(a.tier, 'heuristic'); assert.equal(a.library, 'util');
    const b = v('tools/tool.c', 'mylib/public.h');
    assert.equal(b.verdict, 'resolved'); assert.equal(b.tier, 'promoted');
    const c = v('tools/tool.c', 'api.h');
    assert.equal(c.verdict, 'resolved'); assert.equal(c.header, 'core/api.h'); assert.equal(c.tier, 'declared');
  });

  it('a name that several headers carry is ambiguous, with the candidates nearest first', () => {
    const a = v('apps/app.c', 'resource.h');
    assert.equal(a.verdict, 'ambiguous'); assert.equal(a.candidates.length, 2);
    assert.deepEqual([...a.candidates].sort(), ['tools/resource.h', 'win/resource.h']);
    // In its own directory there is nothing ambiguous about it.
    assert.equal(v('win/dllmain.c', 'resource.h').header, 'win/resource.h');
  });

  it('an angle include of a system header name is the system\'s, whatever the tree holds', () => {
    assert.equal(v('apps/app.c', 'string.h'), null);
    assert.equal(v('compat/c.c', 'string.h').header, 'compat/string.h', 'the quoted form is ours');
  });

  it('an angle include of a bare name is joined only to a header that is marked or published', () => {
    const stats = {};
    const row = rows.find((r) => r.file === 'apps/other.c' && r.module === 'security.h');
    assert.equal(classifyCInclude(ctx, row, { stats }), null, 'one program\'s unmarked header is not the <security.h> of another');
    assert.equal(stats.weakAngle, 1, 'and the join counts it');
    assert.equal(ctx.headers.get('svc/security.h').tier, null, 'nor does that include make it look public');
    assert.equal(v('apps/other.c', 'api.h').header, 'core/api.h', 'a marked header is found by a bare angle include');
    assert.equal(v('apps/other.c', 'mylib/public.h').verdict, 'resolved', 'and so is anything named with its directory');
  });

  it('an include that matches nothing in the index is not joined', () => {
    assert.equal(v('apps/app.c', 'missing_generated.h'), null);
    assert.equal(v('codec/codec.c', 'zlib.h'), null);
  });
});

describe('C in a catalog', () => {
  const ix = fakeIndex(lib(), '.lib');
  const entries = cCatalogEntries(ix, { indexName: '.lib' });

  it('each directory with an exported header is an entry keyed c:<index>/<dir>', () => {
    const e = entries[C_KEY + '.lib/core'];
    assert.ok(isCEntry(e)); assert.equal(e.label, 'mylibcore'); assert.equal(e.name, 'core');
    assert.equal(e.headers['api.h'].tier, 'declared');
    assert.equal(e.headers['api.h'].names.mylib_open, 7);
    assert.ok(!e.headers['detail.h'], 'a header with no tier is not in the catalog');
    assert.ok(entries[C_KEY + '.lib/util'] && entries[C_KEY + '.lib/include/mylib'] && entries[C_KEY + '.lib/codec']);
    assert.ok(!entries[C_KEY + '.lib/apps'], 'a directory with no exported header is not a library');
    assert.deepEqual(cExportKeys(e), ['api.h']);
  });

  it('builds into the same catalog as the other languages', () => {
    const cat = { version: CATALOG_VERSION, libraries: {} };
    mergeCatalog(cat, buildCatalogEntry(ix, { indexName: '.lib' }));
    assert.ok(cat.libraries[C_KEY + '.lib/core']);
    assert.deepEqual(exportNames(cat.libraries[C_KEY + '.lib/core']), ['api.h']);
  });

  it('another index\'s include is joined by name to a marked or published header, and by path to any', () => {
    const cat = { version: CATALOG_VERSION, libraries: {} };
    mergeCatalog(cat, entries);
    const row = (module, relative = false) => ({ module, relative, file: 'src/a.c', line: 1, lang: 'c' });
    const a = classifyCAgainstCatalog(cat, row('api.h', true));
    assert.equal(a.verdict, 'resolved'); assert.equal(a.library, C_KEY + '.lib/core'); assert.equal(a.tier, 'declared');
    assert.equal(classifyCAgainstCatalog(cat, row('mylib/public.h')).verdict, 'resolved');
    // A tier-C header is too weak to claim a bare name from another codebase...
    assert.equal(classifyCAgainstCatalog(cat, row('bits.h', true)), null);
    // ...and is matched when the include names its directory.
    assert.equal(classifyCAgainstCatalog(cat, row('util/bits.h', true)).tier, 'heuristic');
    assert.equal(classifyCAgainstCatalog(cat, row('string.h')), null, 'a system header name');
    assert.equal(classifyCAgainstCatalog(cat, row('nothing.h')), null);
  });

  it('credits who includes a header: another index by name, another directory of the same index as "<index> :: <dir>"', () => {
    const cat = { version: CATALOG_VERSION, libraries: {} };
    mergeCatalog(cat, entries);
    annotateUsedBy(cat, '.lib', [], { index: ix });
    const core = cat.libraries[C_KEY + '.lib/core'];
    assert.deepEqual(core.usedBy['api.h'], { '.lib :: apps': 1, '.lib :: tools': 1, '.lib :: win': 1 }, 'its own directory is not a user');
    assert.ok(!cat.libraries[C_KEY + '.lib/svc'], 'a directory whose only outside "user" is a bare angle include exports nothing');
    assert.deepEqual(cat.libraries[C_KEY + '.lib/util'].usedBy['bits.h'], { '.lib :: codec': 1 });
    const app = fakeIndex({ 'src/main.c': '#include <mylib/public.h>\n#include "api.h"\n#include "api.h"\n' }, '.app');
    annotateUsedByC(cat, '.app', app);
    assert.equal(cat.libraries[C_KEY + '.lib/include/mylib'].usedBy['public.h']['.app'], 1);
    assert.equal(core.usedBy['api.h']['.app'], 2);
  });

  it('a header the including index holds itself is not credited to a catalog library of the same name', () => {
    const cat = { version: CATALOG_VERSION, libraries: {} };
    mergeCatalog(cat, entries);
    const own = fakeIndex({ 'src/main.c': '#include "api.h"\n', 'src/api.h': 'int mine(void);\n' }, '.own');
    annotateUsedByC(cat, '.own', own);
    assert.ok(!(cat.libraries[C_KEY + '.lib/core'].usedBy || {})['api.h'] || !cat.libraries[C_KEY + '.lib/core'].usedBy['api.h']['.own']);
  });
});

describe('run-time loading beside the C join', () => {
  it('a DLL a .def file names is this code\'s own: loading it at run time is internal in --bom', () => {
    const ix = fakeIndex({ ...lib(), 'apps/load.c': 'void *h = LoadLibraryA("mylibwin.dll");\nvoid *g = LoadLibraryA("someoneelse.dll");\n' }, '.lib');
    const d = dynamicLoads(ix);
    const mine = d.rows.find((r) => /mylibwin/.test(r.target));
    assert.equal(mine.cls, 'internal'); assert.match(mine.why, /win\/mylib\.def/);
    assert.notEqual(d.rows.find((r) => /someoneelse/.test(r.target)).cls, 'internal');
  });

  it('the join says how many loading sites it does not cover, and which of them name a library it lists', () => {
    const ix = fakeIndex({ ...lib(), 'apps/load.c': 'void *h = LoadLibraryA("mylibwin.dll");\nvoid *p = GetProcAddress(h, "MyExportedThing");\n' }, '.lib');
    const note = cDynamicNote(cDynamicLoads(ix), cLibraryLabels(extractCExports(ix)));
    assert.match(note, /2 run-time loading sites/);
    assert.match(note, /1 of them names a library listed here: mylibwin\.dll \(LoadLibrary, apps\/load\.c:1\)/);
    assert.match(note, /--bom/);
    assert.equal(cDynamicNote(cDynamicLoads(fakeIndex({ 'a/a.c': 'int x;\n' }))), null, 'no line when there is none');
  });
});

describe('C exports in the GUI route', () => {
  it('/api/exports lists a C index by directory, a row per exported header, with the evidence', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-c-exports-route-'));
    let server = null; let log = '';
    try {
      for (const [fp, text] of Object.entries(lib())) { const p = path.join(dir, 'libsrc', fp); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); }
      const built = spawnSync(process.execPath, [path.join(CE_ROOT, 'src', 'index.js'), '--build-index', 'libsrc', '--index-path', '.libsrc'], { cwd: dir, encoding: 'utf8', timeout: 120000 });
      assert.equal(built.status, 0, (built.stderr || '').slice(0, 600));
      const port = await new Promise((resolve, reject) => {
        const s = net.createServer();
        s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
        s.on('error', reject);
      });
      server = spawn(process.execPath, ['src/server.js', '--port', String(port), '--index-path', path.join(dir, '.libsrc')], { cwd: CE_ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
      server.stdout.on('data', (d) => { log += d; }); server.stderr.on('data', (d) => { log += d; });
      const deadline = Date.now() + 60000; let up = false;
      while (!up && Date.now() < deadline) {
        try { up = (await fetch(`http://127.0.0.1:${port}/api/indexes`)).ok; } catch { /* not up yet */ }
        if (!up) await new Promise((r) => setTimeout(r, 250));
      }
      assert.ok(up, `server did not answer on ${port}:\n${log.slice(0, 1500)}`);
      const r = await fetch(`http://127.0.0.1:${port}/api/exports?index=.libsrc`);
      assert.equal(r.status, 200, `status ${r.status}\n${log.slice(0, 800)}`);
      const body = await r.json();
      const labels = body.exports.map((p) => p.package);
      assert.ok(labels.includes('core') && labels.includes('codec') && labels.includes('util'), `directories: ${labels.join(', ')}`);
      assert.ok(!labels.includes('apps'));
      const core = body.exports.find((p) => p.package === 'core');
      assert.equal(core.a, 1);
      assert.match(core.notes.join(' '), /evidence, not a declaration/);
      const api = core.sites.find((s) => s.name === 'api.h');
      assert.equal(api.tier, 'A'); assert.match(api.filepath, /core[\\/]api\.h$/); assert.match(api.dottedPath, /export marker/);
    } finally {
      if (server) server.kill();
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best-effort cleanup */ }
    }
  });
});

describe('C exports, end to end on the command line', () => {
  it('--exports, --emit-catalog, --used-by, --imports and --imports-from', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-c-exports-'));
    try {
      const w = (rel, text) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
      for (const [fp, text] of Object.entries(lib())) w('libsrc/' + fp, text);
      w('appsrc/src/main.c', '#include <mylib/public.h>\n#include "api.h"\n#include "util/bits.h"\n#include <stdio.h>\nvoid *h = LoadLibraryA("mylibwin.dll");\n');
      w('all.txt', '.libsrc\n.appsrc\n');
      const ce = (...a) => spawnSync(process.execPath, [path.join(CE_ROOT, 'src', 'index.js'), ...a], { cwd: dir, encoding: 'utf8', timeout: 180000 });
      for (const n of ['libsrc', 'appsrc']) assert.equal(ce('--build-index', n, '--index-path', '.' + n).status, 0);

      const bare = ce('--index-path', '.libsrc', '--exports').stdout;
      assert.match(bare, /C\/C\+\+/);
      assert.match(bare, /core\s+\[mylibcore\].*A:1/);
      assert.match(bare, /codec\s.*B:2/);
      assert.match(bare, /util\s.*C:1/);
      assert.doesNotMatch(bare, /^\s+apps\s/m, 'a directory with nothing exported is not listed');

      const scoped = ce('--index-path', '.libsrc', '--exports', 'core').stdout;
      assert.match(scoped, /A\s+api\.h/);
      assert.match(scoped, /mylib_open\s.*api\.h:7/);
      assert.doesNotMatch(scoped, /mylib_internal_helper/);
      // A header's name as the scope lists that header where it is; a name filter counts what it shows.
      const byHeader = ce('--index-path', '.libsrc', '--exports', 'api.h').stdout;
      assert.match(byHeader, /1 library \(directory\), 1 exported header/);
      assert.match(byHeader, /mylib_close\s/);
      const byName = ce('--index-path', '.libsrc', '--exports', '--filter', 'mylib_close').stdout;
      assert.match(byName, /1 exported header\(s\), 1 marked name\(s\)/);
      assert.doesNotMatch(byName, /mylib_open\s/);
      assert.match(ce('--index-path', '.libsrc', '--exports', 'nosuch').stdout, /No directory, library or exported header is named 'nosuch'/);
      const win = ce('--index-path', '.libsrc', '--exports', 'win').stdout;
      assert.match(win, /MyExportedThing\s.*mylib\.def:4/);

      const emit = ce('--multi-index', '@all.txt', '--exports', '--emit-catalog', 'cat.json', '--catalog-replace');
      assert.equal(emit.status, 0, (emit.stderr || '').slice(0, 600));
      const cat = JSON.parse(fs.readFileSync(path.join(dir, 'cat.json'), 'utf8'));
      const core = cat.libraries['c:.libsrc/core'];
      assert.equal(core.usedBy['api.h']['.appsrc'], 1);

      const used = ce('--index-path', '.libsrc', '--exports', 'core', '--used-by', 'cat.json').stdout;
      assert.match(used, /api\.h[\s\S]*used by .*\.appsrc\(1\)/);

      const im = ce('--index-path', '.appsrc', '--imports', 'cat.json').stdout;
      assert.match(im, /core \[C\]/);
      assert.match(im, /api\.h\s.*tier A/);
      assert.match(im, /util\/bits\.h\s.*tier C/);
      assert.match(im, /run-time/i, 'the join says that run-time loading is not part of it');
      assert.match(im, /--bom/);

      const from = ce('--index-path', '.appsrc', '--imports-from', '.libsrc').stdout;
      assert.match(from, /C\/C\+\+/);
      assert.match(from, /api\.h\s.*core\/api\.h.*tier A/);
      assert.match(from, /1 run-time loading site/);

      const self = ce('--index-path', '.libsrc', '--imports-from', '.libsrc').stdout;
      assert.match(self, /ambiguous \(1\)/);
      assert.match(self, /resource\.h\s.*2 headers/);
      assert.match(self, /api\.h\s.*tier A/);
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best-effort cleanup */ }
    }
  });
});
