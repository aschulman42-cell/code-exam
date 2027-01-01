// gui-catalog.js — what the GUI server answers about its exports catalog: which file, whose imports it counts, this index's imports joined to it (who provides), and its exports set against the catalog's users (who uses), own use left out (withoutSelfUse)
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// The server holds one catalog (given at start-up with --exports-catalog, or set from the page since
// 2026-12-31). These are the bodies of its three answers, kept out of server.js so they can be tested
// without a server:
//   catalogState        -> GET /api/catalog          the file, its libraries, the indexes it counts as users
//   importsCatalogList  -> GET /api/imports-catalog  what `--imports <catalog>` prints, as rows
//   noUsersLine         -> the Exports drilldown's one line when a package has no user in the catalog
import path from 'path';
import { joinImportsToCatalog } from '../commands/imports.js';
import { marksLine, MARKS_DOC_SECTION } from '../commands/exports-named.js';
import { isOwnUser } from './import-join.js';

/** How to add an index's imports to a catalog: said wherever the page says the catalog has no user. */
export const ADD_USERS_HOW = 'To count an index\'s imports, add it to the catalog: ce --ndx <that index> --imports --emit-catalog <the catalog file>.';

/** The catalog control's content. `catalog` null: none is set. */
export function catalogState(catalog, file) {
  if (!catalog) return { file: null, name: null, libraries: 0, users: [], addUsersHow: ADD_USERS_HOW };
  const users = Object.entries(catalog.users || {})
    .map(([index, u]) => ({ index, recordedAt: u && u.recordedAt ? String(u.recordedAt).slice(0, 10) : null, files: u && u.files != null ? u.files : null }))
    .sort((a, b) => a.index.localeCompare(b.index));
  return { file, name: file ? path.basename(String(file)) : null, libraries: Object.keys(catalog.libraries || {}).length, users, addUsersHow: ADD_USERS_HOW };
}

/** "none of these N names is imported by an index of the catalog", with the indexes it does count. */
export function noUsersLine(nNames, state) {
  const n = state.users.length;
  const who = n ? `${n === 1 ? 'the 1 index' : `the ${n} indexes`} the catalog counts (${state.users.slice(0, 8).map((u) => u.index).join(', ')}${n > 8 ? `, and ${n - 8} more` : ''})`
    : 'any index: the catalog records no index as a user';
  return `← used by: none of these ${nNames} name${nNames === 1 ? '' : 's'} is imported by ${who}. ${ADD_USERS_HOW}`;
}

/**
 * The "Exports against catalog" list: the packages of this index that an index of the catalog imports, each
 * with the names used (first) and by whom, and a count of the names nobody uses. `payload` is the answer of
 * /api/exports with every package (so the rows are the Exports list's own), or null when no catalog is set.
 * The pair of importsCatalogList: this is exports against other indexes' imports (users); that one is imports
 * against other indexes' exports (providers).
 */
