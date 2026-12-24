// test_ai_ml_corrections.js — an AI/ML row names a framework only on evidence, and prose in data files is not code
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
//
// ai-ml-corrections-labels-prose-datasets-renames (2026-12-23). On an index of the Grokking Deep
// Learning notebooks (deep learning written on NumPy, no framework) --models said "Keras" for every
// class that extends the notebooks' own Layer, --training said "PyTorch" for the notebooks' own
// backward(), --multimodal listed 41 lines of a movie-review data file and one of a LICENSE, and --datasets missed
// `from keras.datasets import mnist`.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CodeSearchIndex } from '../src/core/CodeSearchIndex.js';
import { OWN_CODE, PROSE_OR_DATA_FILE, linesImport } from '../src/core/ai-ml-detectors.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CE = path.join(ROOT, 'src', 'index.js');

/** Build an index of `files` ({relative path: text}) and return it loaded. */
function build(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-aiml-corr-'));
  const src = path.join(dir, 'proj');
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(src, rel)), { recursive: true });
    fs.writeFileSync(path.join(src, rel), text);
  }
  const ndx = path.join(dir, '.ndx');
  const r = spawnSync(process.execPath, [CE, '--build-index', src, '--index-path', ndx], { encoding: 'utf8', cwd: dir });
  assert.equal(r.status, 0, r.stderr);
  return { ndx, dir, index: new CodeSearchIndex({ indexPath: ndx }), run: (...a) => spawnSync(process.execPath, [CE, '--index-path', ndx, ...a], { encoding: 'utf8', cwd: dir }).stdout };
}

// A framework written by hand, as in the book: its own Layer, its own Tensor.backward, its own SGD.step.
const FROM_SCRATCH = `import numpy as np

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

class Linear(Layer):
    def __init__(self, n_inputs, n_outputs):
        super().__init__()
        self.weight = Tensor(np.zeros((n_inputs, n_outputs)))

    def forward(self, input):
        return input

class SGD(object):
    def __init__(self, parameters, alpha=0.1):
        self.parameters = parameters
        self.alpha = alpha

    def step(self):
        for p in self.parameters:
            p.data -= p.grad * self.alpha

def train(model, optimizer, loss):
    loss.backward()
    optimizer.step()
    return model
`;

