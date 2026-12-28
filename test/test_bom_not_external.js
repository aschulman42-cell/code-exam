// Copyright (c) 2026 Andrew Schulman. All rights reserved.
// test_bom_not_external.js — --bom rows that said "external" about the language's own or the codebase's own; one library on several rows; Rust paths written out in full
//
// bom-external-rows-that-are-not-external (2026-12-28). Each case is a row that
// was wrong on a real index (Bram, ExoPlayer, a Python research codebase); the
// source files here are written by hand to show the same shape. What the change
// did on the real indexes is in docs/CODEEXAM_KNOWN_LIMITATIONS.md.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { classifyImports, bomSurface, bomReport } from '../src/core/imports.js';

function fakeIndex(files, indexPath = '.fake') {
  const fileLines = new Map();
  for (const [fp, text] of Object.entries(files)) fileLines.set(fp, text.split('\n'));
  return { fileLines, indexPath, files: fileLines, functionIndex: {} };
}
const classOf = (rows, mod) => { const r = rows.find((x) => x.module === mod || x.target === mod); return r ? r.cls : '(no row)'; };
const whyOf = (rows, mod) => (rows.find((x) => x.module === mod || x.target === mod) || {}).clsSource;

describe('Part A: the Python standard library is the whole list', () => {
  it('modules that were missing are stdlib, including ones later removed from Python', () => {
    const { rows } = classifyImports(fakeIndex({
      'tool.py': 'import fcntl\nimport pty\nimport termios\nimport atexit\nimport tomllib\nimport zoneinfo\nimport distutils.core\nimport imp\nimport cgi\nimport _thread\nimport notastdlibthing\n',
    }));
    for (const m of ['fcntl', 'pty', 'termios', 'atexit', 'tomllib', 'zoneinfo', 'distutils.core', 'imp', 'cgi', '_thread']) {
      assert.equal(classOf(rows, m), 'stdlib', m);
    }
    assert.equal(classOf(rows, 'notastdlibthing'), 'external');
  });
});

describe('Part J: a Python package anywhere in the index is the codebase\'s own', () => {
  const idx = fakeIndex({
    'proj.zip!proj/train/verl/__init__.py': '',
    'proj.zip!proj/train/verl/trainer/__init__.py': '',
    'proj.zip!proj/train/verl/trainer/main.py': 'from verl.utils import x\nimport verl\nfrom trainer import y\nimport numpy\n',
    'proj.zip!proj/train/verl/utils.py': '',
    'other.zip!other/src/__init__.py': '',
    'other.zip!other/src/tools.py': '',
    'other.zip!other/run.py': 'from src.tools import t\nfrom src import tools\n',
  });
  const { rows } = classifyImports(idx);

  it('an import of a package whose folder holds __init__.py is internal, wherever the folder sits', () => {
    assert.equal(classOf(rows, 'verl.utils'), 'internal');
    assert.equal(classOf(rows, 'verl'), 'internal');
    assert.equal(classOf(rows, 'src.tools'), 'internal');
    assert.match(whyOf(rows, 'verl.utils'), /package `verl` is in this index \(`proj\.zip!proj\/train\/verl\/`\)/);
  });

  it('only the top of a package tree is importable by its bare name; a package inside one is not', () => {
    assert.equal(classOf(rows, 'trainer'), 'external', '`trainer` is verl.trainer, not a top-level package');
    assert.equal(classOf(rows, 'numpy'), 'external');
  });
});

