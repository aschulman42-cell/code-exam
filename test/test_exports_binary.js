// Copyright (c) 2026 Andrew Schulman. All rights reserved.
// test_exports_binary.js — Windows binaries in the export catalog: the import, delay-load and export tables read at build time into the .op, a binary as a library, and the join by DLL and function name
//
// exports-catalog-binaries-op (2026-12-29). The binaries here are built by the
// test, byte by byte; no real DLL is read and none is named as the provider of
// anything it really exports.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readPETables, formatPETables, parsePETableBlock, mangledTableNames } from '../src/core/pe-tables.js';
import { processBinary } from '../src/binstrings.js';
import { extractBinaryExports, binaryImportRows, linkBinaries, resolveBinaryImport } from '../src/core/exports-binary.js';
import { binariesWithoutTablesLine } from '../src/commands/exports.js';
import { binariesNeedTablesNote } from '../src/commands/imports.js';
import { NAMED, namedById, namedCatalogEntries, librariesFromCatalog, joinNamed, namedRecords, describeNamedVerdict } from '../src/core/exports-named.js';

/**
 * A minimal PE32+ (or PE32) image with one section holding the tables.
 * imports / delay: [{ dll, fns: [name | ordinalNumber] }]
 * exports: { name, base, entries: [{ name?, fwd? } | null] }   (null: an unused ordinal slot)
 */
function buildPE({ imports = [], delay = [], exports = null, machine = 0x8664, strings = [] } = {}) {
  const plus = machine !== 0x14c;
  const S = Buffer.alloc(0x4000); let p = 0x10;
  const rva = (o) => 0x1000 + o;
  const even = () => { if (p % 2) p++; };
  const str = (s) => { const o = p; S.write(s + '\0', o, 'latin1'); p += s.length + 1; even(); return rva(o); };
  const hint = (s) => { const o = p; S.writeUInt16LE(0, o); S.write(s + '\0', o + 2, 'latin1'); p += s.length + 3; even(); return rva(o); };
  const thunks = (fns) => {
    const vals = fns.map((f) => (typeof f === 'number' ? { ord: f } : { at: hint(f) }));
    while (p % 8) p++;
    const o = p; const w = plus ? 8 : 4;
    for (const v of vals) {
      if (v.ord != null) { if (plus) { S.writeUInt32LE(v.ord, p); S.writeUInt32LE(0x80000000, p + 4); } else S.writeUInt32LE((0x80000000 | v.ord) >>> 0, p); } else S.writeUInt32LE(v.at, p);
      p += w;
    }
    p += w;
    return rva(o);
  };
  const dirs = new Map();
  for (const s of strings) str(s);
  if (imports.length) {
    const ds = imports.map((d) => ({ ilt: thunks(d.fns), name: str(d.dll) }));
    while (p % 4) p++;
    const o = p;
    for (const d of ds) { S.writeUInt32LE(d.ilt, p); S.writeUInt32LE(d.name, p + 12); S.writeUInt32LE(d.ilt, p + 16); p += 20; }
    p += 20; dirs.set(1, [rva(o), p - o]);
  }
  if (delay.length) {
    const ds = delay.map((d) => ({ int: thunks(d.fns), name: str(d.dll) }));
    while (p % 4) p++;
    const o = p;
    for (const d of ds) { S.writeUInt32LE(1, p); S.writeUInt32LE(d.name, p + 4); S.writeUInt32LE(d.int, p + 16); p += 32; }
    p += 32; dirs.set(13, [rva(o), p - o]);
  }
  if (exports) {
    while (p % 4) p++;
    const start = p; p += 40;
    const nameRva = str(exports.name);
    const fnRvas = exports.entries.map((e, i) => (e == null ? 0 : e.fwd ? str(e.fwd) : 0x3000 + i * 16));
    const named = exports.entries.map((e, i) => ({ e, i })).filter((x) => x.e && x.e.name).sort((a, b) => (a.e.name < b.e.name ? -1 : 1));
    const nameRvas = named.map((x) => str(x.e.name));
    while (p % 4) p++;
    const fo = p; for (const r of fnRvas) { S.writeUInt32LE(r, p); p += 4; }
    const no = p; for (const r of nameRvas) { S.writeUInt32LE(r, p); p += 4; }
    const oo = p; for (const x of named) { S.writeUInt16LE(x.i, p); p += 2; }
    S.writeUInt32LE(nameRva, start + 12); S.writeUInt32LE(exports.base ?? 1, start + 16);
    S.writeUInt32LE(fnRvas.length, start + 20); S.writeUInt32LE(named.length, start + 24);
    S.writeUInt32LE(rva(fo), start + 28); S.writeUInt32LE(rva(no), start + 32); S.writeUInt32LE(rva(oo), start + 36);
    dirs.set(0, [rva(start), p - start]);
  }
  const H = Buffer.alloc(0x200);
  H.writeUInt16LE(0x5A4D, 0); H.writeUInt32LE(0x40, 0x3C);
  H.write('PE\0\0', 0x40, 'latin1');
  H.writeUInt16LE(machine, 0x44); H.writeUInt16LE(1, 0x46);
  const optSize = (plus ? 112 : 96) + 16 * 8;
  H.writeUInt16LE(optSize, 0x54);
  const opt = 0x58;
  H.writeUInt16LE(plus ? 0x20b : 0x10b, opt);
  const dd = opt + (plus ? 112 : 96);
  H.writeUInt32LE(16, dd - 4);
  for (const [i, [r, size]] of dirs) { H.writeUInt32LE(r, dd + i * 8); H.writeUInt32LE(size, dd + i * 8 + 4); }
  const sh = opt + optSize;
  H.write('.rdata', sh, 'latin1'); H.writeUInt32LE(S.length, sh + 8); H.writeUInt32LE(0x1000, sh + 12); H.writeUInt32LE(S.length, sh + 16); H.writeUInt32LE(0x200, sh + 20);
  return Buffer.concat([H, S]);
}

