// Copyright (c) 2026 Andrew Schulman. All rights reserved.
// test_exports_rust.js — Rust exports: crates from Cargo.toml, the module tree, pub items and re-exports, and the join by use path
//
// exports-catalog-go-rust-csharp (2026-12-27). The files below are written by
// hand for the test. What the reader does on real code is recorded in
// docs/CODEEXAM_KNOWN_LIMITATIONS.md.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { rustClean, flattenUse, readCargoToml, extractRustExports, rustImportRows } from '../src/core/exports-rust.js';
import { namedById, joinNamed, namedCatalogEntries, librariesFromCatalog, countNames, namedRecords, annotateUsedByNamed, describeNamedVerdict } from '../src/core/exports-named.js';
import { buildCatalogEntry, mergeCatalog, CATALOG_VERSION } from '../src/core/import-join.js';

const CE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUST = namedById('rust');

function fakeIndex(files, indexPath = '.fake') {
  const fileLines = new Map();
  for (const [fp, text] of Object.entries(files)) fileLines.set(fp, text.split('\n'));
  return { fileLines, indexPath, files: fileLines, functionIndex: {} };
}

/** A library crate with private modules published through `pub use`, a second crate it re-exports whole, and a program. */
function kit() {
  return {
    'kit/Cargo.toml': '[package]\nname = "acme-kit"\nversion = "0.1.0"\n\n[dependencies]\nserde = "1"\nkit-base = { path = "../base" }\n',
    'kit/src/lib.rs': [
      'mod imp;',                                  // 1
      'pub mod shapes;',                           // 2
      'mod hidden_mod;',                           // 3
      'pub use imp::Engine;',                      // 4
      'pub use imp::start as begin;',              // 5
      'pub use crate::shapes::*;',                 // 6
      'pub use serde::Serialize;',                 // 7
      'pub use kit_base::*;',                      // 8
      'pub fn version() -> u32 { 1 }',             // 9
      'pub(crate) fn internal_only() {}',          // 10
      'fn private_fn() {}',                        // 11
      '#[doc(hidden)]',                            // 12
      'pub fn __macro_support() {}',               // 13
      '#[macro_export]',                           // 14
      'macro_rules! kit { () => {} }',             // 15
      '#[cfg(test)]',                              // 16
      'mod tests { pub fn in_test() {} }',         // 17
      'defs! {',                                   // 18
      '    pub enum Mode { A, B }',                // 19
      '}',                                         // 20
    ].join('\n'),
    'kit/src/imp.rs': 'pub struct Engine;\npub fn start() {}\npub fn not_reexported() {}\n',
    'kit/src/shapes.rs': [
      'pub struct Circle;',                                        // 1
      'const S: &str = "}{ pub fn in_a_string() {}";',             // 2
      '// pub fn commented() {}',                                  // 3
      'pub fn area() -> f64 { 0.0 }',                              // 4
      "pub fn first<'a>(x: &'a str) -> &'a str { x }",             // 5
      'pub mod deep {',                                            // 6
      '    pub const MAX: u32 = 1;',                               // 7
      '    fn helper() {}',                                        // 8
      '}',                                                         // 9
      'impl Circle {',                                             // 10
      '    pub fn radius(&self) -> f64 { 1.0 }',                   // 11
      '}',                                                         // 12
    ].join('\n'),
    'kit/src/hidden_mod.rs': 'pub fn unreachable_item() {}\n',
    'base/Cargo.toml': '[package]\nname = "kit-base"\n\n[lib]\nname = "kit_base"\npath = "src/lib.rs"\n',
    'base/src/lib.rs': 'pub fn base_fn() {}\n',
    'tool/Cargo.toml': '[package]\nname = "tool"\n\n[dependencies]\nacme-kit = { path = "../kit" }\n',
    'tool/src/main.rs': 'use acme_kit::Engine;\nfn main() {}\n',
  };
}

