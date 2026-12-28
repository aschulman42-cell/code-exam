// section-popout.js — gives every left-pane list a pop-out button of its own
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * gui-left-pane-popout-every-list (2026-12-28).
 *
 * A list in the left pane is at most 400 pixels tall and as wide as the pane,
 * so a long one with long rows (the Bill of Materials, Exports) could be read
 * only by popping out the whole pane. "Mechanisms / TOC" and "Carve" had a
 * button of their own, written in the page. Every list now gets one, added
 * here, so that the 50-odd headers are not each written by hand and a list
 * added later has it without anyone remembering.
 *
 * The button carries `data-popout-section="<the list's data-section>"`, which
 * is what layout.js wires: it must be called before that wiring. A header that
 * already has a button is left as it is.
 *
 * Kept in a file of its own, with the document passed in, so that it can be
 * run in a test without a browser.
 */

/** Adds the buttons; returns how many it added. */
export function addSectionPopoutButtons(doc) {
  let added = 0;
  for (const section of doc.querySelectorAll('.accordion-section[data-section]')) {
    const name = section.dataset && section.dataset.section;
    const header = section.querySelector('.accordion-header');
    if (!name || !header || header.querySelector('[data-popout-section]')) continue;
    const spacer = doc.createElement('span');
    spacer.style.flex = '1';
    const btn = doc.createElement('button');
    btn.className = 'pane-action';
    btn.dataset.popoutSection = name;
    btn.title = 'Pop out this list alone, in a window of its own (with Find, Copy and Save)';
    btn.style.fontSize = '13px';
    btn.textContent = '⛶';
    header.append(spacer, btn);
    added++;
  }
  return added;
}
