// gui-catalog.js — what the GUI server answers about its exports catalog: which file, whose imports it counts, and this index's imports joined to it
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

/** How to add an index's imports to a catalog: said wherever the page says the catalog has no user. */
export const ADD_USERS_HOW = 'To count an index\'s imports, write the catalog from it too: ce --ndx <that index> --exports --emit-catalog <the catalog file>.';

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

const site = (s, name) => { const at = String(s).lastIndexOf(':'); return { name, filepath: s.slice(0, at), line: Number(s.slice(at + 1)) || 1 }; };

/**
 * The "Imports against catalog" list. With no catalog: { catalog: null, hint }.
 * Otherwise the model of joinImportsToCatalog (the function `--imports <catalog>` prints from), a group per library.
 */
export function importsCatalogList(index, catalog, file, { filter = null, max = 500 } = {}) {
  if (!catalog) {
    return { catalog: null, total: 0, groups: [], hint: 'No catalog is set. Set one above (or start with --exports-catalog <file>) to see which catalogued library provides each import, and whether the name is public there.' };
  }
  const m = joinImportsToCatalog(index, catalog, { file, filter });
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
