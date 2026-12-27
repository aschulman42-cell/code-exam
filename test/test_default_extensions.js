// Copyright (c) 2026 Andrew Schulman. All rights reserved.
// test_default_extensions.js — files that carry imports, exports or a declared surface are indexed by a default build
//
// default-extensions-import-export-files (2026-12-27). A default --build-index
// passed over C++ headers named .hh, inline and template files (.inl .ipp .tcc),
// C++20 module interfaces (.ixx .cppm), Windows module-definition files (.def),
// IDL (.idl), TypeScript's .mts/.cts, Python stubs (.pyi) and Cython
// declarations (.pxd). Nothing said so. Each is now taken in, as its language.
//
// The last group guards the cause: an extension is listed in some thirty places,
// and they had drifted (.hh was known to three of them and not to the build).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DEFAULT_EXTENSIONS, EXT_TO_LANG } from '../src/utils.js';
import { isCFile, isJsFile, isPythonFile, isIdlFile, extractFileImports, extractIdlImports } from '../src/core/imports.js';
import { CodeSearchIndex } from '../src/core/CodeSearchIndex.js';

const CE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NEW = ['.hh', '.inl', '.ipp', '.tcc', '.ixx', '.cppm', '.def', '.idl', '.mts', '.cts', '.pyi', '.pxd'];

describe('default extensions: the lists', () => {
  it('a default build takes in all twelve', () => {
    for (const e of NEW) assert.ok(DEFAULT_EXTENSIONS.has(e), `${e} is in DEFAULT_EXTENSIONS`);
  });

  it('each is handled as its language', () => {
    for (const e of ['.hh', '.inl', '.ipp', '.tcc', '.ixx', '.cppm']) {
      assert.equal(EXT_TO_LANG[e], 'cpp', `${e} parses as C++`);
      assert.ok(isCFile('a' + e), `${e} is read for #include`);
    }
    for (const e of ['.mts', '.cts']) {
      assert.equal(EXT_TO_LANG[e], 'typescript', `${e} parses as TypeScript`);
      assert.ok(isJsFile('a' + e), `${e} is read for imports`);
    }
    assert.equal(EXT_TO_LANG['.pyi'], 'python');
    assert.ok(isPythonFile('a.pyi'));
    assert.ok(isIdlFile('a.idl'));
    // .def and .idl are text: no grammar, and a .def is not C.
    assert.equal(EXT_TO_LANG['.def'], undefined);
    assert.equal(EXT_TO_LANG['.idl'], undefined);
    assert.ok(!isCFile('a.def'));
  });
});

describe('IDL imports', () => {
  const lines = [
    'import "unknwn.idl";',
    'import "objidl.idl", "mfidl.idl";',
    '#include <windows.h>',
    '#include "local.h"',
    '// import "commented.idl";',
    '[uuid(1234)] library TedLib { importlib("stdole2.tlb"); interface ITed; };',
    'cpp_quote("#include <winerror.h>")',
  ];

  it('reads import "x.idl", several on a line, #include, and importlib', () => {
    const rows = extractIdlImports(lines, 'a.idl', { includeRelative: true });
    const mods = rows.map((r) => r.module);
    assert.deepEqual(mods, ['unknwn.idl', 'objidl.idl', 'mfidl.idl', 'windows.h', 'local.h', 'stdole2.tlb']);
    assert.ok(rows.every((r) => r.lang === 'c' && r.file === 'a.idl'));
    assert.equal(rows[0].line, 1); assert.equal(rows[5].line, 6);
    assert.ok(rows[0].idl && rows[5].idl, 'IDL rows say so');
    assert.ok(rows[5].typeLib, 'an importlib names a type library');
  });

  it('is what the per-file dispatch uses for a .idl file', () => {
    const rows = extractFileImports(lines, 'a.idl', { includeRelative: true });
    assert.ok(rows.some((r) => r.module === 'unknwn.idl'));
  });
});

