// layout.js — pane show/hide, column and split resizers, left-pane filter, find-in-pane, Window menu
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * layout.js — Layout / window management for the GUI.
 *
 * Owns: column resizers between the left and middle panes; horizontal
 * split handles (workspace ↔ middle-top ↔ middle-bottom); the left-pane
 * filter input; and the pane-show / pane-hide / Window-menu plumbing.
 *
 * Cross-cutting callbacks needed by window management (`consoleAppend`,
 * `fsConsoleAppend`, `executeConsoleCommand` for console-output routing,
 * `openDiagramFullscreen` for the diagram-fullscreen path) are injected
 * via `initWindowManagementWithDeps({...})` rather than imported, so this module
 * doesn't take a direct dependency on `console.js` or the render flows
 * in app.js (avoiding a console.js ↔ layout.js import cycle).
 *
 * Exports `showPane` and `hidePane` so console.js can show the
 * right-bottom pane when the user invokes the Console.
 */

import { $, $$, makeDraggable, bringToFront, downloadText, extractPaneText, paneSaveName, copyToClipboard } from './dom-utils.js';
import { state } from './state.js';
import { addSectionPopoutButtons } from './section-popout.js';
import { api } from './api.js';

// ============================================================================
// #177: find-in-pane. A floating #find-bar anchored to the active pane body;
// matches are wrapped in <mark.find-hit> via a live-DOM text-node walk (works on
// rendered lists/source without re-rendering). Navigation moves a .find-current
// mark and scrolls it into view. Clearing unwraps the marks and normalize()s the
// split text nodes back. Esc / ✕ closes.
// ============================================================================
let _findTarget = null;   // pane body currently being searched
let _findHits = [];        // <mark.find-hit> elements, in document order
let _findIdx = -1;
let _findDebounce = null;

function _findInputValue() { return ($('#find-input')?.value || '').trim(); }

function _findUpdateCount() {
  const el = $('#find-count');
  if (el) el.textContent = _findHits.length ? `${_findIdx + 1}/${_findHits.length}` : (_findInputValue() ? '0/0' : '');
}

function _findClear() {
  for (const mark of _findHits) {
    if (mark.parentNode) mark.parentNode.replaceChild(document.createTextNode(mark.textContent), mark);
  }
  if (_findTarget) _findTarget.normalize();  // merge the split text nodes back
  _findHits = [];
  _findIdx = -1;
}

function _findWrap(root, query) {
  const hits = [];
  const q = query.toLowerCase();
  if (!q) return hits;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      if (!n.nodeValue) return NodeFilter.FILTER_REJECT;
      const p = n.parentNode;
      if (!p || p.nodeName === 'SCRIPT' || p.nodeName === 'STYLE') return NodeFilter.FILTER_REJECT;
      return n.nodeValue.toLowerCase().includes(q) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const text = node.nodeValue;
    const lower = text.toLowerCase();
    const frag = document.createDocumentFragment();
    let last = 0, pos;
    while ((pos = lower.indexOf(q, last)) !== -1) {
      if (pos > last) frag.appendChild(document.createTextNode(text.slice(last, pos)));
      const mark = document.createElement('mark');
      mark.className = 'find-hit';
      mark.textContent = text.slice(pos, pos + q.length);
      frag.appendChild(mark);
      hits.push(mark);
      last = pos + q.length;
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    node.parentNode.replaceChild(frag, node);
  }
  return hits;
}

function _findGoto(delta) {
  if (!_findHits.length) return;
  if (_findHits[_findIdx]) _findHits[_findIdx].classList.remove('find-current');
  _findIdx = (_findIdx + delta + _findHits.length) % _findHits.length;
  const cur = _findHits[_findIdx];
  cur.classList.add('find-current');
  cur.scrollIntoView({ block: 'center', behavior: 'smooth' });
  _findUpdateCount();
}

function _findRun(query) {
  _findClear();
  if (_findTarget && query) _findHits = _findWrap(_findTarget, query);
  if (_findHits.length) _findGoto(1);
  else _findUpdateCount();
}

function openFind(bodyEl) {
  if (!bodyEl) return;
  if (_findTarget && _findTarget !== bodyEl) _findClear();
  _findTarget = bodyEl;
  const bar = $('#find-bar');
  if (!bar) return;
  bar.classList.remove('hidden');               // un-hide first so offsetWidth is real
  const r = bodyEl.getBoundingClientRect();
  bar.style.top = `${Math.max(4, r.top + 6)}px`;
  bar.style.left = `${Math.max(4, r.right - bar.offsetWidth - 12)}px`;
  const input = $('#find-input');
  input.focus();
  input.select();
  _findRun(input.value.trim());
}