export function exportsCatalogList(payload, state, { max = 500, showOwnUse = false } = {}) {
  if (!payload || !state.file) {
    return { catalog: null, total: 0, groups: [], hint: 'No catalog is set. Set one above (or start with --exports-catalog <file>) to see which of this index\'s exports other indexes import, and which indexes.' };
  }
  // Which of the catalog's indexes a "used by" text names. The text's form differs by language (".a(3), .b(1)";
  // ".a :: lib/x(1), lib/y(2)"), so the indexes the catalog records are looked for in it, whole.
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const known = state.users.map((u) => ({ index: u.index, re: new RegExp(`(^|[\\s,])${esc(u.index)}(?=[\\s(:,]|$)`) }));
  const usersOf = (text) => known.filter((k) => k.re.test(String(text || ''))).map((k) => k.index);
  const groups = [];
  let names = 0, usedNames = 0;
  const everyone = new Set();
  for (const p of payload.exports || []) {
    const sites = p.sites || [];
    names += sites.length;
    const used = sites.filter((s) => s.usedBy);
    if (!used.length) continue;
    usedNames += used.length;
    const who = new Set(used.flatMap((s) => usersOf(s.usedBy)));
    for (const w of who) everyone.add(w);
    groups.push({
      package: p.package, names: sites.length, used: used.length, unused: sites.length - used.length,
      users: [...who].sort(),
      items: used.map((s) => ({ name: s.name, tier: s.tier, usedBy: s.usedBy, filepath: s.filepath, line: s.line })),
    });
  }
  groups.sort((a, b) => b.used - a.used || a.package.localeCompare(b.package));
  const packages = (payload.exports || []).length;
  const n = state.users.length;
  const counted = `${n === 1 ? 'the 1 index' : `the ${n} indexes`} the catalog counts`;
  return {
    catalog: state.file,
    total: groups.length,
    packages, names, usedNames,
    groups: groups.slice(0, max),
    summary: groups.length
      ? [`${groups.length} of this index's ${packages} package${packages === 1 ? '' : 's'} ${groups.length === 1 ? 'is' : 'are'} imported by ${everyone.size} of ${counted}: ${usedNames} of ${names} exported names have a user.`,
        showOwnUse
          ? 'A user is an index the catalog was written from whose code imports the name; this index\'s use of its own names is counted ("Show own use" is ticked). A module imported whole credits no name.'
          : 'A user is another index the catalog was written from whose code imports the name; this index\'s use of its own names is left out ("Show own use" counts it). A module imported whole credits no name.']
      : [],
    empty: groups.length ? [] : [
      packages
        ? `None of this index's ${packages} package${packages === 1 ? '' : 's'} is imported by ${showOwnUse ? '' : 'another of '}${n ? counted : 'any index: the catalog records no index as a user'}${n ? ` (${state.users.slice(0, 8).map((u) => u.index).join(', ')}${n > 8 ? `, and ${n - 8} more` : ''})` : ''}.`
        : 'This index has no exports the reader recognises.',
      ...(packages ? [ADD_USERS_HOW] : []),
    ],
  };
}

/**
 * A name's users with the index's use of its own names left out (Andrew, 2026-12-31: "leave self-use out of who
 * uses"). A user is `{ index, count }`, its index given alone or as "index :: one of its libraries"; it is this
 * index when that index part is the same path. The Exports list's own "used by" and the command keep self-use.
 */
export function withoutSelfUse(users, indexPath) {
  return (users || []).filter((u) => !isOwnUser(u.index, indexPath));
}

const site = (s, name) => { const at = String(s).lastIndexOf(':'); return { name, filepath: s.slice(0, at), line: Number(s.slice(at + 1)) || 1 }; };

/**
 * The "Imports against catalog" list. With no catalog: { catalog: null, hint }.
 * Otherwise the model of joinImportsToCatalog (the function `--imports <catalog>` prints from), a group per library.
 */
export function importsCatalogList(index, catalog, file, { filter = null, max = 500, showOwnUse = false } = {}) {
  if (!catalog) {
    return { catalog: null, total: 0, groups: [], hint: 'No catalog is set. Set one above (or start with --exports-catalog <file>) to see which catalogued library provides each import, and whether the name is public there.' };
  }
  const m = joinImportsToCatalog(index, catalog, { file, filter, showOwnUse });
  const groups = m.groups.slice(0, max).map((g) => ({
    library: g.library,
    heading: g.heading,
    count: g.items.reduce((n, j) => n + j.siteCount, 0),
    names: g.items.length,
    marks: [...new Set(g.items.map((j) => j.glyph).filter((x) => x && x !== ' '))].join(''),
    items: g.items.map((j) => ({
      glyph: j.glyph, name: j.name, detail: j.detail, verdict: j.verdict, siteCount: j.siteCount, testOnly: !!j.tag,
      // The join keeps the first three sites of a name, as -v prints them.
      sites: j.sites.map((s) => site(s, j.name)),
    })),
  }));
  return {
    catalog: file,
    title: m.title,
    summary: m.summary.map((l) => l.trim()),
    total: m.groups.length,
    names: m.count,
    empty: m.empty.map((l) => l.trim()),
    groups,
    notes: m.count ? { marks: marksLine(m.verdicts), docSection: MARKS_DOC_SECTION, own: m.own } : null,
  };
}