describe('default extensions: a real build', () => {
  const FILES = {
    'src/a.hh': '#include "b.inl"\nclass Widget {\npublic:\n  int size() const;\n};\ninline int widget_count() {\n  return 3;\n}\n',
    'src/b.inl': 'inline int inl_helper(int x) {\n  return x + 1;\n}\n',
    'src/c.ipp': 'int ipp_helper(int x) {\n  return x * 2;\n}\n',
    'src/d.tcc': 'template <typename T>\nT tcc_helper(T x) {\n  return x;\n}\n',
    'src/m.ixx': 'export module shapes;\nexport int ixx_area(int w, int h) {\n  return w * h;\n}\n',
    'src/n.cppm': 'export module more;\nexport int cppm_area(int w) {\n  return w * w;\n}\n',
    'src/main.cpp': '#include "a.hh"\nint main() {\n  return widget_count();\n}\n',
    'win/lib.def': 'LIBRARY "mylib"\nEXPORTS\n    DllCanUnloadNow     PRIVATE\n    MyExportedThing\n',
    'win/iface.idl': 'import "unknwn.idl";\ninterface ITed : IUnknown {\n  HRESULT Poke([in] long n);\n};\n',
    'ts/a.mts': 'import { helper } from "./b.cjs";\nexport function mtsGreet(name: string): string {\n  return helper(name);\n}\n',
    'ts/b.cts': 'export function ctsHelper(x: string): string {\n  return x;\n}\n',
    // A package whose entry is a .mts file that re-exports from an extensionless path to another .mts.
    'ts/pkg/package.json': '{ "name": "mtspkg", "version": "1.0.0", "exports": "./index.mts" }\n',
    'ts/pkg/index.mts': 'export { deep } from "./lib/deep";\nexport const top = 1;\n',
    'ts/pkg/lib/deep.mts': 'export function deep(): number {\n  return 1;\n}\n',
    'py/pkg/__init__.py': 'from .mod import real_function, only_in_module\n__all__ = ["real_function", "only_in_module"]\n',
    // The stub declares less than the module: it must not become the package's init file.
    'py/pkg/__init__.pyi': 'from .mod import real_function as real_function\n__all__ = ["real_function"]\n',
    'py/pkg/mod.py': 'def real_function(x):\n    return x\n\ndef only_in_module(y):\n    return y\n',
    'py/pkg/mod.pyi': 'def real_function(x: int) -> int: ...\n',
    // A package shipped as stubs alone is read from them.
    'py/stubonly/__init__.pyi': 'from .core import compiled_thing as compiled_thing\n__all__ = ["compiled_thing"]\n',
    'py/stubonly/core.pyi': 'def compiled_thing(x: int) -> int: ...\n',
    'py/pkg/decl.pxd': 'cdef int pxd_declared(int x)\n',
  };

  it('indexes one file of each, parses the code ones, and keeps a stub from displacing its module', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-default-ext-'));
    try {
      for (const [fp, text] of Object.entries(FILES)) {
        const p = path.join(dir, 'tree', fp); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text);
      }
      const ce = (...a) => spawnSync(process.execPath, [path.join(CE_ROOT, 'src', 'index.js'), ...a], { cwd: dir, encoding: 'utf8', timeout: 180000 });
      const built = ce('--build-index', 'tree', '--index-path', '.t');
      assert.equal(built.status, 0, (built.stderr || '').slice(0, 800));

      const idx = new CodeSearchIndex({ indexPath: path.join(dir, '.t') });
      const have = [...idx.fileLines.keys()].map((f) => f.replace(/\\/g, '/'));
      for (const fp of Object.keys(FILES)) assert.ok(have.some((h) => h.endsWith(fp)), `${fp} is in the index (have: ${have.join(', ')})`);
      for (const e of NEW) assert.ok(!(idx.skippedExtensions || {})[e], `${e} is not recorded as skipped`);

      const fns = ce('--index-path', '.t', '--list-functions', '--all-results').stdout;
      for (const name of ['inl_helper', 'ipp_helper', 'tcc_helper', 'ixx_area', 'cppm_area', 'mtsGreet', 'ctsHelper', 'widget_count', 'real_function']) {
        assert.match(fns, new RegExp(`\\b${name}\\b`), `${name} is listed as a function`);
      }
      // A .def is text: its export names are searchable, and none is taken for a function.
      assert.doesNotMatch(fns, /DllCanUnloadNow/);
      const found = ce('--index-path', '.t', '--search', 'MyExportedThing').stdout;
      assert.match(found, /lib\.def/);

      // Imports: the IDL statement, the .mts import, the include from a .hh.
      const census = ce('--index-path', '.t', '--census-imports', '--all-results').stdout;
      assert.match(census, /unknwn\.idl/);
      const bom = ce('--index-path', '.t', '--bom', '--all-results').stdout;
      assert.match(bom, /unknwn\.idl\s+IDL import/, 'an IDL import is not called an angle include');

      // The stub sits beside its module: the export still resolves to the .py, once.
      const exp = ce('--index-path', '.t', '--exports', 'pkg', '-v').stdout;
      assert.match(exp, /real_function/);
      assert.match(exp, /mod\.py:1/, 'defined in the module');
      assert.doesNotMatch(exp, /mod\.pyi/, 'not in the stub');
      assert.match(exp, /only_in_module\s+->\s+.*mod\.py:4/, 'an export the stub leaves out is still an export');
      assert.match(exp, /__all__ @ .*__init__\.py:/, 'the package is read from its module, not the stub beside it');
      // JavaScript exports: a .mts entry is read, and a re-export is followed to a .mts file.
      const jsx = ce('--index-path', '.t', '--exports', 'mtspkg', '-v').stdout;
      assert.match(jsx, /A\s+top\s+->\s+.*index\.mts:2/);
      assert.match(jsx, /B\s+deep\s+->\s+.*deep\.mts:1/);
      const stubOnly = ce('--index-path', '.t', '--exports', 'stubonly', '-v').stdout;
      assert.match(stubOnly, /compiled_thing\s+->\s+.*core\.pyi:1/, 'a stub-only package is read from its stubs');
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best-effort cleanup */ }
    }
  });
});

