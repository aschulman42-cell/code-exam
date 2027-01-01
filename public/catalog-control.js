// catalog-control.js — the page's control for the server's exports catalog: which file is loaded, whose imports it counts, Browse, Load, Clear, and the Show own use box
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// The server holds one exports catalog (a file written by `--exports --emit-catalog`). Until
// 2026-12-31 it could be given only at start-up (--exports-catalog). This control, at the top of
// the "Imports against catalog" list, sets it from the page. The catalog serves three lists: the
// "used by" of Exports, the platform classes of the Bill of Materials, and the join shown here.
import { api } from './api.js';
import { h } from './dom-utils.js';
import { state } from './state.js';

/** Ask the server which catalog it holds; kept in state.catalog for the lists that mention it. */
export async function refreshCatalogState() {
  try { state.catalog = await api.getCatalog(); } catch { state.catalog = null; }
  return state.catalog;
}

/** One sentence on whose imports the catalog counts, and the full list for a tooltip. */
export function catalogUsersText(c) {
  if (!c || !c.file) return { line: '', title: '' };
  const n = c.users.length;
  const line = n ? `counts the imports of ${n} index${n === 1 ? '' : 'es'}` : 'records no index as a user, so "used by" will be empty';
  const title = (n ? c.users.map((u) => `${u.index}${u.recordedAt ? `  (recorded ${u.recordedAt}${u.files != null ? `, ${u.files} files` : ''})` : ''}`).join('\n') + '\n\n' : '') + (c.addUsersHow || '');
  return { line, title };
}

/**
 * Build the control. onChange(catalogState) is called after a catalog is loaded or cleared, so the
 * caller can reload the lists that depend on it.
 */
export function renderCatalogControl({ onChange } = {}) {
  const box = h('div', { className: 'list-legend-box catalog-control' });
  const status = h('div', { className: 'list-legend catalog-status' });
  const users = h('div', { className: 'list-legend catalog-users' });
  const input = h('input', { type: 'text', className: 'catalog-path', placeholder: 'path of a catalog file (.json)', spellcheck: 'false' });
  const browseBtn = h('button', { className: 'btn-secondary catalog-btn', text: 'Browse' });
  const loadBtn = h('button', { className: 'btn-secondary catalog-btn', text: 'Load' });
  const clearBtn = h('button', { className: 'btn-secondary catalog-btn', text: 'Clear', title: 'Hold no catalog' });
  const row = h('div', { className: 'catalog-row' }, [input, browseBtn, loadBtn, clearBtn]);
  // Own use: this index as a user of its own names, and as the provider of its own imports. Left out by default
  // (an index of many libraries is mostly its own user); the box is --show-own-use. One setting for both lists.
  const ownBox = h('input', { type: 'checkbox', className: 'catalog-own-box' });
  ownBox.checked = !!state.showOwnUse;
  const ownLabel = h('label', { className: 'list-legend catalog-own', title: 'Left out by default: this index as a user of its own exports (Exports against catalog), and the libraries this index itself provides (Imports against catalog). The same as --show-own-use on the command line.' },
    [ownBox, ' Show own use (this index using or providing its own names)']);
  ownBox.addEventListener('change', () => { state.showOwnUse = ownBox.checked; if (onChange) onChange(state.catalog); });
  const browser = h('div', { className: 'catalog-browser' });
  const error = h('div', { className: 'error-msg catalog-error' });
  browser.style.display = 'none';
  error.style.display = 'none';
  for (const el of [status, users, row, browser, error, ownLabel]) box.appendChild(el);
  // A click in the control is not a click on the list under it.
  box.addEventListener('click', (ev) => ev.stopPropagation());

  const show = (c) => {
    const loaded = !!(c && c.file);
    status.textContent = loaded
      ? `Catalog: ${c.name}  ·  ${c.libraries} librar${c.libraries === 1 ? 'y' : 'ies'}`
      : 'No catalog is set. A catalog is a file written by --exports --emit-catalog.';
    status.title = loaded ? c.file : '';
    const u = catalogUsersText(c);
    users.textContent = loaded ? `It ${u.line} (hover for the list).` : '';
    users.title = u.title;
    users.style.display = loaded ? '' : 'none';
    clearBtn.style.display = loaded ? '' : 'none';
    ownLabel.style.display = loaded ? '' : 'none';
    if (loaded && !input.value) input.value = c.file;
  };
  show(state.catalog);

  const fail = (msg) => { error.textContent = msg; error.style.display = msg ? '' : 'none'; };
  const apply = async (body) => {
    fail('');
    loadBtn.disabled = true; clearBtn.disabled = true;
    try {
      state.catalog = await api.setCatalog(body);
      if (body.clear) input.value = '';
      browser.style.display = 'none';
      show(state.catalog);
      if (onChange) onChange(state.catalog);
    } catch (e) {
      // The catalog that was loaded stays; say why this one was not taken.
      fail(`Not loaded: ${e.message}`);
    } finally { loadBtn.disabled = false; clearBtn.disabled = false; }
  };
  loadBtn.addEventListener('click', () => { const p = input.value.trim(); if (!p) return fail('Give the path of a catalog file, or Browse to one.'); apply({ path: p }); });
  input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') loadBtn.click(); });
  clearBtn.addEventListener('click', () => apply({ clear: true }));

  const browseTo = async (dir) => {
    let d;
    try { d = await api.browseDir(dir ? { path: dir, files: 'json' } : { files: 'json' }); }
    catch (e) { browser.textContent = e.message; return; }
    browser.innerHTML = '';
    browser.appendChild(h('div', { className: 'catalog-browse-path', text: d.current, title: d.current }));
    const item = (marker, text, onClick, cls = '') => {
      const el = h('div', { className: `browse-item ${cls}` }, [h('span', { className: 'dir-marker', text: marker }), h('span', { text: ` ${text}` })]);
      el.addEventListener('click', onClick);
      browser.appendChild(el);
    };
    if (d.parent) item('..', '(parent directory)', () => browseTo(d.parent));
    for (const f of d.files || []) item('·', f.name, () => { input.value = d.current + d.sep + f.name; fail(''); }, 'catalog-file');
    for (const dir2 of d.dirs || []) item('/', dir2.name, () => browseTo(d.current + d.sep + dir2.name));
    if (!(d.files || []).length) browser.appendChild(h('div', { className: 'list-legend', text: 'No .json file in this directory.' }));
  };
  browseBtn.addEventListener('click', () => {
    const open = browser.style.display === 'none';
    browser.style.display = open ? '' : 'none';
    if (open) {
      // Start beside the file named in the box, when one is.
      const p = input.value.trim();
      const cut = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
      browseTo(cut > 0 ? p.slice(0, cut) : '');
    }
  });
  return box;
}