function closeFind() {
  _findClear();
  _findTarget = null;
  $('#find-bar')?.classList.add('hidden');
}

// ============================================================================
// Cross-cutting callbacks (injected by initWindowManagement)
// ============================================================================

let _consoleAppend = () => {};
let _fsConsoleAppend = () => {};
let _executeConsoleCommand = () => {};
let _openDiagramFullscreen = () => {};


// ============================================================================
// Column resizers
// ============================================================================

// Column resizers
// ========================================================================
export function initColumnResizers() {
  initColResize('col-handle-left', 'left-pane', true);
  initColResize('col-handle-right', 'right-pane', false);
}

function initColResize(handleId, paneId, isLeft) {
  const handle = $(`#${handleId}`), pane = $(`#${paneId}`);
  if (!handle || !pane) return;
  let startX, startW;
  handle.addEventListener('mousedown', (e) => {
    e.preventDefault();
    startX = e.clientX; startW = pane.getBoundingClientRect().width;
    handle.classList.add('dragging');
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    const onMove = (e2) => {
      const delta = e2.clientX - startX;
      pane.style.width = `${Math.max(150, isLeft ? startW + delta : startW - delta)}px`;
      pane.style.flex = 'none';
    };
    const onUp = () => {
      handle.classList.remove('dragging');
      document.body.style.cursor = ''; document.body.style.userSelect = '';
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });
}


// ========================================================================
// Horizontal split handles
// ========================================================================
export function initSplitHandles() {
  initVerticalSplit('middle-split-handle', 'middle-top', 'middle-bottom');
  initVerticalSplit('right-split-handle', 'right-top', 'right-bottom');
}

function initVerticalSplit(handleId, topId, bottomId) {
  const handle = $(`#${handleId}`), top = $(`#${topId}`), bottom = $(`#${bottomId}`);
  if (!handle || !top || !bottom) return;
  let startY, startTopH;
  handle.addEventListener('mousedown', (e) => {
    e.preventDefault();
    startY = e.clientY; startTopH = top.getBoundingClientRect().height;
    const onMove = (e2) => { top.style.flex = 'none'; top.style.height = `${Math.max(80, startTopH + e2.clientY - startY)}px`; bottom.style.flex = '1'; };
    const onUp = () => { document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp); };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });
}


// ========================================================================

// ============================================================================
// Filter
// ============================================================================

// Filter
// ========================================================================
export function initFilter({ loadSectionData }) {
  $('#left-filter').addEventListener('input', () => {
    clearTimeout(state._filterTimer);
    state._filterTimer = setTimeout(() => {
      const filter = $('#left-filter').value.trim();
      for (const sec of $$('.accordion-section.open')) {
        const sectionId = sec.dataset.section;
        state.sectionData[sectionId] = null;
        loadSectionData(sectionId, filter);
      }
    }, 300);
  });
}


// ========================================================================

// ============================================================================
// Window management — close/show panes, popout, Window menu
// ============================================================================

// Window management — close/show panes, popout, Window menu
// ========================================================================
const PANE_IDS = ['middle-top', 'middle-bottom', 'right-top', 'right-bottom'];