const SHAPES = buildPE({
  exports: { name: 'shapes.dll', base: 1, entries: [{ name: 'DrawShape' }, { name: 'OldDraw', fwd: 'CANVAS.PaintShape' }, {}, null, { name: 'AreaOf' }] },
  imports: [{ dll: 'CANVAS.dll', fns: ['PaintShape', 2] }],
  strings: ['shape drawing library'],
});
const CANVAS = buildPE({
  exports: { name: 'canvas.dll', base: 1, entries: [{ name: 'PaintShape' }, { name: 'ClearAll' }, {}] },
  strings: ['canvas backing store'],
});
const APP = buildPE({
  imports: [
    { dll: 'shapes.dll', fns: ['DrawShape', 'OldDraw', 'NoSuchExport', 3, 9] },
    { dll: 'api-ms-win-shape-l1-1-0.dll', fns: ['AreaOf', 'PaintShape', 'Unknown'] },
    { dll: 'NOTINDEXED.dll', fns: ['Whatever'] },
  ],
  delay: [{ dll: 'CANVAS.DLL', fns: ['ClearAll'] }],
  strings: ['an application that draws shapes'],
});

function opIndex(bins, indexPath = '.bins') {
  const fileLines = new Map();
  for (const [name, buf] of Object.entries(bins)) {
    const op = processBinary(buf, name, {});
    fileLines.set(`${name}.op`, op.content.split('\n'));
  }
  return { fileLines, indexPath, files: fileLines, functionIndex: {} };
}

