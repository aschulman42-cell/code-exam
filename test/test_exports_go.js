// Copyright (c) 2026 Andrew Schulman. All rights reserved.
// test_exports_go.js — Go exports: modules from go.mod, packages by directory, capitalised names, and the import join by selected name
//
// exports-catalog-go-rust-csharp (2026-12-27). Go says what is exported: a
// top-level name with a capital letter, in a package that is not under an
// internal/ directory. A library is a module (go.mod); a package is a
// directory of it. An import names a package, so the names joined are the
// ones the importing file selects from it (`pkg.Name`).
// With no go.mod in the index, a library is a package directory and the
// result says so.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractGoExports, goDeclarations, goLocalNames, goImportRows, linkGo, resolveGoImport } from '../src/core/exports-go.js';
import { extractGoImports } from '../src/core/imports.js';

function fakeIndex(files, indexPath = '.fake') {
  const fileLines = new Map();
  for (const [fp, text] of Object.entries(files)) fileLines.set(fp, text.split('\n'));
  return { fileLines, indexPath, files: fileLines, functionIndex: {} };
}

/** A module with a subpackage, an internal package, tests, and a second module beside it that uses the first. */
function sdk() {
  return {
    'sdk/go.mod': 'module example.com/acme/sdk\n\ngo 1.22\n',
    'sdk/client.go': [
      '// Package sdk is the client.',
      'package sdk',
      '',
      'import "fmt"',
      '',
      'type Client struct {',
      '\tKey string',
      '\tsecret string',
      '}',
      '',
      'func NewClient(key string) *Client {',
      '\tvar Local = 1',
      '\treturn &Client{Key: key}',
      '}',
      '',
      'func (c *Client) Do() error { return nil }',
      '',
      'func helper() {}',
      '',
      'func Map[T any](xs []T) []T { return xs }',
      '',
      'var DefaultTimeout, DefaultRetries = 30, 3',
      '',
      'const (',
      '\tKindA Kind = iota',
      '\tKindB',
      '\t// KindHidden is a comment, not a name',
      '\tkindPrivate',
      ')',
      '',
      'type (',
      '\tOption func(*Client)',
      '\thidden  int',
      '\tConfig  struct {',
      '\t\tNested string',
      '\t}',
      ')',
      '',
      '/*',
      'func InBlockComment() {}',
      '*/',
    ].join('\n'),
    'sdk/client_test.go': 'package sdk\n\nfunc TestClient(t *testing.T) {}\nfunc ExportedOnlyInTest() {}\n',
    'sdk/option/option.go': 'package option\n\nfunc WithKey(k string) int { return 0 }\n',
    'sdk/internal/enc/enc.go': 'package enc\n\nfunc Encode() {}\n',
    // The directory is go-util; the package says "util".
    'sdk/go-util/u.go': 'package util\n\nfunc Helper() {}\n',
    // A second module, inside the first one\'s tree.
    'sdk/examples/go.mod': 'module example.com/acme/sdk/examples\n',
    'sdk/examples/chat/main.go': [
      'package main',
      '',
      'import (',
      '\t"fmt"',
      '\t"example.com/acme/sdk"',
      '\topt "example.com/acme/sdk/option"',
      '\t"example.com/acme/sdk/internal/enc"',
      '\t"example.com/acme/sdk/go-util"',
      '\t_ "example.com/acme/sdk/option"',
      '\t"example.com/acme/sdk/missing"',
      '\t"github.com/else/where"',
      ')',
      '',
      'func main() {',
      '\tc := sdk.NewClient("k")',
      '\t_ = sdk.NewClient("again")',
      '\t_ = sdk.NoSuchName',
      '\topt.WithKey("k")',
      '\tenc.Encode()',
      '\tutil.Helper()',
      '\tfmt.Println("sdk.InAString is text, not a use") // sdk.InAComment',
      '\tmissing.Thing()',
      '\twhere.Go()',
      '\t_ = c.Key',
      '}',
    ].join('\n'),
  };
}

describe('Go: what a file declares', () => {
  const d = goDeclarations(sdk()['sdk/client.go'].split('\n'));
  const exported = d.names.filter((n) => n.exported).map((n) => n.name).sort();

  it('reads the package clause', () => assert.equal(d.pkg, 'sdk'));

  it('lists top-level functions, types, variables and constants, with grouped and multiple declarations', () => {
    assert.deepEqual(exported, ['Client', 'Config', 'DefaultRetries', 'DefaultTimeout', 'KindA', 'KindB', 'Map', 'NewClient', 'Option']);
  });

  it('leaves out methods, struct fields, locals, comments and names in a block comment', () => {
    for (const n of ['Do', 'Key', 'Nested', 'Local', 'KindHidden', 'InBlockComment']) assert.ok(!d.names.some((x) => x.name === n), n);
    assert.equal(d.methods, 1);
  });

  it('keeps unexported names apart', () => {
    assert.deepEqual(d.names.filter((n) => !n.exported).map((n) => n.name).sort(), ['helper', 'hidden', 'kindPrivate']);
  });
});

