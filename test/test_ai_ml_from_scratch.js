// test_ai_ml_from_scratch.js — AI/ML code that is written by hand, not called from a library, is still seen
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// ai-ml-code-written-from-scratch (2026-12-23). On an index of the Grokking Deep Learning notebooks
// --models listed the classes that extend the notebooks' Layer and not Tensor, SGD, CrossEntropyLoss
// or Layer itself, which extend nothing; --models-used said "none" though the notebooks construct
// their own models at hundreds of sites; --embeddings said "none" beside a hand-written Embedding class.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CodeSearchIndex } from '../src/core/CodeSearchIndex.js';
import { OWN_CODE, modelByBehaviour, constructedModelsLines, ownImplementationNote } from '../src/core/ai-ml-detectors.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CE = path.join(ROOT, 'src', 'index.js');

function build(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-aiml-scratch-'));
  const src = path.join(dir, 'proj');
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(src, rel)), { recursive: true });
    fs.writeFileSync(path.join(src, rel), text);
  }
  const ndx = path.join(dir, '.ndx');
  const r = spawnSync(process.execPath, [CE, '--build-index', src, '--index-path', ndx], { encoding: 'utf8', cwd: dir });
  assert.equal(r.status, 0, r.stderr);
  return { index: new CodeSearchIndex({ indexPath: ndx }), run: (...a) => spawnSync(process.execPath, [CE, '--index-path', ndx, ...a], { encoding: 'utf8', cwd: dir }).stdout };
}

const FRAMEWORK = `import numpy as np

class Tensor(object):
    def __init__(self, data):
        self.data = np.array(data)
        self.grad = None

    def backward(self, grad=None):
        self.grad = grad
        return self.grad

class Layer(object):
    def __init__(self):
        self.parameters = list()

    def get_parameters(self):
        return self.parameters

class Embedding(Layer):
    def __init__(self, vocab_size, dim):
        super().__init__()
        self.weight = Tensor(np.zeros((vocab_size, dim)))

    def forward(self, input):
        return self.weight

class SGD(object):
    def __init__(self, parameters, alpha=0.1):
        self.parameters = parameters
        self.alpha = alpha

    def zero(self):
        for p in self.parameters:
            p.grad = None

    def step(self):
        for p in self.parameters:
            p.data -= p.grad * self.alpha

class CrossEntropyLoss(object):
    def __init__(self):
        self.name = "xent"

    def forward(self, input, target):
        return input

class Helper(object):
    def __init__(self):
        self.count = 0

    def run(self):
        self.count += 1
        return self.count

def main():
    embed = Embedding(vocab_size=10, dim=4)
    optim = SGD(parameters=embed.get_parameters(), alpha=0.05)
    criterion = CrossEntropyLoss()
    helper = Helper()
    return embed, optim, criterion, helper
`;