describe('the tables of a PE file', () => {
  it('imports by name and by ordinal, delay-load imports, exports with ordinals and forwarders', () => {
    const t = readPETables(APP);
    assert.equal(t.machine, 'x64');
    assert.deepEqual(t.imports.map((d) => [d.dll, d.fns.map((f) => f.name ?? `#${f.ordinal}`)]), [
      ['shapes.dll', ['DrawShape', 'OldDraw', 'NoSuchExport', '#3', '#9']],
      ['api-ms-win-shape-l1-1-0.dll', ['AreaOf', 'PaintShape', 'Unknown']],
      ['NOTINDEXED.dll', ['Whatever']],
    ]);
    assert.deepEqual(t.delay.map((d) => [d.dll, d.fns.map((f) => f.name)]), [['CANVAS.DLL', ['ClearAll']]]);
    assert.equal(t.exports, null);
    const s = readPETables(SHAPES);
    assert.equal(s.exports.dllName, 'shapes.dll');
    assert.deepEqual(s.exports.names, [
      { ordinal: 1, name: 'DrawShape', fwd: null }, { ordinal: 2, name: 'OldDraw', fwd: 'CANVAS.PaintShape' },
      { ordinal: 3, name: null, fwd: null }, { ordinal: 5, name: 'AreaOf', fwd: null },
    ]);
  });

  it('a 32-bit image is read with 4-byte thunks', () => {
    const t = readPETables(buildPE({ machine: 0x14c, imports: [{ dll: 'a.dll', fns: ['One', 7] }] }));
    assert.equal(t.machine, 'x86');
    assert.deepEqual(t.imports[0].fns.map((f) => f.name ?? `#${f.ordinal}`), ['One', '#7']);
  });

  it('what is not a PE file gives null, and a damaged one does not throw', () => {
    assert.equal(readPETables(Buffer.from('\x7fELF\x02\x01\x01 some text that is long enough to look at')), null);
    assert.equal(readPETables(Buffer.alloc(10)), null);
    const cut = SHAPES.subarray(0, 0x260);
    assert.doesNotThrow(() => readPETables(cut));
    const wild = Buffer.from(SHAPES); wild.writeUInt32LE(0x7fffff00, 0x58 + 112 + 8);   // the import directory points nowhere
    assert.doesNotThrow(() => readPETables(wild));
  });

  it('the block written into a .op reads back the same', () => {
    const t = readPETables(SHAPES);
    const lines = formatPETables(t);
    assert.ok(lines.every((l) => l.startsWith('//')), 'comments only: no pseudo-function is made of it');
    assert.match(lines[0], /^\/\/ PE tables: x64/);
    assert.ok(lines.includes('// imports CANVAS.dll') && lines.includes('//   PaintShape') && lines.includes('//   #2'));
    assert.ok(lines.includes('//   2 OldDraw -> CANVAS.PaintShape') && lines.includes('//   3'));
    const back = parsePETableBlock(['// Source: shapes.dll', ...lines, 'void f() {', '}']);
    assert.equal(back.machine, 'x64');
    assert.deepEqual(back.imports.map((d) => [d.dll, d.delay, d.fns.map((f) => f.name ?? `#${f.ordinal}`)]), [['CANVAS.dll', false, ['PaintShape', '#2']]]);
    assert.deepEqual(back.exports.names.map((n) => [n.ordinal, n.name, n.fwd]), [[1, 'DrawShape', null], [2, 'OldDraw', 'CANVAS.PaintShape'], [3, null, null], [5, 'AreaOf', null]]);
    assert.equal(back.exports.names[0].line, 2 + lines.indexOf('//   1 DrawShape'));
    assert.equal(parsePETableBlock(['// Source: x', 'void f() {', '}']), null);
  });
});

describe('C++ names in the block, with a demangler', () => {
  const CPP = buildPE({ imports: [{ dll: 'KERNEL32.dll', fns: ['?Tick@Clock@@QEAAXXZ', 'Sleep'] }], exports: { name: 'shapes.dll', base: 1, entries: [{ name: '??0Shape@@QEAA@XZ' }, { name: 'DrawShape' }] } });
  const dem = new Map([['??0Shape@@QEAA@XZ', 'public: __cdecl Shape::Shape(void)'], ['?Tick@Clock@@QEAAXXZ', 'public: void __cdecl Clock::Tick(void)']]);
  it('the mangled name stays, the readable form follows it, and both read back', () => {
    const t = readPETables(CPP);
    assert.deepEqual(mangledTableNames(t).sort(), ['??0Shape@@QEAA@XZ', '?Tick@Clock@@QEAAXXZ']);
    const lines = formatPETables(t, dem);
    assert.ok(lines.includes('//   ?Tick@Clock@@QEAAXXZ  = public: void __cdecl Clock::Tick(void)'));
    assert.ok(lines.includes('//   1 ??0Shape@@QEAA@XZ  = public: __cdecl Shape::Shape(void)'));
    assert.ok(lines.includes('//   Sleep'), 'a name the demangler did not change has nothing added');
    const b = parsePETableBlock(lines);
    assert.deepEqual(b.imports[0].fns.map((f) => [f.name, f.readable]), [['?Tick@Clock@@QEAAXXZ', 'public: void __cdecl Clock::Tick(void)'], ['Sleep', undefined]]);
    assert.deepEqual(b.exports.names.map((n) => [n.name, n.readable]), [['??0Shape@@QEAA@XZ', 'public: __cdecl Shape::Shape(void)'], ['DrawShape', undefined]]);
    assert.deepEqual(formatPETables(t), formatPETables(t, new Map()), 'and with no demangler the block is as before');
  });
  it('an export is still keyed and joined by its mangled name, and its kind says the readable one', () => {
    const fileLines = new Map([['bin/shapes.dll.op', [...formatPETables(readPETables(CPP), dem), '//', 'void shapes_dll() {', '}']]]);
    const x = extractBinaryExports({ fileLines, indexPath: '.b', files: fileLines, functionIndex: {} });
    const rec = [...x.libraries.get('shapes.dll').units.values()][0].names.get('??0Shape@@QEAA@XZ');
    assert.equal(rec.kind, 'function, ordinal 1, C++ public: __cdecl Shape::Shape(void)');
    const r = resolveBinaryImport(linkBinaries(x.libraries), { dll: 'shapes.dll', name: '??0Shape@@QEAA@XZ', file: 'app.exe.op', line: 1, dir: 'bin', machine: 'x64' });
    assert.equal(r[0].verdict, 'resolved');
  });
});