export function initWindowManagement() {
  // Close buttons (hide pane)
  for (const btn of $$('[data-close]')) {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const paneId = btn.dataset.close;
      hidePane(paneId);
    });
  }

  // Window menu checkboxes
  for (const id of PANE_IDS) {
    const cb = $(`#win-${id}`);
    if (cb) {
      cb.addEventListener('change', () => {
        if (cb.checked) showPane(id); else hidePane(id);
      });
    }
  }

  // Reset layout
  const resetBtn = $('[data-action="reset-layout"]');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      for (const id of PANE_IDS) showPane(id);
    });
  }

  // Generic popout buttons
  for (const btn of $$('[data-popout]')) {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const paneId = btn.dataset.popout;
      // For diagram pane, use existing diagram fullscreen
      if (paneId === 'right-top') {
        _openDiagramFullscreen();
        return;
      }
      openGenericFullscreen(paneId);
    });
  }

  // Left pane popout
  $('#left-pane-popout')?.addEventListener('click', () => openGenericFullscreen('left-pane'));

  // carve-in-gui: one left-pane section popped out alone (the button sits in the section's
  // header, so its click must not also fold the section).
  // gui-left-pane-popout-every-list: every list has the button; those not written in the
  // page are added first, so the loop below wires them all.
  addSectionPopoutButtons(document);
  for (const btn of $$('[data-popout-section]')) {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openGenericFullscreen(`section:${btn.dataset.popoutSection}`);
    });
  }

  // Generic fullscreen close
  $('#generic-fs-close')?.addEventListener('click', closeGenericFullscreen);
  $('#generic-fullscreen')?.addEventListener('click', (e) => {
    if (e.target === $('#generic-fullscreen')) closeGenericFullscreen();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#generic-fullscreen').classList.contains('hidden')) closeGenericFullscreen();
  });

  // #177: make the pop-out windows draggable by their header so the user can
  // move them aside and see/work underneath. makeDraggable is modal-aware
  // (forces position:fixed on first drag), so the flex-centered window detaches
  // and moves. Wired once on the static overlay markup; covers both the generic
  // pane pop-out (left / middle / right-bottom / workspace) and the diagram
  // pop-out (right-top). CSS makes the overlays non-blocking (pointer-events).
  for (const ovId of ['#generic-fullscreen', '#diagram-fullscreen']) {
    const overlay = $(ovId);
    const win = $(`${ovId} .fullscreen-diagram`);
    const handle = $(`${ovId} .fullscreen-header`);
    if (win && handle) makeDraggable(win, handle);
    // #177: clicking anywhere in a pop-out raises its overlay above the others.
    if (overlay && win) win.addEventListener('mousedown', () => bringToFront(overlay));
  }

  // #177: per-pane Save (download text) + Copy (clipboard) header icons.
  // Capture phase + stopPropagation so a Save/Copy click inside the workspace
  // handle doesn't also toggle the workspace (its handler only ignores
  // #workspace-popout by id, app.js:993).
  function flashPaneAction(btn) {
    if (!btn) return;
    const orig = btn.textContent;
    btn.textContent = '✓';
    setTimeout(() => { btn.textContent = orig; }, 1200);
  }
  // #215 Phase 2: the per-pane subject line — what this saved artifact IS.
  // Server-agnostic identity that lives only client-side: the full source
  // path being viewed, or the chat's engine + grounding. Heterogeneous by
  // pane, so labeled here (the builder prints it verbatim).
  // Rename display state — whether inferred-name suffixes are shown (View >
  // Show Inferred Name Suffixes; the GUI counterpart of the CLI --no-rename).
  // Belongs in the header of any pane that shows function/class names, so a
  // reader knows whether they're seeing inferred or raw bundler names.
  function renameStatusPart() {
    const cb = $('#opt-show-inferred-suffix');
    if (!cb) return null;
    return `Inferred name suffixes: ${cb.checked ? 'shown' : 'hidden (raw names)'}`;
  }
  function saveSubject(paneId) {
    const parts = [];
    if (paneId === 'middle-bottom-body') {
      if (state.currentSourceFile) parts.push(`Source file: ${state.currentSourceFile}`);
      const r = renameStatusPart(); if (r) parts.push(r);   // source pane linkifies calls with display names
    } else if (paneId === 'chat-messages') {
      const opt = (sel) => $(sel)?.selectedOptions?.[0]?.textContent?.trim();
      const eng = opt('#chat-engine'); if (eng) parts.push(`Engine: ${eng}`);
      const grd = opt('#chat-mode');   if (grd) parts.push(`Grounding: ${grd}`);
      return parts.length ? `Chat — ${parts.join(', ')}` : 'Chat transcript';
    } else if (paneId === 'middle-top-body') {
      // Heterogeneous pane (function digests, site lists, …) with no single
      // current-file state — fall back to its title, which usually names the
      // subject. A guaranteed full path here is a follow-on.
      const t = $('#middle-top-title')?.textContent?.trim(); if (t) parts.push(`View: ${t}`);
      const r = renameStatusPart(); if (r) parts.push(r);
    } else if (paneId === 'left-body') {
      const r = renameStatusPart(); if (r) parts.push(r);   // functions/classes accordion shows display names
    }
    return parts.length ? parts.join(' · ') : null;
  }
  // Include source line numbers in a save when the View-menu Line Numbers
  // toggle is on (default on — matches the on-screen display, which always
  // shows them), or when Shift-clicking the 💾 as an explicit override.
  function wantLineNumbers(e) {
    const cb = $('#opt-line-numbers');
    return e.shiftKey || (cb ? cb.checked : false);
  }
  // When the server was started with --provenance, prepend the server-built
  // provenance header to every 💾 save. Best-effort: a save must never fail
  // (or block) because the header fetch did — fall back to plain text. The
  // pane text is extracted synchronously BEFORE this async hop so the saved
  // content can't shift under the fetch.
  async function withProvenance(text, subject) {
    try {
      const p = await api.provenance(subject ? { subject } : undefined);
      if (p && p.enabled && p.header) return p.header + '\n\n' + text;
    } catch { /* header is provenance sugar; the save itself must survive */ }
    return text;
  }
  document.addEventListener('click', (e) => {
    const saveBtn = e.target.closest('[data-save]');
    if (saveBtn) {
      // Only swallow the event for workspace-handle buttons (whose ancestor
      // toggles the workspace); elsewhere let the click bubble normally.
      if (saveBtn.closest('#workspace-toggle')) e.stopPropagation();
      const body = $('#' + saveBtn.dataset.save);
      const ext = saveBtn.dataset.md ? '.md' : '.txt';
      const fname = paneSaveName(body, saveBtn.dataset.name) + ext;
      const text = extractPaneText(body, { lineNumbers: wantLineNumbers(e) });
      withProvenance(text, saveSubject(saveBtn.dataset.save)).then((t) => downloadText(fname, t));
      flashPaneAction(saveBtn);
      return;
    }
    const copyBtn = e.target.closest('[data-copy]');
    if (copyBtn) {
      if (copyBtn.closest('#workspace-toggle')) e.stopPropagation();
      copyToClipboard(extractPaneText($('#' + copyBtn.dataset.copy), { lineNumbers: wantLineNumbers(e) })).then(() => flashPaneAction(copyBtn));
      return;
    }
    const findBtn = e.target.closest('[data-find]');
    if (findBtn) {
      if (findBtn.closest('#workspace-toggle')) e.stopPropagation();
      openFind($('#' + findBtn.dataset.find));
      return;
    }
  }, true);

  // #177: pop-out header Save/Copy act on whatever pane is currently popped.
  $('#generic-fs-save')?.addEventListener('click', (e) => {
    const name = ($('#generic-fs-title')?.textContent || 'pane').trim().replace(/[^\w.-]+/g, '_') || 'pane';
    const text = extractPaneText($('#generic-fs-body'), { lineNumbers: wantLineNumbers(e) });
    withProvenance(text).then((t) => downloadText(name + '.txt', t));
    flashPaneAction($('#generic-fs-save'));
  });
  $('#generic-fs-copy')?.addEventListener('click', (e) => {
    copyToClipboard(extractPaneText($('#generic-fs-body'), { lineNumbers: wantLineNumbers(e) })).then(() => flashPaneAction($('#generic-fs-copy')));
  });

  // #177: find-in-pane wiring.
  $('#generic-fs-find')?.addEventListener('click', () => openFind($('#generic-fs-body')));
  $('#find-input')?.addEventListener('input', (e) => {
    clearTimeout(_findDebounce);
    const v = e.target.value.trim();
    _findDebounce = setTimeout(() => _findRun(v), 120);
  });
  $('#find-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); _findGoto(e.shiftKey ? -1 : 1); }
    else if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
  });
  $('#find-prev')?.addEventListener('click', () => _findGoto(-1));
  $('#find-next')?.addEventListener('click', () => _findGoto(1));
  $('#find-close')?.addEventListener('click', closeFind);
}