describe('Go: libraries', () => {
  const x = extractGoExports(fakeIndex(sdk()));

  it('a library is a module, named by its go.mod; a nested module owns its own files', () => {
    assert.deepEqual([...x.libraries.keys()].sort(), ['example.com/acme/sdk', 'example.com/acme/sdk/examples']);
    assert.equal(x.manifests, 2);
    assert.equal(x.fallback, 0);
    assert.equal(x.fileLibrary.get('sdk/examples/chat/main.go'), 'example.com/acme/sdk/examples');
    assert.equal(x.fileLibrary.get('sdk/client.go'), 'example.com/acme/sdk');
  });

  it('a package is a directory, labelled by its import path', () => {
    const L = x.libraries.get('example.com/acme/sdk');
    assert.deepEqual([...L.units.keys()].sort(), [
      'example.com/acme/sdk', 'example.com/acme/sdk/go-util', 'example.com/acme/sdk/internal/enc', 'example.com/acme/sdk/option']);
    assert.equal(L.units.get('example.com/acme/sdk/go-util').alias, 'util');
  });

  it('a package under internal/ is marked; a main package is marked', () => {
    const L = x.libraries.get('example.com/acme/sdk');
    assert.equal(L.units.get('example.com/acme/sdk/internal/enc').restricted, 'internal/ directory');
    assert.equal(L.units.get('example.com/acme/sdk/option').restricted, null);
    assert.equal(x.libraries.get('example.com/acme/sdk/examples').units.get('example.com/acme/sdk/examples/chat').main, true);
  });

  it('a _test.go file exports nothing', () => {
    const U = x.libraries.get('example.com/acme/sdk').units.get('example.com/acme/sdk');
    assert.ok(!U.names.has('ExportedOnlyInTest'));
    assert.ok(!U.names.has('TestClient'));
    assert.deepEqual(U.names.get('NewClient'), { kind: 'func', file: 'sdk/client.go', line: 11 });
  });
});

describe('Go: the names a file takes from an import', () => {
  it('guesses the local name of a package from its import path', () => {
    assert.deepEqual(goLocalNames('example.com/acme/sdk'), ['sdk']);
    assert.equal(goLocalNames('github.com/openai/openai-go/v3')[0], 'openai-go'.replace(/-/g, '_'));
    assert.ok(goLocalNames('github.com/openai/openai-go/v3').includes('openai'));
    assert.deepEqual(goLocalNames('gopkg.in/yaml.v3'), ['yaml']);
    assert.ok(goLocalNames('github.com/x/go-util').includes('util'));
  });

  const index = fakeIndex(sdk());
  const x = extractGoExports(index);
  const ctx = linkGo(x.libraries);
  const rows = goImportRows(index, extractGoImports).filter((r) => r.file === 'sdk/examples/chat/main.go');
  const verdicts = (mod, pick = () => true) => rows.filter((r) => r.module === mod && pick(r)).flatMap((r) => resolveGoImport(ctx, r));

  it('a name selected from the package is resolved to its declaration, with how often it is used', () => {
    const v = verdicts('example.com/acme/sdk');
    const nc = v.find((y) => y.name === 'NewClient');
    assert.equal(nc.verdict, 'resolved');
    assert.equal(nc.def, 'sdk/client.go:11');
    assert.equal(nc.sites, 2);
    assert.equal(nc.library, 'example.com/acme/sdk');
  });

  it('a name the package does not export is not found; text in a string or a comment is not a use', () => {
    const v = verdicts('example.com/acme/sdk');
    assert.equal(v.find((y) => y.name === 'NoSuchName').verdict, 'notfound');
    assert.deepEqual(v.map((y) => y.name).sort(), ['NewClient', 'NoSuchName']);
  });

  it('an alias is the local name', () => {
    const v = verdicts('example.com/acme/sdk/option', (r) => r.alias === 'opt');
    assert.deepEqual(v.map((y) => [y.name, y.verdict]), [['WithKey', 'resolved']]);
  });

  it('the package\'s declared name is the local name when it differs from the directory', () => {
    const v = verdicts('example.com/acme/sdk/go-util');
    assert.deepEqual(v.map((y) => [y.name, y.verdict]), [['Helper', 'resolved']]);
  });

  it('a package under internal/ is restricted, with the reason', () => {
    const v = verdicts('example.com/acme/sdk/internal/enc');
    assert.deepEqual(v.map((y) => [y.name, y.verdict, y.marker]), [['Encode', 'restricted', 'internal/ directory']]);
  });

  it('a blank import is package level', () => {
    const v = verdicts('example.com/acme/sdk/option', (r) => r.blank);
    assert.equal(v.length, 1);
    assert.equal(v[0].verdict, 'bound');
    assert.equal(v[0].name, null);
    assert.match(v[0].why, /side effects/);
  });

  it('a path inside the module with no package there is not found; a path outside every library is nobody\'s', () => {
    const v = verdicts('example.com/acme/sdk/missing');
    assert.equal(v[0].verdict, 'notfound');
    assert.match(v[0].why, /no package at that path/);
    assert.deepEqual(verdicts('github.com/else/where'), []);
    assert.deepEqual(verdicts('fmt'), []);
  });

  it('every row carries the importing file\'s own library', () => {
    assert.ok(rows.every((r) => r.from === 'example.com/acme/sdk/examples'));
  });
});

