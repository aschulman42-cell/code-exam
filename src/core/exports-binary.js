// Copyright (c) 2026 Andrew Schulman. All rights reserved.
// exports-binary.js — Windows binaries for the export catalog: a DLL as a library of the names its export table states, and the join of another binary's import table to them
//
// exports-catalog-binaries-op (2026-12-29). Everything here is read from the
// table block that a build writes into a binary's .op (pe-tables.js); no binary
// is opened. An index built before that day has .op files with no block: it
// lists nothing here until it is rebuilt.
//
// What a binary states:
//   - exports: name and ordinal; a forwarder says which DLL and name it passes
//     to; an export with no name is listed as `#<ordinal>`.
//   - imports: a DLL name and, per function, a name or an ordinal. Delay-load
//     imports are imports.
//
// The join, and what it does not know:
//   - A DLL is matched by file name, whatever its case, and only a copy built
//     for the importer's machine. Of several such copies, the one in the
//     importer's directory; else none is judged.
//   - An import by ordinal takes its name from the exporter's table.
//   - `api-ms-win-*` and `ext-ms-*` name an API set, not a DLL (half of all
//     imported functions in Windows 11 system binaries). Which DLL stands
//     behind one is in a schema this does not read, so such an import is
//     matched by function name alone, and only when exactly one indexed binary
//     exports the name itself (not as a forwarder). It is marked as such.
//   - Run-time loading (LoadLibrary, GetProcAddress) is in no table.

import { parsePETableBlock } from './pe-tables.js';

const norm = (p) => String(p).replace(/\\/g, '/');
const baseOf = (p) => { const s = norm(p); const i = s.lastIndexOf('/'); const j = s.lastIndexOf('!'); return s.slice(Math.max(i, j) + 1); };
const dirOf = (p) => { const s = norm(p); const i = s.lastIndexOf('/'); return i < 0 ? '' : s.slice(0, i); };
const isApiSet = (dll) => /^(?:api|ext)-ms-/i.test(String(dll || ''));
const low = (s) => String(s || '').toLowerCase();

const cache = new WeakMap();

/** Every .op of an index that carries a table block: [{ file, bin, base, dir, t }], and how many .op files carry none. */
function tables(index) {
  const hit = cache.get(index); if (hit) return hit;
  const withTables = []; let without = 0;
  for (const [fp0, lines] of index.fileLines || []) {
    const fp = norm(fp0); if (!/\.op$/i.test(fp) || !lines) continue;
    const t = parsePETableBlock(lines);
    if (!t) { without++; continue; }
    const bin = fp.replace(/\.op$/i, '');
    withTables.push({ file: fp, bin, base: baseOf(bin), dir: dirOf(bin), t });
  }
  // A file name that two binaries of the index share says nothing by itself: both are named by path.
  const seen = new Map();
  for (const b of withTables) seen.set(low(b.base), (seen.get(low(b.base)) || 0) + 1);
  for (const b of withTables) b.name = seen.get(low(b.base)) > 1 ? b.bin : b.base;
  const out = { withTables, without };
  cache.set(index, out);
  return out;
}

/**
 * An index's binaries as libraries, in the shape exports-named.js takes:
 * library = { name, lang: 'pe', manifest: true, dir, units: Map(the library's name -> unit) }
 * unit = { label, dir, alias: machine, main, restricted: null, names: Map(name -> { kind, file, line }) }
 * `kind` carries the ordinal and, for a forwarder, its target, so that a catalog keeps both.
 */
export function extractBinaryExports(index) {
  const { withTables, without } = tables(index);
  const libraries = new Map(); const fileLibrary = new Map();
  for (const b of withTables) {
    fileLibrary.set(b.file, b.name);
    if (!b.t.exports || !b.t.exports.names.length) continue;
    const names = new Map();
    for (const n of b.t.exports.names) {
      const key = n.name || `#${n.ordinal}`;
      if (names.has(key)) continue;
      const fwd = n.fwd ? `forwarder to ${n.fwd}` : null;
      // A C++ name's readable form, when the index was built with --demangler, is part of the kind: it is shown and kept in a catalog.
      names.set(key, { kind: (n.name ? `${fwd || 'function'}, ordinal ${n.ordinal}` : (fwd ? `${fwd}, ordinal only` : 'ordinal only')) + (n.readable ? `, C++ ${n.readable}` : ''), file: b.file, line: n.line });
    }
    libraries.set(b.name, { name: b.name, lang: 'pe', manifest: true, dir: b.dir, by: ['export table'],
      // The unit carries the library's own name: two copies of one DLL must not fall into one group of a list.
      units: new Map([[b.name, { label: b.name, dir: b.dir, alias: b.t.machine || null, main: /\.exe$/i.test(b.base), restricted: null, names }]]) });
  }
  return { lang: 'pe', files: withTables.length, manifests: libraries.size, libraries, fileLibrary, fallback: 0, withoutTables: without };
}

