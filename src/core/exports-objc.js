// exports-objc.js — Objective-C for the export catalog: frameworks from podspecs, Xcode targets and module maps, what their public headers declare, and the join by #import
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * Objective-C (exports-catalog-objective-c, 2026-12-29).
 *
 * Objective-C has real declarations where C has only headers: `@interface`
 * (a class), `@protocol`, and a category (`@interface NSString (Additions)`,
 * which adds methods to a class that is often somebody else's). What it does
 * not have is a word for "exported". A declaration is public when the header
 * that holds it is, and which headers are public is said by the build, not by
 * the language. So this reader has two halves: what a header declares, and
 * what the build files say about the header.
 *
 * Measured before it was written, on six open-source libraries (122 of their
 * own Objective-C headers) and on 26,175 headers extracted from iOS 8.1:
 *
 *   - Every one of the six carries the Xcode project's Public / Private /
 *     Project header setting. No podspec used `public_header_files`: all name
 *     `source_files` globs, one adds `private_header_files`. Both module maps
 *     say `umbrella header "X.h"` and list no header.
 *   - 33 of 54 categories extend a class the library does not declare, nearly
 *     all Apple's. A category is a row of the library that DECLARES it, named
 *     as it is written, `UIImage (ForceDecode)`, kind `category`.
 *   - Methods and properties would make a catalog seven times larger (1,570
 *     against 217 classes, categories and protocols). They are not rows
 *     (Andrew, 2026-12-29), as members are not rows for Go, C# or Swift.
 *   - A library's headers are imported quoted (`"X.h"`) about twice as often
 *     as `<Lib/X.h>`, so the join reads both.
 *
 * A library is, in this order: a podspec (its name, or its `module_name`),
 * holding the headers its `source_files` globs match; a framework or library
 * target of an Xcode project that marks at least one header Public, holding
 * the headers of its Headers build phase; a module map. Evidence about one
 * name from several of these is merged. Headers none of them covers are
 * grouped by the topmost directory that holds Objective-C headers directly,
 * and such a library is said to be named by its directory.
 *
 * A unit is a header. A header is public when any of the build files says so;
 * a private header (Xcode `Private`, a podspec's `private_header_files`, a
 * module map's `private header`) is restricted (R), with the marker; a header
 * an Xcode target lists with neither word is a project header, not shipped,
 * and its names are private (!).
 *
 * The join: `#import <Lib/Header.h>` names a library and a header; a quoted
 * import names a header, matched by file name when exactly one library has a
 * header of that name; `@import Lib;` names a library. An import names no
 * declaration, so the names are the ones of that header that the importing
 * file writes as words. A header that declares nothing of its own (an umbrella
 * header: one that also imports the library's other headers) and `@import`
 * stand for all of the library's public headers. A category has no name a file
 * writes, so it is credited where its own header is imported directly. The
 * imports of a file under `Pods/` or `Carthage/` are a dependency's own, and
 * are not rows.
 *
 * Read by line pattern over text with comments removed. Not read: methods,
 * properties and instance variables; macros (`#define`); a C prototype with no
 * `extern` or export macro before it; names reached through a header that the
 * imported header imports; `#if` conditions (every branch is read); a class
 * declared only in an implementation file; `.pch` prefix headers as a source
 * of imports for other files; Swift names bridged into Objective-C.
 */

import { isTestPath } from './test-paths.js';

const norm = (p) => String(p).replace(/\\/g, '/');
const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const baseOf = (p) => (p.includes('/') ? p.slice(p.lastIndexOf('/') + 1) : p);
const under = (dir, root) => root === '' || dir === root || dir.startsWith(root + '/');
const relTo = (p, root) => (root && p.startsWith(root + '/') ? p.slice(root.length + 1) : p);

const isHeaderPath = (p) => /\.h$/i.test(p);
const isImplPath = (p) => /\.(?:m|mm)$/i.test(p);
const isPrefixPath = (p) => /\.pch$/i.test(p);

// What makes a `.h` Objective-C and not C: `#import` (C headers say #include), an @-directive, or Apple's enum and nullability macros.
const OBJC_MARK = /^\s*@(?:interface|protocol|class|import|implementation)\b|^\s*#\s*import\b|\bNS_(?:ENUM|OPTIONS|CLOSED_ENUM|ASSUME_NONNULL_BEGIN)\b/;
// A `.m` is also MATLAB. One that is Objective-C or C says so.
const IMPL_MARK = /^\s*@(?:interface|protocol|class|import|implementation|end)\b|^\s*#\s*(?:import|include)\b/;
const hasMark = (lines, re) => { for (const l of lines) if (re.test(l)) return true; return false; };

const stubs = new WeakMap();
/**
 * `.h` files that are not headers but links to one: a symbolic link that an archive stored as a one-line
 * text file holding a relative path (`../../Core/Shape.h`). SwiftPM `include/` directories and CocoaPods
 * `Pods/Headers/` are made of them. Neither this reader nor the C/C++ one lists them as headers.
 */
export function headerLinkStubs(index) {
  const hit = stubs.get(index); if (hit) return hit;
  const out = new Set();
  for (const [p0, lines] of index.fileLines || []) {
    const p = norm(p0); if (!isHeaderPath(p) || !lines || lines.length > 3) continue;
    const real = lines.map((l) => String(l ?? '').trim()).filter(Boolean);
    if (real.length === 1 && /^(?:\.\.?\/)+[^\s"<>]+\.h$/.test(real[0])) out.add(p);
  }
  stubs.set(index, out);
  return out;
}

const marks = new WeakMap();
/**
 * The `.h` files of an index that are Objective-C headers: Set of normalized paths.
 * The C/C++ export reader leaves these to this one, so a mixed codebase is not listed twice.
 */
export function objcHeaderPaths(index) {
  const hit = marks.get(index); if (hit) return hit;
  const out = new Set();
  for (const [p0, lines] of index.fileLines || []) { const p = norm(p0); if (isHeaderPath(p) && hasMark(lines || [], OBJC_MARK)) out.add(p); }
  marks.set(index, out);
  return out;
}

/** The lines with comments removed. Strings are kept: an import's path is one. */
export function objcClean(lines) {
  const out = new Array(lines.length);
  let block = false;
  for (let n = 0; n < lines.length; n++) {
    const s = String(lines[n] ?? ''); let o = ''; let str = false;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (block) { if (c === '*' && s[i + 1] === '/') { block = false; i++; } continue; }
      if (str) { o += c; if (c === '\\') { o += s[i + 1] ?? ''; i++; } else if (c === '"') str = false; continue; }
      if (c === '/' && s[i + 1] === '/') break;
      if (c === '/' && s[i + 1] === '*') { block = true; i++; continue; }
      if (c === '"') str = true;
      o += c;
    }
    out[n] = o;
  }
  return out;
}

const EXTERN = '(?:extern|FOUNDATION_EXPORT|FOUNDATION_EXTERN|UIKIT_EXTERN|APPKIT_EXTERN|[A-Z][A-Z0-9]*_(?:EXTERN|EXPORT)(?:_C)?)';
const TRAIL = '(?:\\s*(?:NS|API|CF|__)\\w*(?:\\([^;]*?\\))?)*';       // NS_SWIFT_NAME(...), API_AVAILABLE(...), __attribute__((...))
const RE_INTERFACE = /(?:^|[\s)])@interface\s+([A-Za-z_]\w*)\s*(?:<[^>()]*>\s*)?(\(\s*([A-Za-z_]\w*)?\s*\))?/;
const RE_PROTOCOL = /(?:^|[\s)])@protocol\s+([A-Za-z_]\w*)\s*(.*)$/;
const RE_ENUM = /\bNS_(?:ENUM|OPTIONS|CLOSED_ENUM)\s*\(\s*[^,()]+,\s*([A-Za-z_]\w*)\s*\)/;
const RE_ERROR_ENUM = /\bNS_ERROR_ENUM\s*\(\s*[^,()]+,\s*([A-Za-z_]\w*)\s*\)/;
const RE_TYPEDEF_BLOCK = /^\s*typedef\s+[^;(]*\(\s*[\^*]\s*(?:_Nullable\s+|_Nonnull\s+)?([A-Za-z_]\w*)\s*\)/;
const RE_TYPEDEF = new RegExp(`^\\s*typedef\\s+(?!NS_(?:ENUM|OPTIONS|CLOSED_ENUM|ERROR_ENUM)\\b)[^;{}()]*?\\b([A-Za-z_]\\w*)${TRAIL}\\s*;`);
const RE_EXTERN_FN = new RegExp(`^\\s*${EXTERN}\\s+[^;(){}=]*?\\b([A-Za-z_]\\w*)\\s*\\(`);
const RE_EXTERN_VAR = new RegExp(`^\\s*${EXTERN}\\s+[^;(){}=]*?\\b([A-Za-z_]\\w*)\\s*(?:\\[[^\\]]*\\])?${TRAIL}\\s*;`);
const RE_IMPORT = /^\s*#\s*(?:import|include)\s*(?:<([^>\n]+)>|"([^"\n]+)")/;
const RE_AT_IMPORT = /^\s*@import\s+([A-Za-z_][\w.]*)\s*;/;

/**
 * One Objective-C file: what it declares, what it imports, and its words.
 *   { names: [{ name, kind, line, hidden }], imports: [{ form: 'angle'|'quoted'|'module', spec, line }], idents: Set }
 * kind: class | protocol | category | enum | typedef | constant | function. A category is named `Class (Category)`.
 * A class extension (`@interface X ()`) is not a name: it reopens a class for its own implementation.
 */
export function objcDeclarations(lines) {
  const clean = objcClean(lines);
  const names = []; const imports = []; const idents = new Set();
  const seen = new Set();
  const add = (name, kind, line, hidden) => { if (!seen.has(name)) { seen.add(name); names.push({ name, kind, line, hidden: !!hidden }); } };
  let inDecl = false;
  for (let i = 0; i < clean.length; i++) {
    const s = clean[i]; if (!s.trim()) continue;
    let m;
    if ((m = RE_IMPORT.exec(s))) { imports.push({ form: m[1] ? 'angle' : 'quoted', spec: (m[1] || m[2]).trim(), line: i + 1 }); continue; }
    if ((m = RE_AT_IMPORT.exec(s))) { imports.push({ form: 'module', spec: m[1], line: i + 1 }); continue; }
    const hidden = /visibility\s*\(\s*"hidden"\s*\)/.test(s) || (i > 0 && /visibility\s*\(\s*"hidden"\s*\)\s*$/.test(clean[i - 1]));
    if ((m = RE_INTERFACE.exec(s))) {
      inDecl = true;
      if (m[2]) { if (m[3]) add(`${m[1]} (${m[3]})`, 'category', i + 1, hidden); }
      else add(m[1], 'class', i + 1, hidden);
    } else if ((m = RE_PROTOCOL.exec(s))) {
      // `@protocol A;` and `@protocol A, B;` only say the names exist.
      if (!/^[\s,\w]*;/.test(m[2])) { inDecl = true; add(m[1], 'protocol', i + 1, hidden); }
    } else if (/(?:^|\s)@implementation\b/.test(s)) inDecl = true;
    else if (/(?:^|\s)@end\b/.test(s)) inDecl = false;
    else if (!inDecl) {
      if ((m = RE_ENUM.exec(s)) || (m = RE_ERROR_ENUM.exec(s))) add(m[1], 'enum', i + 1);
      else if ((m = RE_TYPEDEF_BLOCK.exec(s)) || (m = RE_TYPEDEF.exec(s))) add(m[1], 'typedef', i + 1);
      else if ((m = RE_EXTERN_FN.exec(s))) add(m[1], 'function', i + 1);
      else if ((m = RE_EXTERN_VAR.exec(s))) add(m[1], 'constant', i + 1);
    }
    const re = /[A-Za-z_]\w*/g;
    while ((m = re.exec(s))) idents.add(m[0]);
  }
  return { names, imports, idents };
}

// ---------------------------------------------------------------------------
// Build files
// ---------------------------------------------------------------------------

/** A CocoaPods glob (`Dir/**\/*.{h,m}`) as a pattern over a path relative to the podspec. */
export function podGlob(glob) {
  let re = '';
  const g = String(glob).replace(/^\.\//, '');
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*' && g[i + 1] === '*') { if (g[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } else { re += '.*'; i++; } }
    else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else if (c === '{') { const e = g.indexOf('}', i); if (e < 0) re += '\\{'; else { re += `(?:${g.slice(i + 1, e).split(',').map((x) => x.replace(/[.+^$()|[\]\\]/g, '\\$&')).join('|')})`; i = e; } }
    else re += /[.+^$()|[\]\\}]/.test(c) ? `\\${c}` : c;
  }
  return new RegExp(`^${re}$`);
}

/**
 * What a podspec says: { name, moduleName, source: [glob], pub: [glob], priv: [glob], subspecs }.
 * The globs of every subspec are the pod's: a subspec is a part of one library, not a library.
 */
export function podspecFacts(text) {
  const lines = String(text).split('\n').map((l) => l.replace(/(^|\s)#.*$/, '$1'));
  const out = { name: null, moduleName: null, source: [], pub: [], priv: [], subspecs: 0 };
  const into = { source_files: out.source, public_header_files: out.pub, private_header_files: out.priv };
  for (let i = 0; i < lines.length; i++) {
    const s = lines[i]; let m;
    if (!out.name && (m = /^\s*\w+\.name\s*=\s*(['"])([^'"]+)\1/.exec(s))) out.name = m[2];
    if (!out.moduleName && (m = /^\s*\w+\.module_name\s*=\s*(['"])([^'"]+)\1/.exec(s))) out.moduleName = m[2];
    if (/^\s*\w+\.subspec\b/.test(s)) out.subspecs++;
    if ((m = /^\s*\w+\.(?:(?:ios|osx|macos|tvos|watchos|visionos)\.)?(source_files|public_header_files|private_header_files)\s*=\s*(.*)$/.exec(s))) {
      let v = m[2];
      // A list that runs on: an open bracket, or a line that ends with a comma.
      for (let k = 0; k < 40 && i + 1 < lines.length; k++) {
        const open = (v.match(/[[(]/g) || []).length - (v.match(/[\])]/g) || []).length;
        if (open <= 0 && !/,\s*$/.test(v)) break;
        v += ' ' + lines[++i];
      }
      let q; const re = /(['"])([^'"]+)\1/g;
      while ((q = re.exec(v))) into[m[1]].push(q[2]);
      const w = /%w\s*[[(<{]([^\])>}]*)[\])>}]/.exec(v);
      if (w) for (const x of w[1].split(/\s+/).filter(Boolean)) into[m[1]].push(x);
    }
  }
  return out;
}

/**
 * The framework and library targets of an Xcode project, each with the headers of its Headers build phase:
 *   [{ name, headers: [{ path (as the project writes it), vis: 'public'|'private'|'project' }] }]
 * Only a target that marks at least one header Public is given: that is the evidence.
 */
export function pbxprojTargets(text) {
  const ID = '[0-9A-Za-z]{16,40}';
  const t = String(text);
  const refs = new Map(); let m;
  const reRef = new RegExp(`^\\s*(${ID}) /\\* (.+?) \\*/ = \\{isa = PBXFileReference;[^\\n]*?\\bpath = ("[^"]+"|[^;]+);`, 'gm');
  while ((m = reRef.exec(t))) refs.set(m[1], m[3].replace(/^"|"$/g, ''));
  const builds = new Map();
  const reBuild = new RegExp(`^\\s*(${ID}) /\\* .+? in Headers \\*/ = \\{isa = PBXBuildFile; fileRef = (${ID})[^;]*;([^\\n]*)$`, 'gm');
  while ((m = reBuild.exec(t))) {
    const a = /ATTRIBUTES = \(([^)]*)\)/.exec(m[3]);
    builds.set(m[1], { ref: m[2], vis: a && /\bPublic\b/.test(a[1]) ? 'public' : a && /\bPrivate\b/.test(a[1]) ? 'private' : 'project' });
  }
  const phases = new Map();
  const rePhase = new RegExp(`(${ID}) /\\* Headers \\*/ = \\{\\s*isa = PBXHeadersBuildPhase;[\\s\\S]*?files = \\(([\\s\\S]*?)\\);`, 'g');
  while ((m = rePhase.exec(t))) phases.set(m[1], [...m[2].matchAll(new RegExp(`(${ID}) /\\*`, 'g'))].map((x) => x[1]));
  const configLists = new Map();
  const reList = new RegExp(`(${ID}) /\\* [^\\n]*? \\*/ = \\{\\s*isa = XCConfigurationList;\\s*buildConfigurations = \\(([\\s\\S]*?)\\);`, 'g');
  while ((m = reList.exec(t))) configLists.set(m[1], [...m[2].matchAll(new RegExp(`(${ID}) /\\*`, 'g'))].map((x) => x[1]));
  const settings = new Map();
  const reConf = new RegExp(`(${ID}) /\\* [^\\n]*? \\*/ = \\{\\s*isa = XCBuildConfiguration;([\\s\\S]*?)\\n\\t\\t\\};`, 'g');
  while ((m = reConf.exec(t))) { const v = /\bPRODUCT_MODULE_NAME = "?([^";\n]+)"?;/.exec(m[2]) || /\bPRODUCT_NAME = "?([^";\n]+)"?;/.exec(m[2]); if (v) settings.set(m[1], v[1].trim()); }
  const out = [];
  const reTarget = new RegExp(`(${ID}) /\\* (.+?) \\*/ = \\{\\s*isa = PBXNativeTarget;([\\s\\S]*?)\\n\\t\\t\\};`, 'g');
  while ((m = reTarget.exec(t))) {
    const body = m[3];
    const type = /productType = "?([^";]+)"?;/.exec(body);
    if (!type || !/framework|library/.test(type[1])) continue;
    const bp = /buildPhases = \(([\s\S]*?)\);/.exec(body); if (!bp) continue;
    const headers = [];
    for (const x of bp[1].matchAll(new RegExp(`(${ID}) /\\*`, 'g'))) for (const b of phases.get(x[1]) || []) { const f = builds.get(b); if (f && refs.has(f.ref)) headers.push({ path: norm(refs.get(f.ref)), vis: f.vis }); }
    if (!headers.some((h) => h.vis === 'public')) continue;
    // The name an import writes is the product's: PRODUCT_MODULE_NAME or PRODUCT_NAME in the target's build settings.
    // `productName` is a field Xcode fills once and never updates (measured: "CocoaLumberjack-iOS" for CocoaLumberjack).
    const nm = /\bname = "?([^";]+)"?;/.exec(body); const target = (nm ? nm[1] : m[2]).trim();
    let product = null;
    const cl = new RegExp(`buildConfigurationList = (${ID})`).exec(body);
    for (const c of (cl && configLists.get(cl[1])) || []) {
      const v = settings.get(c); if (!v) continue;
      const r = v.replace(/\$[({]TARGET_NAME[)}]/g, target);
      if (!/\$[({]/.test(r)) { product = r; break; }
    }
    out.push({ name: product || target, headers });
  }
  return out;
}

/** A module map's top-level modules: [{ name, umbrella (a header) | null, headers: [path], privateHeaders: [path] }]. */
export function modulemapModules(text) {
  const out = []; const t = String(text).replace(/\/\/[^\n]*/g, '');
  const re = /(?:^|\n)\s*(?:explicit\s+)?(?:framework\s+)?module\s+([A-Za-z_][\w.]*)\s*(?:\[[^\]]*\]\s*)*\{/g; let m;
  while ((m = re.exec(t))) {
    let i = re.lastIndex, depth = 1;
    for (; i < t.length && depth > 0; i++) { if (t[i] === '{') depth++; else if (t[i] === '}') depth--; }
    const body = t.slice(re.lastIndex, i); re.lastIndex = i;        // a module inside this one is a submodule, not a library
    const u = /\bumbrella\s+header\s+"([^"]+)"/.exec(body);
    const headers = []; const privateHeaders = [];
    for (const h of body.matchAll(/(?:^|[\n{;])\s*(private\s+)?(?:textual\s+)?header\s+"([^"]+)"/g)) (h[1] ? privateHeaders : headers).push(h[2]);
    out.push({ name: m[1], umbrella: u ? u[1] : null, headers, privateHeaders });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------------

const INSTALLED = /(?:^|[/!])(?:Pods|Carthage\/(?:Checkouts|Build))\//;
const PRIVATE_NAMED = /(?:[_+-]Private|[_+-]?Internal)\.h$/;
const MARK = { podspec: 'private header (podspec private_header_files)', xcode: 'private header (Xcode project)', modulemap: 'private header (module map)' };
const cache = new WeakMap();

/**
 * An index's Objective-C, as libraries. Returns
 *   { files, manifests, libraries: Map<name, lib>, fileLibrary: Map<file, name>, fallback, parsed: Map<file, declarations>, copies }
 * lib  = { name, lang: 'objc', manifest: bool, dir, by: [what named it], units: Map<header, unit> }
 * unit = { label (the header's file name), dir, alias: 'umbrella'|null, main: false, restricted: marker|null, names: Map }
 * `fallback` counts the libraries named by directory; `copies` the build files that name a library already taken
 * from a shallower directory (a vendored copy of the same pod).
 */
export function extractObjcExports(index) {
  const hit = cache.get(index); if (hit) return hit;
  const objcH = objcHeaderPaths(index);
  const text = new Map(); const headersByBase = new Map();
  const podspecs = []; const projects = []; const maps = []; const impl = [];
  for (const [p0, lines] of index.fileLines || []) {
    const p = norm(p0); const b = baseOf(p);
    if (objcH.has(p)) { text.set(p, lines); if (!headersByBase.has(b)) headersByBase.set(b, []); headersByBase.get(b).push(p); }
    else if ((isImplPath(p) || isPrefixPath(p)) && hasMark(lines || [], IMPL_MARK)) impl.push([p, lines]);
    else if (/\.podspec$/i.test(b)) podspecs.push([p, lines]);
    else if (b === 'project.pbxproj') projects.push([p, lines]);
    else if (/\.modulemap$/i.test(b) && !/\.private\.modulemap$/i.test(b)) maps.push([p, lines]);
  }
  const join = (ls) => ls.map((l) => String(l ?? '')).join('\n');
  // Candidates: one per (build file, library name), each with the headers it speaks for.
  const cands = [];
  for (const [p, lines] of podspecs) {
    const f = podspecFacts(join(lines)); if (!f.name || !f.source.length) continue;
    const root = dirOf(p);
    const src = f.source.map(podGlob); const pub = f.pub.map(podGlob); const priv = f.priv.map(podGlob);
    const headers = new Map();
    for (const h of objcH) {
      if (!under(dirOf(h), root)) continue;
      const rel = relTo(h, root);
      if (!src.some((g) => g.test(rel))) continue;
      headers.set(h, priv.some((g) => g.test(rel)) ? 'private' : pub.length && !pub.some((g) => g.test(rel)) ? 'project' : 'public');
    }
    if (headers.size) cands.push({ name: f.moduleName || f.name, by: 'podspec', root, depth: root.split('/').length, headers });
  }
  for (const [p, lines] of projects) {
    const root = dirOf(dirOf(p));                                   // X.xcodeproj/project.pbxproj
    for (const t of pbxprojTargets(join(lines))) {
      const headers = new Map();
      for (const h of t.headers) {
        const all = (headersByBase.get(baseOf(h.path)) || []).filter((x) => under(dirOf(x), root));
        const file = all.find((x) => x.endsWith('/' + h.path) || relTo(x, root) === h.path) || (all.length === 1 ? all[0] : null);
        if (file) headers.set(file, h.vis);
      }
      if (headers.size) cands.push({ name: t.name, by: 'xcode', root, depth: root.split('/').length, headers });
    }
  }
  for (const [p, lines] of maps) {
    const dir = dirOf(p); const root = dirOf(dir);
    for (const mod of modulemapModules(join(lines))) {
      const find = (rel) => {
        const direct = norm(`${dir}/${rel}`); if (objcH.has(direct)) return direct;
        const all = (headersByBase.get(baseOf(rel)) || []).filter((x) => under(dirOf(x), root));
        return all.length === 1 ? all[0] : all.find((x) => x.endsWith('/' + rel)) || null;
      };
      const headers = new Map();
      for (const h of mod.headers) { const f = find(h); if (f) headers.set(f, 'public'); }
      for (const h of mod.privateHeaders) { const f = find(h); if (f) headers.set(f, 'private'); }
      const u = mod.umbrella && find(mod.umbrella);
      if (u) {
        headers.set(u, 'public');
        // An umbrella header's own imports are the module's headers.
        for (const im of objcDeclarations(text.get(u) || []).imports) { if (im.form === 'module') continue; const f = find(baseOf(im.spec)); if (f && !headers.has(f)) headers.set(f, 'public'); }
      }
      if (headers.size) cands.push({ name: mod.name, by: 'modulemap', root, depth: root.split('/').length, headers });
    }
  }
  // Merge by name. The shallowest copy of a name is the library; evidence from a related directory is added to it.
  const order = { podspec: 0, xcode: 1, modulemap: 2 };
  cands.sort((a, b) => a.depth - b.depth || order[a.by] - order[b.by] || b.headers.size - a.headers.size || a.root.localeCompare(b.root));
  const libraries = new Map(); const fileLibrary = new Map(); const vis = new Map(); let copies = 0;
  for (const c of cands) {
    let L = libraries.get(c.name);
    if (L && !(under(c.root, L.root) || under(L.root, c.root))) { copies++; continue; }
    // Another build of headers a library already holds (a static-library target beside the framework target, a
    // per-platform target, a module map beside a podspec): evidence about that library, not a library of its own.
    if (!L) {
      const held = new Map(); for (const [h] of c.headers) { const o = fileLibrary.get(h); if (o) held.set(o, (held.get(o) || 0) + 1); }
      const most = [...held].sort((a, b) => b[1] - a[1])[0];
      if (most && most[1] * 2 > c.headers.size) { c.name = most[0]; L = libraries.get(c.name); }
    }
    const mine = [...c.headers].filter(([h]) => !fileLibrary.has(h) || fileLibrary.get(h) === c.name);
    if (!mine.length) continue;
    if (!L) { L = { name: c.name, lang: 'objc', manifest: true, dir: c.root, root: c.root, by: [], units: new Map() }; libraries.set(c.name, L); }
    if (!L.by.includes(c.by)) L.by.push(c.by);
    for (const [h, v] of mine) {
      fileLibrary.set(h, c.name);
      const prev = vis.get(h);
      // The most permissive word wins: a header one build ships is importable, whatever another build does with it.
      if (!prev || v === 'public' || (v === 'private' && prev.v === 'project')) vis.set(h, { v, by: c.by });
    }
  }
  // Headers no build file speaks for: a library per topmost directory that holds such headers directly.
  const loose = [...objcH].filter((h) => !fileLibrary.has(h));
  const looseDirs = [...new Set(loose.map(dirOf))].sort((a, b) => a.length - b.length);
  const top = new Map();
  for (const h of loose) {
    const d = dirOf(h); let t = top.get(d);
    if (t === undefined) { t = looseDirs.find((x) => under(d, x)); top.set(d, t); }
    let L = libraries.get(t);
    if (!L) { L = { name: t, lang: 'objc', manifest: false, dir: t, root: t, by: ['directory'], units: new Map() }; libraries.set(t, L); }
    fileLibrary.set(h, L.name);
    vis.set(h, { v: PRIVATE_NAMED.test(h) ? 'named' : /(?:^|\/)PrivateFrameworks\//.test(h) ? 'privfw' : 'public', by: 'directory' });
  }
  // Units and names.
  const parsed = new Map();
  const byLib = new Map();
  for (const [h, name] of fileLibrary) { if (!byLib.has(name)) byLib.set(name, []); byLib.get(name).push(h); }
  for (const [name, hs] of byLib) {
    const L = libraries.get(name);
    const bases = new Map(); for (const h of hs) bases.set(baseOf(h), (bases.get(baseOf(h)) || 0) + 1);
    for (const h of hs.sort()) {
      const d = objcDeclarations(text.get(h) || []); parsed.set(h, d);
      const v = vis.get(h);
      const marker = v.v === 'private' ? MARK[v.by] : v.v === 'named' ? 'named as private' : v.v === 'privfw' ? 'PrivateFrameworks' : null;
      const label = bases.get(baseOf(h)) > 1 ? relTo(h, L.root) : baseOf(h);
      const U = { label, dir: dirOf(h), alias: null, main: false, restricted: marker, names: new Map() };
      for (const x of d.names) {
        const priv = v.v === 'project' ? 'in a project header: not shipped with the framework' : x.hidden ? 'visibility("hidden")' : null;
        U.names.set(x.name, { kind: x.kind, file: h, line: x.line, ...(priv ? { private: priv } : {}) });
      }
      // An umbrella header: one that declares nothing itself and imports the library's other headers.
      // Said in `alias`, which a catalog keeps. A header of macros only declares nothing and is not one.
      if (!U.names.size) {
        const own = d.imports.filter((im) => im.form !== 'module' && baseOf(norm(im.spec)) !== baseOf(h) && bases.has(baseOf(norm(im.spec)))).length;
        if (own >= 2 || (own >= 1 && baseOf(h) === `${baseOf(L.name)}.h`)) U.alias = 'umbrella';
      }
      L.units.set(label, U);
    }
  }
  // An implementation file belongs to the library that holds a header in its directory, or in the nearest one above.
  const dirLib = new Map();
  for (const [h, name] of fileLibrary) if (!dirLib.has(dirOf(h))) dirLib.set(dirOf(h), name);
  for (const [p, lines] of impl) {
    parsed.set(p, objcDeclarations(lines || []));
    for (let d = dirOf(p); ; d = dirOf(d)) { if (dirLib.has(d)) { fileLibrary.set(p, dirLib.get(d)); break; } if (!d) break; }
  }
  for (const L of libraries.values()) delete L.root;
  const out = {
    lang: 'objc', files: objcH.size + impl.length, manifests: podspecs.length + projects.length + maps.length,
    libraries, fileLibrary, parsed, copies,
    fallback: [...libraries.values()].filter((L) => !L.manifest).length,
  };
  cache.set(index, out);
  return out;
}

// ---------------------------------------------------------------------------
// The join
// ---------------------------------------------------------------------------

/**
 * One row per import:
 *   { file, line, form: 'angle'|'quoted'|'module', spec, lib (the first path segment or module, or null), header (file name, or null),
 *     ids, from, test }
 * `ids` is the file's words (shared by the file's rows). Nothing here depends on what a row resolves to.
 */
export function objcImportRows(index) {
  const x = extractObjcExports(index);
  const rows = [];
  for (const [fp, d] of x.parsed) {
    if (!d.imports.length) continue;
    // A file under a dependency manager's install directory is that dependency's code: its imports are not this project's.
    if (INSTALLED.test(fp)) continue;
    const from = x.fileLibrary.get(fp) || null;
    const ids = [...d.idents];
    const test = isTestPath(fp);
    for (const im of d.imports) {
      let lib = null, header = null;
      if (im.form === 'module') { const seg = im.spec.split('.'); lib = seg[0]; header = seg.length > 1 ? `${seg[seg.length - 1]}.h` : null; }
      else { const spec = norm(im.spec); header = baseOf(spec); lib = im.form === 'angle' && spec.includes('/') ? spec.split('/')[0] : null; }
      rows.push({ file: fp, line: im.line, form: im.form, spec: im.spec, lib, header, ids, from, test });
    }
  }
  return rows;
}

/** Lookups over a set of Objective-C libraries: by the name an import writes, and by header file name. */
export function linkObjc(libraries) {
  const byName = new Map(); const byHeader = new Map(); const wide = new Map();
  const put = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
  for (const L of libraries.values()) {
    // A library named by its directory is imported by the directory's own name (`<UIKit/UIView.h>` for Frameworks/UIKit).
    put(byName, L.manifest ? L.name : baseOf(L.dir || L.name), L);
    for (const U of L.units.values()) put(byHeader, baseOf(U.label), { L, U });
  }
  /** Every public name of a library: name -> { U, rec }. What an umbrella header or `@import` brings in. */
  const names = (L) => {
    let m = wide.get(L);
    if (!m) { m = new Map(); for (const U of L.units.values()) { if (U.restricted) continue; for (const [n, rec] of U.names) if (!rec.private && rec.kind !== 'category' && !m.has(n)) m.set(n, { U, rec }); } wide.set(L, m); }
    return m;
  };
  return { byName, byHeader, names };
}

function verdictOf(L, U, name, rec, explicit) {
  const base = { library: L.name, unit: U.label, manifest: L.manifest, guessed: !L.manifest, name, kind: rec.kind, def: `${rec.file}:${rec.line}`, sites: 1 };
  if (rec.private) return explicit ? { ...base, verdict: 'private', why: rec.private } : null;
  const marker = rec.restricted || U.restricted;
  return marker ? { ...base, verdict: 'restricted', marker } : { ...base, verdict: 'resolved' };
}

const boundOf = (L, U, why) => ({ library: L.name, unit: U ? U.label : L.manifest ? L.name : baseOf(L.dir || L.name), manifest: L.manifest, guessed: !L.manifest, name: null, verdict: 'bound', sites: 1, why });

/** The names of one header that the importing file writes; its categories always (a category has no name to write). */
function fromHeader(L, U, row, out) {
  const n0 = out.length; const ids = new Set(row.ids || []);
  for (const [name, rec] of U.names) {
    if (rec.kind !== 'category' && !ids.has(name)) continue;
    const v = verdictOf(L, U, name, rec, true); if (v) out.push(v);
  }
  if (out.length === n0) out.push(boundOf(L, U, U.names.size ? 'no class, protocol or other name of the header is written in the file; methods and macros are not read'
    : 'the header declares no class, protocol or other name that is read: macros, or C prototypes with no extern'));
}

/** The public names of the whole library that the importing file writes. */
function fromLibrary(ctx, L, row, out, umbrella) {
  const n0 = out.length; const all = ctx.names(L);
  for (const id of row.ids || []) { const hit = all.get(id); if (!hit) continue; const v = verdictOf(L, hit.U, id, hit.rec, false); if (v) out.push(v); }
  if (out.length === n0) out.push(boundOf(L, umbrella, 'no class, protocol or other name of the library is written in the file; methods, categories and macros are not read'));
}

/**
 * What one import lands on. Empty when no library here is meant.
 *   <Lib/Header.h>  the header of that library; a header that declares nothing of its own, or <Lib/Lib.h>, is the whole library
 *   "Header.h"      the file's own library first; else the one library that has a header of that name
 *   @import Lib;    the whole library; @import Lib.Header; that header when there is one
 */
export function resolveObjcImport(ctx, row) {
  const out = [];
  if (row.lib) {
    let libs = ctx.byName.get(row.lib); if (!libs) return out;
    // Several libraries may answer to one name. One its author named is taken before a directory that happens
    // to be called the same; of several directories, the only one holding the header, else none is judged.
    const named = libs.filter((L) => L.manifest);
    if (named.length) libs = named;
    else if (libs.length > 1) {
      const holding = row.header ? libs.filter((L) => [...L.units.values()].some((u) => baseOf(u.label) === row.header)) : [];
      if (holding.length !== 1) return out;
      libs = holding;
    }
    for (const L of libs) {
      const U = row.header ? [...L.units.values()].find((u) => baseOf(u.label) === row.header) : null;
      if (U && U.alias !== 'umbrella') fromHeader(L, U, row, out);
      else if (U || row.form === 'module' || row.header === `${row.lib}.h` || !L.manifest) fromLibrary(ctx, L, row, out, U || null);
      else out.push({ library: L.name, unit: row.header, manifest: L.manifest, guessed: false, name: null, verdict: 'notfound', sites: 1, why: `no header ${row.header} in ${L.name} as indexed` });
    }
    return out;
  }
  let hits = ctx.byHeader.get(row.header) || [];
  if (row.from && hits.some((h) => h.L.name === row.from)) hits = hits.filter((h) => h.L.name === row.from);
  if (hits.length !== 1) return out;                                // none, or a file name two libraries share: not judged
  const { L, U } = hits[0];
  if (U.alias !== 'umbrella') fromHeader(L, U, row, out); else fromLibrary(ctx, L, row, out, U);
  return out;
}