describe('a .op made from a binary', () => {
  it('carries the tables as comments ahead of the strings, and a file that is not PE is as before', () => {
    const op = processBinary(SHAPES, 'bin/shapes.dll', {});
    const lines = op.content.split('\n');
    const at = lines.findIndex((l) => l.startsWith('// PE tables'));
    assert.ok(at > 0 && at < lines.findIndex((l) => l.startsWith('void ')));
    assert.equal(op.stats.peImports, 2); assert.equal(op.stats.peExports, 4);
    const plain = processBinary(Buffer.from('\x7fELF\0\0\0\0hello world string\0another string here\0'), 'lib/x.so', {});
    assert.ok(!plain.content.includes('PE tables'));
  });
});

describe('binaries as libraries', () => {
  const idx = opIndex({ 'bin/shapes.dll': SHAPES, 'bin/canvas.dll': CANVAS, 'bin/app.exe': APP });
  const x = extractBinaryExports(idx);

  it('a binary with an export table is a library named by its file; one with none is not', () => {
    assert.deepEqual([...x.libraries.keys()].sort(), ['canvas.dll', 'shapes.dll']);
    assert.equal(x.files, 3);
    assert.equal(x.fallback, 0);
    const U = x.libraries.get('shapes.dll').units.get('shapes.dll');
    assert.deepEqual([...U.names.keys()], ['DrawShape', 'OldDraw', '#3', 'AreaOf']);
    assert.equal(U.names.get('DrawShape').kind, 'function, ordinal 1');
    assert.equal(U.names.get('OldDraw').kind, 'forwarder to CANVAS.PaintShape, ordinal 2');
    assert.equal(U.names.get('#3').kind, 'ordinal only');
    assert.equal(U.names.get('AreaOf').file, 'bin/shapes.dll.op');
    assert.equal(U.alias, 'x64');
  });

  it('two binaries of one file name are told apart by path', () => {
    const two = extractBinaryExports(opIndex({ 'System32/shapes.dll': SHAPES, 'SysWOW64/shapes.dll': SHAPES }));
    assert.deepEqual([...two.libraries.keys()].sort(), ['SysWOW64/shapes.dll', 'System32/shapes.dll']);
    assert.deepEqual(namedRecords(opIndex({ 'System32/shapes.dll': SHAPES, 'SysWOW64/shapes.dll': SHAPES })).filter((r) => r.name === 'DrawShape').map((r) => r.package).sort(),
      ['SysWOW64/shapes.dll', 'System32/shapes.dll'], 'and stay apart as groups of a list');
  });

  it('an index built before the tables were written has no libraries, and says how many .op files lack them', () => {
    const old = { fileLines: new Map([['bin/old.dll.op', ['// Source: bin/old.dll', '//', 'void old_dll() {', '    CreateFileW();', '}']]]), indexPath: '.old', functionIndex: {} };
    const o = extractBinaryExports(old);
    assert.equal(o.libraries.size, 0); assert.equal(o.files, 0); assert.equal(o.withoutTables, 1);
    assert.match(binariesWithoutTablesLine(old), /holds 1 \.op file .* with no import or export tables in it: .*Rebuild/);
    const mixed = opIndex({ 'bin/shapes.dll': SHAPES }); mixed.fileLines.set('bin/old.dll.op', ['// Source: bin/old.dll', '//', 'void old_dll() {', '}']);
    assert.match(binariesWithoutTablesLine(mixed), /holds 1 \.op file .*, beside 1 that has them:/, 'said for a mixed index too');
    assert.equal(binariesWithoutTablesLine(opIndex({ 'bin/shapes.dll': SHAPES })), null);
    const libs = { 'pe:shapes.dll': { language: 'pe' } };
    assert.match(binariesNeedTablesNote({ fileLines: new Map([['a.c', ['GetModuleHandle(0);']]]) }, libs), /1 of them is a Windows binary.*A call in source code/);
    assert.match(binariesNeedTablesNote(old, libs), /holds 1 \.op file with no tables/);
    assert.doesNotMatch(binariesNeedTablesNote(old, libs), /source code/);
    assert.equal(binariesNeedTablesNote(opIndex({ 'bin/app.exe': APP }), libs), null, 'an index with import tables gets no such note');
    assert.equal(binariesNeedTablesNote(old, { 'go:x': { language: 'go' } }), null);
  });

  it('the shared layer lists them, for the commands and the GUI', () => {
    assert.ok(NAMED.some((d) => d.id === 'pe'));
    const recs = namedRecords(idx).filter((r) => r.named === 'pe');
    assert.equal(recs.find((r) => r.name === 'PaintShape').library, 'canvas.dll');
    assert.equal(recs.find((r) => r.name === 'DrawShape').tier, 'declared');
  });
});