describe('a model is a row by what its class does', () => {
  it('the rules: tensor, optimizer, loss, layer, autograd function, and the root other models extend; an ordinary class is none', () => {
    const S = (...m) => new Set(m);
    assert.equal(modelByBehaviour('Tensor', S('__init__', 'backward')).kind, 'tensor');
    assert.equal(modelByBehaviour('SGD', S('__init__', 'zero', 'step')).kind, 'optimizer');
    assert.equal(modelByBehaviour('Adam', S('zero_grad', 'step')).kind, 'optimizer');
    assert.equal(modelByBehaviour('CrossEntropyLoss', S('forward')).kind, 'loss');
    assert.equal(modelByBehaviour('Dense', S('forward', 'get_parameters')).kind, 'layer');
    assert.equal(modelByBehaviour('STE', S('forward', 'backward')).kind, 'autograd function');
    assert.equal(modelByBehaviour('Layer', S('get_parameters'), { isRootOfOwnModels: true }).kind, 'base class');
    for (const [n, m] of [['Helper', S('__init__', 'run')], ['Stepper', S('step')], ['Parser', S('forward')], ['ProfitAndLoss', S('report')], ['Layer', S('get_parameters')]]) {
      assert.equal(modelByBehaviour(n, m), null, n);
    }
  });

  it('--models lists Tensor, SGD, CrossEntropyLoss and Layer beside the class that extends Layer, marked heuristic; Helper is not a model', () => {
    const { index, run } = build({ 'fw.py': FRAMEWORK });
    const rows = Object.fromEntries(index.listModels().map((m) => [m.name, m]));
    assert.deepEqual(Object.keys(rows).sort(), ['CrossEntropyLoss', 'Embedding', 'Layer', 'SGD', 'Tensor']);
    assert.equal(rows.Embedding.heuristic, undefined, 'by inheritance, as before');
    for (const [n, kind] of [['Tensor', 'tensor'], ['SGD', 'optimizer'], ['CrossEntropyLoss', 'loss'], ['Layer', 'base class']]) {
      assert.equal(rows[n].kind, kind, n);
      assert.equal(rows[n].heuristic, true, n);
      assert.equal(rows[n].framework, OWN_CODE, n);
      assert.ok(rows[n].line > 0, n + ' carries its line');
    }
    const out = run('--models');
    assert.match(out, /^~own code\s+\d+\s+Tensor\s+\(tensor\)/m);
    assert.match(out, /~ = a model by what the class does/);
    assert.doesNotMatch(out, /Helper/);
  });

  it('a class with forward and backward that extends Function is the framework\'s autograd function', () => {
    const { index } = build({ 'q.py': 'import torch\nfrom torch.autograd import Function\n\nclass RoundSTE(Function):\n    def forward(ctx, x):\n        return x\n\n    def backward(ctx, g):\n        return g\n' });
    const r = index.listModels().find((m) => m.name === 'RoundSTE');
    assert.equal(r.framework, 'PyTorch');
    assert.equal(r.kind, 'autograd function');
    assert.equal(r.own, undefined);
  });
});

describe('where the code constructs its own models', () => {
  it('--models-used, with no model id to list, says which defined model classes are constructed and how often', () => {
    const { index, run } = build({ 'fw.py': FRAMEWORK });
    const c = Object.fromEntries(index.listModelConstructions().map((r) => [r.name, r.count]));
    assert.equal(c.Embedding, 1);
    assert.equal(c.SGD, 1);
    assert.equal(c.CrossEntropyLoss, 1);
    assert.equal(c.Tensor, 1, 'the one construction inside Embedding; the class line itself is not a site');
    assert.equal(c.Helper, undefined, 'not a model');
    const lines = constructedModelsLines(index);
    assert.match(lines[0], /Model classes this code defines and constructs itself: 4 classes at 4 sites/);
    const out = run('--models-used');
    assert.match(out, /No model ids found/);
    assert.match(out, /defines and constructs itself: 4 classes at 4 sites/);
  });

  it('a method call of the same name on another object is not a construction, and an index with no models says nothing', () => {
    const { index } = build({ 'a.py': 'import torch.nn as nn\n\nclass Linear(nn.Module):\n    def forward(self, x):\n        return x\n\ndef make():\n    a = nn.Linear(3, 4)\n    b = Linear()\n    return a, b\n' });
    assert.deepEqual(index.listModelConstructions().map((r) => [r.name, r.count]), [['Linear', 1]]);
    const plain = build({ 'u.py': 'def add(a, b):\n    total = a + b\n    return total\n' });
    assert.deepEqual(constructedModelsLines(plain.index), []);
    assert.equal(ownImplementationNote(plain.index), '');
  });
});

describe('an empty library listing says the code may implement the thing itself', () => {
  it('--embeddings names the Embedding class the index defines; an index with no models of its own adds nothing', () => {
    const { index, run } = build({ 'fw.py': FRAMEWORK });
    const out = run('--embeddings');
    assert.match(out, /No embeddings\/vector search found/);
    assert.match(out, /this index defines Embedding itself/);
    assert.match(out, /do not read "none" as absent/);
    assert.match(ownImplementationNote(index), /defines 5 model classes of its own/);
    assert.match(run('--artifacts'), /it may implement this itself/);
    const plain = build({ 'u.py': 'def add(a, b):\n    total = a + b\n    return total\n' });
    assert.doesNotMatch(plain.run('--embeddings'), /implement this itself/);
  });
});
