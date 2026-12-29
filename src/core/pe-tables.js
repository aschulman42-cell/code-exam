// Copyright (c) 2026 Andrew Schulman. All rights reserved.
// pe-tables.js — a Windows PE file's import, delay-load import and export tables, read from the bytes; and the comment block that carries them in a .op
//
// exports-catalog-binaries-op (2026-12-29). A binary states what it imports and
// what it exports in its own tables. They are read once, when an index is
// built, and written into the binary's .op as comment lines, so that every
// later question is answered from the index: the binary is usually gone by
// then, or was inside an archive.
//
// Measured that day on 1,707 system binaries of one Windows 11 machine: no
// malformed table; 45% have a delay-load table; 49% of imported functions name
// an API set (api-ms-win-*), which is no real DLL; 4.9% are imported by ordinal.
//
// Not read: ELF and Mach-O; bound imports; the API-set schema that says which
// DLL an api-ms-win-* name stands for; .NET metadata; anything a program loads
// at run time (LoadLibrary, GetProcAddress), which is in no table.

const MACHINES = { 0x8664: 'x64', 0x14c: 'x86', 0xaa64: 'arm64', 0x1c0: 'arm', 0x1c4: 'arm', 0x200: 'ia64' };
const MAX_ENTRIES = 100000;

/**
 * The tables of a PE image, or null when `buf` is not one.
 *   { machine, imports: [{ dll, fns: [{ name } | { ordinal }] }], delay: [same],
 *     exports: { dllName, base, names: [{ ordinal, name|null, fwd|null }] } | null, incomplete: [reason] }
 * A table that points outside the file is left out and named in `incomplete`; nothing throws.
 */
export function readPETables(buf) {
  try { return read(buf); } catch { return null; }
}

