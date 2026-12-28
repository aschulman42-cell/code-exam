// test_gui_section_popout.js — every left-pane list gets a pop-out button of its own, added by script; the Bill of Materials list also says BOM
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// gui-left-pane-popout-every-list (2026-12-28). Only "Mechanisms / TOC" and
// "Carve" had a pop-out of their own; the Bill of Materials could be read only
// by popping out the whole left pane.
//
// The page is read here as text, and the function that adds the buttons is run
// against a small stand-in for the page's elements. NOT tested here: that a
// browser shows the button, that the window opens, or how a list reads in it.
// That is a look in a browser.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addSectionPopoutButtons } from '../public/section-popout.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
const layout = fs.readFileSync(path.join(ROOT, 'public/layout.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'public/style.css'), 'utf8');

// A stand-in for the few element features the function uses.
function fakeHeader(withButton) {
  const kids = withButton ? [{ dataset: { popoutSection: 'x' } }] : [];
  return { kids, querySelector: (sel) => (sel === '[data-popout-section]' ? kids.find((k) => k.dataset && k.dataset.popoutSection) || null : null), append: (...els) => kids.push(...els) };
}
function fakeDoc(sections) {
  return {
    made: [],
    querySelectorAll: () => sections,
    createElement(tag) { const el = { tag, dataset: {}, style: {}, className: '', title: '', textContent: '' }; this.made.push(el); return el; },
  };
}

describe('the left pane\'s lists in the page', () => {
  const names = [...html.matchAll(/class="accordion-section" data-section="([^"]+)"/g)].map((m) => m[1]);
  it('every list has a name of its own, which is what its pop-out is keyed by', () => {
    assert.equal(names.length, (html.match(/class="accordion-section"/g) || []).length, 'a list with no data-section would get no button');
    assert.equal(new Set(names).size, names.length, 'no name used twice');
    assert.ok(names.length >= 55);
    for (const n of ['exports', 'imports', 'bom', 'copyrights', 'mechanisms', 'carve']) assert.ok(names.includes(n), n);
  });
  it('the two buttons written in the page are still there', () => {
    assert.match(html, /data-popout-section="mechanisms"/);
    assert.match(html, /data-popout-section="carve"/);
  });
  it('the Bill of Materials list also says BOM', () => {
    assert.match(html, /Bill of Materials \(BOM\) <span class="accordion-badge">/);
  });
});

describe('the buttons are added by script', () => {
  it('a list with no button gets one, named for the list, after a spacer that pushes it to the right', () => {
    const header = fakeHeader(false);
    const doc = fakeDoc([{ dataset: { section: 'bom' }, querySelector: () => header }]);
    assert.equal(addSectionPopoutButtons(doc), 1);
    const btn = header.kids.find((k) => k.tag === 'button');
    assert.equal(btn.dataset.popoutSection, 'bom');
    assert.equal(btn.className, 'pane-action');
    assert.equal(btn.textContent, '⛶');
    assert.match(btn.title, /Pop out this list alone/);
    assert.equal(header.kids[0].tag, 'span');
    assert.equal(header.kids[0].style.flex, '1');
  });
  it('a list that already has one is left alone; a list with no header or no name is skipped', () => {
    const has = fakeHeader(true);
    const doc = fakeDoc([
      { dataset: { section: 'carve' }, querySelector: () => has },
      { dataset: { section: 'x' }, querySelector: () => null },
      { dataset: {}, querySelector: () => fakeHeader(false) },
    ]);
    assert.equal(addSectionPopoutButtons(doc), 0);
    assert.equal(has.kids.length, 1);
  });
  it('the page adds them before it wires the buttons, so the added ones are wired too', () => {
    const add = layout.indexOf('addSectionPopoutButtons(document)');
    const wire = layout.indexOf("$$('[data-popout-section]')");
    assert.ok(add > 0 && wire > add);
  });
});

describe('a list in its own window', () => {
  it('has the window\'s height and shows its rows whole', () => {
    assert.match(css, /#generic-fs-body > \.accordion-section > \.accordion-content \{ max-height: none; \}/);
    assert.match(css, /#generic-fs-body > \.accordion-section \.list-item \{[^}]*white-space: normal/);
  });
  it('does not show the pop-out button again', () => {
    assert.match(css, /#generic-fs-body \[data-popout-section\] \{ display: none; \}/);
  });
});

describe('the Bill of Materials in its own window', () => {
  const lr = fs.readFileSync(path.join(ROOT, 'public/list-renderers.js'), 'utf8');
  it('a row carries its reason, hidden in the pane and shown in the window', () => {
    assert.match(lr, /className: 'row-detail', text: e\.why/);
    assert.match(css, /^\.row-detail \{ display: none; \}/m);
    assert.match(css, /#generic-fs-body > \.accordion-section \.row-detail \{ display: inline; \}/);
  });
});

describe('Copy and Save of a list', () => {
  const du = fs.readFileSync(path.join(ROOT, 'public/dom-utils.js'), 'utf8');
  it('leave the pop-out button\'s glyph out of a list\'s name, and include a row\'s window-only parts', () => {
    assert.match(du, /replace\(\/\[▸▾⛶\]\/g, ''\)/);
    assert.match(du, /classList\.add\('pane-text-clone'\)/);
    assert.match(css, /\.pane-text-clone \.row-detail \{ display: inline; \}/);
  });
});