/** Another codebase that uses it. */
function shop() {
  return {
    'Cargo.toml': '[package]\nname = "shop"\n\n[dependencies]\nacme-kit = "0.1"\nimage = "0.25"\n',
    'src/main.rs': [
      'mod kit_local;',                                                            // 1
      'use acme_kit::{Engine, begin, version, Circle, shapes::{self, deep::MAX}, Mode};',   // 2
      'use acme_kit::internal_only;',                                              // 3
      'use acme_kit::hidden_mod::unreachable_item;',                               // 4
      'use acme_kit::__macro_support;',                                            // 5
      'use acme_kit::Missing;',                                                    // 6
      'use acme_kit::base_fn;',                                                    // 7
      'use acme_kit::Serialize;',                                                  // 8
      'use acme_kit::shapes::*;',                                                  // 9
      'use std::fmt;',                                                             // 10
      'use image::Rgba;',                                                          // 11
      'use kit_local::thing;',                                                     // 12
      'use crate::kit_local::other;',                                              // 13
      'fn main() { let _ = acme_kit::version(); acme_kit::shapes::area(); image::open("x"); kit_local::thing(); let s = "acme_kit::Missing2"; }',   // 14
    ].join('\n'),
    'src/kit_local.rs': 'pub fn thing() {}\npub fn other() {}\n',
  };
}

const lib = fakeIndex(kit(), '.kit');
const user = fakeIndex(shop(), '.shop');

describe('Rust text', () => {
  it('comments and the insides of strings are removed; a lifetime is not a character literal', () => {
    const c = rustClean(['let a = "x { y"; // note {', "fn f<'a>(c: char) { if c == '{' {} }", '/* a {', ' still } */ let b = r#"raw " { "#;']);
    assert.equal(c[0].trim(), 'let a = "";');
    assert.equal(c[1], "fn f<'a>(c: char) { if c == '' {} }");
    assert.equal(c[2].trim(), '');
    assert.equal(c[3].trim(), 'let b = "";');
  });

  it('a use tree is read as flat paths', () => {
    assert.deepEqual(flattenUse('a::{b, c::{d as e, self}, f::*}'), [
      { segs: ['a', 'b'], alias: null },
      { segs: ['a', 'c', 'd'], alias: 'e' },
      { segs: ['a', 'c'], self: true, alias: null },
      { segs: ['a', 'f'], star: true },
    ]);
  });

  it('Cargo.toml: the package, the library name code uses, and what it may depend on', () => {
    const t = readCargoToml('[package]\nname = "my-crate"\n\n[lib]\nname = "mine"\n\n[dependencies]\nserde = "1"\ntokio-util.workspace = true\n\n[dev-dependencies.pretty-assertions]\nversion = "1"\n'.split('\n'));
    assert.equal(t.package, 'my-crate'); assert.equal(t.libName, 'mine');
    assert.deepEqual([...t.deps].sort(), ['pretty_assertions', 'serde', 'tokio_util']);
    assert.equal(readCargoToml('[workspace]\nmembers = ["a"]\n'.split('\n')), null, 'a workspace root is not a crate');
  });
});