/** One row per imported function: { file, line, dll, name | ordinal, delay, machine, dir, from }. */
export function binaryImportRows(index) {
  const rows = [];
  for (const b of tables(index).withTables) {
    for (const d of b.t.imports) for (const f of d.fns) {
      rows.push({ file: b.file, line: f.line, dll: d.dll, name: f.name ?? null, ordinal: f.ordinal ?? null, delay: !!d.delay, machine: b.t.machine || null, dir: b.dir, from: b.name, test: false });
    }
  }
  return rows;
}

/** Libraries by DLL file name, each with its ordinals, and every exported name with the libraries that export it. */
export function linkBinaries(libraries) {
  const byName = new Map(); const byExport = new Map(); const info = new Map();
  const put = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
  for (const L of libraries.values()) {
    put(byName, low(baseOf(L.name)), L);
    const U = [...L.units.values()][0]; if (!U) continue;
    const ords = new Map();
    for (const [name, rec] of U.names) {
      const o = /^#(\d+)$/.exec(name) || /ordinal (\d+)$/.exec(String(rec.kind || ''));
      if (o) ords.set(Number(o[1]), name);
      if (!name.startsWith('#')) put(byExport, name, { L, U, rec, forwarder: /^forwarder to /.test(String(rec.kind || '')) });
    }
    info.set(L, { U, ords, machine: U.alias || null, dir: L.dir || '' });
  }
  return { byName, byExport, info };
}

function verdict(L, U, name, rec, guessed) {
  return { library: L.name, unit: U.label, manifest: true, guessed: guessed || false, name, kind: rec.kind, def: `${rec.file}:${rec.line}`, sites: 1, verdict: 'resolved' };
}

/**
 * The indexed copy of a DLL an import is judged against. A binary loads only a DLL built for its own machine, so
 * a copy built for another is no candidate (a 32-bit program judged against the 64-bit ntdll.dll gave nine false
 * "not found" on the first real run). Of the rest: the only one, else the one beside the importer, else none.
 */
function pick(ctx, libs, row) {
  const fits = libs.filter((L) => { const m = ctx.info.get(L)?.machine; return !row.machine || !m || m === row.machine; });
  if (fits.length <= 1) return fits[0] || null;
  const beside = fits.filter((L) => row.dir != null && low(ctx.info.get(L)?.dir) === low(row.dir));
  return beside.length === 1 ? beside[0] : null;
}

/** The verdicts of one import row against the linked libraries; [] when no indexed binary can answer. */
export function resolveBinaryImport(ctx, row) {
  if (isApiSet(row.dll)) {
    if (!row.name) return [];
    // The importer is not a candidate for its own import: kernel32.dll reaches kernelbase.dll through an API set
    // and exports a function of the same name itself.
    const all = (ctx.byExport.get(row.name) || []).filter((e) => e.L.name !== row.from);
    const real = all.filter((e) => !e.forwarder);
    let cands = real.length ? real : all;
    if (row.machine) cands = cands.filter((e) => { const m = ctx.info.get(e.L)?.machine; return !m || m === row.machine; });
    if (cands.length !== 1) return [];
    const e = cands[0];
    return [verdict(e.L, e.U, row.name, e.rec, `matched by name: ${row.dll} is an API set, not a DLL`)];
  }
  const libs = ctx.byName.get(low(baseOf(row.dll))); if (!libs) return [];
  const L = pick(ctx, libs, row); if (!L) return [];
  const { U, ords } = ctx.info.get(L);
  const miss = (why) => [{ library: L.name, unit: U.label, manifest: true, guessed: false, name: row.name || `#${row.ordinal}`, verdict: 'notfound', sites: 1, why }];
  if (row.name) {
    const rec = U.names.get(row.name);
    return rec ? [verdict(L, U, row.name, rec, false)] : miss(`${U.label} as indexed exports no ${row.name}: another version's, or loaded from a different copy`);
  }
  const name = ords.get(row.ordinal);
  if (!name) return miss(`${U.label} as indexed has no export with ordinal ${row.ordinal}`);
  return [verdict(L, U, name, U.names.get(name), name.startsWith('#') ? false : `imported by ordinal ${row.ordinal}`)];
}