describe('default extensions: the lists agree with each other', () => {
  // Every line of the source that lists C++ or JS/TS extensions must know the new
  // ones too, unless it is about something else (bundles, paths inside strings,
  // names recovered from binaries) and is named here with the reason.
  const ALLOW = [
    ['src/archive.js', /_HAR_TEXT_EXTS|'\.js', '\.mjs', '\.cjs', '\.json'/, 'what a HAR capture serves; browsers load no .mts'],
    ['src/commands/browse.js', /./, 'bundle detection: a bundle is .js'],
    ['src/server.js', /lower\.endsWith/, 'bundle detection: a bundle is .js'],
    ['src/core/CodeSearchIndex.js', /lc\.endsWith|_parseEsbuildWrappers|_detectBundleHelpers|\/index\.js/, 'bundles, and import resolution candidates'],
    ['src/core/bundle-seam-detection.js', /./, 'module paths found inside bundle strings'],
    ['src/commands/inspect_binary.js', /./, 'source names recovered from binaries'],
    ['src/core/imports.js', /libGuess/, 'a header name turned into a library guess'],
    ['src/core/imports.js', /css\|wasm/, 'what an HTML page loads; a browser is served no .mts'],
  ];
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []));

  it('a line that lists .hpp also lists .hh, and one that lists .cjs also lists .cts', () => {
    const misses = [];
    for (const abs of walk(path.join(CE_ROOT, 'src'))) {
      const rel = path.relative(CE_ROOT, abs).replace(/\\/g, '/');
      const lines = fs.readFileSync(abs, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (/^\s*(\/\/|\*)/.test(line)) return;
        const ctx = lines.slice(Math.max(0, i - 2), i + 6).join('\n');   // a list may wrap onto the next lines
        const allowed = ALLOW.some(([f, re]) => f === rel && re.test(ctx));
        if (allowed) return;
        // An extension in a list: quoted ('.hpp'), in a regex alternation (|hpp|), or in a space-separated string.
        const lists = (e, s) => new RegExp(`\\.${e}['"]|[|(]${e}[|)]|['" ]${e} `).test(s);
        if (lists('hpp', line) && !lists('hh', ctx)) misses.push(`${rel}:${i + 1} lists hpp without hh`);
        if (lists('cjs', line) && !(lists('cts', ctx) || /\[cm\]\?tsx\?/.test(ctx))) misses.push(`${rel}:${i + 1} lists cjs without cts`);
      });
    }
    assert.deepEqual(misses, []);
  });
});