export function hidePane(id) {
  const pane = $(`#${id}`);
  if (pane) pane.classList.add('pane-hidden');
  const cb = $(`#win-${id}`);
  if (cb) cb.checked = false;
}

export function showPane(id) {
  const pane = $(`#${id}`);
  if (pane) pane.classList.remove('pane-hidden');
  const cb = $(`#win-${id}`);
  if (cb) cb.checked = true;
}

export function openGenericFullscreen(paneId) {
  let paneBody, titleText, inPlace = false;

  // #36: single-slot overlay — if a pane is already popped out, restore it first.
  // Otherwise popping a second pane runs `fsBody.innerHTML = ''` (destroying the
  // first reparented node) and overwrites the return refs, losing the first pane
  // (e.g. Chat + its conversation) and orphaning its "click to return" placeholder.
  if (state._fsReturnNode) closeGenericFullscreen();

  closeFind();  // #177: clear any open find before the pane body is reparented

  // #177: re-center the floating window on each open (clear any prior drag so a
  // pop-out doesn't reopen off-screen where it was last dragged).
  const _gwin = $('#generic-fullscreen .fullscreen-diagram');
  if (_gwin) { _gwin.style.position = ''; _gwin.style.left = ''; _gwin.style.top = ''; _gwin.style.right = ''; }

  // #177: the analysis pane carries its own Copy Analysis / Copy Prompt buttons
  // (reparented into the pop-out), so suppress the redundant generic pop-out
  // Copy for it; every other pane gets it.
  const _fsCopy = $('#generic-fs-copy');
  if (_fsCopy) _fsCopy.style.display = (paneId === 'right-bottom') ? 'none' : '';

  if (paneId === 'right-bottom') {
    const activeTab = $('#right-bottom .pane-tab.active');
    titleText = activeTab?.textContent || 'Panel';
    if (activeTab?.dataset.tab === 'console') {
      // Console popout: build a live console in fullscreen
      const overlay = $('#generic-fullscreen');
      const fsBody = $('#generic-fs-body');
      const fsTitle = $('#generic-fs-title');
      fsTitle.textContent = 'Console';
      fsBody.innerHTML = '';
      fsBody.style.display = 'flex';
      fsBody.style.flexDirection = 'column';
      fsBody.style.padding = '0';

      // Clone existing output
      const outputDiv = document.createElement('div');
      outputDiv.className = 'console-output';
      outputDiv.id = 'fs-console-output';
      outputDiv.innerHTML = $('#console-output').innerHTML;

      const inputRow = document.createElement('div');
      inputRow.className = 'console-input-row';
      inputRow.innerHTML = '<span class="console-prompt">❯</span><input type="text" id="fs-console-input" placeholder="Type command (try /help)…" spellcheck="false" autocomplete="off">';

      fsBody.appendChild(outputDiv);
      fsBody.appendChild(inputRow);
      overlay.classList.remove('hidden');

      const fsInput = $('#fs-console-input');
      fsInput.focus();
      fsInput.addEventListener('keydown', async (e) => {
        if (e.key === 'Enter') {
          const cmd = fsInput.value.trim();
          if (!cmd) return;
          consoleHistory.push(cmd);
          consoleHistoryIdx = consoleHistory.length;
          // Append to both outputs
          _fsConsoleAppend(`❯ ${cmd}`, 'console-cmd');
          _consoleAppend(`❯ ${cmd}`, 'console-cmd');
          fsInput.value = '';
          const origAppend = window._consoleAppendTarget;
          window._consoleAppendTarget = 'both';
          try { await _executeConsoleCommand(cmd); }
          catch (err) { _fsConsoleAppend(`Error: ${err.message}`, 'console-err'); _consoleAppend(`Error: ${err.message}`, 'console-err'); }
          window._consoleAppendTarget = origAppend;
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (consoleHistoryIdx > 0) { consoleHistoryIdx--; fsInput.value = consoleHistory[consoleHistoryIdx]; }
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (consoleHistoryIdx < consoleHistory.length - 1) { consoleHistoryIdx++; fsInput.value = consoleHistory[consoleHistoryIdx]; }
          else { consoleHistoryIdx = consoleHistory.length; fsInput.value = ''; }
        }
      });
      return;
    } else if (activeTab?.dataset.tab === 'chat') {
      // Chat popout: reparent the live #chat-panel so its send/input listeners
      // (attached to those nodes) move with it and keep working in the float.
      paneBody = $('#chat-panel');
    } else {
      paneBody = $('#right-bottom-body');
    }
  } else if (paneId === 'left-pane') {
    paneBody = $('#left-body');
    titleText = 'Indexes & Metrics';
    // Also reparent the filter bar
    state._fsFilterBar = $('#left-pane > .pane-filter');
    state._fsFilterParent = state._fsFilterBar?.parentElement;
  } else if (paneId.startsWith('section:')) {
    // carve-in-gui: one left-pane section alone. The whole section moves (header and list),
    // so everything that finds it by its data-section keeps working: the Filter box, the
    // badge, a re-fetch. It goes back to its own place among the sections, not to the end.
    paneBody = $(`.accordion-section[data-section="${paneId.slice(8)}"]`);
    if (!paneBody) return;
    if (!paneBody.classList.contains('open')) $('.accordion-header', paneBody)?.click();
    titleText = ($('.accordion-header', paneBody)?.childNodes[1]?.textContent || 'List').trim();
    inPlace = true;
  } else if (paneId === 'workspace') {
    paneBody = $('#workspace-body');
    titleText = 'Claim / Multisect Workspace';
  } else {
    paneBody = $(`#${paneId}-body`) || $(`#${paneId} .pane-body`);
    const paneTitle = $(`#${paneId}-title`) || $(`#${paneId} .pane-header span`);
    titleText = paneTitle?.textContent || 'Panel';
  }

  if (!paneBody) return;
  const overlay = $('#generic-fullscreen');
  const fsBody = $('#generic-fs-body');
  const fsTitle = $('#generic-fs-title');

  fsTitle.textContent = titleText;
  // Reparent the actual DOM node so live updates are visible in fullscreen
  fsBody.innerHTML = '';
  state._fsReturnTarget = paneBody.parentElement;
  state._fsReturnNode = paneBody;
  if (state._fsFilterBar) fsBody.appendChild(state._fsFilterBar);
  // a section leaves a marker where it stood, so it can go back there
  state._fsReturnBefore = inPlace ? paneBody.nextSibling : null;
  state._fsInPlace = inPlace;
  fsBody.appendChild(paneBody);
  // #177: the pop-out *moves* (reparents) the live pane node into the floating
  // window, so the docked slot would otherwise go blank. Drop a placeholder in
  // its place so the empty slot reads as intentional and doubles as a one-click
  // "pop back in" control.
  const ph = document.createElement('div');
  ph.className = 'pane-popout-placeholder';
  ph.textContent = '▣ Popped out — click to return';
  ph.addEventListener('click', closeGenericFullscreen);
  state._fsPlaceholder = ph;
  if (inPlace) { ph.textContent = `▣ ${titleText} is popped out — click to return`; ph.style.height = 'auto'; ph.style.minHeight = '28px'; ph.style.padding = '4px'; state._fsReturnTarget.insertBefore(ph, state._fsReturnBefore); }
  else state._fsReturnTarget.appendChild(ph);
  overlay.classList.remove('hidden');
}

