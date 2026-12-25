// test_gui_csp.js — the GUI page is served with a Content-Security-Policy that keeps the browser on this server, a remote image in rendered Markdown is a link and never an <img>, and --air_gapped on a direct server launch is obeyed
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// #357: Chat renders the model's Markdown, and `![x](https://host/p.png)` became
// an <img> the browser fetched, with no policy on the page to refuse it. Under
// --air-gapped that is a request leaving the machine outside every guard. Two
// layers, tested apart: the renderer (a pure function, imported) and the header
// (the real server on a free loopback port). The server is started with
// `--air_gapped --allow_connected`, the underscore spelling that used to be
// dropped, so its startup line is the end-to-end check of that fix too.
//
// NOT tested here: that a browser enforces the policy, or that the GUI's own
// views run under it without a violation. That is a look in a browser's console.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CodeSearchIndex } from '../src/core/CodeSearchIndex.js';
import { renderMarkdown } from '../public/menu-bar.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('a remote image in rendered Markdown is a link, not a load', () => {
  it('an https image becomes a link carrying its alt text', () => {
    const html = renderMarkdown('See ![the chart](https://example.com/c.png?q=secret) here.');
    assert.ok(!/<img/i.test(html), html);
    assert.match(html, /<a href="https:\/\/example\.com\/c\.png\?q=secret" target="_blank" rel="noopener">the chart<\/a> \(remote image, not loaded\)/);
  });
  it('an http image, and one with no alt text, likewise', () => {
    const html = renderMarkdown('![](http://example.com/p.gif)');
    assert.ok(!/<img/i.test(html), html);
    assert.match(html, /<a href="http:\/\/example\.com\/p\.gif"[^>]*>image<\/a>/);
  });
  it('no Markdown image of any kind yields an <img> or a src attribute', () => {
    const md = [
      '![a](https://h.example/x.png)', '![b](//h.example/x.png)', '![c](img/local.png)',
      '![d](data:image/png;base64,AAAA)', '![e](javascript:alert(1))', '![f](HTTPS://h.example/x.png)',
      '<img src="https://h.example/raw.png">', '| ![g](https://h.example/t.png) | cell |\n|---|---|\n| ![h](https://h.example/u.png) | x |',
      '- ![i](https://h.example/li.png)', '> ![j](https://h.example/q.png)', '# ![k](https://h.example/h.png)',
    ].join('\n\n');
    const html = renderMarkdown(md);
    assert.ok(!/<img/i.test(html), html);
    // A raw <img> typed into the text is escaped (&lt;img src=…), so it is text, not a tag:
    // what must not exist is a real tag with a src.
    assert.ok(!/<[a-z][^<>]*\ssrc=/i.test(html), html);
    assert.match(html, /&lt;img src="https:\/\/h\.example\/raw\.png"&gt;/);
  });
  it('an ordinary link is unchanged', () => {
    assert.match(renderMarkdown('[docs](https://example.com/d)'), /<a href="https:\/\/example\.com\/d" target="_blank" rel="noopener">docs<\/a>/);
  });
});

describe('the GUI server: policy header, and the air-gap on a direct launch', () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-gui-csp-'));
  const indexPath = path.join(work, '.csp_ndx');
  let server = null, port = 0, log = '';
  const freePort = () => new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
    s.on('error', reject);
  });

  before(async () => {
    const src = path.join(work, 'src');
    fs.mkdirSync(src, { recursive: true });
    fs.writeFileSync(path.join(src, 'a.js'), 'export function one() { return 1; }\n');
    const idx = new CodeSearchIndex({ indexPath });
    await idx.buildIndex(src, { showProgress: false });
    port = await freePort();
    server = spawn(process.execPath, ['src/server.js', '--port', String(port), '--index_path', indexPath, '--air_gapped', '--allow_connected'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    server.stdout.on('data', (d) => { log += d; });
    server.stderr.on('data', (d) => { log += d; });
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      try { const r = await fetch(`http://127.0.0.1:${port}/api/indexes`); if (r.ok) return; } catch { /* not up yet */ }
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(`server did not answer on ${port}:\n${log.slice(0, 2000)}`);
  });
  after(() => { if (server) server.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* best effort */ } });

  it('--air_gapped and --allow_connected, spelt with underscores, are obeyed', () => {
    assert.match(log, /\[air-gapped\] --allow-connected accepted/, log.slice(0, 1500));
  });

  it('the page carries a Content-Security-Policy that names no other host', async () => {
    for (const p of ['/', '/index.html']) {
      const r = await fetch(`http://127.0.0.1:${port}${p}`);
      assert.strictEqual(r.status, 200);
      const csp = r.headers.get('content-security-policy');
      assert.ok(csp, `${p} has no Content-Security-Policy`);
      const d = Object.fromEntries(csp.split(';').map((s) => s.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
      assert.deepStrictEqual(d['default-src'], ["'self'"]);
      assert.deepStrictEqual(d['img-src'], ["'self'", 'data:', 'blob:']);
      assert.deepStrictEqual(d['connect-src'], ["'self'"]);
      assert.deepStrictEqual(d['object-src'], ["'none'"]);
      assert.deepStrictEqual(d['frame-ancestors'], ["'none'"]);
      assert.ok(!/https?:|\*/.test(csp), `the policy admits another host: ${csp}`);
    }
  });

  it('the page asks for nothing the policy would refuse: every script and stylesheet is this server\'s', async () => {
    const html = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    const urls = [...html.matchAll(/<(?:script|link|img|iframe)\b[^>]*?\b(?:src|href)="([^"]+)"/gi)].map((m) => m[1]);
    assert.ok(urls.length >= 3, urls.join(' '));
    for (const u of urls) assert.ok(u.startsWith('/') && !u.startsWith('//'), `${u} is not served from here`);
  });
});