describe('Rust libraries', () => {
  const x = extractRustExports(lib);
  const L = x.libraries.get('acme-kit');
  const names = (label) => [...L.units.get(label).names.entries()].filter(([, r]) => !r.private).map(([n]) => n).sort();

  it('a crate is a Cargo.toml package; a file belongs to the nearest one above it', () => {
    assert.deepEqual([...x.libraries.keys()].sort(), ['acme-kit', 'kit-base', 'tool']);
    assert.equal(x.fallback, 0);
    assert.equal(x.fileLibrary.get('kit/src/shapes.rs'), 'acme-kit');
    assert.equal(x.libraries.get('tool').units.get('tool').main, true, 'a crate with only main.rs is a program');
  });

  it('units are the modules reached through pub mod, labelled by the name code uses', () => {
    assert.deepEqual([...L.units.keys()], ['acme_kit', 'acme_kit::shapes', 'acme_kit::shapes::deep']);
  });

  it('the root exports its pub items and what it re-exports, each at its declaration', () => {
    assert.deepEqual(names('acme_kit'), ['Circle', 'Engine', 'Mode', 'Serialize', '__macro_support', 'area', 'begin', 'first', 'kit', 'version']);
    const r = L.units.get('acme_kit').names;
    assert.deepEqual([r.get('Engine').kind, r.get('Engine').file, r.get('Engine').line], ['struct', 'kit/src/imp.rs', 1]);
    assert.deepEqual([r.get('begin').kind, r.get('begin').file, r.get('begin').line], ['fn', 'kit/src/imp.rs', 2], 'a renamed re-export is listed under its new name');
    assert.equal(r.get('Circle').file, 'kit/src/shapes.rs', 'pub use crate::shapes::* brings in the module\'s public names');
    assert.deepEqual([r.get('kit').kind, r.get('kit').line], ['macro', 15]);
    assert.deepEqual([r.get('Mode').kind, r.get('Mode').line], ['enum', 19], 'an item written in a macro call\'s body is taken as the module\'s');
  });

  it('what is not exported is not listed: private and pub(crate) items, a private module\'s unshared items, tests, methods, text in strings and comments', () => {
    const all = [...L.units.values()].flatMap((U) => [...U.names.entries()].filter(([, r]) => !r.private).map(([n]) => n));
    for (const n of ['private_fn', 'internal_only', 'not_reexported', 'unreachable_item', 'in_test', 'radius', 'in_a_string', 'commented', 'helper', 'S']) assert.ok(!all.includes(n), n);
    assert.equal(countNames(L), 14);
  });

  it('a pub(crate) item and a private module are kept as such, to say so of an import', () => {
    const r = L.units.get('acme_kit').names;
    assert.equal(r.get('internal_only').private, 'pub(crate)');
    assert.equal(r.get('hidden_mod').private, 'private module');
  });

  it('#[doc(hidden)] is restricted; another crate\'s item is a re-export; another crate\'s module whole is noted', () => {
    const U = L.units.get('acme_kit');
    assert.equal(U.names.get('__macro_support').restricted, '#[doc(hidden)]');
    assert.deepEqual([U.names.get('Serialize').kind, U.names.get('Serialize').via, U.names.get('Serialize').line], ['re-export', 'serde::Serialize', 7]);
    assert.deepEqual(U.globs, ['kit_base::*']);
  });

  it('the GUI\'s rows leave out what is not exported', () => {
    const rows = namedRecords(lib).filter((r) => r.library === 'acme-kit');
    assert.equal(rows.length, 14);
    assert.equal(rows.find((r) => r.name === '__macro_support').tier, 'restricted');
  });
});