describe('Go: a local value with the package\'s name is not the package', () => {
  // Seen in anthropic-cli: `func prepare(cmd *cli.Command) { cmd.Commands ... }` in a file that imports a package cmd.
  const index = fakeIndex({
    'm/go.mod': 'module example.com/m\n',
    'm/cmd/cmd.go': 'package cmd\n\nvar Root = 1\nfunc Execute() {}\n',
    'm/app/go.mod': 'module example.com/m/app\n',
    'm/app/main.go': [
      'package main',
      '',
      'import "example.com/m/cmd"',
      '',
      'func main() { cmd.Execute() }',
      '',
      'func asParameter(ctx Context, cmd *Command) {',
      '\tcmd.SkipFlagParsing = true',
      '}',
      '',
      'func asGroupedParameter(a, cmd *Command) { cmd.Commands = nil }',
      '',
      'func asLocal() {',
      '\tcmd := build()',
      '\tcmd.Run()',
      '}',
      '',
      'func asRangeVariable(all []Command) {',
      '\tfor _, cmd := range all {',
      '\t\tcmd.Name()',
      '\t}',
      '}',
      '',
      'func asVar() {',
      '\tvar cmd Command',
      '\tcmd.Help()',
      '}',
      '',
      'func stillThePackage() int { return cmd.Root }',
    ].join('\n'),
  });
  it('a selector on a parameter, a := local, a range variable or a var of that name is left out; other functions still count', () => {
    const x = extractGoExports(index);
    const row = goImportRows(index, extractGoImports).find((r) => r.module === 'example.com/m/cmd');
    const v = resolveGoImport(linkGo(x.libraries), row);
    assert.deepEqual(v.map((y) => [y.name, y.verdict]).sort(), [['Execute', 'resolved'], ['Root', 'resolved']]);
  });
});

describe('Go: no go.mod in the index', () => {
  const index = fakeIndex({
    'proj-main.zip!proj-main/pkg/store/store.go': 'package store\n\nfunc Open() {}\n',
    'proj-main.zip!proj-main/pkg/queue/queue.go': 'package queue\n\nfunc Push() {}\n',
    'proj-main.zip!proj-main/cmd/tool/main.go': 'package main\n\nimport (\n\t"github.com/who/proj/pkg/store"\n\t"github.com/other/thing/queue"\n)\n\nfunc main() { store.Open(); queue.Push() }\n',
  });
  const x = extractGoExports(index);

  it('a library is a package directory, named without the path all of them share', () => {
    assert.deepEqual([...x.libraries.keys()].sort(), ['cmd/tool', 'pkg/queue', 'pkg/store']);
    assert.equal(x.fallback, 3);
    assert.equal(x.manifests, 0);
    assert.equal(x.libraries.get('pkg/store').manifest, false);
  });

  it('an import is matched by the last two segments of its path, and says it was', () => {
    const ctx = linkGo(x.libraries);
    const rows = goImportRows(index, extractGoImports);
    const v = resolveGoImport(ctx, rows.find((r) => r.module.endsWith('pkg/store')));
    assert.deepEqual(v.map((y) => [y.library, y.name, y.verdict, y.guessed]), [['pkg/store', 'Open', 'resolved', true]]);
    // One matching segment is not enough: "thing/queue" is not "pkg/queue".
    assert.deepEqual(resolveGoImport(ctx, rows.find((r) => r.module.endsWith('thing/queue'))), []);
  });
});