describe('a framework is named only on evidence', () => {
  it('a class extending a Layer the index defines reads "own code", and so does a call of its own backward()', () => {
    const { index, run } = build({ 'scratch.py': FROM_SCRATCH });
    const models = index.listModels();
    const linear = models.find((m) => m.name === 'Linear');
    assert.ok(linear, 'Linear is still a model: it is one, whoever wrote Layer');
    assert.equal(linear.framework, OWN_CODE);
    assert.equal(linear.own, true);
    assert.equal(linear.ambiguous, false);
    assert.equal(models.some((m) => m.framework === 'Keras'), false, 'no row says Keras');
    const loops = index.listTraining().filter((t) => t.kind === 'training-loop');
    assert.ok(loops.length >= 2);
    assert.deepEqual([...new Set(loops.map((t) => t.family))], [OWN_CODE]);
    assert.match(run('--models'), /model classes? \(own code \d+\)/);
    assert.match(run('--training'), /\(own code \d+;/);
    assert.doesNotMatch(run('--training'), /^PyTorch/m, 'no row carries the PyTorch family (the legend line names it, to say it is absent)');
    assert.match(run('--training'), /own code = the index defines the method called/);
  });

  it('with the framework imported the label is the framework, as before', () => {
    const { index } = build({
      'net.py': 'import torch\nfrom keras.layers import Layer\n\nclass Dense(Layer):\n    def call(self, x):\n        return x\n\ndef train(loss, optimizer):\n    loss.backward()\n    optimizer.step()\n    return loss\n',
    });
    const dense = index.listModels().find((m) => m.name === 'Dense');
    assert.equal(dense.framework, 'Keras');
    assert.equal(dense.ambiguous, false);
    assert.equal(dense.own, undefined);
    assert.deepEqual([...new Set(index.listTraining().filter((t) => t.kind === 'training-loop').map((t) => t.family))], ['PyTorch']);
  });

  it('with neither a definition nor an import the label is the name alone, marked uncertain', () => {
    const { index, run } = build({
      'net.py': 'from mylib import Layer\n\nclass Dense(Layer):\n    def call(self, x):\n        return x\n\ndef train(loss, optimizer):\n    loss.backward()\n    return loss\n',
    });
    const dense = index.listModels().find((m) => m.name === 'Dense');
    assert.equal(dense.framework, 'Keras');
    assert.equal(dense.ambiguous, true, 'shown as Keras?');
    assert.equal(dense.unimported, true);
    assert.deepEqual(index.listTraining().filter((t) => t.kind === 'training-loop').map((t) => t.family), ['PyTorch?']);
    assert.match(run('--models'), /Keras\?/);
  });

  it('a class that extends an own class that extends a framework class is still the framework\'s', () => {
    const { index } = build({
      'net.py': 'import torch.nn as nn\n\nclass Base(nn.Module):\n    def forward(self, x):\n        return x\n\nclass Head(Base):\n    def forward(self, x):\n        return x\n',
    });
    const head = index.listModels().find((m) => m.name === 'Head');
    assert.equal(head.framework, 'PyTorch');
    assert.equal(head.base, 'nn.Module');
  });

  it('an import must start its line: "we purchased the gas from torch" in a data file is not one', () => {
    assert.equal(linesImport(['we purchased the gas from torch - rally partnership in sept .'], 'PyTorch'), false);
    assert.equal(linesImport(['    import torch'], 'PyTorch'), true);
    assert.equal(linesImport(['from torch import nn'], 'PyTorch'), true);
    assert.equal(linesImport(['from tensorflow.keras import layers'], 'Keras'), true);
    assert.equal(linesImport(['from sklearn.base import BaseEstimator'], 'scikit-learn'), true);
    assert.equal(linesImport(['x = 1'], 'a framework this table does not know'), true, 'unknown: nothing is downgraded');
  });
});

describe('prose and data files are not read for concept words', () => {
  it('the rule names plain text, logs and the prose files with no extension, and no source file', () => {
    for (const p of ['reviews.txt', 'a/b/ham.txt', 'run.log', 'LICENSE', 'tasksv11/LICENSE', 'x.zip!pkg/LICENSE', 'README', 'README.rst', 'LICENSE-MIT', 'COPYING', 'data.tsv', 'notes.md', 'conf.yaml']) {
      assert.equal(PROSE_OR_DATA_FILE.test(p), true, p);
    }
    for (const p of ['model.py', 'license.py', 'src/readme_gen.js', 'LICENSEE.java', 'a/notice_board.ts', 'x.ipynb']) {
      assert.equal(PROSE_OR_DATA_FILE.test(p), false, p);
    }
  });

  it('--multimodal lists the diffusion call in code and not the words in reviews.txt or LICENSE', () => {
    const { index } = build({
      'gen.py': 'from diffusers import StableDiffusionPipeline\n\ndef make():\n    pipe = StableDiffusionPipeline.from_pretrained("x")\n    return pipe\n',
      'reviews.txt': 'the latent menace of this film is a slow diffusion of dread . dall-e could have drawn it .\n'.repeat(5),
      'LICENSE': 'THE WORK IS PROVIDED WITHOUT WARRANTY OF ABSENCE OF LATENT OR OTHER DEFECTS.\n',
    });
    const files = [...new Set(index.listMultimodal().map((r) => path.basename(r.filepath)))];
    assert.deepEqual(files, ['gen.py']);
  });
});

describe('--datasets reads the import form of a loader', () => {
  it('from keras.datasets import mnist, and the same form for scikit-learn and torchvision', () => {
    const { index } = build({
      'a.py': 'from keras.datasets import mnist\n\ndef load():\n    (x, y), (xt, yt) = mnist.load_data()\n    return x\n',
      'b.py': 'from sklearn.datasets import load_iris\n\ndef load():\n    data = load_iris()\n    return data\n',
      'c.py': 'from torchvision.datasets import CIFAR10\n\ndef load():\n    data = CIFAR10("d")\n    return data\n',
      'd.py': 'from mylib.datasets import thing\n\ndef load():\n    return thing\n',
    });
    const rows = index.listDatasets();
    const got = Object.fromEntries(rows.map((r) => [path.basename(r.filepath), `${r.marker}:${r.name}`]));
    assert.equal(got['a.py'], 'keras.datasets:mnist');
    assert.equal(got['b.py'], 'sklearn.datasets:load_iris');
    assert.equal(got['c.py'], 'torchvision.datasets:CIFAR10');
    assert.equal(got['d.py'], undefined, 'a datasets module of some other package is not a known loader');
  });
});

describe('a readable name is not renamed', () => {
  it('a capitalised word of four letters anywhere makes a name readable; an all-capitals acronym is a name outside JavaScript', async () => {
    const { isOpaqueName } = await import('../src/core/CSI-helpers.js');
    for (const n of ['MSELoss', 'LSTMCell', 'RNNCell', 'GELUTanh', 'isChild', 'onCreate', 'rmSync', 'Tensor::toJson', 'LSTMCell@40']) {
      assert.equal(isOpaqueName(n, 'a.py'), false, n);
      assert.equal(isOpaqueName(n, 'bundle.js'), false, n + ' in JavaScript too');
      assert.equal(isOpaqueName(n), false, n + ' with no path');
    }
    for (const n of ['SGD', 'RNN', 'MLP', 'AES', 'UTC', 'CIFAR', 'SHA256']) {
      assert.equal(isOpaqueName(n, 'pkg/optim.py'), false, n);
      assert.equal(isOpaqueName(n, 'Crypto.java'), false, n);
    }
    // a minifier writes names of the acronym shape, so in JavaScript and TypeScript they stay candidates
    for (const n of ['DCH', 'UKH', 'WR6']) for (const f of ['cli.js', 'a.mjs', 'b.tsx', 'c.ts']) assert.equal(isOpaqueName(n, f), true, `${n} in ${f}`);
    assert.equal(isOpaqueName('SGD'), true, 'with no path the acronym rule cannot apply: as before');
    // minified names are still candidates everywhere
    for (const n of ['VCz', 'jy8', 'BfK', 'Eq8', 'xT_']) assert.equal(isOpaqueName(n, 'a.py'), true, n);
  });

  it('--build-index on from-scratch Python renames no class: SGD and LSTMCell keep their names in the source view', () => {
    const cell = 'class LSTMCell(Layer):\n    def __init__(self, n_inputs, n_hidden, n_output):\n        super().__init__()\n        self.n_inputs = n_inputs\n        self.n_hidden = n_hidden\n        self.n_output = n_output\n\n    def forward(self, input, hidden):\n        prev_hidden = hidden[0]\n        return prev_hidden\n';
    const { index, ndx } = build({ 'scratch.py': FROM_SCRATCH + '\n' + cell });
    const mapFile = path.join(ndx, 'rename_map.json');
    const map = fs.existsSync(mapFile) ? JSON.parse(fs.readFileSync(mapFile, 'utf8')) : {};
    const renamedClasses = Object.entries(map.renames || map).filter(([k, v]) => typeof v === 'string' && !k.includes('::') && /^(SGD|LSTMCell|Linear|Tensor|Layer)\b/.test(k));
    assert.deepEqual(renamedClasses, []);
    assert.ok(index.listModels().some((m) => m.name === 'LSTMCell'));
  });
});

describe('a Models row leads to the class, and bulk data files are not read', () => {
  it('each --models row carries the line its class starts on', () => {
    const { index } = build({ 'scratch.py': FROM_SCRATCH });
    const linear = index.listModels().find((m) => m.name === 'Linear');
    assert.equal(linear.line, FROM_SCRATCH.split('\n').findIndex((l) => l.startsWith('class Linear')) + 1);
  });

  it('a plain-text file of over a million characters is given to the listings with no lines; a small one and a source file are read', async () => {
    const { isBulkTextData } = await import('../src/core/ai-ml-detectors.js');
    const big = Array.from({ length: 2000 }, () => 'x'.repeat(600));
    assert.equal(isBulkTextData('data/reviews.txt', big), true);
    assert.equal(isBulkTextData('data/rows.csv', big), true);
    assert.equal(isBulkTextData('src/big_generated.py', big), false, 'a source file is read whatever its size');
    assert.equal(isBulkTextData('requirements.txt', ['torch==2.1', 'transformers']), false);
    const { index } = build({
      'app.py': 'from transformers import AutoModel\n\ndef load():\n    return AutoModel.from_pretrained("bert-base-uncased")\n',
      'corpus.txt': ('AutoModel.from_pretrained("gpt2-in-a-data-file") ' + 'filler words '.repeat(60) + '\n').repeat(1500),
    });
    const rows = JSON.stringify(index.listModelsUsed());
    assert.match(rows, /bert-base-uncased/);
    assert.doesNotMatch(rows, /gpt2-in-a-data-file/);
  });
});