describe('Rust imports', () => {
  it('a row per path, for the crate itself and its declared dependencies only', () => {
    const rows = rustImportRows(user);
    const mods = rows.map((r) => r.module);
    assert.ok(mods.includes('acme_kit::shapes::deep::MAX') && mods.includes('image::Rgba'));
    assert.ok(!mods.some((m) => /^(std|kit_local|crate)\b/.test(m)), 'std, a local module and crate:: are not another crate');
    assert.equal(rows.find((r) => r.module === 'acme_kit::shapes' && r.whole).line, 2);
    assert.equal(rows.find((r) => r.module === 'acme_kit::shapes' && r.star).line, 9);
    assert.equal(rows[0].from, 'shop');
  });

  const r = joinNamed(RUST, extractRustExports(lib).libraries, rustImportRows(user));
  const by = (name) => [...r.joined.values()].find((j) => j.name === name);

  it('a path is joined to the item it names, where the item is declared', () => {
    for (const n of ['Engine', 'begin', 'version', 'Circle', 'MAX', 'Mode', 'Serialize', 'base_fn']) assert.equal(by(n).verdict, 'resolved', n);
    assert.equal(by('Engine').def, 'kit/src/imp.rs:1');
    assert.equal(by('MAX').unit, 'acme_kit::shapes::deep');
    assert.equal(RUST.show('acme-kit', by('MAX')), 'acme_kit::shapes::deep::MAX');
  });

  it('a name another crate provides through pub use ...::* is found in that crate when it is among the libraries', () => {
    assert.equal(by('base_fn').def, 'base/src/lib.rs:1');
    const alone = new Map([['acme-kit', extractRustExports(lib).libraries.get('acme-kit')]]);
    const r2 = joinNamed(RUST, alone, rustImportRows(user));
    const miss = [...r2.joined.values()].find((j) => j.name === 'base_fn');
    assert.equal(miss.verdict, 'notfound');
    assert.match(miss.why, /also re-exports kit_base::\*/);
  });

  it('restricted, private-or-internal, package level and not found', () => {
    assert.equal(by('__macro_support').verdict, 'restricted');
    assert.match(describeNamedVerdict(by('__macro_support')), /\[#\[doc\(hidden\)\]\]/);
    assert.equal(by('internal_only').verdict, 'private');
    assert.match(describeNamedVerdict(by('internal_only')), /\(pub\(crate\)\)/);
    assert.equal(by('hidden_mod').verdict, 'private', 'a path through a private module stops at the module');
    assert.equal(by('Missing').verdict, 'notfound');
    const bound = r.verdicts.bound.map((j) => RUST.show('acme-kit', j)).sort();
    assert.deepEqual(bound, ['acme_kit::shapes', 'acme_kit::shapes::*']);
    assert.equal(r.totalSites, 16, 'a site is one path of a use statement, or one path written out in full');
  });

  it('a path written out in full where it is used is read like a use, for the crate\'s declared dependencies', () => {
    const inline = rustImportRows(user).filter((x) => x.inline).map((x) => x.module).sort();
    assert.deepEqual(inline, ['acme_kit::shapes::area', 'acme_kit::version', 'image::open'], 'not a local module, and not text inside a string');
    assert.deepEqual([by('area').verdict, by('area').unit, by('area').def], ['resolved', 'acme_kit::shapes', 'kit/src/shapes.rs:4']);
    assert.equal(by('version').siteCount, 2, 'the use and the written-out call are two sites of one name');
  });

  it('a crate in no library here is nobody\'s: no verdict for image::Rgba', () => {
    assert.ok(![...r.joined.values()].some((j) => /image/.test(j.unit)));
  });
});

describe('Rust with no Cargo.toml in the index', () => {
  const loose = fakeIndex({
    'w/alpha/src/lib.rs': 'pub fn go() {}\n',
    'w/core/src/lib.rs': 'pub fn x() {}\n',
    'w/beta/src/main.rs': 'use alpha::go;\nuse alpha::nope;\nuse alpha;\nuse core::fmt;\nuse core::x;\nfn main() {}\n',
  }, '.loose');
  const x = extractRustExports(loose);

  it('a directory that holds src/lib.rs is a library named by the directory, and the count is kept', () => {
    assert.deepEqual([...x.libraries.keys()].sort(), ['alpha', 'beta', 'core']);
    assert.equal(x.fallback, 3);
    assert.deepEqual(Object.keys(namedCatalogEntries(loose, { indexName: '.loose' })).sort(), ['rust:.loose/alpha', 'rust:.loose/beta', 'rust:.loose/core']);
  });

  it('a use is matched by the directory\'s name only where the name is found; a miss says nothing, and core is Rust\'s own', () => {
    const r = joinNamed(RUST, x.libraries, rustImportRows(loose));
    const got = [...r.joined.values()].map((j) => [j.unit, j.name, j.verdict, j.guessed]);
    assert.deepEqual(got, [['alpha', 'go', 'resolved', true]]);
    assert.match(describeNamedVerdict([...r.joined.values()][0]), /\[matched by directory\]/);
  });
});

describe('Rust in the catalog', () => {
  it('a crate is keyed rust:<package>; read back, it answers as the index did, re-exports through other crates included', () => {
    const cat = { version: CATALOG_VERSION, libraries: {} };
    mergeCatalog(cat, buildCatalogEntry(lib, { indexName: '.kit' }));
    assert.ok(cat.libraries['rust:acme-kit'] && cat.libraries['rust:kit-base']);
    assert.equal(cat.libraries['rust:acme-kit'].exportCount, 14);
    const back = JSON.parse(JSON.stringify(cat));
    const rows = rustImportRows(user);
    const shape = (r) => [...r.joined.values()].map((j) => [j.unit, j.name, j.verdict, j.def || null, j.marker || null]).sort();
    assert.deepEqual(shape(joinNamed(RUST, librariesFromCatalog(RUST, back), rows)), shape(joinNamed(RUST, extractRustExports(lib).libraries, rows)));
  });

  it('who uses a name: another index by name, a program of the same index as "<index> :: <crate>"', () => {
    const cat = { version: CATALOG_VERSION, libraries: {} };
    mergeCatalog(cat, buildCatalogEntry(lib, { indexName: '.kit' }));
    annotateUsedByNamed(cat, '.shop', user);
    annotateUsedByNamed(cat, '.kit', lib);
    const used = cat.libraries['rust:acme-kit'].usedBy;
    assert.deepEqual(used['acme_kit::Engine'], { '.shop': 1, '.kit :: tool': 1 });
    assert.deepEqual(used['acme_kit::shapes::deep::MAX'], { '.shop': 1 });
    assert.ok(!used['acme_kit::Missing'] && !used['acme_kit::internal_only']);
  });
});

describe('Rust exports, end to end on the command line', () => {
  it('--exports at three depths, --emit-catalog, --used-by, --imports and --imports-from', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-rust-'));
    try {
      const w = (rel, text) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
      for (const [fp, text] of Object.entries(kit())) w('kitsrc/' + fp, text);
      for (const [fp, text] of Object.entries(shop())) w('shopsrc/' + fp, text);
      w('all.txt', '.kitsrc\n.shopsrc\n');
      const ce = (...a) => spawnSync(process.execPath, [path.join(CE_ROOT, 'src', 'index.js'), ...a], { cwd: dir, encoding: 'utf8', timeout: 180000 });
      for (const n of ['kitsrc', 'shopsrc']) assert.equal(ce('--build-index', n, '--index-path', '.' + n).status, 0);

      const bare = ce('--index-path', '.kitsrc', '--exports').stdout;
      assert.match(bare, /3 libraries \(crates\), 5 modules, 15 exported name\(s\) \(Rust\)/);
      assert.match(bare, /acme-kit\s+3 modules\s+14 names/);
      assert.match(bare, /tool\s+1 module\s+0 names\s+1 is a program/);

      const byCrate = ce('--index-path', '.kitsrc', '--exports', 'acme-kit').stdout;
      assert.match(byCrate, /library acme-kit\s+\(Cargo\.toml in/);
      assert.match(byCrate, /acme_kit\s+10 name\(s\)\s+also re-exports kit_base::\* \(not expanded\)/);
      assert.match(byCrate, /acme_kit::shapes::deep\s+1 name\(s\)/);

      const byModule = ce('--index-path', '.kitsrc', '--exports', 'acme_kit').stdout;
      assert.match(byModule, /Engine\s+struct\s+->\s+.*imp\.rs:1/);
      assert.match(byModule, /__macro_support\s+fn\s+->.*R \[#\[doc\(hidden\)\]\]/);
      assert.doesNotMatch(byModule, /internal_only|hidden_mod|private_fn/);
      assert.match(ce('--index-path', '.kitsrc', '--exports', 'nosuch').stdout, /No crate or module is named 'nosuch'/);

      const emit = ce('--multi-index', '@all.txt', '--exports', '--emit-catalog', 'cat.json', '--catalog-replace');
      assert.equal(emit.status, 0, (emit.stderr || '').slice(0, 600));
      const cat = JSON.parse(fs.readFileSync(path.join(dir, 'cat.json'), 'utf8'));
      assert.equal(cat.libraries['rust:acme-kit'].usedBy['acme_kit::Engine']['.shopsrc'], 1);

      const usedBy = ce('--index-path', '.kitsrc', '--exports', 'acme_kit', '--used-by', 'cat.json').stdout;
      assert.match(usedBy, /Engine[\s\S]*used by .*\.shopsrc\(1\)/);

      const im = ce('--index-path', '.shopsrc', '--imports', 'cat.json').stdout;
      assert.match(im, /16 Rust import sites/);
      assert.match(im, /acme_kit::shapes::area\s+->\s+.*shapes\.rs:4 \(fn\)/);
      assert.match(im, /acme-kit \[Rust\]/);
      assert.match(im, /acme_kit::Engine\s+->\s+.*imp\.rs:1 \(struct\)/);
      assert.match(im, /acme_kit::base_fn\s+->\s+.*base[\\/]src[\\/]lib\.rs:1/);
      assert.match(im, /R\s+acme_kit::__macro_support/);
      assert.match(im, /!\s+acme_kit::internal_only\s.*\(pub\(crate\)\)/);
      assert.match(im, /\?\s+acme_kit::Missing/);
      assert.match(im, /P\s+acme_kit::shapes::\*/);
      // The paragraph on how Rust is joined moved to the guide (2026-12-31); the report names the marks and the section.
      assert.match(im, /Marks: .*P package level.*\n.*\n.*"Reading the marks of --imports and --imports-from"/);
      assert.doesNotMatch(im, /Rust: a use path names the item/);

      const from = ce('--index-path', '.shopsrc', '--imports-from', '.kitsrc').stdout;
      assert.match(from, /\(Rust; B declares 5 modules in 3 crates\)/);
      assert.match(from, /verdicts: 9 resolved, 2 package level, 1 restricted, 2 private-or-internal, 1 not found/);
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best-effort cleanup */ }
    }
  });
});