describe('Part B: a Rust use of the crate\'s own enum or module is not another crate', () => {
  const files = {
    'app/Cargo.toml': '[package]\nname = "app"\n\n[dependencies]\nserde = "1"\ntauri = "2"\n',
    'app/src/main.rs': [
      'mod token_accounting;',
      'mod inline_mod { pub struct Z; }',
      'use OwnedKind::{Dir, File};',
      'use token_accounting::{LiveAt, LiveLocate};',
      'use inline_mod::Z;',
      'use serde::Serialize;',
      'use std::fmt;',
      'use helper_scope::thing;',
      'enum OwnedKind { Dir, File }',
      'fn main() {}',
    ].join('\n'),
    'app/src/token_accounting.rs': 'pub struct LiveAt;\npub struct LiveLocate;\n',
  };

  it('with the crate\'s Cargo.toml indexed: a capitalised name and a declared module are internal', () => {
    const { rows } = classifyImports(fakeIndex(files));
    assert.equal(classOf(rows, 'OwnedKind'), 'internal');
    assert.match(whyOf(rows, 'OwnedKind'), /a type in scope/);
    assert.equal(classOf(rows, 'token_accounting'), 'internal');
    // (the `mod token_accounting;` line is a row of its own; this is the `use` that names something in it)
    assert.match(whyOf(rows, 'token_accounting::LiveAt'), /module `token_accounting` of this crate/);
    assert.equal(classOf(rows, 'inline_mod'), 'internal');
    // A lower-case name the manifest does not declare stays external: it may be a dependency declared somewhere
    // this reader does not look, and hiding a dependency is the worse error (test_imports.js pins the same).
    assert.equal(classOf(rows, 'helper_scope'), 'external');
    assert.match(whyOf(rows, 'helper_scope'), /not declared in any indexed Cargo\.toml/);
    assert.equal(classOf(rows, 'serde'), 'third-party');
    assert.equal(classOf(rows, 'std'), 'stdlib');
  });

  it('without a Cargo.toml: capitalised and declared modules are internal; an unknown lower-case name stays external', () => {
    const { ['app/Cargo.toml']: _drop, ...noManifest } = files;
    const { rows } = classifyImports(fakeIndex(noManifest));
    assert.equal(classOf(rows, 'OwnedKind'), 'internal');
    assert.equal(classOf(rows, 'token_accounting'), 'internal');
    assert.equal(classOf(rows, 'helper_scope'), 'external');
    assert.equal(classOf(rows, 'serde'), 'external');
  });
});

describe('Part C: Rust paths written out in full are sites of the dependency they name', () => {
  const files = {
    'app/Cargo.toml': '[package]\nname = "app"\n\n[dependencies]\ntauri = "2"\ntauri-build = "2"\n',
    'app/build.rs': 'fn main() { tauri_build::build() }\n',
    'app/src/main.rs': [
      'use tauri::Manager;',
      'use tauri::ipc::Channel;',
      '#[tauri::command]',
      'fn a<R: tauri::Runtime>(app: tauri::AppHandle<R>) {}',
      'fn main() { tauri::Builder::default(); other::thing(); }',
    ].join('\n'),
  };

  it('one row per crate, with its use lines and its written-out lines counted apart', () => {
    const { rows } = classifyImports(fakeIndex(files));
    const surface = bomSurface(rows);
    const tauri = surface.find((e) => e.pkg === 'tauri');
    assert.ok(tauri, 'one row for the crate: ' + surface.map((e) => e.pkg).join(', '));
    assert.ok(!surface.some((e) => e.pkg === 'tauri::ipc'), 'a module of the crate is not a row of its own');
    assert.equal(tauri.count - tauri.written, 2, 'two use lines');
    assert.equal(tauri.written, 3, 'three lines that write a tauri:: path out (one line names two; a line is one site)');
    const tb = surface.find((e) => e.pkg === 'tauri_build' || e.pkg === 'tauri-build');
    assert.ok(tb && tb.written === 1 && tb.count === 1, 'a crate used only by full path has a row with real sites');
    assert.ok(!surface.some((e) => e.pkg === 'other'), 'a path whose head is not a declared dependency is not counted');
  });

  it('the summary says how many sites are written-out paths; without a Cargo.toml none are read', () => {
    const withM = classifyImports(fakeIndex(files));
    assert.equal(withM.summary.writtenOut, 4);
    const { ['app/Cargo.toml']: _drop, ...noManifest } = files;
    const without = classifyImports(fakeIndex(noManifest));
    assert.equal(without.summary.writtenOut, 0);
    assert.ok(!without.rows.some((r) => r.written));
  });
});

describe('Parts D and E: a Java library is one row, and android.Manifest is the platform', () => {
  const idx = fakeIndex({
    'app/T.java': [
      'package app;',
      'import org.junit.Test;',
      'import static org.junit.Assert.assertThrows;',
      'import static org.junit.Assert.*;',
      'import static org.mockito.Mockito.mock;',
      'import org.mockito.ArgumentMatchers;',
      'import com.vendor.lib.Outer.Inner;',
      'import android.Manifest;',
      'import android.os.Bundle;',
      'public class T { }',
    ].join('\n'),
  });
  const { rows } = classifyImports(idx);

  it('a static import, or a nested class, is filed under its package and not under the class', () => {
    const surface = bomSurface(rows);
    const pk = surface.map((e) => e.pkg);
    assert.ok(pk.includes('org.junit') && !pk.includes('org.junit.Assert'), pk.join(', '));
    assert.equal(surface.find((e) => e.pkg === 'org.junit').count, 3);
    assert.ok(pk.includes('org.mockito') && !pk.includes('org.mockito.Mockito'), pk.join(', '));
    assert.equal(surface.find((e) => e.pkg === 'org.mockito').count, 2);
    assert.ok(pk.includes('com.vendor.lib') && !pk.includes('com.vendor.lib.Outer'), pk.join(', '));
  });

  it('`import android.Manifest;` is the android platform, as android.os.Bundle is', () => {
    assert.equal(classOf(rows, 'android.Manifest'), 'stdlib');
    assert.equal(classOf(rows, 'android.os.Bundle'), 'stdlib');
  });
});