describe('the join', () => {
  const idx = opIndex({ 'bin/shapes.dll': SHAPES, 'bin/canvas.dll': CANVAS, 'bin/app.exe': APP });
  const d = namedById('pe');
  const libs = d.read(idx).libraries;
  const ctx = linkBinaries(libs);
  const rows = binaryImportRows(idx);
  const row = (dll, fn) => rows.find((r) => r.file === 'bin/app.exe.op' && r.dll === dll && (r.name === fn || r.ordinal === fn));
  const brief = (vs) => vs.map((v) => `${v.verdict} ${v.library} ${v.name || '-'}`);

  it('a row per imported function, delay-load included, each from the binary it is in', () => {
    assert.equal(rows.filter((r) => r.file === 'bin/app.exe.op').length, 10);
    assert.equal(row('CANVAS.DLL', 'ClearAll').delay, true);
    assert.equal(row('shapes.dll', 'DrawShape').from, 'app.exe');
    assert.equal(rows.find((r) => r.file === 'bin/shapes.dll.op' && r.name === 'PaintShape').from, 'shapes.dll');
  });

  it('a named import of an indexed DLL resolves to its export, whatever the case of the DLL name', () => {
    assert.deepEqual(brief(resolveBinaryImport(ctx, row('shapes.dll', 'DrawShape'))), ['resolved shapes.dll DrawShape']);
    assert.deepEqual(brief(resolveBinaryImport(ctx, row('CANVAS.DLL', 'ClearAll'))), ['resolved canvas.dll ClearAll']);
  });

  it('a forwarded export resolves and says where it forwards; a name the DLL does not export is not found', () => {
    const f = resolveBinaryImport(ctx, row('shapes.dll', 'OldDraw'))[0];
    assert.equal(f.verdict, 'resolved'); assert.match(f.kind, /forwarder to CANVAS\.PaintShape/);
    const n = resolveBinaryImport(ctx, row('shapes.dll', 'NoSuchExport'))[0];
    assert.equal(n.verdict, 'notfound'); assert.match(n.why, /shapes\.dll as indexed exports no NoSuchExport/);
  });

  it('an import by ordinal takes its name from the exporter\'s table, or says the export has none, or that there is no such ordinal', () => {
    const viaShapes = rows.find((r) => r.file === 'bin/shapes.dll.op' && r.ordinal === 2);
    const a = resolveBinaryImport(ctx, viaShapes)[0];
    assert.equal(a.name, 'ClearAll'); assert.equal(a.verdict, 'resolved'); assert.equal(a.guessed, 'imported by ordinal 2');
    const b = resolveBinaryImport(ctx, row('shapes.dll', 3))[0];
    assert.equal(b.name, '#3'); assert.equal(b.verdict, 'resolved'); assert.equal(b.kind, 'ordinal only');
    const c = resolveBinaryImport(ctx, row('shapes.dll', 9))[0];
    assert.equal(c.verdict, 'notfound'); assert.match(c.why, /no export with ordinal 9/);
  });

  it('an API set names no DLL: matched by function name when one indexed binary really exports it, else left alone', () => {
    const a = resolveBinaryImport(ctx, row('api-ms-win-shape-l1-1-0.dll', 'AreaOf'))[0];
    assert.equal(a.library, 'shapes.dll'); assert.match(a.guessed, /matched by name/);
    // PaintShape is exported by canvas.dll; shapes.dll only forwards a different name to it.
    assert.deepEqual(brief(resolveBinaryImport(ctx, row('api-ms-win-shape-l1-1-0.dll', 'PaintShape'))), ['resolved canvas.dll PaintShape']);
    assert.deepEqual(resolveBinaryImport(ctx, row('api-ms-win-shape-l1-1-0.dll', 'Unknown')), []);
    const both = linkBinaries(extractBinaryExports(opIndex({ 'a/one.dll': buildPE({ exports: { name: 'one.dll', entries: [{ name: 'Same' }] } }), 'a/two.dll': buildPE({ exports: { name: 'two.dll', entries: [{ name: 'Same' }] } }) })).libraries);
    assert.deepEqual(resolveBinaryImport(both, { dll: 'api-ms-win-x-l1-1-0.dll', name: 'Same', file: 'z.exe.op', line: 1 }), [], 'two real exporters: not judged');
  });

  it('an API-set import is never matched to the importing binary itself', () => {
    const front = buildPE({ exports: { name: 'front.dll', entries: [{ name: 'Same' }] }, imports: [{ dll: 'api-ms-win-x-l1-1-0.dll', fns: ['Same'] }] });
    const back = buildPE({ exports: { name: 'back.dll', entries: [{ name: 'Same' }] } });
    const i2 = opIndex({ 'a/front.dll': front, 'a/back.dll': back });
    const c2 = linkBinaries(extractBinaryExports(i2).libraries);
    const r = binaryImportRows(i2).find((x) => x.from === 'front.dll');
    assert.deepEqual(brief(resolveBinaryImport(c2, r)), ['resolved back.dll Same']);
  });

  it('a DLL that is not indexed gives no verdict', () => {
    assert.deepEqual(resolveBinaryImport(ctx, row('NOTINDEXED.dll', 'Whatever')), []);
  });

  it('only a copy built for the importer\'s machine is judged; of several, the one beside the importer, else neither', () => {
    const x86 = buildPE({ machine: 0x14c, exports: { name: 'shapes.dll', entries: [{ name: 'DrawShape' }] } });
    const two = linkBinaries(extractBinaryExports(opIndex({ 'System32/shapes.dll': SHAPES, 'SysWOW64/shapes.dll': x86 })).libraries);
    const r = (o) => resolveBinaryImport(two, { dll: 'shapes.dll', name: 'DrawShape', file: 'q/app.exe.op', line: 1, ...o });
    assert.equal(r({ dir: 'SysWOW64', machine: 'x64' })[0].library, 'System32/shapes.dll', 'the machine decides before the directory');
    assert.equal(r({ dir: 'elsewhere', machine: 'x86' })[0].library, 'SysWOW64/shapes.dll');
    assert.deepEqual(r({ dir: 'elsewhere', machine: 'arm64' }), []);
    const one = linkBinaries(extractBinaryExports(opIndex({ 'System32/shapes.dll': SHAPES })).libraries);
    assert.deepEqual(resolveBinaryImport(one, { dll: 'shapes.dll', name: 'NoSuchExport', file: 'q/app.exe.op', line: 1, dir: 'q', machine: 'x86' }), [], 'the only copy is for another machine: not judged, so no false "not found"');
    const same = linkBinaries(extractBinaryExports(opIndex({ 'a/shapes.dll': SHAPES, 'b/shapes.dll': SHAPES })).libraries);
    const s = (dir) => resolveBinaryImport(same, { dll: 'shapes.dll', name: 'DrawShape', file: 'z.op', line: 1, dir, machine: 'x64' });
    assert.equal(s('b')[0].library, 'b/shapes.dll');
    assert.deepEqual(s('c'), []);
  });

  it('the verdict line says how a name was matched', () => {
    const viaShapes = rows.find((r) => r.file === 'bin/shapes.dll.op' && r.ordinal === 2);
    const j = joinNamed(d, libs, [viaShapes]).verdicts.resolved[0];
    assert.match(describeNamedVerdict(j), /\[imported by ordinal 2\]$/);
    assert.match(describeNamedVerdict({ verdict: 'resolved', def: 'a.h:1', kind: 'class', guessed: true }), /\[matched by directory\]$/, 'the older marker is unchanged');
  });

  it('through a catalog and back, the join says the same', () => {
    const cat = { libraries: namedCatalogEntries(idx, { indexName: '.bins' }) };
    assert.ok(cat.libraries['pe:shapes.dll'] && cat.libraries['pe:canvas.dll']);
    const flat = (r) => [...r.joined.values()].map((j) => `${j.verdict} ${j.library} ${j.name || '-'} ${j.siteCount} ${j.guessed || ''}`).sort();
    assert.deepEqual(flat(joinNamed(d, librariesFromCatalog(d, cat), rows)), flat(joinNamed(d, libs, rows)));
  });
});