function read(buf) {
  if (!buf || buf.length < 0x40 || buf.readUInt16LE(0) !== 0x5A4D) return null;
  const pe = buf.readUInt32LE(0x3C);
  if (pe + 26 > buf.length || buf.toString('latin1', pe, pe + 4) !== 'PE\0\0') return null;
  const nSec = buf.readUInt16LE(pe + 6); const optSize = buf.readUInt16LE(pe + 20); const magic = buf.readUInt16LE(pe + 24);
  const plus = magic === 0x20b; if (!plus && magic !== 0x10b) return null;
  const ddBase = pe + 24 + (plus ? 112 : 96);
  if (ddBase > buf.length) return null;
  const nDirs = Math.min(16, buf.readUInt32LE(ddBase - 4));
  const dir = (i) => (i < nDirs && ddBase + i * 8 + 8 <= buf.length ? { rva: buf.readUInt32LE(ddBase + i * 8), size: buf.readUInt32LE(ddBase + i * 8 + 4) } : { rva: 0, size: 0 });
  const secs = []; const s0 = pe + 24 + optSize;
  for (let i = 0; i < nSec && s0 + i * 40 + 40 <= buf.length; i++) {
    const o = s0 + i * 40;
    secs.push({ vs: buf.readUInt32LE(o + 8), va: buf.readUInt32LE(o + 12), rs: buf.readUInt32LE(o + 16), rp: buf.readUInt32LE(o + 20) });
  }
  const off = (rva) => {
    for (const s of secs) if (rva >= s.va && rva < s.va + Math.max(s.rs, s.vs)) { const o = s.rp + (rva - s.va); return o < buf.length ? o : null; }
    return null;
  };
  const str = (rva, max = 1024) => {
    const o = off(rva); if (o == null) return null;
    let e = o; while (e < buf.length && e - o < max && buf[e] !== 0) e++;
    return buf.toString('latin1', o, e);
  };
  const m = buf.readUInt16LE(pe + 4);
  const out = { machine: MACHINES[m] || `machine 0x${m.toString(16)}`, imports: [], delay: [], exports: null, incomplete: [] };

  const thunks = (rva, into, what) => {
    let o = off(rva); if (o == null) { out.incomplete.push(`${what}: the name list is outside the file`); return; }
    const w = plus ? 8 : 4;
    for (let n = 0; n < MAX_ENTRIES && o + w <= buf.length; n++, o += w) {
      const lo = buf.readUInt32LE(o); const hi = plus ? buf.readUInt32LE(o + 4) : 0;
      if (lo === 0 && hi === 0) break;
      const byOrdinal = plus ? (hi & 0x80000000) !== 0 : (lo & 0x80000000) !== 0;
      if (byOrdinal) { into.push({ ordinal: lo & 0xFFFF }); continue; }
      const name = str(lo + 2);
      if (name == null || !name) { out.incomplete.push(`${what}: a name is outside the file`); break; }
      into.push({ name });
    }
  };

  const imp = dir(1);
  if (imp.rva) {
    let o = off(imp.rva); if (o == null) out.incomplete.push('import table is outside the file');
    for (let i = 0; o != null && i < 4000 && o + 20 <= buf.length; i++, o += 20) {
      const ilt = buf.readUInt32LE(o); const nameRva = buf.readUInt32LE(o + 12); const iat = buf.readUInt32LE(o + 16);
      if (!nameRva && !ilt && !iat) break;
      const dll = str(nameRva, 260); if (!dll) { out.incomplete.push('import table: a DLL name is outside the file'); break; }
      const d = { dll, fns: [] }; thunks(ilt || iat, d.fns, `imports of ${dll}`); out.imports.push(d);
    }
  }
  const del = dir(13);
  if (del.rva) {
    let o = off(del.rva); if (o == null) out.incomplete.push('delay-load table is outside the file');
    for (let i = 0; o != null && i < 4000 && o + 32 <= buf.length; i++, o += 32) {
      const attrs = buf.readUInt32LE(o); const nameRva = buf.readUInt32LE(o + 4); const intRva = buf.readUInt32LE(o + 16);
      if (!nameRva) break;
      // The older form holds addresses, not offsets from the image base; it is not read.
      if (!(attrs & 1)) { out.incomplete.push('delay-load table is in the old address form'); break; }
      const dll = str(nameRva, 260); if (!dll) { out.incomplete.push('delay-load table: a DLL name is outside the file'); break; }
      const d = { dll, fns: [] }; if (intRva) thunks(intRva, d.fns, `delay-load imports of ${dll}`); out.delay.push(d);
    }
  }
  const exp = dir(0);
  if (exp.rva) {
    const o = off(exp.rva);
    if (o == null || o + 40 > buf.length) out.incomplete.push('export table is outside the file');
    else {
      const base = buf.readUInt32LE(o + 16); const nF = buf.readUInt32LE(o + 20); const nN = buf.readUInt32LE(o + 24);
      const fo = off(buf.readUInt32LE(o + 28)); const no = off(buf.readUInt32LE(o + 32)); const oo = off(buf.readUInt32LE(o + 36));
      if (nF > MAX_ENTRIES || nN > MAX_ENTRIES || (nF && fo == null)) out.incomplete.push('export table: counts or addresses do not fit the file');
      else {
        const named = new Map();
        for (let i = 0; i < nN && no != null && oo != null && no + i * 4 + 4 <= buf.length && oo + i * 2 + 2 <= buf.length; i++) {
          const nm = str(buf.readUInt32LE(no + i * 4)); if (nm) named.set(buf.readUInt16LE(oo + i * 2), nm);
        }
        const names = [];
        for (let i = 0; i < nF && fo + i * 4 + 4 <= buf.length; i++) {
          const rva = buf.readUInt32LE(fo + i * 4); if (!rva) continue;
          // An address inside the export table itself is not code: it is the text "DLL.Name" the export forwards to.
          const fwd = rva >= exp.rva && rva < exp.rva + exp.size ? (str(rva, 512) || null) : null;
          names.push({ ordinal: base + i, name: named.get(i) ?? null, fwd });
        }
        if (names.length) out.exports = { dllName: str(buf.readUInt32LE(o + 12), 260) || null, base, names };
      }
    }
  }
  return out;
}

const FIRST = '// PE tables: ';
const LAST = '// end PE tables';