describe('Part F: C and C++ standard headers, and compiler headers', () => {
  it('the headers that were missing are stdlib; a compiler\'s intrinsics header says what it is', () => {
    const { rows } = classifyImports(fakeIndex({
      'a.cpp': '#include <cerrno>\n#include <climits>\n#include <cfloat>\n#include <span>\n#include <format>\n#include <stdckdint.h>\n#include <arm_neon.h>\n#include <immintrin.h>\n#include <nosuchthing.h>\n',
    }));
    for (const h of ['cerrno', 'climits', 'cfloat', 'span', 'format', 'stdckdint.h']) assert.equal(classOf(rows, h), 'stdlib', h);
    assert.equal(classOf(rows, 'arm_neon.h'), 'stdlib');
    assert.match(whyOf(rows, 'arm_neon.h'), /compiler intrinsics header/);
    assert.equal(classOf(rows, 'immintrin.h'), 'stdlib');
    assert.equal(classOf(rows, 'nosuchthing.h'), 'external');
  });
});

describe('Part G: "not declared in any indexed manifest" only when a manifest of that language is indexed', () => {
  it('a package.json does not make a Python or Java row say a manifest was consulted', () => {
    const { rows } = classifyImports(fakeIndex({
      'package.json': '{ "dependencies": { "left-pad": "1" } }',
      'web/a.js': "import x from 'left-pad';\nimport y from 'undeclared-thing';\n",
      'py/a.py': 'import requests\n',
      'j/A.java': 'package j;\nimport org.mystery.Thing;\n',
    }));
    assert.match(whyOf(rows, 'undeclared-thing'), /not declared in any indexed manifest/, 'JavaScript: package.json was consulted');
    // The row gives its own evidence; that there was no manifest to check is said once, by the report (below).
    assert.equal(whyOf(rows, 'requests'), 'not python stdlib; not an indexed module');
    assert.equal(whyOf(rows, 'org.mystery'), 'unrecognized package `org.mystery`');
  });

  it('with that language\'s manifest indexed, the reason is as before', () => {
    const { rows } = classifyImports(fakeIndex({
      'requirements.txt': 'flask\n',
      'py/a.py': 'import requests\nimport flask\n',
      'build.gradle': "dependencies { implementation 'com.squareup.okhttp3:okhttp:4.0' }\n",
      'j/A.java': 'package j;\nimport org.mystery.Thing;\n',
    }));
    assert.match(whyOf(rows, 'requests'), /not declared in any indexed manifest/);
    assert.equal(classOf(rows, 'flask'), 'third-party');
    assert.match(whyOf(rows, 'org.mystery'), /not declared in any indexed manifest/);
  });

  it('the report names each language whose imports had no manifest of its kind to be checked against', () => {
    const rep = bomReport(fakeIndex({ 'py/a.py': 'import requests\n', 'j/A.java': 'package j;\nimport org.mystery.Thing;\n' }));
    assert.ok(Array.isArray(rep.noManifestFor));
    assert.deepEqual(rep.noManifestFor.map((n) => n.lang).sort(), ['java', 'py']);
    assert.match(rep.noManifestFor.find((n) => n.lang === 'java').note, /No Gradle or Maven file in this index/);
  });
});

describe('Part H: a dependency used only from test or example paths says so', () => {
  it('marks the row when every site is under a test or example path, and not otherwise', () => {
    const { rows } = classifyImports(fakeIndex({
      'src/main/A.java': 'package a;\nimport com.google.common.collect.Lists;\n',
      'src/test/java/ATest.java': 'package a;\nimport org.junit.Test;\nimport com.google.common.collect.Maps;\n',
    }));
    const surface = bomSurface(rows);
    assert.equal(surface.find((e) => e.pkg === 'org.junit').testOnly, true);
    assert.equal(surface.find((e) => e.pkg === 'com.google.common').testOnly, false);
  });
});