function closeGenericFullscreen() {
  closeFind();  // #177: clear find before the popped body is reparented back
  const fsBody = $('#generic-fs-body');
  // Clear inline height on workspace textarea so it returns to flex sizing
  const ta = $('#claim-text');
  if (ta) ta.style.height = '';
  // Move reparented nodes back BEFORE hiding overlay (avoids layout loss)
  if (state._fsFilterBar && state._fsFilterParent) {
    state._fsFilterParent.insertBefore(state._fsFilterBar, state._fsFilterParent.firstChild);
    state._fsFilterBar = null;
    state._fsFilterParent = null;
  }
  // #177: remove the docked-slot placeholder before the live node returns to it.
  if (state._fsPlaceholder) {
    state._fsPlaceholder.remove();
    state._fsPlaceholder = null;
  }
  if (state._fsReturnTarget && state._fsReturnNode) {
    // a popped-out section goes back before the section that followed it (null: it was last)
    if (state._fsInPlace) state._fsReturnTarget.insertBefore(state._fsReturnNode, state._fsReturnBefore && state._fsReturnBefore.parentNode === state._fsReturnTarget ? state._fsReturnBefore : null);
    else state._fsReturnTarget.appendChild(state._fsReturnNode);
    state._fsInPlace = false; state._fsReturnBefore = null;
    // Force the browser to recalculate layout after reparenting
    state._fsReturnNode.offsetHeight;
    state._fsReturnTarget = null;
    state._fsReturnNode = null;
  }
  // Now hide overlay and clean up fullscreen container
  $('#generic-fullscreen').classList.add('hidden');
  while (fsBody.firstChild) fsBody.removeChild(fsBody.firstChild);
  fsBody.style.display = '';
  fsBody.style.padding = '';
  window._consoleAppendTarget = null;
}


// ========================================================================

// Wrapper that accepts cross-cutting deps and then runs the local
// initWindowManagement() defined above.
const _initWindowManagementLocal = initWindowManagement;
export function initWindowManagementWithDeps(deps = {}) {
  if (typeof deps.consoleAppend === 'function') _consoleAppend = deps.consoleAppend;
  if (typeof deps.fsConsoleAppend === 'function') _fsConsoleAppend = deps.fsConsoleAppend;
  if (typeof deps.executeConsoleCommand === 'function') _executeConsoleCommand = deps.executeConsoleCommand;
  if (typeof deps.openDiagramFullscreen === 'function') _openDiagramFullscreen = deps.openDiagramFullscreen;
  _initWindowManagementLocal();
}