/** The tables as the comment lines a .op carries; [] when there is nothing to say. */
export function formatPETables(t, demangled = null) {
  // A C++ name keeps its mangled form, which is what the tables state and what the join matches on; the readable
  // form a demangler gave (--demangler) follows it after "  = ".
  const dem = (name) => { const d = name && demangled ? demangled.get(name) : null; return d ? `  = ${String(d).replace(/\s+/g, ' ')}` : ''; };
  if (!t || (!t.imports.length && !t.delay.length && !t.exports)) return [];
  const lines = [`${FIRST}${t.machine} (read from the binary's own import and export tables)`];
  for (const [list, word] of [[t.imports, 'imports'], [t.delay, 'delay-imports']]) {
    for (const d of list) {
      lines.push(`// ${word} ${d.dll}`);
      for (const f of d.fns) lines.push(`//   ${f.name ?? `#${f.ordinal}`}${dem(f.name)}`);
    }
  }
  if (t.exports) {
    lines.push(`// exports${t.exports.dllName ? ` as ${t.exports.dllName}` : ''}`);
    for (const n of t.exports.names) lines.push(`//   ${n.ordinal}${n.name ? ` ${n.name}` : ''}${n.fwd ? ` -> ${n.fwd}` : ''}${dem(n.name)}`);
  }
  for (const why of t.incomplete || []) lines.push(`// incomplete: ${why}`);
  lines.push(LAST);
  return lines;
}

/**
 * The block read back from a .op's lines, or null when the file has none (it
 * was made before 2026-12-29, or from a file that is not PE). Each function and
 * export carries its 1-based `line` in the .op.
 */
export function parsePETableBlock(lines) {
  let i = 0; const n = Math.min(lines.length, 40);
  for (; i < n; i++) { const s = String(lines[i] ?? ''); if (s.startsWith(FIRST)) break; if (!s.startsWith('//')) return null; }
  if (i >= n) return null;
  const out = { machine: /^\/\/ PE tables: (.+?) \(/.exec(String(lines[i]))?.[1] || '', imports: [], exports: null, incomplete: [], line: i + 1 };
  let cur = null;
  for (i++; i < lines.length; i++) {
    const s = String(lines[i] ?? '').replace(/\r$/, '');
    if (s === LAST || !s.startsWith('//')) break;
    let m;
    if ((m = /^\/\/ (imports|delay-imports) (.+)$/.exec(s))) { cur = { dll: m[2], delay: m[1] !== 'imports', fns: [], line: i + 1 }; out.imports.push(cur); continue; }
    if ((m = /^\/\/ exports(?: as (.+))?$/.exec(s))) { cur = out.exports = { dllName: m[1] || null, names: [], line: i + 1 }; continue; }
    if ((m = /^\/\/ incomplete: (.+)$/.exec(s))) { out.incomplete.push(m[1]); continue; }
    if (!cur || !s.startsWith('//   ')) continue;
    let body = s.slice(5); let readable = null;
    const eq = body.indexOf('  = '); if (eq >= 0) { readable = body.slice(eq + 4); body = body.slice(0, eq); }
    if (cur.fns) { const o = /^#(\d+)$/.exec(body); cur.fns.push(o ? { ordinal: Number(o[1]), line: i + 1 } : { name: body, line: i + 1, ...(readable ? { readable } : {}) }); continue; }
    if ((m = /^(\d+)(?: (.*?))?(?: -> (.+))?$/.exec(body))) cur.names.push({ ordinal: Number(m[1]), name: m[2] || null, fwd: m[3] || null, line: i + 1, ...(readable ? { readable } : {}) });
  }
  return out;
}

/** Every C++-mangled name the tables state (MSVC ?..., GCC/Clang _Z...), each once, for a demangler. */
export function mangledTableNames(t) {
  if (!t) return [];
  const out = new Set();
  const take = (n) => { if (n && n.length > 3 && (n.startsWith('?') || n.startsWith('_Z'))) out.add(n); };
  for (const d of [...t.imports, ...t.delay]) for (const f of d.fns) take(f.name);
  for (const n of t.exports?.names || []) take(n.name);
  return [...out];
}
