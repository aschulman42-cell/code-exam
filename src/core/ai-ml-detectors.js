// ai-ml-detectors.js — 17 AI/ML detector methods (models, kernels, training, LLM calls, chains…) mixed onto the index prototype
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * ai-ml-detectors.js - AI/ML detection extracted from CodeSearchIndex.js (#133).
 *
 * The AI/ML "list" detectors (17 methods over 18 cells) plus their shared helpers, moved verbatim
 * out of the ~7k-line CodeSearchIndex ("CSI") class. They are mixed onto
 * CodeSearchIndex.prototype via Object.assign(prototype, aimlMethods) in
 * CodeSearchIndex.js, so inside each method `this` resolves to the CSI
 * instance: this.fileLines, this.functionIndex, this._ensureFunctionIndex(),
 * and the cross-cell this.listModels()/... calls in listPipelines all work
 * unchanged. External callers (metrics.js, server.js) still call index.listX().
 *
 * MODEL_BASE_* + classifyModelBase travel here because listModels uses them;
 * classifyModelBase is re-exported because CSI's class digest (its one other
 * caller) still needs it - a one-directional CSI -> this-module import, no cycle.
 *
 * Pure move, no logic change. Worklist item: aiml-detectors-mixin-extract.
 */

import { makeFilterMatcher } from './filter-match.js';
import { isTestPath } from './test-paths.js';
import { isNotebookFile, isConvertedNotebookLines } from './notebook.js';

// ---------------------------------------------------------------------------
// AI/ML model-base classification (#84) — SINGLE source for listModels() and
// the class digest's `Model:` line. Qualified bases are confident; bare
// ambiguous names (Model) are flagged. Bare `Module` is intentionally absent
// (DSPy's dspy.Module etc. are not PyTorch — real PyTorch uses nn.Module).
// ---------------------------------------------------------------------------
const MODEL_BASE_CONFIDENT = {
  'nn.Module': 'PyTorch', 'torch.nn.Module': 'PyTorch',
  'tf.Module': 'TensorFlow', 'tf.keras.Model': 'TensorFlow',
  'keras.layers.Layer': 'Keras', 'keras.Layer': 'Keras', 'keras.Model': 'Keras',
  'BackendLayer': 'Keras', 'Layer': 'Keras',
  'BaseEstimator': 'scikit-learn', 'ClassifierMixin': 'scikit-learn',
  'RegressorMixin': 'scikit-learn', 'TransformerMixin': 'scikit-learn',
  'ClusterMixin': 'scikit-learn', 'OutlierMixin': 'scikit-learn',
};
const MODEL_BASE_AMBIG = { 'Model': 'Keras' };

// ai-ml-corrections-labels-prose-datasets-renames, part A (2026-12-23). A framework's name on
// a row says the code uses that framework. A bare name proves less: `Layer`, `Model` and
// `BaseEstimator` are names anyone may give a class, and `.backward()` is a method anyone may
// write. On an index of the Grokking Deep Learning notebooks (deep learning written on NumPy,
// no framework) every model class read "Keras" because it extends the notebooks' own `Layer`,
// and every training site read "PyTorch" for the notebooks' own `backward`. The label now
// follows the evidence:
//   - the base class (or the method) is defined in the index itself: OWN_CODE;
//   - else the framework is imported somewhere in the index: the framework, as before;
//   - else the framework with `ambiguous` set (shown `Keras?`, `PyTorch?`): the name alone.
// A qualified base (`nn.Module`, `keras.layers.Layer`) carries its own evidence and is untouched.
export const OWN_CODE = 'own code';
/**
 * Files whose lines are prose or data and never code, which the concept-word listings
 * (listMultimodal, listPostTraining) do not read: documentation and config by extension, plain
 * text and logs (part B: 41 of the 42 multimodal sites on the Grokking notebooks were lines of
 * reviews.txt, movie reviews saying "latent" and "diffusion"), and the prose files with no
 * extension (the other site was "LATENT OR OTHER DEFECTS" in a LICENSE).
 */
export const PROSE_OR_DATA_FILE = /\.(?:md|markdown|mdx|rst|txt|log|ya?ml|json|jsonl|csv|tsv|lock)$|(?:^|[\\/!])(?:LICEN[CS]E|COPYING|NOTICE|README|AUTHORS|CHANGELOG|CONTRIBUTING)(?:-[\w-]+)?$/i;
/**
 * What a class is, by its methods, when it extends no known model base (part A of
 * ai-ml-code-written-from-scratch): { kind, evidence } or null. `methods` is a Set of bare names.
 */
export function modelByBehaviour(name, methods, { isRootOfOwnModels = false } = {}) {
  const has = (m) => methods.has(m);
  if (isRootOfOwnModels) return { kind: 'base class', evidence: 'model classes here extend it' };
  if (has('forward') && has('backward')) return { kind: 'autograd function', evidence: 'forward + backward' };
  if (has('backward')) return { kind: 'tensor', evidence: 'backward' };
  if (has('step') && (has('zero') || has('zero_grad'))) return { kind: 'optimizer', evidence: `step + ${has('zero_grad') ? 'zero_grad' : 'zero'}` };
  if (/Loss$/.test(name) && (has('forward') || has('__call__'))) return { kind: 'loss', evidence: `named *Loss, ${has('forward') ? 'forward' : '__call__'}` };
  if (has('forward') && (has('get_parameters') || has('parameters'))) return { kind: 'layer', evidence: `forward + ${has('get_parameters') ? 'get_parameters' : 'parameters'}` };
  return null;
}

/**
 * The lines that say where the code constructs the model classes it defines, for --models-used,
 * the MCP models_used tool and the GUI's Models Used section; [] when it constructs none.
 */
export function constructedModelsLines(index, { max = 12 } = {}) {
  let rows = [];
  try { rows = index.listModelConstructions(); } catch { return []; }
  if (!rows.length) return [];
  const sites = rows.reduce((a, r) => a + r.count, 0);
  const shown = rows.slice(0, max).map((r) => `${r.name} ×${r.count}`).join(', ');
  return [
    `Model classes this code defines and constructs itself: ${rows.length} class${rows.length === 1 ? '' : 'es'} at ${sites} site${sites === 1 ? '' : 's'} (${shown}${rows.length > max ? `, and ${rows.length - max} more` : ''}).`,
    '  These are not model ids, so --models-used has no row for them. --models lists the classes; a search for the name with an open parenthesis, such as "' + rows[0].name + '(", finds the sites. Counted by bare name.',
  ];
}

/**
 * The line an empty library-keyed listing adds when the index implements models itself (part C):
 * the listing looked for library calls, and this code may not make any. '' when the index
 * defines no model class of its own.
 */
export function ownImplementationNote(index, named = null) {
  let own = 0; let mine = [];
  try {
    const rows = index.listModels().filter((m) => m.own);
    own = rows.length;
    // `named`: a pattern for class names that are this listing's subject (an Embedding class under --embeddings)
    if (named) mine = [...new Set(rows.filter((m) => named.test(m.name)).map((m) => m.name))];
  } catch { return ''; }
  if (!own) return '';
  return (mine.length ? `Not listed here, because it is not a library call: this index defines ${mine.slice(0, 8).join(', ')} itself (--models; --digest <Class> shows it). ` : '') + `This listing finds use of libraries and named APIs. This index defines ${own} model class${own === 1 ? '' : 'es'} of its own with no framework behind ${own === 1 ? 'it' : 'them'} (--models), so it may implement this itself, and that would not show here: do not read "none" as absent. --vocabulary and --toc show what the code itself calls things.`;
}

/** A plain-text data file too large to be code or documentation: .txt, .log, .csv, .tsv, .jsonl or .dat holding over `limit` characters. The AI/ML listings do not read these. */
export function isBulkTextData(filepath, lines, limit = 1e6) {
  if (!/\.(?:txt|log|csv|tsv|jsonl|dat)$/i.test(filepath || '')) return false;
  let chars = 0;
  for (const l of lines || []) { chars += l ? l.length : 0; if (chars > limit) return true; }
  return false;
}

/** Whether a line imports the framework a label names (Python import/from, JS import/require). The Python forms must start the line: "we purchased the gas from torch" in a data file of e-mail text passed for an import (ham.txt in the Grokking zip, 2026-12-23). */
export const FRAMEWORK_IMPORT = {
  Keras: /^\s*(?:import|from)\s+(?:keras|tensorflow|tf_keras|tf)\b|(?:require\(|from\s+)['"](?:@tensorflow\/|tfjs|keras)/,
  'scikit-learn': /^\s*(?:import|from)\s+(?:sklearn|skl2onnx|imblearn)\b/,
  PyTorch: /^\s*(?:import|from)\s+(?:torch|torchvision|torchaudio|lightning|pytorch_lightning|fastai|timm)\b/,
};
/** True when any line of `lines` imports `framework` (a key of FRAMEWORK_IMPORT); an unknown framework is taken as imported, so nothing is downgraded by this table's gaps. */
export function linesImport(lines, framework) {
  const re = FRAMEWORK_IMPORT[framework];
  if (!re) return true;
  for (const l of lines || []) if (l && re.test(l)) return true;
  return false;
}

// Given an ordered list of (qualified-where-known) ancestor names, return
// { framework, base, ambiguous } for the first confident hit, else the first
// ambiguous hit, else null.
function classifyModelBase(ancestorNames) {
  let amb = null;
  for (const p of (ancestorNames || [])) {
    if (MODEL_BASE_CONFIDENT[p]) return { framework: MODEL_BASE_CONFIDENT[p], base: p, ambiguous: false };
    if (!amb && MODEL_BASE_AMBIG[p]) amb = { framework: MODEL_BASE_AMBIG[p], base: p, ambiguous: true };
  }
  return amb;
}

export { classifyModelBase };

// #227: a line carrying a regex literal with a `\b` word boundary is a pattern
// definition, not API usage — e.g. a detector's own marker table
// `{ re: /\bLLMChain\b/, m: 'LLMChain' }`, or any examined linter / security
// scanner / test fixture that lists framework names. The marker scans below run
// over _scanLines() (which blanks such lines) so CodeExam doesn't report a regex
// that *matches* CLIP as an *instance* of CLIP. General + defensible, not a
// self-exemption. Residue (markers in plain strings / comments) is left to the
// root fix; #227 stays open for that.
const _RE_REGEX_WORD_BOUNDARY = /\/[^/\n]*\\b[^/\n]*\//;

// Carrier class: the detector methods are class-body syntax (no inter-method
// commas), so they move here verbatim inside a throwaway class; the mixin
// object below is lifted from its prototype.
class _AIMLMethods {
  /**
   * #227: cached view of this.fileLines with regex/pattern-definition lines
   * blanked (not removed — line indices/numbers are preserved), so the marker
   * scans don't self-detect a pattern table as real usage. Built once and
   * reused across all detectors in a run; recomputed when fileLines is replaced.
   * Copy-on-write: a file with no pattern lines reuses its original array.
   */
  _scanLines() {
    if (this._scanLinesCache && this._scanLinesSrc === this.fileLines) return this._scanLinesCache;
    const masked = new Map();
    for (const [filepath, lines] of this.fileLines) {
      // A plain-text file of over a million characters is data, not code or documentation, and no
      // listing reads it: it is given to them with no lines. The Grokking zip holds three
      // (reviews.txt, ham.txt, spam.txt: 66 of the index's 78 million characters), and every
      // listing ran its patterns over them: Models Used took 18 s and Pipelines 30 s to say
      // "none". Measured 2026-12-23 on five indexes: only that one has such files, and no row of
      // any listing came from one.
      if (isBulkTextData(filepath, lines)) { masked.set(filepath, []); continue; }
      let out = lines;
      for (let i = 0; i < lines.length; i++) {
        if (_RE_REGEX_WORD_BOUNDARY.test(lines[i])) {
          if (out === lines) out = lines.slice();
          out[i] = '';
        }
      }
      masked.set(filepath, out);
    }
    this._scanLinesSrc = this.fileLines;
    this._scanLinesCache = masked;
    return masked;
  }

  /**
   * AI/ML "Models" accordion (#84). Returns classes whose inheritance chain
   * reaches a known ML model base, as
   *   [{ name, filepath, framework, base, ambiguous, method_count }].
   *
   * Pure surfacing of inheritance data already computed by
   * _getInheritanceMap() — no new analysis. Detection honesty:
   *   - qualified bases (nn.Module, tf.Module, keras.layers.Layer,
   *     BaseEstimator, ...) are unambiguous;
   *   - bare ambiguous names (Module / Model / Layer) are matched but flagged
   *     `ambiguous:true`, and the matched `base` is returned so the row can
   *     show it (detect-and-report, never silently assume).
   */
  listModels(filter = null) {
    this._ensureFunctionIndex();

    // Model-base sets are module-level (shared with the digest's Model: line).
    const CONFIDENT = MODEL_BASE_CONFIDENT;
    const AMBIG = MODEL_BASE_AMBIG;

    // Per-(file, class) info: #148/#85 soundness — keying by bare name alone
    // made the first file win the row (a C++ .h forward-decl could steal a
    // Python model's filepath) and conflated method counts across same-named
    // classes. Method names/counts attribute within the class's own file
    // (Python/JS methods live with their class; C++ split-impl classes never
    // reach here — the decl patterns below are Python/JS only).
    const fkey = (fp, name) => `${fp}|${name}`;
    const classInfo = {};                       // `${file}|${bare}` -> row seed
    const classFiles = new Set();
    for (const [fpath, functions] of Object.entries(this.functionIndex)) {
      let hasClass = false;
      for (const [name, info] of Object.entries(functions)) {
        if (info && info.type === 'class') {
          hasClass = true;
          const bare = name.includes('::') ? name.split('::').pop() : name;
          const k = fkey(fpath, bare);
          // `line`: where the class starts, so a row leads to the definition and not to the top of its file
          if (!classInfo[k]) classInfo[k] = { name: bare, filepath: fpath, line: Number.isFinite(info.start) ? info.start : undefined, methodCount: 0, methods: [] };
        }
      }
      if (hasClass) classFiles.add(fpath);
    }
    for (const [fpath, functions] of Object.entries(this.functionIndex)) {
      for (const [name, info] of Object.entries(functions)) {
        if (info && (info.type === 'method' || info.type === 'function')
            && (name.includes('::') || name.includes('.'))) {
          const sep = name.includes('::') ? '::' : '.';
          const prefix = name.slice(0, name.indexOf(sep));
          const ci = classInfo[fkey(fpath, prefix)];
          if (ci) { ci.methodCount++; ci.methods.push(name.slice(name.indexOf(sep) + sep.length)); }
        }
      }
    }

    // QUALIFIED inheritance map. Unlike _getInheritanceMap() (which reduces a
    // parent to its last word, turning `nn.Module` into bare `Module`), keep the
    // `nn.`/`tf.`/`keras.` qualifier so PyTorch's nn.Module is unambiguous.
    // #148/#85 soundness: the FIRST hop is file-qualified (`${file}|${child}`)
    // so same-named classes in different files keep their own parent lists —
    // previously a global bare-name merge let a non-model class "inherit" a
    // model base through an unrelated file's same-named class. Ancestor hops
    // beyond the first stay bare-name (the parent class usually lives in
    // another file; resolving imports statically is out of scope — disclosed).
    const qmapFile = new Map();   // `${file}|${child}` -> [qualified parents]
    const qmapBare = new Map();   // child(bare)        -> [qualified parents]
    // part A: what the label of a bare base is decided by
    const definedHere = new Set(Object.values(classInfo).map((c) => c.name));   // classes the index defines
    const fileImports = new Map();   // file -> Set of frameworks its lines import
    let indexImports = null;         // framework -> bool, over every file; filled on first need
    const importedInIndex = (fw) => {
      if (!indexImports) indexImports = new Map();
      if (!indexImports.has(fw)) { let hit = false; for (const [, ls] of this._scanLines()) if (linesImport(ls, fw)) { hit = true; break; } indexImports.set(fw, hit); }
      return indexImports.get(fw);
    };
    // A bare base the index defines: with parents of its own it is a step on the way (keep
    // walking); with none it is this code's own root class.
    const ownRoot = (p) => !p.includes('.') && definedHere.has(p) && !(qmapBare.get(p) || []).length;
    const ownStep = (p) => !p.includes('.') && definedHere.has(p) && (qmapBare.get(p) || []).length > 0;
    const baseHit = (p) => {
      if (ownStep(p)) return null;
      if ((CONFIDENT[p] || AMBIG[p]) && ownRoot(p)) return { framework: OWN_CODE, ambiguous: false, own: true };
      if (CONFIDENT[p]) return { framework: CONFIDENT[p], ambiguous: false };
      if (AMBIG[p]) return { framework: AMBIG[p], ambiguous: true };
      return null;
    };
    const decl = [
      /^\s*class\s+(\w+)\s*\(\s*([^)]+)\s*\)\s*:/,             // Python
      /^\s*(?:export\s+)?class\s+(\w+)\s+extends\s+([\w.]+)/,  // JS/TS
    ];
    for (const [filepath, lines] of this._scanLines()) {
      if (classFiles.size && !classFiles.has(filepath)) continue;
      fileImports.set(filepath, new Set(Object.keys(FRAMEWORK_IMPORT).filter((fw) => linesImport(lines, fw))));
      for (const line of lines) {
        for (const pat of decl) {
          const mm = pat.exec(line);
          if (!mm) continue;
          const child = mm[1];
          const parents = mm[2].split(',')
            .map(s => s.replace(/<[^>]*>/g, '').replace(/=.*/, '').replace(/\s+/g, ''))
            .filter(p => p && p !== 'object' && p !== 'metaclass');
          if (parents.length) {
            const kf = fkey(filepath, child);
            const exf = qmapFile.get(kf) || [];
            for (const p of parents) if (!exf.includes(p)) exf.push(p);
            qmapFile.set(kf, exf);
            const exb = qmapBare.get(child) || [];
            for (const p of parents) if (!exb.includes(p)) exb.push(p);
            qmapBare.set(child, exb);
          }
          break;
        }
      }
    }

    // For each (file, class), walk its qualified ancestor chain to a model base.
    // `chain` records the ancestor path from the class to the base (exclusive of
    // the class itself), e.g. ["Qwen2_5_VLPreTrainedModel","PreTrainedModel",
    // "nn.Module"]. Each stack entry carries the path taken to reach it.
    const out = [];
    for (const [k, info] of Object.entries(classInfo)) {
      const cname = info.name;
      const seen = new Set([cname]);
      // First hop from THIS file's declaration only; no bare-name fallback —
      // a class with no parsed decl in its own file forms no chain.
      const firstParents = qmapFile.get(k) || [];
      let best = null;               // { base, framework, ambiguous, chain }
      const stack = [];
      for (const p of firstParents) {
        const chainToP = [p];
        const h = baseHit(p);
        if (h && !h.ambiguous) { best = { base: p, ...h, chain: chainToP }; break; }
        if (!best && h) best = { base: p, ...h, chain: chainToP };
        if (!seen.has(p)) { seen.add(p); stack.push([p, chainToP]); }
      }
      while (stack.length && (!best || best.ambiguous)) {
        const [cur, pathToCur] = stack.pop();
        for (const p of (qmapBare.get(cur) || [])) {
          const chainToP = [...pathToCur, p];
          const h = baseHit(p);
          if (h && !h.ambiguous) { best = { base: p, ...h, chain: chainToP }; break; }
          if (!best && h) best = { base: p, ...h, chain: chainToP };
          if (!seen.has(p)) { seen.add(p); stack.push([p, chainToP]); }
        }
        if (best && !best.ambiguous) break;  // confident hit — stop early
      }
      if (best) {
        // A bare framework base the index does not define: the framework's name needs an
        // import, in this file or anywhere in the index; without one it is the name alone.
        let unimported = false;
        if (!best.own && !best.base.includes('.') && !best.ambiguous) {
          const here = fileImports.get(info.filepath);
          if (!(here && here.has(best.framework)) && !importedInIndex(best.framework)) { best.ambiguous = true; unimported = true; }
        }
        out.push({ name: cname, filepath: info.filepath, line: info.line, framework: best.framework, base: best.base, ambiguous: best.ambiguous, ...(best.own ? { own: true } : {}), ...(unimported ? { unimported: true } : {}), chain: best.chain, method_count: info.methodCount, methods: info.methods });
      }
    }

    // ai-ml-code-written-from-scratch, part A (2026-12-23): a model defined by what it does. The
    // pass above finds a class by what it EXTENDS, so a framework written by hand loses its
    // roots: on the Grokking notebooks Tensor, SGD, CrossEntropyLoss and Layer itself extend
    // nothing and were not rows. A class that is not a row yet becomes one, marked heuristic,
    // when its methods say what it is. Counted before adoption on seven indexes: no hit among
    // the 14,901 classes of the Android 1.5 Java index, nor in the CodeExam and Bram indexes;
    // the hits elsewhere were custom autograd functions in ML code (37 over three indexes).
    const rowKeys = new Set(out.map((r) => fkey(r.filepath, r.name)));
    const ownRootsUsed = new Set(out.filter((r) => r.own).map((r) => r.base));
    for (const [k, info] of Object.entries(classInfo)) {
      if (rowKeys.has(k) || info.name.includes('@')) continue;
      const ms = new Set(info.methods.map((m) => m.replace(/@\d+$/, '')));
      const parents = qmapFile.get(k) || [];
      const by = modelByBehaviour(info.name, ms, { isRootOfOwnModels: ownRootsUsed.has(info.name) && !parents.length });
      if (!by) continue;
      // A custom autograd function extends the framework's Function: the framework's row.
      const fn = parents.find((p) => /(?:^|\.)Function$/.test(p));
      const framework = fn ? 'PyTorch' : OWN_CODE;
      const unimported = !!fn && !importedInIndex('PyTorch');
      out.push({ name: info.name, filepath: info.filepath, line: info.line, framework, base: `(${by.kind})`, kind: by.kind, evidence: by.evidence, heuristic: true, tag: 'heuristic',
        ambiguous: unimported, ...(fn ? {} : { own: true }), ...(unimported ? { unimported: true } : {}), chain: [`(${by.kind}: ${by.evidence})`], method_count: info.methodCount, methods: info.methods });
    }

    if (filter) {
      const match = makeFilterMatcher(filter);
      return out.filter(m => match(m.name, m.filepath, m.framework));
    }
    return out;
  }

  /**
   * listModelConstructions() — where the code constructs the model classes it defines
   * (part B): [{ name, count, first: { filepath, line }, kind }], most sites first. A site is
   * `Name(` on a line that is not the class's own declaration, a def or a comment, and not a
   * method call (`nn.Linear(` is not a construction of a local `Linear`). By bare name: with two
   * classes of one name the sites are theirs together. --models-used lists model ids written as
   * literals, so code that builds and runs its own models showed "none" there.
   */
  listModelConstructions() {
    const models = this.listModels();
    const kindOf = new Map();
    for (const m of models) if (m.name.length >= 3 && !kindOf.has(m.name)) kindOf.set(m.name, m.kind || null);
    if (!kindOf.size) return [];
    const names = [...kindOf.keys()].sort((a, b) => b.length - a.length);
    const re = new RegExp(`(?<![.\\w])(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\s*\\(`, 'g');
    const by = new Map();
    for (const [filepath, lines] of this._scanLines()) {
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const t = line.trimStart();
        if (/^(?:class|def|export\s+class|import|from)\s/.test(t) || t.startsWith('#') || t.startsWith('//') || t.startsWith('*') || t.startsWith('>>>') || t.startsWith('...')) continue;
        re.lastIndex = 0;
        let mm;
        while ((mm = re.exec(line))) {
          const e = by.get(mm[1]) || { name: mm[1], count: 0, first: null, kind: kindOf.get(mm[1]) };
          e.count++;
          if (!e.first) e.first = { filepath, line: i + 1 };
          by.set(mm[1], e);
        }
      }
    }
    return [...by.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }

  /**
   * listArtifacts(filter) — AI/ML model-artifact load/save sites (#96).
   *
   * Unlike listModels() (which walks a class-inheritance map to find a defined
   * UNIT), artifacts are usage SITES: where model weights enter/leave the
   * program. So this is a line-level marker scan over fileLines with family
   * classification + context-gating. One record per site:
   *   { name, filepath, line, direction, family, familyLabel, format, tag, path, snippet }
   *
   * Three families (grounded in #96):
   *   A `[mechanical]` HF / PyTorch  — from_pretrained / save_pretrained /
   *      AutoModel* / .state_dict() / load_state_dict( / torch.save|load /
   *      safe_open / load_file / hf_hub_download / cached_file
   *   B `[mechanical]` node-llama-cpp — getLlama( / loadModel( / createContext( /
   *      readGgufFileInfo( / GgufFileReader
   *   C `[heuristic]` format-by-extension — bare .gguf/.safetensors/.onnx/.ckpt/
   *      .pt/.bin/.pth/.h5 inside a quoted string
   *
   * Context-gating (the #96 caveat): `state_dict` over-counts because every
   * nn.Module *defines* a state_dict method. We require a CALL site (a leading
   * `.` for `.state_dict(`, and exclude `def load_state_dict`), never the
   * declaration. Family C only fires inside a quoted path string and never on a
   * line already claimed by a mechanical marker, so it doesn't double-count.
   */
  listArtifacts(filter = null) {
    // Ordered detectors — first match on a line wins, so a mechanical marker
    // (A/B) always beats the heuristic extension (C) on the same line.
    const L = 'load', S = 'save';
    const A = 'HF/PyTorch', B = 'node-llama-cpp', C = 'format-ref', Q = 'quantization', M = 'MLOps', LC = 'llama.cpp';
    const detectors = [
      // ── Family A: HF / PyTorch ──────────────────────────────────────────
      { re: /\bsave_pretrained\s*\(/,                fam: A, dir: S, fmt: 'hf',          tag: 'mechanical' },
      { re: /\bfrom_pretrained\s*\(/,                fam: A, dir: L, fmt: 'hf',          tag: 'mechanical' },
      { re: /\bAuto(?:Model|Tokenizer|Config|Processor|FeatureExtractor)\w*\s*\./, fam: A, dir: L, fmt: 'hf', tag: 'mechanical' },
      { re: /\bhf_hub_download\s*\(/,                fam: A, dir: L, fmt: 'hf-hub',      tag: 'mechanical' },
      { re: /\bcached_file\s*\(/,                    fam: A, dir: L, fmt: 'hf-hub',      tag: 'mechanical' },
      { re: /\btorch\.save\s*\(/,                    fam: A, dir: S, fmt: 'torch',       tag: 'mechanical' },
      { re: /\btorch\.load\s*\(/,                    fam: A, dir: L, fmt: 'torch',       tag: 'mechanical' },
      // state_dict: CALL sites only — `.state_dict(` (save side) and
      // `load_state_dict(` (load side); never a `def …state_dict` declaration.
      { re: /\bload_state_dict\s*\(/, not: /\bdef\s+load_state_dict/, fam: A, dir: L, fmt: 'state-dict', tag: 'mechanical' },
      { re: /\.state_dict\s*\(/,                     fam: A, dir: S, fmt: 'state-dict',  tag: 'mechanical' },
      { re: /\bsafe_open\s*\(/,                      fam: A, dir: L, fmt: 'safetensors', tag: 'mechanical' },
      { re: /\bload_file\s*\(/,                      fam: A, dir: L, fmt: 'safetensors', tag: 'mechanical' },
      // ── Family B: node-llama-cpp ────────────────────────────────────────
      // Specific-enough markers fire unconditionally.
      { re: /\bgetLlama\s*\(/,                       fam: B, dir: L, fmt: 'gguf',        tag: 'mechanical' },
      { re: /\breadGgufFileInfo\s*\(/,               fam: B, dir: L, fmt: 'gguf',        tag: 'mechanical' },
      { re: /\bGgufFileReader\b/,                    fam: B, dir: L, fmt: 'gguf',        tag: 'mechanical' },
      // `.loadModel(` and `.createContext(` are GENERIC method names — most
      // notably `.createContext(` is React Context (cli.js / any Ink-based TUI
      // has dozens: `X.createContext({...})` + `.Provider` / `.displayName`).
      // Gate them on same-file node-llama-cpp evidence so React contexts don't
      // masquerade as model loads. (Verified false positives on a cli.js index.)
      { re: /\.loadModel\s*\(/,     gated: true,     fam: B, dir: L, fmt: 'gguf',        tag: 'mechanical' },
      { re: /\.createContext\s*\(/, gated: true,     fam: B, dir: L, fmt: 'gguf',        tag: 'mechanical' },
      // ── llama.cpp C API: the call that loads a model file ──────────────
      { re: /\bllama_(?:model_load_from_file|load_model_from_file|model_load_from_splits)\s*\(/, fam: LC, dir: L, fmt: 'gguf', tag: 'mechanical' },
      // ── Family D: quantization (load-side) ──────────────────────────────
      // Quantized-checkpoint load markers. Placed BEFORE Family C (the bare
      // extension family, which runs as the extRe fallback below) so they win
      // on shared lines. All bounded (`\b<token>\b`, #143) and all dir:'load'
      // (a quant config gates HOW a checkpoint is loaded). int4/int8 are NOT
      // matched — too generic (dtype usage); GGUF stays with the extension
      // family. The short acronyms GPTQ/AWQ are precision-checked against prose
      // FPs below (doc files are already skipped via reDocFile).
      { re: /\bBitsAndBytesConfig\b/,               fam: Q, dir: L, fmt: 'quant',       tag: 'mechanical' },
      { re: /\bload_in_4bit\b/,                      fam: Q, dir: L, fmt: 'quant',       tag: 'mechanical' },
      { re: /\bload_in_8bit\b/,                      fam: Q, dir: L, fmt: 'quant',       tag: 'mechanical' },
      { re: /\bbitsandbytes\b/,                      fam: Q, dir: L, fmt: 'quant',       tag: 'mechanical' },
      { re: /\bGPTQ\b/,                              fam: Q, dir: L, fmt: 'quant',       tag: 'mechanical' },
      { re: /\bAutoGPTQ\b/,                          fam: Q, dir: L, fmt: 'quant',       tag: 'mechanical' },
      { re: /\bGPTQConfig\b/,                        fam: Q, dir: L, fmt: 'quant',       tag: 'mechanical' },
      { re: /\bAWQ\b/,                               fam: Q, dir: L, fmt: 'quant',       tag: 'mechanical' },
      { re: /\bAutoAWQ\b/,                           fam: Q, dir: L, fmt: 'quant',       tag: 'mechanical' },
      { re: /\bAwqConfig\b/,                         fam: Q, dir: L, fmt: 'quant',       tag: 'mechanical' },
      // ── Family M: MLOps registry / serving (model lifecycle) ────────────
      // Distinctive, tool-namespaced markers (mechanical). Like Family Q these
      // are lifecycle/technique sites, not file loads, so they carry NO path
      // (kept out of models-used; see the d.fam !== M guard below). The Triton
      // *Inference Server* marker is import-gated so it never collides with the
      // GPU-kernel Triton (`@triton.jit`) in listKernels.
      { re: /\bmlflow\.register_model\s*\(/,         fam: M, dir: S, fmt: 'mlflow-registry', tag: 'mechanical' },
      { re: /\bmlflow\.\w+\.(?:log|save)_model\s*\(/, fam: M, dir: S, fmt: 'mlflow-registry', tag: 'mechanical' },
      { re: /\bmlflow\.(?:pyfunc|\w+)\.load_model\s*\(/, fam: M, dir: L, fmt: 'mlflow-registry', tag: 'mechanical' },
      { re: /@bentoml\.service\b|\bbentoml\.(?:Runner|Service)\b/, fam: M, dir: 'serve', fmt: 'bentoml',     tag: 'mechanical' },
      { re: /\bInferenceService\b/,                  fam: M, dir: 'serve', fmt: 'kserve',        tag: 'mechanical' },
      { re: /\bSeldonDeployment\b/,                  fam: M, dir: 'serve', fmt: 'seldon',        tag: 'mechanical' },
      { re: /\btorch-model-archiver\b|\btorchserve\b/, fam: M, dir: 'serve', fmt: 'torchserve',  tag: 'mechanical' },
      { re: /\bsagemaker\.\w+\.\w*Model\w*\b/,       fam: M, dir: 'serve', fmt: 'sagemaker',     tag: 'mechanical' },
      { re: /\bInferenceServerClient\s*\(/, gatedTriton: true, fam: M, dir: 'serve', fmt: 'triton-server', tag: 'mechanical' },
    ];
    // Family C: a model-artifact extension inside a quoted string.
    const extRe = /["'`]([^"'`\n]*\.(gguf|safetensors|onnx|ckpt|pth|pt|bin|h5))["'`]/i;
    // Best-effort artifact path/id extraction for A/B records. The model path is
    // a POSITIONAL string arg; a naive "first quoted literal anywhere" grabbed
    // incidental quotes — kwarg values (`framework="pt"`), dict-access keys
    // (`cfg["path"]`), and object keys (`{"radius": …}`) — which leaked into
    // models-used as bogus ids (#206). pathLiteral returns the first quoted
    // literal that is NOT one of those contexts.
    const reModelKwName = /^(?:repo_id|model_id|model_path|pretrained_model_name_or_path|name_or_path|path|filename|model|ckpt_path|checkpoint)$/i;
    const pathLiteral = (line) => {
      const re = /(['"`])((?:(?!\1).){1,120})\1/g;
      let mm;
      while ((mm = re.exec(line))) {
        const before = line.slice(0, mm.index);
        if (/\[\s*$/.test(before)) continue;                         // dict-access key: cfg["path"]
        if (/^\s*:/.test(line.slice(re.lastIndex))) continue;        // object / JSON key: {"radius": …}
        const kw = before.match(/([A-Za-z_]\w*)\s*=\s*$/);           // kwarg value: framework="pt"
        if (kw && !reModelKwName.test(kw[1])) continue;
        return mm[2];
      }
      return null;
    };
    const isComment = (t) => t.startsWith('//') || t.startsWith('#') || t.startsWith('*') || t.startsWith('/*');

    // When the artifact arg is a variable (no quoted literal), pull the
    // identifier so _resolveLiteral can resolve it. `fromIdx` is just past the
    // marker match (after its `(` for call markers). Covers keyword forms
    // (repo_id=, model_path=, …) and the positional first arg.
    const artifactArgIdent = (line, fromIdx) => {
      const seg = line.slice(fromIdx, fromIdx + 160);
      const kw = seg.match(/\b(?:repo_id|model_id|model_path|pretrained_model_name_or_path|path|filename|model|ckpt_path|checkpoint)\s*=\s*([A-Za-z_$][\w.$]*)/);
      const pos = kw ? null : seg.match(/^\s*\(?\s*([A-Za-z_$][\w.$]*)\s*[,)]/);
      const id = kw ? kw[1] : (pos ? pos[1] : null);
      // `cls`/`self` is a method-signature param (def from_pretrained(cls, …)),
      // not an artifact identity — don't surface it.
      return (id === 'cls' || id === 'self') ? null : id;
    };

    // .md/.rst docs aren't code — skip them (#102). pathRe treats markdown
    // inline-code backticks as string quotes, so without this a doc line like
    // `AutoModelForCausalLM.from_pretrained()` becomes a bogus artifact id.
    const reDocFile = /\.(?:md|markdown|mdx|rst)$/i;
    // Quant-family precision gate: the SHORT acronyms GPTQ/AWQ match raw byte
    // sequences in binaries (a git `.bundle` blob in node-llama-cpp matched
    // `\bAWQ\b`) and prose in docs/configs. The A/B/C families are either
    // call-shaped or quoted-extension-shaped, so they don't share this risk;
    // only Family D (fam === Q) is suppressed on data/binary/config/doc files.
    // Verified: all .transformers quant hits are in `.py`; the lone
    // node-llama-cpp FP was llama/gitRelease.bundle.
    const reSkipQuant = /\.(?:md|markdown|mdx|rst|ya?ml|json|jsonl|csv|lock|bundle|bin|gguf|safetensors|onnx|ckpt|pt|pth|h5|so|dll|dylib|wasm|zip|gz|tar|op|exe)$/i;
    const out = [];
    for (const [filepath, lines] of this._scanLines()) {
      if (reDocFile.test(filepath)) continue;
      const skipQuant = reSkipQuant.test(filepath);
      // Gate for generic Family-B markers: does this file actually use
      // node-llama-cpp? If not, `.createContext(`/`.loadModel(` are something
      // else (React Context, an unrelated loader, etc.) and must not count.
      const fileHasLlama = lines.some(l =>
        /\bgetLlama\s*\(|node-llama-cpp|loadLlamaModelFromFile|\bLlamaModel\b/.test(l));
      // Triton *Inference Server* gate — only count InferenceServerClient when
      // the file actually imports the triton client/backend, so we never
      // shadow or double-count the GPU-kernel Triton (`@triton.jit`).
      const fileHasTritonServer = lines.some(l =>
        /\btritonclient\b|\btriton_python_backend_utils\b/.test(l));
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const trimmed = line.trimStart();
        // #206: a from_pretrained / AutoModel* mention inside a comment or
        // docstring is documentation, not an active load — matching it surfaces
        // the detector's own examples (`AutoModelForCausalLM.from_pretrained()`,
        // backtick'd `cls` / `[mechanical]`) as bogus models when CE examines
        // itself. Skip full-line comments here, as the extRe fallback already does.
        if (isComment(trimmed)) continue;
        let rec = null;
        for (const d of detectors) {
          if (d.gated && !fileHasLlama) continue;
          if (d.gatedTriton && !fileHasTritonServer) continue;
          if (d.fam === Q && skipQuant) continue;
          const m = d.re.exec(line);
          if (m && !(d.not && d.not.test(line))) {
            let path = null;
            let pathResolved = false;
            // Quant markers (BitsAndBytesConfig, GPTQ, AWQ…) are TECHNIQUES, not
            // file-load sites — they carry no model path. Skipping path
            // extraction keeps them out of the models-used projection (#141:
            // `AWQ>` was leaking in as a bogus "model") and out of the artifact
            // path column. Families A/B/C keep their normal path extraction.
            if (d.fam !== Q && d.fam !== M) {
              path = pathLiteral(line);
              pathResolved = path != null;      // a positional quoted literal is already resolved
              if (!path) {
                const ident = artifactArgIdent(line, m.index + m[0].length);
                if (ident) {
                  const lit = this._resolveLiteral(lines, ident, i);
                  if (lit != null) { path = lit; pathResolved = true; }
                  else { path = '<' + ident + '>'; pathResolved = false; }
                }
              }
            }
            rec = { family: d.fam, direction: d.dir, format: d.fmt, tag: d.tag,
                    marker: d.re.source.replace(/\\b|\\s\*|\\\(|\(\?:|[()\\]/g, '').slice(0, 24),
                    path, pathResolved };
            break;
          }
        }
        if (!rec && !isComment(trimmed)) {
          const em = line.match(extRe);
          if (em) rec = { family: C, direction: 'ref', format: em[2].toLowerCase(),
                          tag: 'heuristic', marker: '.' + em[2].toLowerCase(), path: em[1], pathResolved: true };
        }
        if (rec) {
          out.push({
            name: rec.path || rec.format,
            filepath, line: i + 1,
            direction: rec.direction, family: rec.family, familyLabel: rec.family,
            format: rec.format, tag: rec.tag, marker: rec.marker,
            path: rec.path, pathResolved: rec.pathResolved,
            snippet: trimmed.slice(0, 200),
          });
        }
      }
    }

    let result = out;
    if (filter) {
      const match = makeFilterMatcher(filter);
      result = out.filter(a => match(a.filepath, a.format, a.family, a.path, a.snippet));
    }
    // Stable order: family, then format, then file, then line.
    result.sort((a, b) =>
      a.family.localeCompare(b.family) || a.format.localeCompare(b.format)
      || a.filepath.localeCompare(b.filepath) || a.line - b.line);
    return result;
  }

  /**
   * listKernels(filter) — GPU kernels (#93). Unlike Artifacts (pure sites) and
   * Models (pure inheritance units), kernels are BOTH definitions and launches:
   *
   *   kernel-def : the unit
   *     - CUDA  `__global__` function (the ONE true CUDA kernel marker)
   *     - Triton `@triton.jit` (+ @triton.autotune/@triton.heuristics) decorated def
   *     - numba  `@cuda.jit` decorated def
   *   launch     : callers → kernels
   *     - CUDA  `name<<<grid,block>>>` and `cudaLaunchKernel(`  [mechanical]
   *     - Triton/numba `name[grid](…)`  [heuristic] — generic subscript-call, so
   *       GATED on (a) the file importing triton/numba AND (b) `name` being a
   *       known kernel def in this index (the #96 `createContext` lesson).
   *   device-fn  : `__device__` (incl. `__host__ __device__`) — device helper,
   *                NOT a kernel; surfaced as a distinct secondary category.
   *
   * `__host__` ALONE is an ordinary CPU function (default space) → dropped.
   *
   * Why the CUDA `__`-qualifiers are safe markers: they're reserved,
   * double-underscore-prefixed execution-space qualifiers in a fixed slot before
   * a function decl — user code can't collide (unlike a plain method name like
   * `createContext`), so no same-file gating is needed for them.
   */
  listKernels(filter = null) {
    const CUDA = 'CUDA', TRITON = 'Triton', NUMBA = 'numba';
    const reGlobal = /\b__global__\b/;
    const reDevice = /\b__device__\b/;
    const reCudaName = /__global__\b[^(){};]*?\b(\w+)\s*\(/;
    const reDevName  = /__device__\b[^(){};]*?\b(\w+)\s*\(/;
    const reTritonDec = /^@(?:triton\.jit|triton\.autotune|triton\.heuristics)\b/;
    const reNumbaDec  = /^@(?:cuda\.jit|numba\.cuda\.jit)\b/;
    const reDef = /^\s*def\s+(\w+)\s*\(/;
    const reLaunchCuda = /\b(\w+)\s*<<<[^>]*>>>/;
    const reCudaLaunchKernel = /\bcudaLaunchKernel\s*\(/;
    const reGridLaunch = /\b(\w+)\s*\[\s*[\w()*+\-,.\s]+\]\s*\(/;

    const out = [];
    const kernelNames = new Set();   // for grid-launch gating
    const gridCandidates = [];       // [{filepath, line, name, snippet}]

    // CUDA launch/qualifier syntax (`__global__`, `<<<…>>>`, `cudaLaunchKernel`)
    // exists ONLY in C/C++ — gating CUDA markers to C/C++ files stops them
    // matching e.g. a `'<<<%s>>>'` string in a Python simulator.
    const reCppExt = /\.(cu|cuh|c|cc|cpp|cxx|c\+\+|h|hh|hpp|hxx|h\+\+|inl|ipp|tcc|ixx|cppm)$/i;
    for (const [filepath, lines] of this._scanLines()) {
      const isCpp = reCppExt.test(filepath);
      const fileHasTritonNumba = lines.some(l =>
        /\bimport\s+triton\b|triton\.language|from\s+numba|import\s+numba|@cuda\.jit/.test(l));
      const handledDefLines = new Set();
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const trimmed = line.trimStart();

        // CUDA kernel def — __global__ (takes priority over __device__).
        if (isCpp && reGlobal.test(line)) {
          const m = line.match(reCudaName);
          let name = m ? m[1] : null;
          // Signature frequently wraps: `__global__ void` then `VectorAdd(...)`
          // on the next line — look ahead for the first `ident(` if not found.
          if (!name) {
            for (let j = i + 1; j < Math.min(i + 3, lines.length); j++) {
              const nm = (lines[j] || '').match(/\b(\w+)\s*\(/);
              if (nm) { name = nm[1]; break; }
            }
          }
          name = name || '(kernel)';
          kernelNames.add(name);
          out.push({ name, filepath, line: i + 1, kind: 'kernel-def', family: CUDA, marker: '__global__', tag: 'mechanical', snippet: trimmed.slice(0, 200) });
          continue;
        }
        // CUDA device fn — __device__ / __host__ __device__ (secondary).
        // __host__ alone matches neither → dropped (CPU default space).
        if (isCpp && reDevice.test(line)) {
          const m = line.match(reDevName);
          const name = m ? m[1] : '(device fn)';
          out.push({ name, filepath, line: i + 1, kind: 'device-fn', family: CUDA, marker: '__device__', tag: 'mechanical', snippet: trimmed.slice(0, 200) });
          continue;
        }
        // Triton / numba decorated kernel def — decorator is on the line(s)
        // BEFORE `def`, so associate it with the following function.
        if (reTritonDec.test(trimmed) || reNumbaDec.test(trimmed)) {
          const fam = reNumbaDec.test(trimmed) ? NUMBA : TRITON;
          const marker = (trimmed.match(/^@[\w.]+/) || ['@?'])[0];
          let defName = null, defLine = i;
          for (let j = i + 1; j < Math.min(i + 8, lines.length); j++) {
            const dm = (lines[j] || '').match(reDef);
            if (dm) { defName = dm[1]; defLine = j; break; }
          }
          if (defName && !handledDefLines.has(defLine)) {
            handledDefLines.add(defLine);
            kernelNames.add(defName);
            out.push({ name: defName, filepath, line: defLine + 1, kind: 'kernel-def', family: fam, marker, tag: 'mechanical', snippet: (lines[defLine] || '').trimStart().slice(0, 200) });
          }
          continue;
        }
        // CUDA launch — name<<<...>>> (｢<<<｣ is CUDA-only syntax IN C/C++; in a
        // Python/other file the same chars can appear inside a string, so gate).
        const lm = isCpp ? line.match(reLaunchCuda) : null;
        if (lm) {
          out.push({ name: lm[1], filepath, line: i + 1, kind: 'launch', family: CUDA, marker: '<<<>>>', tag: 'mechanical', snippet: trimmed.slice(0, 200) });
          continue;
        }
        if (isCpp && reCudaLaunchKernel.test(line)) {
          out.push({ name: 'cudaLaunchKernel', filepath, line: i + 1, kind: 'launch', family: CUDA, marker: 'cudaLaunchKernel', tag: 'mechanical', snippet: trimmed.slice(0, 200) });
          continue;
        }
        // Triton/numba grid launch — name[grid](...). Generic subscript-call, so
        // defer; only kept if the file uses triton/numba AND name is a known
        // kernel def (resolved after the full scan).
        if (fileHasTritonNumba) {
          const gm = line.match(reGridLaunch);
          if (gm) gridCandidates.push({ filepath, line: i + 1, name: gm[1], snippet: trimmed.slice(0, 200) });
        }
      }
    }

    // Resolve grid-launch candidates against the known-kernel set.
    for (const c of gridCandidates) {
      if (kernelNames.has(c.name)) {
        out.push({ name: c.name, filepath: c.filepath, line: c.line, kind: 'launch', family: 'Triton/numba', marker: '[grid]', tag: 'heuristic', snippet: c.snippet });
      }
    }

    let result = out;
    if (filter) {
      const match = makeFilterMatcher(filter);
      result = out.filter(k => match(k.name, k.filepath, k.family, k.kind, k.snippet));
    }
    const kindRank = { 'kernel-def': 0, 'launch': 1, 'device-fn': 2 };
    result.sort((a, b) =>
      a.family.localeCompare(b.family)
      || (kindRank[a.kind] - kindRank[b.kind])
      || a.filepath.localeCompare(b.filepath) || a.line - b.line);
    return result;
  }

  /**
   * listMultimodal(filter) — vision / multimodal / generative-vision proxies
   * (#140). Keyword-table detector (mirrors listEmbeddings' tierA structure),
   * NOT the elaborate CUDA-syntax logic of listKernels: these are NLP-ish
   * keyword matches over source, so every record is `tag: 'heuristic'`.
   *
   * Five kinds, each a representative `family` + the matched `marker` token:
   *   encoder       — vision encoders / VLM image stacks (CLIP, ViT,
   *                   vision_tower, pixel_values, image_processor, …)
   *   cnn-arch      — classic CNN architectures (ResNet, VGG, Inception,
   *                   EfficientNet, ImageNet, Conv2d / convolutional)
   *   detection-seg — object detection + segmentation families & indicia
   *                   (SSD, YOLO, *R-CNN, RetinaNet, DETR, U-Net, bbox,
   *                   anchor box, IoU, NMS, mAP, semantic/instance seg)
   *   generative    — image generative stacks (diffusion, UNet/VAE, latent,
   *                   scheduler, denoise, text-to-image) + named image-gen
   *                   models (DALL·E, Stable Diffusion/SDXL, Imagen, Midjourney)
   *   audio         — speech / audio encoders & features (Whisper, wav2vec2,
   *                   HuBERT, EnCodec, SpeechT5, spectrogram/MFCC, torchaudio)
   *   marker        — explicit multimodal flags (multimodal, vision-language,
   *                   VLM)
   *
   * FP avoidance is cheap-only: word boundaries + capitalized/underscored
   * forms (`\bCLIP\b`, not `clip` inside `clipboard`; `\bViT\b`, not the `vit`
   * in `invite`). No co-occurrence gating — keep it simple and readable.
   */
  listMultimodal(filter = null) {
    // [regex, family, kind, marker-label]. First match on a line wins (the
    // table is ordered most-specific → most-generic within each theme).
    // model:true marks a marker that names a MODEL FAMILY (Whisper, CLIP, ResNet); the rest
    // are concepts, tensor and argument names, a dataset. Only the first kind is offered to
    // Models Used (listModelsUsed), and only from a site that is not quoted prose.
    const table = [
      // ---- encoder (vision encoders / VLM image stacks) ----
      { re: /\bCLIP\b/,                          fam: 'CLIP',         kind: 'encoder',       m: 'CLIP', model: true },
      { re: /\bViT\b/,                           fam: 'ViT',          kind: 'encoder',       m: 'ViT', model: true },
      { re: /\bvision_tower\b/,                  fam: 'VLM',          kind: 'encoder',       m: 'vision_tower' },
      { re: /\bvision_model\b/,                  fam: 'VLM',          kind: 'encoder',       m: 'vision_model' },
      { re: /\bpixel_values\b/,                  fam: 'VLM',          kind: 'encoder',       m: 'pixel_values' },
      { re: /\bimage_processor\b/,               fam: 'VLM',          kind: 'encoder',       m: 'image_processor' },
      { re: /\bimage_embeds\b/,                  fam: 'VLM',          kind: 'encoder',       m: 'image_embeds' },
      { re: /\bfeature_extractor\b/,             fam: 'vision',       kind: 'encoder',       m: 'feature_extractor' },
      // ---- cnn-arch (classic CNN architectures) ----
      { re: /\bResNet\b|\bresnet\d+\b/,          fam: 'ResNet',       kind: 'cnn-arch',      m: 'ResNet', model: true },
      { re: /\bVGG\b|\bvgg\d+\b/,                fam: 'VGG',          kind: 'cnn-arch',      m: 'VGG', model: true },
      { re: /\bInception(?:V\d)?\b/,             fam: 'Inception',    kind: 'cnn-arch',      m: 'Inception', model: true },
      { re: /\bEfficientNet\b/,                  fam: 'EfficientNet', kind: 'cnn-arch',      m: 'EfficientNet', model: true },
      { re: /\bImageNet\b/,                      fam: 'ImageNet',     kind: 'cnn-arch',      m: 'ImageNet' },
      { re: /\bConv2[dD]\b|\bConv2D\b/,          fam: 'CNN',          kind: 'cnn-arch',      m: 'Conv2d' },
      { re: /\bconvolutional\b/i,                fam: 'CNN',          kind: 'cnn-arch',      m: 'convolutional' },
      // ---- detection-seg (object detection + segmentation) ----
      { re: /\bSSD\b/,                           fam: 'SSD',          kind: 'detection-seg', m: 'SSD', model: true },
      { re: /\bYOLO\b|\byolo\w*\b/,              fam: 'YOLO',         kind: 'detection-seg', m: 'YOLO', model: true },
      { re: /\b(?:Faster|Mask)\s*R-?CNN\b/i,     fam: 'R-CNN',        kind: 'detection-seg', m: 'R-CNN', model: true },
      { re: /\bRetinaNet\b/,                     fam: 'RetinaNet',    kind: 'detection-seg', m: 'RetinaNet', model: true },
      { re: /\bDETR\b/,                          fam: 'DETR',         kind: 'detection-seg', m: 'DETR', model: true },
      { re: /\bU-?Net\b/,                        fam: 'U-Net',        kind: 'detection-seg', m: 'U-Net', model: true },
      { re: /\b(?:semantic|instance)\s+segmentation\b/i, fam: 'segmentation', kind: 'detection-seg', m: 'segmentation' },
      { re: /\bbounding\s*box\b|\bbbox\b/i,      fam: 'detection',    kind: 'detection-seg', m: 'bbox' },
      { re: /\banchor[_\s]?box\w*\b|\bAnchorBoxes\b/i, fam: 'detection', kind: 'detection-seg', m: 'anchor box' },
      { re: /\bIoU\b|\biou_threshold\b/,         fam: 'detection',    kind: 'detection-seg', m: 'IoU' },
      { re: /\bNMS\b|\bnon[_-]?max(?:imum)?[_\s]?suppression\b/i, fam: 'detection', kind: 'detection-seg', m: 'NMS' },
      { re: /\bmAP\b/,                           fam: 'detection',    kind: 'detection-seg', m: 'mAP' },
      // ---- generative (image generative stacks) ----
      // Named image-gen models FIRST (most specific) so e.g. "StableDiffusion"
      // labels as the model, not the generic `diffusion` marker below. These
      // surface in the Multimodal accordion + pipelines; when a named model is
      // actually called (DALL·E via images.generate) or loaded (SD via
      // from_pretrained) it independently reaches Models-Used through the
      // LLM-Calls / Artifacts harvest.
      { re: /\bDALL[·\-]?E\b/i,                   fam: 'DALL-E',       kind: 'generative',    m: 'DALL-E', model: true },
      { re: /\bStable[\s_]?Diffusion\w*|\bSDXL\b/i, fam: 'Stable Diffusion', kind: 'generative', m: 'Stable Diffusion', model: true },
      { re: /\bImagen\b/,                         fam: 'Imagen',       kind: 'generative',    m: 'Imagen', model: true },
      { re: /\bMidjourney\b/i,                    fam: 'Midjourney',   kind: 'generative',    m: 'Midjourney', model: true },
      // NOTE: U-Net is claimed above by detection-seg; the generative U-Net
      // (UNet, no hyphen) is caught here so the diffusion arch still surfaces.
      { re: /\bdiffusion\b/i,                    fam: 'diffusion',    kind: 'generative',    m: 'diffusion' },
      { re: /\btext-to-image\b/i,                fam: 'diffusion',    kind: 'generative',    m: 'text-to-image' },
      { re: /\bUNet\b/,                          fam: 'diffusion',    kind: 'generative',    m: 'UNet' },
      { re: /\bVAE\b/,                           fam: 'VAE',          kind: 'generative',    m: 'VAE' },
      { re: /\blatent\b/i,                       fam: 'diffusion',    kind: 'generative',    m: 'latent' },
      { re: /\b(?:DDPM|DDIM|DPMSolver|Euler|PNDM|LMS|Heun|UniPC)\w*Scheduler\b|\bnoise[_\s]?scheduler\b/, fam: 'diffusion', kind: 'generative', m: 'scheduler' },
      { re: /\bdenoise\w*\b/i,                   fam: 'diffusion',    kind: 'generative',    m: 'denoise' },
      // ---- audio (speech / audio encoders & features) ----
      // Multimodal-as-in-audio. Loaded audio models (Whisper via from_pretrained)
      // reach Models-Used through the Artifacts harvest, same as vision models.
      { re: /\bWhisper\w*\b/,                     fam: 'Whisper',      kind: 'audio',         m: 'Whisper', model: true },
      { re: /\bwav2vec2?\b/i,                     fam: 'wav2vec',      kind: 'audio',         m: 'wav2vec', model: true },
      { re: /\bHuBERT\b/i,                        fam: 'HuBERT',       kind: 'audio',         m: 'HuBERT', model: true },
      { re: /\bEnCodec\b/i,                       fam: 'EnCodec',      kind: 'audio',         m: 'EnCodec', model: true },
      { re: /\bSpeechT5\w*\b/,                    fam: 'SpeechT5',     kind: 'audio',         m: 'SpeechT5', model: true },
      { re: /\bAudioCLIP\b/i,                     fam: 'audio',        kind: 'audio',         m: 'AudioCLIP', model: true },
      { re: /\b(?:Mel)?Spectrogram\b|\bmel_spectrogram\b/, fam: 'audio', kind: 'audio',      m: 'spectrogram' },
      { re: /\bMFCC\b/,                           fam: 'audio',        kind: 'audio',         m: 'MFCC' },
      { re: /\btorchaudio\b/,                     fam: 'audio',        kind: 'audio',         m: 'torchaudio' },
      // ---- marker (explicit multimodal flags) ----
      { re: /\bmultimodal\b/i,                   fam: 'multimodal',   kind: 'marker',        m: 'multimodal' },
      { re: /\bvision-language\b/i,              fam: 'VLM',          kind: 'marker',        m: 'vision-language' },
      { re: /\bVLM\b/,                           fam: 'VLM',          kind: 'marker',        m: 'VLM' },
    ];
    // Skip doc AND data files. Data files (esp. tokenizer-vocab / config JSON
    // like Mistral's tekken_*.json, 750k lines of BPE token strings) spray
    // false positives — a `"token_str": " dalle"` BPE entry matches DALL·E, and
    // "diffusion"/"latent"/etc. tokens match too. Mirrors the data-file skip in
    // listPostTraining / listReasoning. Markers must come from source, not data.
    // Not plain text either (PROSE_OR_DATA_FILE, part B of ai-ml-corrections-labels-prose-datasets-renames):
    // 41 of the 42 sites on the Grokking notebooks were lines of reviews.txt, a data file of movie
    // reviews ("latent", "diffusion", "DALL-E"). listReasoning and listExplainability already skipped .txt.
    const reSkipFile = PROSE_OR_DATA_FILE;
    const reComment = (t) => t.startsWith('//') || t.startsWith('#') || t.startsWith('*') || t.startsWith('/*');

    // Ambiguous markers that collide with non-vision usage: YOLO (pop-culture
    // "you only live once"), SSD (solid-state disk), bbox (UI/TUI element
    // bounding boxes, not just object-detection boxes). Gate them: a hit only
    // counts if the SAME FILE has a non-ambiguous vision marker to anchor it.
    // Stops `multimodal(YOLO)` in codex-rs and `bbox` in TUI-layout code.
    const AMBIGUOUS = new Set(['YOLO', 'SSD', 'bbox']);

    const out = [];
    for (const [filepath, lines] of this._scanLines()) {
      if (reSkipFile.test(filepath)) continue;
      const fileHits = [];
      let anchored = false;   // file has ≥1 non-ambiguous vision marker
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const trimmed = line.trimStart();
        if (reComment(trimmed)) continue;
        let dm = null;
        const d = table.find(e => (dm = e.re.exec(line)));
        if (d) {
          fileHits.push({ name: d.m, filepath, line: i + 1, kind: d.kind, family: d.fam, marker: d.m, tag: 'heuristic', snippet: trimmed.slice(0, 200),
            isModel: !!d.model, asCode: !!d.model && familyUsedAsCode(line, dm.index, dm[0].length, d.m) });
          if (!AMBIGUOUS.has(d.m)) anchored = true;
        }
      }
      for (const h of fileHits) {
        if (AMBIGUOUS.has(h.marker) && !anchored) continue;   // drop unanchored ambiguous
        out.push(h);
      }
    }

    let result = out;
    if (filter) {
      const match = makeFilterMatcher(filter);
      result = out.filter(t => match(t.name, t.filepath, t.family, t.kind, t.marker, t.snippet));
    }
    const kindRank = { 'encoder': 0, 'cnn-arch': 1, 'detection-seg': 2, 'generative': 3, 'audio': 4, 'marker': 5 };
    result.sort((a, b) =>
      (kindRank[a.kind] - kindRank[b.kind]) || (a.family || '').localeCompare(b.family || '')
      || a.filepath.localeCompare(b.filepath) || a.line - b.line);
    return result;
  }

  /**
   * listPostTraining(filter) — post-training / fine-tuning mechanisms (#140).
   * Keyword-table detector (mirrors listMultimodal's structure): NLP-ish keyword
   * matches over source, so every record is `tag: 'heuristic'`. Keys on the
   * MECHANISMS (LoRA/PEFT, SFT/DPO/PPO/GRPO/RLHF, distillation), NOT the umbrella
   * phrase `post-training` (~0 in code) or `preference tuning` (0 in code).
   *
   * Three kinds, each a representative `family` + the matched `marker` token:
   *   peft       — parameter-efficient fine-tuning (LoRA / QLoRA / PEFT /
   *                LoraConfig / get_peft_model / lora_ / adapter)
   *   alignment  — instruction tuning + preference / RL alignment trainers
   *                (SFTTrainer, DPOTrainer, PPOTrainer, GRPO, RLHF, reward model)
   *   distill    — knowledge distillation / teacher-student
   *
   * Precision (two-tier markers, #140). Markers split into:
   *   - ANCHOR (`anchor: true`) — code identifiers prose ~never contains
   *     (LoraConfig, get_peft_model, lora_, QLoRA, SFTTrainer, DPOTrainer,
   *     PPOTrainer, GRPO, reward_model, plus the TRL `*Trainer`/`*Config`
   *     family: GRPOTrainer/GRPOConfig, DPOConfig, SFTConfig, PPOConfig,
   *     RewardTrainer/RewardConfig, KTOTrainer, ORPOTrainer, CPOTrainer).
   *     Self-validating: always count.
   *   - CONCEPT (`anchor: false`) — English words that show up in comments /
   *     strings / docs (RLHF, "reward model", distillation, adapter, bare LoRA,
   *     PEFT/peft). Count ONLY in a file that also has an anchor hit.
   * This stops prose from registering as code: e.g. CrewAI's RLHF ×132 (all in
   * a YAML test cassette) and cli.js's 14 HTTP `adapter:` lines (which a stray
   * string-constant "distillation" used to anchor) both drop to zero, while real
   * fine-tune repos (mistral/Qwen/dspy/transformers) keep their hits. Pairs with
   * the data/fixture-file skip below (markdown + YAML/JSON/CSV/lock).
   */
  listPostTraining(filter = null) {
    // [regex, family, kind, marker-label]. First match on a line wins (the
    // table is ordered most-specific → most-generic within each theme).
    // [regex, family, kind, marker-label, anchor]. First match on a line wins
    // (ordered most-specific → most-generic within each theme). anchor:true =
    // code identifier (self-validating); anchor:false = concept word (needs an
    // in-file anchor — see the two-tier gate below). #140.
    const table = [
      // ---- peft (parameter-efficient fine-tuning) ----
      { re: /\bLoraConfig\b/,                    fam: 'LoRA',         kind: 'peft',      m: 'LoraConfig',     anchor: true  },
      { re: /\bget_peft_model\b/,                fam: 'PEFT',         kind: 'peft',      m: 'get_peft_model', anchor: true  },
      { re: /\bQLoRA\b/i,                        fam: 'QLoRA',        kind: 'peft',      m: 'QLoRA',          anchor: true  },
      { re: /\blora_\w*\b/,                      fam: 'LoRA',         kind: 'peft',      m: 'lora_',          anchor: true  },
      { re: /\bLoRA\b/,                          fam: 'LoRA',         kind: 'peft',      m: 'LoRA',           anchor: false },
      { re: /\bPEFT\b|\bpeft\b/,                 fam: 'PEFT',         kind: 'peft',      m: 'peft',           anchor: false },
      { re: /\badapter\b/i,                      fam: 'adapter',      kind: 'peft',      m: 'adapter',        anchor: false },
      // ---- alignment (instruction tuning + preference / RL alignment) ----
      { re: /\bSFTTrainer\b/,                    fam: 'SFT',          kind: 'alignment', m: 'SFTTrainer',     anchor: true  },
      { re: /\bDPOTrainer\b/,                    fam: 'DPO',          kind: 'alignment', m: 'DPOTrainer',     anchor: true  },
      { re: /\bPPOTrainer\b/,                    fam: 'PPO',          kind: 'alignment', m: 'PPOTrainer',     anchor: true  },
      { re: /\breward_model\b/,                  fam: 'reward',       kind: 'alignment', m: 'reward_model',   anchor: true  },
      // TRL `*Trainer` / `*Config` classes. Bare `\bGRPO\b` does NOT match
      // inside `GRPOTrainer` (no word boundary), so without these the precise
      // class form would only match a docstring. Ordered BEFORE the bare-acronym
      // concept entries (and `\bGRPOTrainer\b` BEFORE `\bGRPO\b`) so the precise
      // class form wins the first-match in table.find.
      { re: /\bGRPOTrainer\b/,                   fam: 'GRPO',         kind: 'alignment', m: 'GRPOTrainer',    anchor: true  },
      { re: /\bGRPOConfig\b/,                    fam: 'GRPO',         kind: 'alignment', m: 'GRPOConfig',     anchor: true  },
      { re: /\bDPOConfig\b/,                     fam: 'DPO',          kind: 'alignment', m: 'DPOConfig',      anchor: true  },
      { re: /\bSFTConfig\b/,                     fam: 'SFT',          kind: 'alignment', m: 'SFTConfig',      anchor: true  },
      { re: /\bPPOConfig\b/,                     fam: 'PPO',          kind: 'alignment', m: 'PPOConfig',      anchor: true  },
      { re: /\bRewardTrainer\b/,                 fam: 'reward',       kind: 'alignment', m: 'RewardTrainer',  anchor: true  },
      { re: /\bRewardConfig\b/,                  fam: 'reward',       kind: 'alignment', m: 'RewardConfig',   anchor: true  },
      { re: /\bKTOTrainer\b/,                    fam: 'KTO',          kind: 'alignment', m: 'KTOTrainer',     anchor: true  },
      { re: /\bORPOTrainer\b/,                   fam: 'ORPO',         kind: 'alignment', m: 'ORPOTrainer',    anchor: true  },
      { re: /\bCPOTrainer\b/,                    fam: 'CPO',          kind: 'alignment', m: 'CPOTrainer',     anchor: true  },
      { re: /\bGRPO\b/,                          fam: 'GRPO',         kind: 'alignment', m: 'GRPO',           anchor: true  },
      { re: /\bRLHF\b/,                          fam: 'RLHF',         kind: 'alignment', m: 'RLHF',           anchor: false },
      { re: /\breward[\s-]model\b/i,             fam: 'reward',       kind: 'alignment', m: 'reward model',   anchor: false },
      // ---- distill (knowledge distillation / teacher-student) ----
      { re: /\bdistillation\b/i,                 fam: 'distillation', kind: 'distill',   m: 'distillation',           anchor: false },
      { re: /\bknowledge[\s-]distillation\b/i,   fam: 'distillation', kind: 'distill',   m: 'knowledge-distillation', anchor: false },
      { re: /\bteacher[\s-]student\b/i,          fam: 'distillation', kind: 'distill',   m: 'teacher-student',        anchor: false },
    ];
    // (a) #140 precision: skip doc + DATA/fixture files. Markdown/rst is prose;
    // YAML/JSON/JSONL/CSV/lock are configs and recorded test cassettes where
    // concept words ("RLHF", "distillation") appear as prose, not code.
    // `.txt`, `.log` and `.tsv` since 2026-12-23, as listMultimodal: plain text is prose or data.
    const reSkipFile = PROSE_OR_DATA_FILE;
    const reComment = (t) => t.startsWith('//') || t.startsWith('#') || t.startsWith('*') || t.startsWith('/*');

    const out = [];
    for (const [filepath, lines] of this._scanLines()) {
      if (reSkipFile.test(filepath)) continue;
      const fileHits = [];
      let anchored = false;   // file has ≥1 anchor (code-identifier) marker
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const trimmed = line.trimStart();
        if (reComment(trimmed)) continue;
        const d = table.find(e => e.re.test(line));
        if (d) {
          const rec = { name: d.m, filepath, line: i + 1, kind: d.kind, family: d.fam, marker: d.m, tag: 'heuristic', snippet: trimmed.slice(0, 200) };
          fileHits.push({ rec, anchor: !!d.anchor });
          if (d.anchor) anchored = true;
        }
      }
      // (b) two-tier gate: anchor hits always count; concept-word hits count only
      // when the file also has an anchor. A prose/string-constant "distillation"
      // can no longer self-anchor a file full of generic "adapter" lines.
      for (const h of fileHits) {
        if (!h.anchor && !anchored) continue;
        out.push(h.rec);
      }
    }

    let result = out;
    if (filter) {
      const match = makeFilterMatcher(filter);
      result = out.filter(t => match(t.name, t.filepath, t.family, t.kind, t.marker, t.snippet));
    }
    const kindRank = { 'peft': 0, 'alignment': 1, 'distill': 2 };
    result.sort((a, b) =>
      (kindRank[a.kind] - kindRank[b.kind]) || (a.family || '').localeCompare(b.family || '')
      || a.filepath.localeCompare(b.filepath) || a.line - b.line);
    return result;
  }

  /**
   * listReasoning(filter) — reasoning-prompt language (#146). Keyword-table
   * detector (mirrors listPostTraining's structure). This is PROSE inference: it
   * keys on prompt LANGUAGE that instructs a model to reason ("think step by
   * step", "reflect on…"), not on code constructs, so every record is
   * `tag: 'heuristic'` and the cell carries a prominent caveat. The point of #146
   * is the pipeline `reasoning` shape it feeds (reasoning ∧ llm-call), which lights
   * up the ~10 indexes that have CoT prompts but no chains/agents.
   *
   * Three kinds, each a representative `family` + the matched `marker` token:
   *   cot         — chain-of-thought scaffolding ("step by step", "let's think")
   *   reflection  — self-reflection ("reflect on", "reflexion", "self-reflection")
   *   scratchpad  — explicit working-out blocks ("scratchpad", "<scratchpad>")
   *
   * Precision (#143 bounded regexes only — `\b<tok>\b` / fixed phrases, NEVER an
   * unbounded `.*` gap):
   *   - Skip DATA/binary files (configs, lockfiles, compiled blobs) where phrasing
   *     would be noise — but KEEP `.md` (reasoning prompts live in skill/persona
   *     markdown) and KEEP code files (prompts live in docstrings / string args).
   *   - `scratchpad` is AMBIGUOUS — it collides with GPU "scratchpad memory". Gate
   *     it two-tier (the post-training trick): a `scratchpad` hit counts ONLY when
   *     the same file also has a `cot` or `reflection` marker. cot/reflection are
   *     specific enough to self-anchor.
   *   - DELIBERATE recall hole: no `tree of thought` marker. ToT reasoning is a
   *     structural search over evaluated thoughts, not a canonical phrase; a
   *     literal "tree of thought" marker would match repo names / prose and pollute
   *     via filepath. Documented limitation, not a bug — the caveat states it.
   * Unlike post-training, comment-led lines are NOT skipped: reasoning prompts
   * often live in docstrings / `# ...` persona blocks; the caveat carries the FP risk.
   */
  listReasoning(filter = null) {
    // [regex, family, kind, marker-label, anchor]. First match on a line wins
    // (ordered most-specific → most-generic within each theme). anchor:true =
    // self-validating (cot/reflection); anchor:false = ambiguous concept word
    // (scratchpad) needing an in-file cot/reflection anchor — see the gate below.
    const table = [
      // ---- cot (chain-of-thought scaffolding) — all anchors ----
      { re: /\bchain[-_\s]?of[-_\s]?thought\b/i,                 fam: 'chain-of-thought', kind: 'cot',        m: 'chain-of-thought', anchor: true  },
      { re: /\bstep[-\s]?by[-\s]?step\b/i,                       fam: 'step-by-step',     kind: 'cot',        m: 'step-by-step',     anchor: true  },
      { re: /\breason step by step\b/i,                          fam: 'step-by-step',     kind: 'cot',        m: 'reason-step',      anchor: true  },
      { re: /\bthink (?:step by step|this through|it through)\b/i, fam: 'think',          kind: 'cot',        m: 'think-through',    anchor: true  },
      { re: /\blet'?s think\b/i,                                 fam: "let's think",      kind: 'cot',        m: "let's-think",      anchor: true  },
      // ---- reflection (self-reflection / reflexion) — all anchors ----
      { re: /\bself[-_\s]?reflection\b/i,                        fam: 'self-reflection',  kind: 'reflection', m: 'self-reflection',  anchor: true  },
      { re: /\breflexion\b/i,                                    fam: 'reflexion',        kind: 'reflection', m: 'reflexion',        anchor: true  },
      { re: /\breflect on\b/i,                                   fam: 'reflect',          kind: 'reflection', m: 'reflect-on',       anchor: true  },
      // ---- scratchpad (explicit working-out) — AMBIGUOUS, concept-gated ----
      { re: /<scratchpad>/i,                                     fam: 'scratchpad',       kind: 'scratchpad', m: '<scratchpad>',     anchor: false },
      { re: /\bscratchpad\b/i,                                   fam: 'scratchpad',       kind: 'scratchpad', m: 'scratchpad',       anchor: false },
    ];
    // (a) #146 precision: skip DATA / LOG / binary files (configs, lockfiles,
    // trajectory dumps, compiled blobs). KEEP `.md` — reasoning prompts live in
    // skill/persona markdown — and KEEP code files (prompts live in docstrings /
    // string args). `.txt`/`.log`/`.out` are skipped because they're dominated by
    // recorded run trajectories (e.g. reflexion's saved "Thought: Let's think
    // step by step…" traces — 2896 of 2904 hits were in `.txt` logs, not prompts).
    const reSkipFile = /\.(?:txt|log|out|ya?ml|json|jsonl|csv|lock|op|exe|bin|so|dll|dylib|bundle|wasm|o|a|class|jar|zip|gz|png|jpg|jpeg|gif|svg|pdf|ico|woff2?|ttf|map)$/i;
    // #151: skip comment lines, like every sibling cell. API-doc comments
    // describing a model (e.g. "// A description of the chain of thought used by
    // a reasoning model") were counting as CoT. Real prompt signal lives in
    // docstrings / string args, which are NOT //|#|*-prefixed, so it survives.
    const reComment = (t) => t.startsWith('//') || t.startsWith('#') || t.startsWith('*') || t.startsWith('/*');

    const out = [];
    for (const [filepath, lines] of this._scanLines()) {
      if (reSkipFile.test(filepath)) continue;
      const fileHits = [];
      let anchored = false;   // file has ≥1 cot/reflection (self-validating) marker
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const trimmed = line.trimStart();
        if (reComment(trimmed)) continue;
        const d = table.find(e => e.re.test(line));
        if (d) {
          const rec = { name: d.m, filepath, line: i + 1, kind: d.kind, family: d.fam, marker: d.m, tag: 'heuristic', snippet: trimmed.slice(0, 200) };
          fileHits.push({ rec, anchor: !!d.anchor });
          if (d.anchor) anchored = true;
        }
      }
      // (b) two-tier gate: cot/reflection hits always count; the ambiguous
      // `scratchpad` (anchor:false) counts only when the file also has a
      // cot/reflection marker, so GPU "scratchpad memory" doesn't self-register.
      for (const h of fileHits) {
        if (!h.anchor && !anchored) continue;
        out.push(h.rec);
      }
    }

    let result = out;
    if (filter) {
      const match = makeFilterMatcher(filter);
      result = out.filter(t => match(t.name, t.filepath, t.family, t.kind, t.marker, t.snippet));
    }
    const kindRank = { 'cot': 0, 'reflection': 1, 'scratchpad': 2 };
    result.sort((a, b) =>
      (kindRank[a.kind] - kindRank[b.kind]) || (a.family || '').localeCompare(b.family || '')
      || a.filepath.localeCompare(b.filepath) || a.line - b.line);
    return result;
  }

  /**
   * listDatasets(filter) — ML datasets (#99). Precision-tiered to avoid the
   * generic-I/O over-trigger (the #96 `createContext` / `.bin` lesson):
   *
   *   Tier 1 `definition` [mechanical] — the structural unit:
   *     - class decl whose base is Dataset/IterableDataset/TensorDataset/
   *       ConcatDataset (PyTorch/HF). __getitem__/__len__/__iter__ are
   *       CONFIRMATION only, NEVER standalone (scikit-learn has 22 __getitem__
   *       on Bunch/containers that are NOT datasets — would FP).
   *     - tf.data.Dataset pipelines (from_tensor_slices/from_generator) — TF
   *       datasets are functional, not subclassed.
   *   Tier 2 `loader` [mechanical] — ML-specific named loaders, with a `builtin`
   *     flag for toy/demo datasets (load_iris/MNIST/…) so tutorial noise filters.
   *   Tier 3 — generic I/O (pd.read_csv/np.load/open) — EXCLUDED entirely (63
   *     read_csv in .as_ml_pytest would otherwise be bogus datasets).
   */
  listDatasets(filter = null) {
    const PT = 'PyTorch', TF = 'TF/Keras', SK = 'scikit-learn', HF = 'HF', TV = 'torchvision';
    // Tier 1a — class base names that denote a dataset definition.
    const reDatasetClass = /^\s*(?:export\s+)?class\s+(\w+)\s*[(:][^)]*\b(Dataset|IterableDataset|TensorDataset|ConcatDataset|StackDataset|GeneratorBasedBuilder)\b/;
    // Tier 1b — tf.data pipeline construction.
    const reTfData = /\btf\.data\.Dataset\b|\.from_tensor_slices\s*\(|\bDataset\.from_generator\s*\(/;
    // Tier 2 — ML-specific loaders. [marker regex, family, isLoaderName-capture]
    const t2 = [
      { re: /\b(?:torch\.utils\.data\.)?DataLoader\s*\(/,                fam: PT, fmt: 'DataLoader' },
      // load_dataset/tfds.load take a string-id arg — match the call regardless
      // of arg form (was: required a quoted literal, so variable args were missed
      // entirely), then extract+resolve the id below. `not` skips a `def`.
      { re: /\bload_dataset\s*\(/, not: /\bdef\s+load_dataset/,          fam: HF, fmt: 'load_dataset', argId: true },
      // The import form too (part C of ai-ml-corrections-labels-prose-datasets-renames): five Grokking notebooks have `from keras.datasets import mnist` and then `mnist.load_data()`, which no attribute-path rule sees. The first name imported is the id.
      { re: /\bsklearn\.datasets\.(\w+)|(?:^|[^.\w])datasets\.((?:load|fetch|make)_\w+)\s*\(|^\s*from\s+sklearn\.datasets\s+import\s+\(?\s*(\w+)/, fam: SK, fmt: 'sklearn.datasets' },
      { re: /\b(?:tf\.)?keras\.datasets\.(\w+)|^\s*from\s+(?:tensorflow\.|tf\.)?keras\.datasets\s+import\s+\(?\s*(\w+)/, fam: TF, fmt: 'keras.datasets' },
      { re: /\btorch(?:vision|audio|text)\.datasets\.(\w+)|^\s*from\s+torch(?:vision|audio|text)\.datasets\s+import\s+\(?\s*(\w+)/, fam: TV, fmt: 'torchvision.datasets' },
      { re: /\btfds\.load\s*\(/,                                         fam: TF, fmt: 'tfds.load', argId: true },
      // DVC (data versioning, MLOps) — distinctive dvc.api / DVCFileSystem
      // access; surfaced in Datasets as a versioned-data loader.
      { re: /\bdvc\.api\.(?:read|open|get_url)\s*\(|\bDVCFileSystem\b/,   fam: 'DVC', fmt: 'dvc', argId: true },
    ];
    // toy/demo dataset ids → builtin flag.
    const reBuiltin = /\b(load_iris|load_digits|load_wine|load_breast_cancer|load_diabetes|load_boston|fetch_\w+|make_\w+|MNIST|FashionMNIST|fashion_mnist|CIFAR10|CIFAR100|cifar10|cifar100|ImageNet|KMNIST|EMNIST|titanic|tips|iris|penguins)\b/;
    const reConfirm = /\bdef\s+(?:__getitem__|__len__|__iter__)\s*\(/;
    const reComment = (t) => t.startsWith('//') || t.startsWith('#') || t.startsWith('*') || t.startsWith('/*');

    // .md/.rst docs aren't code — skip them (#102), as the other detectors do.
    const reDocFile = /\.(?:md|markdown|mdx|rst)$/i;
    const out = [];
    for (const [filepath, lines] of this._scanLines()) {
      if (reDocFile.test(filepath)) continue;
      // Confirmation dunders are looked up within a small window after a class.
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const trimmed = line.trimStart();
        if (reComment(trimmed)) continue;

        // Tier 1a — dataset class definition (keyed on BASE, not dunder).
        const cm = reDatasetClass.exec(line);
        if (cm) {
          // confirmation: a contract dunder within the next ~40 lines
          let confirmed = false;
          for (let j = i + 1; j < Math.min(i + 40, lines.length); j++) {
            if (/^\s*class\s/.test(lines[j] || '')) break;
            if (reConfirm.test(lines[j] || '')) { confirmed = true; break; }
          }
          out.push({ name: cm[1], filepath, line: i + 1, kind: 'definition',
                     family: cm[2] === 'GeneratorBasedBuilder' ? HF : PT, tier: 1,
                     builtin: false, marker: cm[2], confirmed, resolved: true,
                     tag: 'mechanical', snippet: trimmed.slice(0, 200) });
          continue;
        }
        // Tier 1b — tf.data pipeline.
        if (reTfData.test(line)) {
          out.push({ name: 'tf.data', filepath, line: i + 1, kind: 'definition',
                     family: TF, tier: 1, builtin: false, resolved: true,
                     marker: 'tf.data', confirmed: true, tag: 'mechanical',
                     snippet: trimmed.slice(0, 200) });
          continue;
        }
        // Tier 2 — ML loaders.
        let hit = null;
        for (const d of t2) {
          const m = d.re.exec(line);
          if (m && !(d.not && d.not.test(line))) { hit = { d, m, id: m[1] || m[2] || m[3] || null }; break; }
        }
        if (hit) {
          const fmt = hit.d.fmt;
          // argId markers (load_dataset/tfds.load): pull the first arg — a quoted
          // literal, or an identifier resolved via _resolveLiteral (honest <var>
          // when unresolvable). resolved=false flags the unresolved-variable case.
          let resolved = true;
          if (hit.d.argId) {
            const after = line.slice(hit.m.index + hit.m[0].length);
            const qm = after.match(/^\s*["'`]([^"'`]*)["'`]/);
            if (qm) { hit.id = qm[1]; }
            else {
              const im = after.match(/^\s*([A-Za-z_$][\w.$]*)\s*[,)]/);
              if (im) {
                const lit = this._resolveLiteral(lines, im[1], i);
                if (lit != null) hit.id = lit;
                else { hit.id = '<' + im[1] + '>'; resolved = false; }
              }
            }
          }
          // builtin/demo: whole loader families ARE standard/toy catalogs
          // (keras.datasets, torchvision.datasets, tfds — all benchmark data;
          // sklearn load_/fetch_/make_). HF load_dataset / DataLoader carry
          // arbitrary user datasets → builtin only when the id is a known toy.
          let builtin = reBuiltin.test(line);
          if (fmt === 'keras.datasets' || fmt === 'torchvision.datasets' || fmt === 'tfds.load') builtin = true;
          else if (fmt === 'sklearn.datasets' && /^(load|fetch|make)_/.test(hit.id || '')) builtin = true;
          out.push({ name: hit.id || fmt, filepath, line: i + 1, kind: 'loader',
                     family: hit.d.fam, tier: 2, builtin, marker: fmt, resolved,
                     confirmed: true, tag: 'mechanical', snippet: trimmed.slice(0, 200) });
          continue;
        }
        // Tier 3 (read_csv / np.load / open) — intentionally NOT detected.
      }
    }

    let result = out;
    if (filter) {
      const match = makeFilterMatcher(filter);
      result = out.filter(d => match(d.name, d.filepath, d.family, d.kind, d.marker, d.snippet));
    }
    const kindRank = { 'definition': 0, 'loader': 1 };
    result.sort((a, b) =>
      a.family.localeCompare(b.family)
      || (kindRank[a.kind] - kindRank[b.kind])
      || a.filepath.localeCompare(b.filepath) || a.line - b.line);
    return result;
  }

  /**
   * listTraining(filter) — where a codebase trains (#100). Captures a dynamic
   * behavior statically. Two kinds:
   *
   *   training-loop : the call-site verbs
   *     Tier A [mechanical] — PyTorch loop (`.backward(` / optimizer `.step(` /
   *       `.zero_grad(`), HF `Trainer(` / `trainer.train(`, TF `GradientTape`.
   *     Tier B [heuristic, gated] — a `.fit(` CALL (`<recv>.fit(`), EXCLUDING
   *       `def fit/fit_transform/partial_fit` definitions (sklearn has 2763
   *       `.fit(` — overwhelmingly defs), gated on ML imports in the file.
   *   training-harness : `def training_step/validation_step/test_step/
   *     configure_optimizers` (Lightning).
   *
   * The `.fit(`-def exclusion is the #99 `__getitem__` / #96 `state_dict` lesson:
   * a generic method NAME must not be counted by its definition.
   */
  listTraining(filter = null) {
    const PT = 'PyTorch', HF = 'HF', KT = 'Keras/TF', SK = 'scikit-learn', LT = 'Lightning', ML = 'ML';
    const reBackward = /\.backward\s*\(/;
    const reOptStep  = /\b(?:optimizer|optim|opt)\.step\s*\(/;
    const reZeroGrad = /\.zero_grad\s*\(/;
    const reGradTape = /\bGradientTape\b/;
    const reTrainerTrain = /\b(?:trainer|self\.trainer)\.train\s*\(/;
    const reTrainer  = /\bTrainer\s*\(/;
    const reHarness  = /^\s*(?:async\s+)?def\s+(training_step|validation_step|test_step|configure_optimizers)\s*\(/;
    const reFitCall  = /\b(\w+)\.fit\s*\(/;
    const reFitDef   = /\bdef\s+(?:fit|fit_transform|partial_fit)\b/;
    const reComment  = (t) => t.startsWith('//') || t.startsWith('#') || t.startsWith('*') || t.startsWith('/*');

    // MLOps experiment-tracking (slotted here, not a new accordion). Distinctive
    // tool-namespaced calls (mechanical, no gate); ClearML's bare `Task.init(`
    // is generic so it's import-gated. Tracking calls cluster inside training
    // loops, so Pipelines pick them up alongside backward/Trainer.
    const trackA = [
      { re: /\bmlflow\.(?:log_(?:metric|param|artifact|model|dict|figure|image|text)s?|start_run|set_experiment|autolog)\s*\(/, fam: 'MLflow', m: 'mlflow' },
      { re: /\bwandb\.(?:init|log|watch)\s*\(/,        fam: 'W&B',         m: 'wandb' },
      { re: /\bSummaryWriter\s*\(/,                    fam: 'TensorBoard', m: 'SummaryWriter' },
      { re: /\bcomet_ml\.(?:Experiment|start)\b/,      fam: 'Comet',       m: 'comet_ml' },
      { re: /\bneptune\.init_run\s*\(/,                fam: 'Neptune',     m: 'neptune' },
    ];

    // A `.fit()` in a TEST file is exercising training, not the project's own
    // training — and test suites of ML *libraries* (sklearn) call `.fit()`
    // thousands of times. Exclude test files from the heuristic Tier B so the
    // library-vs-consumer noise doesn't drown real signal. (Tier A mechanical
    // markers are trustworthy enough to keep regardless.)
    // A precision gate for the heuristic Tier-B hits, not the display tag (that is reTestExamplePath below,
    // which reads isTestPath). Left as it was in test-options-remaining-commands: reading the shared rule here
    // dropped one heuristic .fit site from a plain --training on .sr_gh, a change with no option given.
    const reTestPath = /(?:^|[\\/])(?:tests?|conftest)(?:[\\/]|\.)|(?:^|[\\/])test_[^\\/]*$|_test\.[A-Za-z0-9]+$/i;
    const out = [];
    // part A: `.backward()`, `zero_grad()` and `optimizer.step()` are PyTorch's names and also
    // anyone's. With a PyTorch import anywhere in the index the family is PyTorch, as before.
    // With none: OWN_CODE when the index defines a function of that name, else `PyTorch?`.
    let torchInIndex = null;
    const hasTorch = () => { if (torchInIndex == null) { torchInIndex = false; for (const [, ls] of this._scanLines()) if (linesImport(ls, 'PyTorch')) { torchInIndex = true; break; } } return torchInIndex; };
    let ownNames = null;
    const definesFn = (leaf) => {
      if (!ownNames) { ownNames = new Set(); this._ensureFunctionIndex(); for (const fns of Object.values(this.functionIndex || {})) for (const n of Object.keys(fns)) ownNames.add(n.replace(/@\d+$/, '').split(/::|\./).pop()); }
      return ownNames.has(leaf);
    };
    const torchFamily = (leaf) => (hasTorch() ? PT : definesFn(leaf) ? OWN_CODE : `${PT}?`);
    for (const [filepath, lines] of this._scanLines()) {
      const isTest = reTestPath.test(filepath);
      const fileHasML = lines.some(l => /\b(?:import|from)\s+(?:sklearn|keras|tensorflow|tf|torch|xgboost|lightgbm)\b/.test(l));
      const hasClearml = lines.some(l => /\b(?:import|from)\s+clearml\b/.test(l));
      // Infer the family for a bare `.fit(` from the file's imports.
      let fitFam = ML;
      if (lines.some(l => /\b(?:import|from)\s+(?:keras|tensorflow)\b/.test(l))) fitFam = KT;
      else if (lines.some(l => /\bimport\s+sklearn|from\s+sklearn\b/.test(l))) fitFam = SK;
      else if (lines.some(l => /\b(?:import|from)\s+torch\b/.test(l))) fitFam = PT;

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const trimmed = line.trimStart();
        if (reComment(trimmed)) continue;
        const push = (kind, family, tier, marker, tag, name) =>
          out.push({ name: name || marker, filepath, line: i + 1, kind, family, tier, marker, tag, snippet: trimmed.slice(0, 200) });

        // Tier A loop [mechanical] — most specific first.
        if (reBackward.test(line)) { push('training-loop', torchFamily('backward'), 'A', 'backward', 'mechanical'); continue; }
        if (reZeroGrad.test(line)) { push('training-loop', torchFamily('zero_grad'), 'A', 'zero_grad', 'mechanical'); continue; }
        if (reOptStep.test(line))  { push('training-loop', torchFamily('step'), 'A', 'optimizer.step', 'mechanical'); continue; }
        if (reGradTape.test(line)) { push('training-loop', KT, 'A', 'GradientTape', 'mechanical'); continue; }
        if (reTrainerTrain.test(line)) { push('training-loop', HF, 'A', 'trainer.train', 'mechanical'); continue; }
        if (reTrainer.test(line))  { push('training-loop', HF, 'A', 'Trainer', 'mechanical'); continue; }
        // Tier A harness [mechanical].
        const hm = reHarness.exec(line);
        if (hm) { push('training-harness', LT, 'A', hm[1], 'mechanical', hm[1]); continue; }
        // MLOps experiment-tracking [mechanical] — distinctive tool calls;
        // ClearML's generic `Task.init(` gated on a clearml import.
        const tr = trackA.find(d => d.re.test(line));
        if (tr) { push('tracking', tr.fam, 'A', tr.m, 'mechanical'); continue; }
        if (hasClearml && /\bTask\.init\s*\(/.test(line)) { push('tracking', 'ClearML', 'A', 'clearml', 'mechanical'); continue; }
        // Tier B [heuristic, gated] — a .fit() CALL, not a def, in a non-test ML file.
        if (fileHasML && !isTest && !reFitDef.test(line)) {
          const fm = reFitCall.exec(line);
          if (fm) { push('training-loop', fitFam, 'B', '.fit', 'heuristic', fm[1] + '.fit'); continue; }
        }
      }
    }

    let result = out;
    if (filter) {
      const match = makeFilterMatcher(filter);
      result = out.filter(t => match(t.name, t.filepath, t.family, t.kind, t.marker, t.snippet));
    }
    const kindRank = { 'training-loop': 0, 'training-harness': 1, 'tracking': 2 };
    result.sort((a, b) =>
      a.family.localeCompare(b.family)
      || (kindRank[a.kind] - kindRank[b.kind])
      || a.filepath.localeCompare(b.filepath) || a.line - b.line);
    return result;
  }

  /**
   * listInference(filter) — LOCAL model inference + autoregressive generation
   * (#101). Generation ⊂ Inference. The most generic-name-trap-dense unit, so
   * EVERYTHING is gated on the file importing an ML framework (keeps JS/cli.js
   * and bare configs at 0 — API-client LLM usage is a separate Wave-2 cell).
   *
   *   Tier A [mechanical] — clean LLM/ML-specific markers (low FP):
   *     generation: max_new_tokens / do_sample / num_beams / GenerationConfig /
   *                 SamplingParams (vLLM) / Text(Iterator)Streamer
   *     inference : torch.no_grad / inference_mode / InferenceSession (ONNX)
   *   Tier B [heuristic] — generic verbs (ML-file already required):
   *     .generate( ; .predict(/.predict_proba( (EXCLUDE def + test files —
   *       the #100 .fit lesson); pipeline( (require transformers import — sklearn
   *       Pipeline is the trap); model.eval() (require torch)
   *   Tier C [heuristic] — sampling params temperature/top_p/top_k, counted ONLY
   *     when a Tier-A generation marker co-occurs in the same file (sklearn
   *     top_k ×44 / cli.js temperature ×13 are otherwise FPs).
   */
  listInference(filter = null) {
    const HF = 'HF', PT = 'PyTorch', VL = 'vLLM', ONX = 'ONNX', SK = 'scikit-learn', KT = 'Keras/TF', ML = 'ML';
    const LC = 'llama.cpp', MX = 'MLX', CT = 'ctranslate2';
    // Local runtimes outside the Python-ML import gate: the llama.cpp C API (any language
    // that links it), MLX and ctranslate2 (each gated on its own import, since generate(
    // and load( mean nothing alone).
    const lcA = [
      { re: /\bllama_(?:decode|encode)\s*\(/, m: 'llama_decode' },
      { re: /\bllama_sampler_(?:sample|chain_init)\s*\(/, m: 'llama_sampler' },
    ];
    // A bare generate( / load( as imported from mlx_lm, or mlx_lm.load(; never json.load( or x.generate(.
    const reMlx = /(?<![.\w])(?:mlx_lm\.)?(stream_generate|generate|load)\s*\(/;
    const reCt2 = /\bctranslate2\.(Generator|Translator)\b|\.(generate_batch|translate_batch|generate_tokens)\s*\(/;
    const genA = [
      { re: /\bmax_new_tokens\b/, fam: HF, m: 'max_new_tokens' },
      { re: /\bdo_sample\b/,      fam: HF, m: 'do_sample' },
      { re: /\bnum_beams\b/,      fam: HF, m: 'num_beams' },
      { re: /\bGenerationConfig\b/, fam: HF, m: 'GenerationConfig' },
      { re: /\bSamplingParams\b/, fam: VL, m: 'SamplingParams' },
      { re: /\bText(?:Iterator)?Streamer\b/, fam: HF, m: 'TextStreamer' },
    ];
    const infA = [
      { re: /\b(?:torch\.)?no_grad\s*\(/, fam: PT, m: 'no_grad' },
      { re: /\binference_mode\b/, fam: PT, m: 'inference_mode' },
      { re: /\bInferenceSession\b/, fam: ONX, m: 'InferenceSession' },
    ];
    const reGenerate = /\b(\w+)\.generate\s*\(/;
    const rePredict  = /\b(\w+)\.predict(_proba)?\s*\(/;
    const rePredictDef = /\bdef\s+predict(?:_proba)?\b/;
    const rePipeline = /\bpipeline\s*\(/;
    const reEval     = /\b(\w+)\.eval\s*\(\s*\)/;
    const reParam    = /\b(temperature|top_p|top_k)\b/;
    const reGenAny   = /\bmax_new_tokens\b|\bdo_sample\b|\bnum_beams\b|\bGenerationConfig\b|\bSamplingParams\b|\.generate\s*\(/;
    // A precision gate for the heuristic Tier-B hits, not the display tag (that is reTestExamplePath below,
    // which reads isTestPath). Left as it was in test-options-remaining-commands: reading the shared rule here
    // dropped one heuristic .fit site from a plain --training on .sr_gh, a change with no option given.
    const reTestPath = /(?:^|[\\/])(?:tests?|conftest)(?:[\\/]|\.)|(?:^|[\\/])test_[^\\/]*$|_test\.[A-Za-z0-9]+$/i;
    const reComment  = (t) => t.startsWith('//') || t.startsWith('#') || t.startsWith('*') || t.startsWith('/*');

    // Documentation markup (.md/.rst) is not code — a `llm.generate(...)` /
    // `from transformers import` in a README or SKILL.md is an EXAMPLE, not the
    // project's inference. Skip it. (The Prompts detector, by contrast,
    // intentionally treats SKILL.md/CLAUDE.md as first-class — different unit.)
    const reDocFile = /\.(?:md|markdown|mdx|rst)$/i;
    const out = [];
    for (const [filepath, lines] of this._scanLines()) {
      if (reDocFile.test(filepath)) continue;
      // Gate the whole unit on the file importing an ML framework — this IS
      // local model inference (Python ML); keeps cli.js / JS / configs at 0.
      const fileHasML = lines.some(l => /\b(?:import|from)\s+(?:sklearn|keras|tensorflow|tf|torch|transformers|vllm|onnxruntime|onnx|xgboost|lightgbm|diffusers)\b/.test(l));
      const hasLlamaC = lines.some(l => l && lcA.some(d => d.re.test(l)));
      const hasMlx = lines.some(l => /\b(?:import|from)\s+mlx_lm\b/.test(l));
      const hasCt2 = lines.some(l => /\b(?:import|from)\s+ctranslate2\b/.test(l));
      if (!fileHasML && !hasLlamaC && !hasMlx && !hasCt2) continue;
      const hasTransformers = lines.some(l => /\b(?:import|from)\s+transformers\b/.test(l));
      const hasTorch = lines.some(l => /\b(?:import|from)\s+torch\b/.test(l));
      const fileHasGen = lines.some(l => reGenAny.test(l));
      const isTest = reTestPath.test(filepath);
      let fam = ML;
      if (hasTransformers) fam = HF;
      else if (lines.some(l => /\b(?:import|from)\s+vllm\b/.test(l))) fam = VL;
      else if (lines.some(l => /\b(?:import|from)\s+onnxruntime\b/.test(l))) fam = ONX;
      else if (hasTorch) fam = PT;
      else if (lines.some(l => /\b(?:import|from)\s+(?:keras|tensorflow|tf)\b/.test(l))) fam = KT;
      else if (lines.some(l => /\bimport\s+sklearn|from\s+sklearn\b/.test(l))) fam = SK;

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const trimmed = line.trimStart();
        if (reComment(trimmed)) continue;
        const push = (kind, family, tier, marker, tag, name, id = null, resolved = true) =>
          out.push({ name: name || marker, filepath, line: i + 1, kind, family, tier, marker, tag, id, resolved, snippet: trimmed.slice(0, 200) });

        // Local runtimes first; their files usually carry no Python-ML import.
        if (hasLlamaC) {
          const lm = lcA.find(d => { const hit = d.re.exec(line); return hit && !quotedProse(line, hit.index); });
          if (lm) { push('generation', LC, 'A', lm.m, 'mechanical'); continue; }
        }
        if (hasMlx && !/^\s*def\s/.test(line)) {
          const mx = reMlx.exec(line);
          if (mx) {
            let id = null, resolved = true;
            if (mx[1] === 'load') ({ id, resolved } = this._extractCallId(line, mx.index, lines, i, 'pos'));
            push(mx[1] === 'load' ? 'inference' : 'generation', MX, 'A', 'mlx_lm.' + (mx[1] === 'load' ? 'load' : 'generate'), 'mechanical', null, id, resolved); continue;
          }
        }
        if (hasCt2) { const cm = reCt2.exec(line); if (cm) { push(cm[1] ? 'inference' : 'generation', CT, 'A', 'ctranslate2.' + (cm[1] || cm[2]), 'mechanical'); continue; } }
        if (!fileHasML) continue;
        // Tier A mechanical — generation then inference.
        let m = genA.find(d => d.re.test(line));
        if (m) { push('generation', m.fam, 'A', m.m, 'mechanical'); continue; }
        m = infA.find(d => d.re.test(line));
        if (m) { push('inference', m.fam, 'A', m.m, 'mechanical'); continue; }
        // Tier B gated calls.
        let gm = reGenerate.exec(line);
        if (gm) { push('generation', fam, 'B', '.generate', 'heuristic', gm[1] + '.generate'); continue; }
        if (!rePredictDef.test(line) && !isTest) {
          const pm = rePredict.exec(line);
          if (pm) { push('inference', fam, 'B', pm[2] ? '.predict_proba' : '.predict', 'heuristic', pm[1] + (pm[2] ? '.predict_proba' : '.predict')); continue; }
        }
        if (hasTransformers && rePipeline.test(line)) {
          const mm = rePipeline.exec(line);
          const { id, resolved } = this._extractCallId(line, mm.index, lines, i, 'model');
          push('inference', HF, 'B', 'pipeline', 'heuristic', null, id, resolved); continue;
        }
        if (hasTorch) { const em = reEval.exec(line); if (em) { push('inference', PT, 'B', 'model.eval', 'heuristic', em[1] + '.eval'); continue; } }
        // Tier C sampling params — only if the file has a generation marker.
        if (fileHasGen) {
          const cm = reParam.exec(line);
          if (cm) { push('generation', fam, 'C', cm[1], 'heuristic'); continue; }
        }
      }
    }

    let result = out;
    if (filter) {
      const match = makeFilterMatcher(filter);
      result = out.filter(t => match(t.name, t.filepath, t.family, t.kind, t.marker, t.snippet));
    }
    const kindRank = { 'generation': 0, 'inference': 1 };
    result.sort((a, b) =>
      a.family.localeCompare(b.family) || (kindRank[a.kind] - kindRank[b.kind])
      || a.filepath.localeCompare(b.filepath) || a.line - b.line);
    return result;
  }

  /**
   * _resolveLiteral(lines, ident, beforeLine) — same-file variable→literal
   * resolver (#110 step 2 foundation, shared across the name-extracting cells).
   * Given an identifier used at `beforeLine`, find its string-literal value via a
   * lexical scan (no AST, no import graph):
   *   - direct assignment `VAR = "lit"` / `VAR: "lit"` — nearest assignment before
   *     the use site, whole-file last assignment as fallback;
   *   - argparse default — `add_argument('--x', …, default="lit")` (for `args.x` /
   *     `self.x` forms, and as a fallback for bare idents matching a flag).
   * For dotted idents (`args.model`) the argparse default is tried first; for plain
   * idents the direct assignment is tried first. Returns the literal or null
   * (cross-file constants / computed values stay unresolved — no guessing).
   */
  _resolveLiteral(lines, ident, beforeLine) {
    if (!ident) return null;
    const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const dotted = ident.includes('.');
    const attr = dotted ? ident.split('.').pop() : ident;

    const argparseDefault = () => {
      // add_argument(...) often spans lines (the flag, then `default=` below), so
      // accumulate the call across lines until its parens close (cap 8) before
      // looking for `default="lit"`.
      const flagRe = new RegExp('add_argument\\(\\s*["\']--?' + esc(attr) + '["\']', 'i');
      const defRe = /default\s*=\s*(["'`])([^"'`]+)\1/;
      for (let k = 0; k < lines.length; k++) {
        if (!flagRe.test(lines[k] || '')) continue;
        let depth = 0, buf = '';
        for (let j = k; j < lines.length && j < k + 8; j++) {
          const ln = lines[j] || '';
          buf += ' ' + ln;
          for (const ch of ln) { if (ch === '(') depth++; else if (ch === ')') depth--; }
          if (depth <= 0) break;
        }
        const m = defRe.exec(buf);
        if (m) return m[2];
      }
      return null;
    };
    const directAssign = () => {
      const assignRe = new RegExp('\\b' + esc(attr) + '\\s*[:=]\\s*(["\'`])([^"\'`]+)\\1');
      let prior = null, priorLine = -1, anyLast = null, anyLine = -1;
      for (let k = 0; k < lines.length; k++) {
        const m = assignRe.exec(lines[k] || '');
        if (!m) continue;
        if (k < beforeLine && k > priorLine) { prior = m[2]; priorLine = k; }
        if (k > anyLine) { anyLast = m[2]; anyLine = k; }
      }
      return prior != null ? prior : anyLast;
    };

    return dotted ? (argparseDefault() || directAssign()) : (directAssign() || argparseDefault());
  }

  /**
   * _extractCallId(line, afterIdx, lines, useLine, idArg) — pull an id argument
   * from a call (#110 step 2, shared by embeddings/inference). `idArg`: 'pos' =
   * the first positional string; otherwise a `|`-list of keyword names (e.g.
   * 'model' or 'index_name|collection_name'). Quoted literal → {id, resolved:true};
   * identifier → resolved via _resolveLiteral (or {id:'<v>', resolved:false} when
   * unresolvable); nothing found → {id:null, resolved:true}.
   */
  _extractCallId(line, afterIdx, lines, useLine, idArg) {
    const open = line.indexOf('(', afterIdx);
    if (open < 0) return { id: null, resolved: true };
    const seg = line.slice(open + 1, open + 1 + 200);
    const resolveIdent = (id) => {
      const lit = this._resolveLiteral(lines, id, useLine);
      return lit != null ? { id: lit, resolved: true } : { id: '<' + id + '>', resolved: false };
    };
    if (idArg === 'pos') {
      const qm = seg.match(/^\s*["'`]([^"'`]+)["'`]/);
      if (qm) return { id: qm[1], resolved: true };
      const im = seg.match(/^\s*([A-Za-z_$][\w.$]*)\s*[,)]/);
      if (im) return resolveIdent(im[1]);
      return { id: null, resolved: true };
    }
    const km = seg.match(new RegExp('\\b(?:' + idArg + ')\\s*=\\s*(\\S+)'));
    if (km) {
      const q = km[1].match(/^["'`]([^"'`]+)["'`]/);
      if (q) return { id: q[1], resolved: true };
      const idm = km[1].match(/^([A-Za-z_$][\w.$]*)/);
      if (idm) return resolveIdent(idm[1]);
    }
    // #345: JS object shorthand `({ model })` — the variable is named by the key.
    if (/\bmodel\b/.test(idArg)) {
      const sh = seg.match(/[{,]\s*(model)\s*[,}]/);
      if (sh) return resolveIdent(sh[1]);
    }
    return { id: null, resolved: true };
  }

  /**
   * listLlmCalls(filter) — the LLM-USE invocation layer (#103): where code issues
   * a completion/chat request to an LLM. Companion to Prompts (authored input);
   * NOT #101 Inference (low-level local generate), NOT Artifacts (load), NOT hooks
   * (shell automation). First cross-language app unit (JS/TS + Python).
   *
   *   Tier A [mechanical] — provider-specific SDK markers (call / client / wrapper).
   *   Tier B [heuristic]  — generic verbs (.invoke/.chat/.complete), gated on a
   *                         LangChain/LlamaIndex or SDK import.
   *   Tier C [heuristic]  — endpoint URLs in string literals (api.anthropic.com,
   *                         /v1/messages, …) — catches raw fetch/requests/axios
   *                         callers that bypass the SDK (CodeExam's remote path).
   *
   * `.md`/`.rst` docs skipped (#102).
   */
  listLlmCalls(filter = null) {
    const tierA = [
      // calls — chat.completions.create BEFORE completions.create (substring).
      { re: /\bmessages\.create\s*\(/,            prov: 'Anthropic', kind: 'call',   m: 'messages.create' },
      { re: /\bmessages\.stream\s*\(/,            prov: 'Anthropic', kind: 'call',   m: 'messages.stream' },
      { re: /\bchat\.completions\.create\s*\(/,   prov: 'OpenAI',    kind: 'call',   m: 'chat.completions.create' },
      { re: /\bcompletions\.create\s*\(/,         prov: 'OpenAI',    kind: 'call',   m: 'completions.create' },
      { re: /\bresponses\.create\s*\(/,           prov: 'OpenAI',    kind: 'call',   m: 'responses.create' },
      { re: /\bgenerate_content\s*\(/,            prov: 'Google',    kind: 'call',   m: 'generate_content' },
      { re: /\bcreate_chat_completion\s*\(/,      prov: 'local',     kind: 'call',   m: 'create_chat_completion' },
      { re: /\bcreate_completion\s*\(/,           prov: 'local',     kind: 'call',   m: 'create_completion' },
      { re: /\bco\.chat\s*\(/,                    prov: 'Cohere',    kind: 'call',   m: 'co.chat' },
      { re: /\bLlamaChatSession\s*\(/,            prov: 'local',     kind: 'call',   m: 'LlamaChatSession', lvc: true },
      { re: /\bllama_chat_apply_template\s*\(/,   prov: 'local',     kind: 'call',   m: 'llama_chat_apply_template' },
      // LM Studio's SDK: the client constructed or imported. In LM Studio's own bundle the bare
      // name sits in dozens of error messages, some inside multi-line templates no quote test
      // can see, so the name alone is not a marker.
      { re: /\bnew\s+LMStudioClient\b|@lmstudio\/sdk|\bimport\b[^;]*\bLMStudioClient\b/, prov: 'LM Studio', kind: 'client', m: 'LMStudioClient', prose: true },
      // clients — NO space before `(` (an instantiation `OpenAI(api_key=…)`),
      // so "OpenAI (Inc.)" in a LICENSE/EULA prose line does NOT match.
      { re: /\b(?:Async)?Anthropic\(/,            prov: 'Anthropic', kind: 'client', m: 'Anthropic()' },
      { re: /\b(?:Async)?OpenAI\(/,               prov: 'OpenAI',    kind: 'client', m: 'OpenAI()' },
      { re: /\bgenai\.GenerativeModel\s*\(/,      prov: 'Google',    kind: 'client', m: 'GenerativeModel()' },
      { re: /\bMistralClient\s*\(/,               prov: 'Mistral',   kind: 'client', m: 'MistralClient()' },
      // wrappers (LangChain / LlamaIndex)
      { re: /\bChat(?:Anthropic|OpenAI|GoogleGenerativeAI|VertexAI|Bedrock|MistralAI|Cohere)\b/, prov: 'LangChain', kind: 'wrapper', m: 'ChatXxx' },
    ];
    const reInvoke = /\.(a?invoke)\s*\(/;
    const reChatComplete = /\.(chat|complete)\s*\(/;
    const reEndpoint = /(api\.anthropic\.com|\/v1\/messages|api\.openai\.com|\/v1\/chat\/completions|generativelanguage\.googleapis\.com|api\.cohere\.ai|api\.mistral\.ai|api\.together\.xyz|api\.groq\.com|(?:localhost|127\.0\.0\.1):11434)/;
    // #345 part B: Ollama. Its port is unconditional (nothing else listens on
    // 11434). Its completion paths are generic route names — CodeExam's own GUI
    // serves routes['/api/chat'] — so they count only in a file that also names
    // Ollama or its port: the same file-level gate shape as tier B's import
    // gates. /api/tags (model listing) and /api/embeddings are not completion
    // requests and are left out, as /v1/embeddings is for OpenAI; on the Ghost
    // Architect index /api/tags alone was 8 health-check sites. LM Studio
    // (:1234) and llama.cpp's server (:8080) are deferred: common dev ports, and
    // their /v1/chat/completions already lists as OpenAI.
    const reOllamaPath = /(\/api\/(?:chat|generate))\b/;
    const reOllamaMarker = /\bollama\b|11434/i;
    const endpointProv = (u) =>
      /11434|\/api\/(?:chat|generate)/.test(u) ? 'Ollama'
      : /anthropic/.test(u) || /v1\/messages/.test(u) ? 'Anthropic'
      : /openai|chat\/completions/.test(u) ? 'OpenAI'
      : /googleapis/.test(u) ? 'Google' : /cohere/.test(u) ? 'Cohere'
      : /mistral/.test(u) ? 'Mistral' : 'other';
    const reDocFile = /\.(?:md|markdown|mdx|rst)$/i;
    const reComment = (t) => t.startsWith('//') || t.startsWith('#') || t.startsWith('*') || t.startsWith('/*');

    // #110 step 1 — literal-only model-identity extraction at the call/client site.
    // Covers `model=` / `model_name=` / `model_id=` / `model_path=` (hosted + HF +
    // llama.cpp) and the positional first string of GenerativeModel()/Llama(). A
    // quoted value is a literal (modelResolved:true); a bare identifier is shown as
    // `<var>` (modelResolved:false) — variable→literal resolution is step 2 (#96
    // resolver). Window: the marker line, extended over following lines only while
    // the call's parens stay open (cap 8 lines), so it can't bleed into the next
    // statement.
    const reModelKw = /\bmodel(?:_name|_id|_path)?\s*[:=]\s*(?:(["'`])([^"'`]+)\1|([A-Za-z_$][\w.$]*))/;
    // #345: JS object shorthand `{ model }` / `{ …, model }` — a variable with no `:`.
    const reModelShorthand = /[{,]\s*model\s*[,}]/;
    const reFirstStr = /\(\s*(["'`])([^"'`]+)\1/;
    const extractModel = (lines, startIdx, marker) => {
      let depth = 0, started = false, buf = lines[startIdx] || '';
      for (const ch of buf) { if (ch === '(') { depth++; started = true; } else if (ch === ')') depth--; }
      if (started && depth > 0) {
        for (let k = startIdx + 1; k < lines.length && k < startIdx + 8; k++) {
          const ln = lines[k] || '';
          buf += ' ' + ln;
          for (const ch of ln) { if (ch === '(') depth++; else if (ch === ')') depth--; }
          if (depth <= 0) break;
        }
      }
      const kw = reModelKw.exec(buf);
      if (kw) {
        if (kw[2] != null) return { model: kw[2].slice(0, 80), modelResolved: true };
        if (kw[3] != null) {
          const lit = this._resolveLiteral(lines, kw[3], startIdx);
          if (lit != null) return { model: lit.slice(0, 80), modelResolved: true };
          // #345: a call expression (`model: getModel()`) is shown as one, so the
          // reader sees a computed id rather than a bare variable name.
          const isCall = new RegExp('\\b' + kw[3].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\(').test(buf);
          return { model: '<' + kw[3] + (isCall ? '()' : '') + '>', modelResolved: false };
        }
      }
      // #345: the shorthand carries the variable `model`; resolve it like any
      // identifier, else disclose it as unresolved. It used to yield {model:null},
      // which listModelsUsed could neither list nor count (#106: disclosed, never
      // silently dropped).
      if (reModelShorthand.test(buf)) {
        const lit = this._resolveLiteral(lines, 'model', startIdx);
        if (lit != null) return { model: lit.slice(0, 80), modelResolved: true };
        return { model: '<model>', modelResolved: false };
      }
      if (marker === 'Llama()' || marker === 'GenerativeModel()') {
        const p = reFirstStr.exec(buf);
        if (p) return { model: p[2].slice(0, 80), modelResolved: true };
      }
      return { model: null, modelResolved: false };
    };

    const out = [];
    for (const [filepath, lines] of this._scanLines()) {
      if (reDocFile.test(filepath)) continue;
      const hasLangchain = lines.some(l => /\b(?:import|from|require)\b/.test(l) && /\b(?:langchain|llama_index|llamaindex|llamaIndex|@langchain)\b/.test(l));
      const hasSDK = lines.some(l => /\b(?:import|from|require)\b/.test(l) && /\b(?:anthropic|openai|cohere|mistralai|generativeai|node-llama-cpp|@anthropic-ai|together|groq)\b/.test(l));
      // llama-cpp-python: `from llama_cpp import Llama; llm = Llama(model_path=…)`.
      // `Llama(` (the instantiation) is the client; gate on the import so it
      // can't collide with an unrelated `Llama` class. (Direct calls `llm(...)`
      // are a generic verb → recall gap, tracked in #98.)
      const hasLlamaCpp = lines.some(l => /\b(?:from|import)\s+llama_cpp\b/.test(l));
      const hasOllama = lines.some(l => reOllamaMarker.test(l));
      // node-llama-cpp: the session object's .prompt( is where the model is asked. A generic
      // method name (inquirer.prompt, click.prompt), so only in a file that names the library.
      const hasNodeLlama = lines.some(l => /node-llama-cpp|\bLlamaChatSession\b|\bLlamaCompletion\b|\bgetLlama\s*\(/.test(l));
      // LM Studio's local server port is a common dev port: only in a file that names LM Studio.
      const hasLmStudio = lines.some(l => /\blm[\s_-]?studio\b/i.test(l));

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const trimmed = line.trimStart();
        if (reComment(trimmed)) continue;
        const push = (kind, prov, tier, marker, tag, lvc) => {
          const { model, modelResolved } = extractModel(lines, i, marker);
          out.push({ name: marker, filepath, line: i + 1, kind, provider: prov, tier, marker, tag, lvc: !!lvc, model, modelResolved, snippet: trimmed.slice(0, 200) });
        };

        // Tier A — provider-specific (first match wins).
        const a = tierA.find(d => { const hit = d.re.exec(line); return hit && !(d.prose && quotedProse(line, hit.index)); });
        if (a) { push(a.kind, a.prov, 'A', a.m, 'mechanical', a.lvc); continue; }
        if (hasNodeLlama) {
          const pm = /\.(prompt(?:WithMeta)?|generateCompletion(?:WithMeta)?)\s*\(/.exec(line);
          if (pm) { push('call', 'local', 'A', pm[1].startsWith('prompt') ? 'session.prompt' : 'generateCompletion', 'mechanical'); continue; }
        }
        if (hasLmStudio) {
          const lm = /(?:localhost|127\.0\.0\.1):1234\b/.exec(line);
          if (lm && !quotedProse(line, lm.index)) { push('endpoint', 'LM Studio', 'C', lm[0], 'heuristic'); continue; }
        }
        // llama-cpp-python client (gated on its import).
        if (hasLlamaCpp && /\bLlama\(/.test(line)) { push('client', 'local', 'A', 'Llama()', 'mechanical'); continue; }
        // Tier B — gated generic verbs.
        if (hasLangchain) { const im = reInvoke.exec(line); if (im) { push('call', 'LangChain', 'B', '.' + im[1], 'heuristic'); continue; } }
        if (hasSDK) { const cm = reChatComplete.exec(line); if (cm) { push('call', 'SDK', 'B', '.' + cm[1], 'heuristic'); continue; } }
        // Tier C — endpoint URLs in string literals (Ollama paths only in a file
        // that carries an Ollama marker, see reOllamaPath).
        const em = reEndpoint.exec(line) || (hasOllama ? reOllamaPath.exec(line) : null);
        if (em) { push('endpoint', endpointProv(em[1]), 'C', em[1], 'heuristic'); continue; }
      }
    }

    let result = out;
    if (filter) {
      const match = makeFilterMatcher(filter);
      result = out.filter(t => match(t.name, t.filepath, t.provider, t.kind, t.marker, t.snippet));
    }
    const kindRank = { 'call': 0, 'client': 1, 'wrapper': 2, 'endpoint': 3 };
    result.sort((a, b) =>
      a.provider.localeCompare(b.provider) || (kindRank[a.kind] - kindRank[b.kind])
      || a.filepath.localeCompare(b.filepath) || a.line - b.line);
    return result;
  }

  /**
   * listTools(filter) — the function-calling / tool layer (#104). `@tool` is
   * LangChain-only; most tools are SCHEMAS (input_schema/inputSchema) and MCP
   * registrations, so three sub-kinds:
   *   tool-def      — @tool / FunctionTool / StructuredTool / input_schema (a tool
   *                   the model can use)
   *   mcp           — setRequestHandler / server.tool / @mcp.tool / McpServer /
   *                   defineChatSessionFunction (node-llama-cpp, library-vs-consumer)
   *   tool-dispatch — tool_use / tool_calls / function_call (handling the model's
   *                   tool request)
   * Generic markers (inputSchema, tools=[…], tool_calls, function_call) are gated
   * on the file being LLM/agent/MCP code. Skips .md/.rst (#102).
   */
  listTools(filter = null) {
    // Tier A — specific, ungated.
    const tierA = [
      { re: /^@(?:tool|tool_plain|function_tool)\b/, kind: 'tool-def', fw: 'LangChain',  m: '@tool' },
      { re: /^@agent\.tool\b/,                       kind: 'tool-def', fw: 'pydantic-ai', m: '@agent.tool' },
      { re: /^@mcp\.tool\b/,                          kind: 'mcp',      fw: 'MCP',        m: '@mcp.tool' },
      { re: /\bStructuredTool\b/,                     kind: 'tool-def', fw: 'LangChain',  m: 'StructuredTool' },
      { re: /\bFunctionTool\b/,                       kind: 'tool-def', fw: 'LangChain/LlamaIndex', m: 'FunctionTool' },
      { re: /\binput_schema\b/,                       kind: 'tool-def', fw: '?',          m: 'input_schema' },  // #119: ambiguous (Anthropic API, MCP, Codex Rust) — not Anthropic-specific
      { re: /\bsetRequestHandler\b/,                  kind: 'mcp',      fw: 'MCP',        m: 'setRequestHandler' },
      { re: /\b(?:ListTools|CallTool)Request(?:Schema)?\b/, kind: 'mcp', fw: 'MCP',       m: 'MCP-request' },
      { re: /\bserver\.tool\s*\(/,                    kind: 'mcp',      fw: 'MCP',        m: 'server.tool' },
      { re: /\bMcpServer\b/,                          kind: 'mcp',      fw: 'MCP',        m: 'McpServer' },
      { re: /\bdefineChatSessionFunction\b/,          kind: 'mcp',      fw: 'node-llama-cpp', m: 'defineChatSessionFunction', lvc: true },
      { re: /\btool_use\b/,                           kind: 'tool-dispatch', fw: 'Anthropic', m: 'tool_use' },
    ];
    // Tier B — generic, gated on fileHasLLM.
    const tierB = [
      { re: /\binputSchema\b/,                        kind: 'tool-def',      fw: 'MCP',    m: 'inputSchema' },
      { re: /\btools\s*[=:]\s*\[/,                    kind: 'tool-def',      fw: '?',      m: 'tools=[]' },
      { re: /\btool_calls\b/,                         kind: 'tool-dispatch', fw: 'OpenAI', m: 'tool_calls' },
      { re: /\bfunction_call\b/,                      kind: 'tool-dispatch', fw: 'OpenAI', m: 'function_call' },
    ];
    const reDocFile = /\.(?:md|markdown|mdx|rst)$/i;
    const reComment = (t) => t.startsWith('//') || t.startsWith('#') || t.startsWith('*') || t.startsWith('/*');

    // Best-effort tool-NAME extraction (a name beats a bare marker like
    // "input_schema"). Covers the real forms: same-line `tools=["Read","Edit"]`
    // / `tools:[noopTool]`; `@tool("name")` or `@tool` → next `def NAME`;
    // multi-line `tools = [ {"name": "internet_search"}, … ]`; and a `"name":`
    // sibling near input_schema/inputSchema. Returns '' if nothing clean.
    const extractToolName = (d, line, lines, i) => {
      const reName = /["']?name["']?\s*:\s*["']([^"']+)["']/;
      if (d.m === '@tool' || d.m === '@agent.tool' || d.m === '@mcp.tool') {
        const am = line.match(/@[\w.]+\(\s*["']([^"']+)["']/);
        if (am) return am[1];
        for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
          const dm = (lines[j] || '').match(/^\s*(?:async\s+)?def\s+(\w+)/);
          if (dm) return dm[1];
        }
        return '';
      }
      if (d.m === 'tools=[]') {
        const inl = line.match(/tools\s*[=:]\s*\[([^\]]+)\]/);
        if (inl && inl[1].trim()) {
          const names = []; const re = /["']([^"'\s,]+)["']|\b([A-Za-z_]\w*)\b/g; let mm;
          while ((mm = re.exec(inl[1])) !== null) { const n = mm[1] || mm[2]; if (n) names.push(n); }
          if (names.length) return names.slice(0, 6).join(', ');
        }
        const names = [];   // multi-line array → collect "name": fields until ]/)
        for (let j = i; j < Math.min(i + 40, lines.length); j++) {
          const nm = (lines[j] || '').match(reName); if (nm) names.push(nm[1]);
          if (j > i && /^\s*[\]\)]/.test(lines[j] || '')) break;
        }
        return names.length ? names.slice(0, 6).join(', ') : '';
      }
      if (d.m === 'input_schema' || d.m === 'inputSchema') {
        for (let j = Math.max(0, i - 4); j < Math.min(i + 5, lines.length); j++) {
          const nm = (lines[j] || '').match(reName); if (nm) return nm[1];
        }
        return '';
      }
      if (d.kind === 'mcp') { const sm = line.match(/["']([A-Za-z_][\w\- ]{1,40})["']/); if (sm) return sm[1]; }
      return '';
    };

    const out = [];
    for (const [filepath, lines] of this._scanLines()) {
      if (reDocFile.test(filepath)) continue;
      const fileHasLLM =
        lines.some(l => /\b(?:anthropic|openai|langchain|llama_index|llamaindex|cohere|mistralai|generativeai|node-llama-cpp|@anthropic-ai|@langchain|modelcontextprotocol|dspy|crewai|autogen|smolagents)\b/i.test(l))
        || lines.some(l => /\b(?:messages\.create|chat\.completions\.create|tool_use|input_schema|setRequestHandler|defineChatSessionFunction)\b/.test(l));

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const trimmed = line.trimStart();
        if (reComment(trimmed)) continue;
        const push = (d, tier, tag) =>
          out.push({ name: extractToolName(d, line, lines, i), filepath, line: i + 1, kind: d.kind, framework: d.fw, tier, marker: d.m, tag, lvc: !!d.lvc, snippet: trimmed.slice(0, 200) });

        const a = tierA.find(d => d.re.test(trimmed));
        if (a) { push(a, 'A', 'mechanical'); continue; }
        if (fileHasLLM) {
          const b = tierB.find(d => d.re.test(trimmed));
          if (b) { push(b, 'B', 'heuristic'); continue; }
        }
      }
    }

    let result = out;
    if (filter) {
      const match = makeFilterMatcher(filter);
      result = out.filter(t => match(t.name, t.filepath, t.framework, t.kind, t.marker, t.snippet));
    }
    const kindRank = { 'tool-def': 0, 'mcp': 1, 'tool-dispatch': 2 };
    result.sort((a, b) =>
      (a.framework || '').localeCompare(b.framework || '') || (kindRank[a.kind] - kindRank[b.kind])
      || a.filepath.localeCompare(b.filepath) || a.line - b.line);
    return result;
  }

  /**
   * listChains(filter) — composition / orchestration (#105). Detects FRAMEWORK
   * primitives (LangChain / LangGraph / DSPy / CrewAI / AutoGen / LlamaIndex).
   * Hand-rolled agent loops (cli.js, openclaw) are structurally invisible and
   * correctly show ~0 — the GUI/CLI carries a SCOPE CAPTION (#106) so a 0 isn't
   * misread as "no agent here". LCEL `|` is mechanically invisible (RunnableSequence
   * catches its compiled form). Three sub-kinds: chain / graph / agent.
   */
  listChains(filter = null) {
    const tierA = [
      { re: /\bLLMChain\b/,             kind: 'chain', fw: 'LangChain', m: 'LLMChain' },
      { re: /\bSequentialChain\b/,      kind: 'chain', fw: 'LangChain', m: 'SequentialChain' },
      { re: /\bConversationChain\b/,    kind: 'chain', fw: 'LangChain', m: 'ConversationChain' },
      { re: /\bRetrievalQA\b/,          kind: 'chain', fw: 'LangChain', m: 'RetrievalQA' },
      { re: /\bcreate_\w*chain\b/,      kind: 'chain', fw: 'LangChain', m: 'create_*_chain' },
      { re: /\bRunnable(?:Sequence|Passthrough|Parallel|Lambda)\b/, kind: 'chain', fw: 'LangChain', m: 'Runnable*' },
      { re: /\bChainOfThought\b/,       kind: 'chain', fw: 'DSPy', m: 'ChainOfThought' },
      { re: /\bdspy\.Module\b/,         kind: 'chain', fw: 'DSPy', m: 'dspy.Module' },
      { re: /\bStateGraph\b/,           kind: 'graph', fw: 'LangGraph', m: 'StateGraph' },
      { re: /\badd_conditional_edges\b/, kind: 'graph', fw: 'LangGraph', m: 'add_conditional_edges' },
      { re: /\bMessagesState\b/,        kind: 'graph', fw: 'LangGraph', m: 'MessagesState' },
      { re: /\bAgentExecutor\b/,        kind: 'agent', fw: 'LangChain', m: 'AgentExecutor' },
      { re: /\bcreate_\w*_agent\b/,     kind: 'agent', fw: 'LangChain', m: 'create_*_agent' },
      { re: /\binitialize_agent\b/,     kind: 'agent', fw: 'LangChain', m: 'initialize_agent' },
      { re: /\b(?:Code|ToolCalling)Agent\b/, kind: 'agent', fw: 'smolagents', m: 'CodeAgent' },
      { re: /\b(?:Assistant|UserProxy)Agent\b/, kind: 'agent', fw: 'AutoGen', m: 'AssistantAgent' },
      { re: /\bGroupChat\b/,            kind: 'agent', fw: 'AutoGen', m: 'GroupChat', gate: 'autogen' },
      { re: /\b(?:ReActAgent|AgentRunner|FunctionAgent)\b/, kind: 'agent', fw: 'LlamaIndex', m: 'ReActAgent' },
      { re: /\bReAct\b/,                kind: 'agent', fw: 'DSPy', m: 'ReAct' },   // case-sensitive ≠ React
    ];
    const reGraphGen = /\badd_(?:node|edge)\s*\(/;          // generic graph terms
    const reAgentGen = /\b(?:Agent|Crew|Task)\s*\(/;        // generic agent ctors
    const reDocFile = /\.(?:md|markdown|mdx|rst)$/i;
    const reComment = (t) => t.startsWith('//') || t.startsWith('#') || t.startsWith('*') || t.startsWith('/*');
    const reAssign = /^(\w+)\s*=/;

    // Hand-rolled agent heuristic (#98): a bespoke agent has no framework
    // primitive — it's a module that LOOPS over an LLM CALL while DISPATCHING
    // tool calls. Detected at FILE level (call + dispatch + loop all present in
    // one file, no framework marker). This is meaningful only when files are
    // real modules — a single minified bundle is degenerate (everything
    // co-occurs), so it needs a bundle-seam-split or multi-file index. One flag
    // per file. Tier C, clearly heuristic.
    const reLoop = /\bwhile\s*\(|\bfor\s*\(|for\s+await|\bdo\s*\{/;
    // SDK calls + raw-HTTP endpoints (#118) — a framework-less agent (Moltbook)
    // calls the LLM via an endpoint URL, which listLlmCalls catches as Tier-C; the
    // hand-rolled gate (call + dispatch + loop) needs to see that as a "call" too.
    const reCall = /\bmessages\.create|chat\.completions\.create|\bcompletions\.create|\.generate\s*\(|create_chat_completion|api\.anthropic\.com|\/v1\/messages|api\.openai\.com|\/v1\/chat\/completions|generativelanguage\.googleapis\.com|api\.cohere\.ai|api\.mistral\.ai|api\.together\.xyz|api\.groq\.com/;
    const reDisp = /\btool_use\b|\btool_calls\b|\bfunction_call\b|\btool_result\b|toolResult/;

    const out = [];
    for (const [filepath, lines] of this._scanLines()) {
      if (reDocFile.test(filepath)) continue;
      const hasLanggraph = lines.some(l => /\b(?:import|from)\s+langgraph\b|\blanggraph\b/.test(l));
      // #151: which agent framework is actually imported here — so the generic
      // `Agent()/Crew()` ctor below is labeled by the framework PRESENT, not a
      // hard-coded brand. (Previously every Agent( in any agent-framework file
      // was tagged CrewAI — 372 false CrewAI labels in openai-agents-python.)
      const AGENT_FW = [
        [/\bcrewai\b/i, 'CrewAI'], [/\bopenai[._-]?agents\b/i, 'OpenAI-Agents'],
        [/\bllama_index\b/i, 'LlamaIndex'], [/\bpydantic_ai\b/i, 'PydanticAI'],
        [/\bsmolagents\b/i, 'smolagents'], [/\b(?:autogen|pyautogen|ag2)\b/i, 'AutoGen'],
      ];
      const agentFwNames = AGENT_FW.filter(([re]) => lines.some(l => re.test(l))).map(([, n]) => n);
      const hasAgentFw = agentFwNames.length > 0;
      const agentFwLabel = hasAgentFw ? agentFwNames.join('/') : '?';
      // #120: GroupChat collides with messaging "group chat" (OpenClaw/Feishu) —
      // gate that marker on an autogen import in-file.
      const hasAutogen = lines.some(l => /\b(?:import|from|require)\b/i.test(l) && /\b(?:autogen|pyautogen|ag2)\b/i.test(l));
      let frameworkInFile = false;

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const trimmed = line.trimStart();
        if (reComment(trimmed)) continue;
        const nameOf = (m) => { const am = trimmed.match(reAssign); return am ? am[1] : m; };
        const push = (kind, fw, tier, m, tag) =>
          out.push({ name: nameOf(m), filepath, line: i + 1, kind, framework: fw, tier, marker: m, tag, snippet: trimmed.slice(0, 200) });

        const a = tierA.find(d => d.re.test(line) && !(d.gate === 'autogen' && !hasAutogen));
        if (a) { frameworkInFile = true; push(a.kind, a.fw, 'A', a.m, 'mechanical'); continue; }
        if (hasLanggraph && reGraphGen.test(line)) { frameworkInFile = true; push('graph', 'LangGraph', 'B', 'add_node/edge', 'heuristic'); continue; }
        if (hasAgentFw && reAgentGen.test(line)) { frameworkInFile = true; push('agent', agentFwLabel, 'B', 'Agent()/Crew()', 'heuristic'); continue; }
      }

      // Hand-rolled agent pass — file-level co-occurrence, non-framework files only.
      if (!frameworkInFile) {
        let callLine = -1, hasDisp = false, hasLoop = false;
        for (let i = 0; i < lines.length; i++) {
          const l = lines[i] || '';
          if (callLine < 0 && reCall.test(l)) callLine = i;
          if (!hasDisp && reDisp.test(l)) hasDisp = true;
          if (!hasLoop && reLoop.test(l)) hasLoop = true;
        }
        if (callLine >= 0 && hasDisp && hasLoop) {
          out.push({ name: 'hand-rolled agent', filepath, line: callLine + 1, kind: 'agent', framework: 'hand-rolled', tier: 'C', marker: 'call+dispatch+loop', tag: 'heuristic', snippet: (lines[callLine] || '').trimStart().slice(0, 200) });
        }
      }
    }

    let result = out;
    if (filter) {
      const match = makeFilterMatcher(filter);
      result = out.filter(t => match(t.name, t.filepath, t.framework, t.kind, t.marker, t.snippet));
    }
    const kindRank = { 'chain': 0, 'graph': 1, 'agent': 2 };
    result.sort((a, b) =>
      (a.framework || '').localeCompare(b.framework || '') || (kindRank[a.kind] - kindRank[b.kind])
      || a.filepath.localeCompare(b.filepath) || a.line - b.line);
    return result;
  }

  /**
   * listEmbeddings(filter) — Embeddings & Vector Search (#109). RAG-AGNOSTIC: a
   * general capability (semantic search, clustering, dedup, recommendation), not
   * RAG-only. RAG = this cell's `search`/`vector-store` + #103 LLM call,
   * co-occurring (a derived Phase-2 signal, not detected here). Five sub-kinds:
   *   embedding / vector-store / search / chunking / distance.
   * Distance measures are co-occurrence-gated on an embedding/vector marker
   * (sklearn euclidean ×486 / transformers dot_product ×66 are clustering/
   * attention, NOT this). `.encode`/`Chroma`/`.query` gated. Skips .md/.rst (#102).
   */
  listEmbeddings(filter = null) {
    const tierA = [
      // embedding (any purpose) — idArg: which call arg carries the model id.
      { re: /\bOpenAIEmbeddings\b/,        kind: 'embedding', fw: 'OpenAI', m: 'OpenAIEmbeddings', idArg: 'model' },
      { re: /\bHuggingFaceEmbeddings\b/,   kind: 'embedding', fw: 'HF', m: 'HuggingFaceEmbeddings', idArg: 'model_name' },
      { re: /\bCohereEmbeddings\b/,        kind: 'embedding', fw: 'Cohere', m: 'CohereEmbeddings', idArg: 'model' },
      { re: /\bSentenceTransformer\b/,     kind: 'embedding', fw: 'sentence-transformers', m: 'SentenceTransformer', idArg: 'pos' },
      { re: /\bembed_query\b/,             kind: 'embedding', fw: 'LangChain', m: 'embed_query' },
      { re: /\bembed_documents\b/,         kind: 'embedding', fw: 'LangChain', m: 'embed_documents' },
      { re: /\bembeddings\.create\b/,      kind: 'embedding', fw: 'OpenAI', m: 'embeddings.create', idArg: 'model' },
      // Other providers' embedding classes, by the frameworks' naming (LangChain XEmbeddings,
      // LlamaIndex XEmbedding). A fixed provider list, not any \w+Embeddings: in a model
      // library BertEmbeddings is a layer, not a call to an embedding model.
      { re: /\b(?:AzureOpenAI|Bedrock|VertexAI|GoogleGenerativeAI|MistralAI|Voyage(?:AI)?|Nomic|Jina|Ollama|LlamaCpp|FastEmbed|Together|Fireworks|GPT4All|Gemini)Embeddings?\b/, kind: 'embedding', fw: '?', m: 'XEmbeddings', own: true, idArg: 'model|model_name' },
      { re: /\b(?:OpenAI|HuggingFace|Cohere)Embedding\b/, kind: 'embedding', fw: 'LlamaIndex', m: 'XEmbedding', own: true, idArg: 'model|model_name' },
      { re: /\bget_text_embedding(?:_batch)?\b|\bget_query_embedding\b/, kind: 'embedding', fw: 'LlamaIndex', m: 'get_text_embedding' },
      { re: /\bembed_content\b|\bembedContent\b/, kind: 'embedding', fw: 'Google', m: 'embed_content', idArg: 'model' },
      { re: /\bembedMany\b/,               kind: 'embedding', fw: 'AI SDK', m: 'embedMany', idArg: 'model' },
      // Local runtimes (#embeddings-detector-local-models): an air-gapped codebase embeds
      // with these, and none was in the table.
      { re: /\bcreateEmbeddingContext\b/,  kind: 'embedding', fw: 'node-llama-cpp', m: 'createEmbeddingContext' },
      { re: /\bgetEmbeddingFor\b/,         kind: 'embedding', fw: 'node-llama-cpp', m: 'getEmbeddingFor' },
      { re: /\bllama_get_embeddings(?:_ith|_seq)?\b|\bllama_set_embeddings\b/, kind: 'embedding', fw: 'llama.cpp', m: 'llama_get_embeddings' },
      { re: /\bcreate_embedding\b/,        kind: 'embedding', fw: 'llama.cpp', m: 'create_embedding' },
      { re: /\bollama\.embed(?:dings)?\b/, kind: 'embedding', fw: 'Ollama', m: 'ollama.embed', idArg: 'model' },
      { re: /\/api\/embed(?:dings)?\b/,    kind: 'embedding', fw: 'Ollama', m: '/api/embed', str: true },
      { re: /\/v1\/embeddings\b/,          kind: 'embedding', fw: 'OpenAI-compatible', m: '/v1/embeddings', str: true },
      { re: /\bpipeline\s*\(\s*["']feature-extraction["']/, kind: 'embedding', fw: 'HF', m: 'feature-extraction', str: true },
      { re: /\bfastembed\b.*\bTextEmbedding\b|\bTextEmbedding\s*\(/, kind: 'embedding', fw: 'fastembed', m: 'TextEmbedding', idArg: 'model_name|pos' },
      // vector-store — idArg: the index/collection name where the ctor takes one.
      { re: /\bFAISS\b/,                   kind: 'vector-store', fw: 'FAISS', m: 'FAISS' },
      { re: /\bPinecone\b/,                kind: 'vector-store', fw: 'Pinecone', m: 'Pinecone', idArg: 'index_name' },
      { re: /\bQdrant\b/,                  kind: 'vector-store', fw: 'Qdrant', m: 'Qdrant', idArg: 'collection_name' },
      { re: /\bWeaviate\b/,                kind: 'vector-store', fw: 'Weaviate', m: 'Weaviate', idArg: 'index_name|class_name' },
      { re: /\bMilvus\b/,                  kind: 'vector-store', fw: 'Milvus', m: 'Milvus', idArg: 'collection_name|collection' },
      { re: /\bLanceDB\b/,                 kind: 'vector-store', fw: 'LanceDB', m: 'LanceDB' },
      { re: /\bpgvector\b/,                kind: 'vector-store', fw: 'pgvector', m: 'pgvector' },
      { re: /\bVectorStore\b/,            kind: 'vector-store', fw: '?', m: 'VectorStore' },  // #151: generic base name (OpenAI/LangChain/LlamaIndex/custom) — don't claim LangChain
      { re: /\bIndexFlat(?:L2|IP)\b/,      kind: 'vector-store', fw: 'FAISS', m: 'IndexFlat' },
      // search / retrieval
      { re: /\bsimilarity_search(?:_with_score)?\b/, kind: 'search', fw: 'LangChain', m: 'similarity_search' },
      { re: /\bmax_marginal_relevance_search\b/,     kind: 'search', fw: 'LangChain', m: 'mmr_search' },
      { re: /\bas_retriever\b/,            kind: 'search', fw: 'LangChain', m: 'as_retriever' },
      { re: /\bsemantic_search\b/,         kind: 'search', fw: '?', m: 'semantic_search' },
      // rerankers: a second-stage relevance model over retrieved candidates
      { re: /\bCrossEncoder\b/,            kind: 'search', fw: 'rerank', m: 'CrossEncoder', idArg: 'pos' },
      { re: /\bcreateRankingContext\b/,    kind: 'search', fw: 'rerank', m: 'createRankingContext' },
      { re: /\brerank\s*\(/,               kind: 'search', fw: 'rerank', m: 'rerank' },
      // chunking (RAG-flavored document prep)
      { re: /\b(?:Recursive)?CharacterTextSplitter\b/, kind: 'chunking', fw: 'LangChain', m: 'TextSplitter' },
      { re: /\bTokenTextSplitter\b/,       kind: 'chunking', fw: 'LangChain', m: 'TokenTextSplitter' },
      { re: /\bsplit_documents\b/,         kind: 'chunking', fw: 'LangChain', m: 'split_documents' },
      { re: /\bsplit_text\b/,              kind: 'chunking', fw: 'LangChain', m: 'split_text' },
      { re: /\bchunk_overlap\b/,           kind: 'chunking', fw: '?', m: 'chunk_overlap' },
    ];
    // An embedding model named in a string, by file or id: the families that are embedding
    // models by name. Lower precedence than a call marker on the same line, whose own id
    // argument usually carries the same name.
    const reEmbModel = /(["'`])([\w./:@-]*(?:nomic-embed|jina-embeddings?-|jina-clip|bge-(?:small|base|large|m3)|(?:multilingual-)?e5-(?:small|base|large|mistral)|gte-(?:small|base|large|multilingual|Qwen)|all-MiniLM|all-mpnet|paraphrase-(?:multilingual-)?(?:MiniLM|mpnet)|text-embedding-(?:3|ada|00\d)|embeddinggemma|Qwen3-Embedding|mxbai-embed|snowflake-arctic-embed|voyage-(?:\d|code|large|lite)|embed-(?:english|multilingual)-|coderankembed|codesage-|granite-embedding|embed-text-v\d)[\w.:-]*)\1/i;
    // Is position at of the line inside quoted prose? A marker word in a help line, a
    // message or a docstring names the thing; it is not a use of it. A string that is one
    // token ("pgvector" as a config value, a name in an export list) is not prose and counts.
    const inProse = quotedProse;
    // One cheap test for "any marker at all on this line", so the per-marker scan runs on few lines.
    const reAnyMarker = new RegExp(tierA.map((d) => d.re.source).join('|'));
    // First match of a marker that is code, not quoted prose (endpoint and model-id markers are strings by nature).
    // In a notebook indexed as raw JSON (any index built before 2026-12-23) every code line is
    // itself a JSON string, so the prose test does not apply there. A notebook converted to its
    // code at build (notebook.js) is ordinary source and gets the test like any .py file.
    let proseApplies = true;
    const codeMatch = (d, line) => {
      if (d.str || !proseApplies) return d.re.exec(line);
      const g = d.reG || (d.reG = new RegExp(d.re.source, d.re.flags.includes('g') ? d.re.flags : d.re.flags + 'g'));
      g.lastIndex = 0;
      let m;
      while ((m = g.exec(line))) { if (!inProse(line, m.index)) return m; if (m[0].length === 0) g.lastIndex++; }
      return null;
    };
    const embDefs = tierA.filter((d) => d.kind === 'embedding');
    const vecDefs = tierA.filter((d) => d.kind === 'vector-store').concat([{ re: /\bchromadb\b/ }]);
    const reEncode = /\.encode\s*\(/;
    const reChroma = /\bChroma\b|\bchromadb\b/;
    // .search( with a regex literal is String.prototype.search, not a vector search.
    const reVecOp = /\.query\s*\(|\.search\s*\((?!\s*\/)|\.upsert\s*\(/;
    // Distance measures are co-occurrence-gated (below), so the set can be
    // comprehensive without FP risk — these are heavily used in plain ML
    // (clustering/classification), but only count alongside an embedding/vector
    // marker. cityblock = Manhattan (scipy); centroid is clustering-flavored.
    const reDistance = /\bcosine_similarity\b|\bcosine_distance\b|\beuclidean(?:_distance)?\b|\bdot_product\b|\binner_product\b|\bmanhattan\b|\bcityblock\b|\bjaccard\b|\bminkowski\b|\bhamming\b|\bchebyshev\b|\bmahalanobis\b|\bcentroid\b|\bl2_distance\b|\bdistance_metric\b|\bmetric\s*=\s*["']cosine/;
    const reDocFile = /\.(?:md|markdown|mdx|rst)$/i;
    const reComment = (t) => t.startsWith('//') || t.startsWith('#') || t.startsWith('*') || t.startsWith('/*');

    const out = [];
    for (const [filepath, lines] of this._scanLines()) {
      if (reDocFile.test(filepath)) continue;
      proseApplies = !isNotebookFile(filepath) || isConvertedNotebookLines(lines);
      const hasST = lines.some(l => /\b(?:import|from)\s+sentence_transformers\b/.test(l));
      const hasChromadb = lines.some(l => /\bchromadb\b/i.test(l) || (/\b(?:import|from)\b/.test(l) && /\bChroma\b/.test(l)));
      const embFound = lines.some(l => l && ((reAnyMarker.test(l) && embDefs.some(d => codeMatch(d, l))) || reEmbModel.test(l)));
      const vecFound = lines.some(l => l && (reAnyMarker.test(l) || /chromadb/.test(l)) && vecDefs.some(d => codeMatch(d, l)));

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const trimmed = line.trimStart();
        if (reComment(trimmed)) continue;
        const push = (kind, fw, tier, m, tag, id = null, resolved = true) =>
          out.push({ name: m, filepath, line: i + 1, kind, framework: fw, tier, marker: m, tag, id, resolved, snippet: trimmed.slice(0, 200) });

        let mm = null;
        const a = reAnyMarker.test(line) ? tierA.find(d => (mm = codeMatch(d, line))) : null;
        if (a) {
          let id = null, resolved = true;
          if (a.idArg) ({ id, resolved } = this._extractCallId(line, mm.index + mm[0].length, lines, i, a.idArg));
          // A provider-list marker reports the class it matched (BedrockEmbeddings), not the pattern's name.
          push(a.kind, a.fw, 'A', a.own ? mm[0] : a.m, 'mechanical', id, resolved); continue;
        }
        const em = reEmbModel.exec(line);
        if (em) { push('embedding', '?', 'A', 'embedding-model', 'mechanical', em[2], true); continue; }
        // Tier B gated
        if (hasST && reEncode.test(line)) { push('embedding', 'sentence-transformers', 'B', '.encode', 'heuristic'); continue; }
        if (hasChromadb && reChroma.test(line)) {
          const mm = reChroma.exec(line);
          const { id, resolved } = this._extractCallId(line, mm.index + mm[0].length, lines, i, 'collection_name');
          push('vector-store', 'Chroma', 'B', 'Chroma', 'heuristic', id, resolved); continue;
        }
        if (vecFound && reVecOp.test(line)) { push('search', '?', 'B', 'query/search', 'heuristic'); continue; }
        // Tier C — distance, co-occurrence-gated on an embedding/vector marker
        if ((embFound || vecFound) && reDistance.test(line)) {
          const dm = (line.match(reDistance) || ['distance'])[0].trim();
          push('distance', '?', 'C', dm.slice(0, 20), 'heuristic'); continue;
        }
      }
    }

    let result = out;
    if (filter) {
      const match = makeFilterMatcher(filter);
      result = out.filter(t => match(t.name, t.filepath, t.framework, t.kind, t.marker, t.snippet));
    }
    const kindRank = { 'embedding': 0, 'vector-store': 1, 'search': 2, 'chunking': 3, 'distance': 4 };
    result.sort((a, b) =>
      (kindRank[a.kind] - kindRank[b.kind]) || (a.framework || '').localeCompare(b.framework || '')
      || a.filepath.localeCompare(b.filepath) || a.line - b.line);
    return result;
  }

  /**
   * _listDeclaredModelLiterals() — #345 part A: model-shaped string literals in
   * code, independent of any call site. Feeds the `declared` cell of
   * listModelsUsed. Reported by Ernst Wisner (Ghost Architect): a config object
   * set `model: 'qwen3-coder:30b'` and a getter fell back to `'claude-sonnet-4-6'`,
   * and `models_used` saw neither; CodeExam's own src/ had ten such literals.
   *
   * Gate = the literal's SHAPE, not the slot it is assigned to (slot names vary —
   * `M`, `engine`, an array — and the ids are distinctive): a known family prefix
   * followed by a version (`claude-sonnet-4-6`, `gpt-4o-mini`, `gemma3`,
   * `qwen3-coder:30b`), one of the digitless hosted ids (`gemini-pro`,
   * `mistral-large-latest`, `command-r-plus`), or a weights file (`.gguf` /
   * `.safetensors` / `.onnx` / `.ckpt`; `.pt` / `.pth` / `.bin` only with a model
   * word in the name). Whitespace, a template hole, a glob or an operator char
   * means prose or code, not an id. Package names (`node-llama-cpp`,
   * `llama_index`) and the bare family word (`gpt`) fail the version rule.
   * Comment lines and docstring openers are skipped, `.md`/`.rst` skipped, as in
   * the other cells.
   *
   * The assignment context on the line is a MARKER on the site, not a
   * precondition: `assigned:defaultModel`, `fallback:model`, `literal`.
   *
   * Access is inferred from the shape, and the CLI caption says so: an Ollama
   * `name:tag` or a weights file is local; claude / gpt / o-series / gemini /
   * mistral / mixtral / deepseek / command-r / text-embedding ids are api; the
   * open-weight families (llama / qwen / gemma / phi) without a tag are local.
   * A hosted llama (Groq, Together) is the known miss.
   */
  _listDeclaredModelLiterals() {
    const reDocFile = /\.(?:md|markdown|mdx|rst)$/i;
    const reComment = (t) => t.startsWith('//') || t.startsWith('#') || t.startsWith('*') || t.startsWith('/*')
      || t.startsWith('"""') || t.startsWith("'''");
    const reLiteral = /(["'`])((?:\\.|(?!\1)[^\\\r\n])*)\1/g;
    const reFamily = /^(?:claude|gpt|gemini|gemma|qwen|llama|mistral|mixtral|deepseek|phi|command-r|text-embedding|o[134])(?=[-_.:\d]|$)/i;
    const reDigitless = /^(?:gemini-(?:pro|ultra|flash)(?:-[a-z]+)?|mistral-(?:large|medium|small|tiny)(?:-latest)?|command-r(?:-plus)?|claude-instant(?:-[a-z]+)?)$/i;
    const reApiFamily = /^(?:claude|gpt|o[134]|gemini|mistral|mixtral|deepseek|command-r|text-embedding)(?=[-_.:\d]|$)/i;
    const reWeights = /\.(?:gguf|safetensors|onnx|ckpt)$/i;
    const reWeightsWeak = /\.(?:pt|pth|bin)$/i;
    const reModelWord = /(?:model|weights?|adapter|checkpoint|ckpt|ggml|gguf|lora|pytorch|safetensors?)/i;
    const reSlot = /([A-Za-z_$][\w.$]*)["']?\s*[:=]\s*$/;      // `model:`, `"model":`, `model =`
    const reFallback = /([A-Za-z_$][\w.$]*)\s*(?:\|\||\?\?)\s*$/;
    const shapeOf = (s) => {
      if (!s || s.length > 80 || /[\s*${}()<>|;,=]/.test(s)) return null;
      if (/[-_.:]$/.test(s)) return null;                     // a prefix used for matching (`claude-opus-4-7-`), not an id
      const base = s.split(/[\\/]/).pop();
      if (reWeights.test(s) || (reWeightsWeak.test(s) && reModelWord.test(base))) return 'local';
      if (/[\\/]/.test(s)) return null;                       // a path that is not a weights file
      if (!reFamily.test(s)) return null;
      if (!(/\d/.test(s) || reDigitless.test(s))) return null;
      if (s.includes(':')) return 'local';                    // Ollama name:tag
      return reApiFamily.test(s) ? 'api' : 'local';
    };
    const out = [];
    for (const [filepath, lines] of this._scanLines()) {
      if (reDocFile.test(filepath)) continue;
      // In a JSON data file a quoted KEY is a name, not a declared value: a
      // token-statistics catalog keyed by words like `gpt2` / `llama3` is not a
      // list of models (CodeExam's own src/CE_cross_corpus_vocab_catalog.json).
      // A JSON VALUE (`"model": "claude-sonnet-4-6"`) is the config default the
      // cell exists for.
      const isJson = /\.jsonl?$/i.test(filepath);
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const trimmed = line.trimStart();
        if (reComment(trimmed)) continue;
        reLiteral.lastIndex = 0;
        let m;
        while ((m = reLiteral.exec(line)) !== null) {
          const access = shapeOf(m[2]);
          if (!access) continue;
          if (isJson && /^\s*:/.test(line.slice(m.index + m[0].length))) continue;
          const before = line.slice(0, m.index);
          let marker = 'literal', s;
          if ((s = reSlot.exec(before))) marker = 'assigned:' + s[1].split('.').pop();
          else if ((s = reFallback.exec(before))) marker = 'fallback:' + s[1].split('.').pop();
          out.push({ id: m[2], access, marker, filepath, line: i + 1 });
        }
      }
    }
    return out;
  }

  /**
   * listModelsUsed(filter) — #110 step 3 capstone. A PROJECTION (not a marker
   * scan): harvests the model ids the per-cell detectors already extracted (step
   * 2), dedupes by id, and tags each api (hosted) vs local (loaded). Distinct from
   * listModels (#84, models DEFINED via class inheritance) — this is models USED.
   *
   *   - LLM-calls   `model`  → api, or local when provider==='local' / 'Ollama'.
   *   - Artifacts   `path`   → local (loaded weights: from_pretrained/GGUF).
   *   - Embeddings  `id`     → api for OpenAI/Cohere, local for ST/HF (kind
   *                           'embedding' only — vector-store names aren't models).
   *   - Inference   `id`     → local (pipeline model).
   *   - Declared    `id`     → #345: a model-shaped literal no call site consumed
   *                           (config default, `|| 'id'` fallback, candidate list);
   *                           access inferred from the id's shape. Declared, not
   *                           necessarily called — the caption says so.
   *
   * Only RESOLVED ids enter the deduped list; unresolved `<var>` sites are counted
   * and exposed as `result.unresolved` (#106 — disclosed, never silently dropped).
   * Returns the deduped array with `.unresolved` (count) attached.
   */
  listModelsUsed(filter = null) {
    this._ensureFunctionIndex();
    // Enclosing function for a (file, line) — innermost match — for the #115
    // drill-down (model → sites with function names → source).
    const funcAt = (fp, line) => {
      const funcs = (this.functionIndex && this.functionIndex[fp]) || {};
      let best = null, bestSpan = Infinity;
      for (const [name, info] of Object.entries(funcs)) {
        if (info.start <= line && line <= info.end && (info.end - info.start) < bestSpan) {
          bestSpan = info.end - info.start; best = info.base_name || name;
        }
      }
      return best;
    };

    const raw = [];
    const isUnresolved = (id, resolved) => resolved === false || (typeof id === 'string' && id.startsWith('<'));
    // Basename filesystem paths so ./models/x.gguf and x.gguf dedupe to one model;
    // HF hub ids (org/model) stay whole.
    const modelKey = (id) => {
      const looksPath = /^(?:\.{1,2}[\\/]|[\\/]|[A-Za-z]:[\\/])/.test(id)
        || /[\\/][^\\/]*\.(?:gguf|safetensors|onnx|ckpt|pth|pt|bin|h5)$/i.test(id);
      return looksPath ? (id.split(/[\\/]/).pop() || id) : id;
    };
    // Not every artifact is a MODEL — the artifacts cell also loads/saves
    // optimizer state, vocab, training args, configs, and bare suffixes. Gate
    // the projection so "models used" stays models, not all artifacts.
    const looksLikeModel = (id) => {
      if (!id || /[\s*{}=]/.test(id)) return false;            // prose / glob / template / kwarg fragment
      if (!/[a-z0-9]/i.test(id)) return false;                 // punctuation-only ("…")
      // #206: method-call templates captured from comments/docstrings
      // (`AutoModelForCausalLM.from_pretrained()`) and minified / regex / shell
      // fragments (`,.H5`, `&.Pt`) are not concrete models — a real model id or
      // path never contains call parens or these punctuation chars. (`<var>`
      // unresolved sites use `<…>`, which is intentionally NOT in this set so
      // they stay disclosed via result.unresolved — see #106.)
      if (/[(),;&|]/.test(id)) return false;
      // dotted method-reference captured as an id (`transformers.AutoConfig.from_pretrained`,
      // `x.save_pretrained`) — that's the call site, not a model. No real model id
      // or path ends in one of these HF/PyTorch method names.
      if (/\.(?:from_pretrained|save_pretrained|from_config|from_single_file|load_state_dict|state_dict)$/i.test(id)) return false;
      if (/^(?:cpu|cuda|mps|gpu|auto|none)(?::\d+)?$/i.test(id)) return false;   // device strings
      const base = id.split(/[\\/]/).pop();
      if (/^\./.test(base)) return false;                      // bare suffix (.bin, .h5) — on the BASENAME, so ./relative/paths survive
      if (/^(?:model|optimizer|scheduler|output|data|checkpoint|state|weights|none|client)$/i.test(base)) return false;  // bare generic word (client: never a model id; also CE's own Llama()-marker self-match)
      if (/\b(?:optimizer|scheduler|training_args|trainer_state|tokenizer|special_tokens|vocab|merges|corpus|rng_state|config)\b/i.test(base)) return false;  // non-model artifact files
      if (/extra_state$/i.test(base)) return false;            // #206: PyTorch state_dict reserved key (`_extra_state`)
      // #119: a bare .bin is a generic binary (test fixtures / blobs — file.bin,
      // x.bin, out.bin). Count it as a model only if the name carries a model
      // signal. Model-specific extensions (.gguf/.onnx/.safetensors/.ckpt/.pth/.h5)
      // are trusted as-is (handled above / kept).
      if (/\.bin$/i.test(base) && !/(?:model|weights?|adapter|checkpoint|ckpt|ggml|gguf|lora|pytorch|safetensors?)/i.test(base.replace(/\.bin$/i, ''))) return false;
      return true;
    };
    const add = (id, resolved, access, cell, marker, filepath, line) => {
      const unres = isUnresolved(id, resolved);
      // #345: an unresolved `<var>` / `<call()>` is a disclosure, not a model id —
      // it is counted, never listed, so the model-shape gate does not apply to it
      // (`<getModel()>` carries parens that would otherwise reject it).
      if (unres ? !id : !looksLikeModel(id)) return;
      raw.push({ id, unresolved: unres, access, cell, marker, filepath, line, family: unres ? null : weightsFamily(id) });
    };

    for (const t of this.listLlmCalls())
      add(t.model, t.modelResolved, (t.provider === 'local' || t.provider === 'Ollama' || t.provider === 'LM Studio') ? 'local' : 'api', 'llm-call', t.marker, t.filepath, t.line);
    for (const a of this.listArtifacts())
      add(a.path, a.pathResolved, 'local', 'artifact', a.marker, a.filepath, a.line);
    for (const e of this.listEmbeddings())
      if (e.kind === 'embedding')
        // Access: the provider's own SDK is api; for a model named in a string or reached
        // through a generic marker, the hosted embedding families are api and the rest
        // (a GGUF file, a Hugging Face id, a local runtime) local.
        add(e.id, e.resolved, (e.framework === 'OpenAI' || e.framework === 'Cohere' || e.framework === 'Google'
          || /(?:^|[:/])(?:text-embedding-|voyage-|embed-(?:english|multilingual)-|gemini-embedding|amazon\.titan-embed|cohere\.embed)/i.test(e.id || '')) ? 'api' : 'local',
          'embedding', e.marker, e.filepath, e.line);
    for (const inf of this.listInference())
      add(inf.id, inf.resolved, 'local', 'inference', inf.marker, inf.filepath, inf.line);

    // #345 part A — the `declared` cell: model-shaped literals anywhere in code
    // (config defaults, `|| 'id'` fallbacks, candidate lists). Declared is not
    // called; the caption says so. A literal that a call cell already resolved
    // to the same model on the same line is that call's id, not a second site.
    const resolvedAt = new Map();
    for (const r of raw) {
      if (r.unresolved) continue;
      const k = r.filepath + ':' + r.line;
      if (!resolvedAt.has(k)) resolvedAt.set(k, new Set());
      resolvedAt.get(k).add(modelKey(r.id));
    }
    for (const d of this._listDeclaredModelLiterals()) {
      const seen = resolvedAt.get(d.filepath + ':' + d.line);
      if (seen && seen.has(modelKey(d.id))) continue;
      add(d.id, true, d.access, 'declared', d.marker, d.filepath, d.line);
    }

    const unresolved = raw.filter(r => r.unresolved).length;

    const byId = new Map();
    for (const r of raw) {
      if (r.unresolved) continue;                 // only concrete ids dedupe into models
      const key = modelKey(r.id);
      let m = byId.get(key);
      if (!m) { m = { model: key, access: r.access, cells: new Set(), sites: [], count: 0 }; byId.set(key, m); }
      if (m.access !== r.access) m.access = 'mixed';
      if (r.family && !m.family) m.family = r.family;
      m.cells.add(r.cell);
      m.sites.push({ filepath: r.filepath, line: r.line, marker: r.marker, cell: r.cell, function: funcAt(r.filepath, r.line) });
      m.count++;
    }

    // Model families the Multimodal cell names (Whisper, CLIP, ResNet): word matches with no
    // model id. A family joins the concrete model that carries it (the weights file whose
    // family it is, or an id containing the word) as a second cell; otherwise it is one row
    // for the family, marked familyOnly, access '?' unless the family is hosted only. A site
    // is offered only where the family is used as code (familyUsedAsCode): a help line that
    // lists "CLIP/ViT/ResNet" and a message that mentions Whisper name it, they do not use it.
    {
      const norm = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const HOSTED_ONLY = new Set(['DALL-E', 'Imagen', 'Midjourney']);
      const byFamily = new Map();
      for (const t of this.listMultimodal()) {
        if (!t.isModel || !t.asCode) continue;
        if (!byFamily.has(t.family)) byFamily.set(t.family, []);
        byFamily.get(t.family).push(t);
      }
      for (const [fam, sites] of byFamily) {
        const key = norm(fam);
        let host = null;
        for (const m of byId.values()) {
          if (!(norm(m.family) === key || norm(m.model).includes(key))) continue;
          if (!host || m.count > host.count) host = m;
        }
        if (!host) {
          host = { model: fam, access: HOSTED_ONLY.has(fam) ? 'api' : '?', cells: new Set(), sites: [], count: 0, familyOnly: true };
          byId.set('family:' + key, host);
        }
        const have = new Set(host.sites.map(x => x.filepath + ':' + x.line));
        for (const t of sites) {
          const k = t.filepath + ':' + t.line;
          if (have.has(k)) continue;
          have.add(k);
          host.cells.add('multimodal');
          host.sites.push({ filepath: t.filepath, line: t.line, marker: t.marker, cell: 'multimodal', function: funcAt(t.filepath, t.line) });
          host.count++;
        }
      }
    }

    let result = [...byId.values()].map(m => ({ model: m.model, family: m.family || null, familyOnly: !!m.familyOnly, access: m.access, cells: [...m.cells], count: m.count, sites: m.sites }));
    if (filter) {
      const match = makeFilterMatcher(filter);
      result = result.filter(m => match(m.model, m.access, m.cells.join(','), m.family || ''));
    }
    const accessRank = { api: 0, local: 1, mixed: 2, '?': 3 };
    result.sort((a, b) =>
      (accessRank[a.access] - accessRank[b.access]) || (b.count - a.count) || a.model.localeCompare(b.model));
    result.unresolved = unresolved;
    return result;
  }

  /**
   * listStructuredOutput(filter) — the output-shaping LLM-use cell (#117): how the
   * code constrains an LLM's OUTPUT. Output-dual of Prompts; distinct from Tools
   * (#104, what the model can DO). Four sub-kinds:
   *   schema      — with_structured_output(Schema) / response_model=Schema (the
   *                 schema NAME is extracted as the identity)
   *   format      — response_format= / "json_object"|"json_schema" (API JSON mode)
   *   parser      — Pydantic/Json/Structured/OutputFixing OutputParser
   *   constrained — outlines / guidance (constrained decoding), gated on import
   * Bare BaseModel/Zod are NOT counted (1506 BaseModel in langchain alone). .md
   * skipped (#102).
   */
  listStructuredOutput(filter = null) {
    const reDocFile = /\.(?:md|markdown|mdx|rst)$/i;
    const reComment = (t) => t.startsWith('//') || t.startsWith('#') || t.startsWith('*') || t.startsWith('/*');
    const reWSO = /\bwith_structured_output\s*\(/;
    const reRespModel = /\bresponse_model\s*=\s*(?:["'`]([^"'`]+)["'`]|([A-Za-z_$][\w.$]*))/;
    const reRespFormat = /\bresponse_format\s*[=:]/;
    const reJsonMode = /["']json_object["']|["']json_schema["']/;
    const reParser = /\b(Pydantic|Json|Structured|OutputFixing)OutputParser\b/;
    const reConstrained = /\b(outlines|guidance)\s*[.(]/;
    // Grammar-constrained output of the local runtimes: the model can only emit what the
    // grammar (often compiled from a JSON schema) allows.
    const reGrammar = /\b(createGrammarForJsonSchema)\s*\(|\b(LlamaJsonSchemaGrammar|LlamaGrammar)\b|\b(json_schema_to_grammar)\s*\(/;
    // First arg of marker( …) — schema class ref or string, AS-IS (no resolution:
    // a schema name is a class identity, not a path/var to resolve).
    const firstArg = (line, fromIdx) => {
      const open = line.indexOf('(', fromIdx);
      if (open < 0) return null;
      const m = line.slice(open + 1, open + 121).match(/^\s*(?:["'`]([^"'`]+)["'`]|([A-Za-z_$][\w.$]*))/);
      return m ? (m[1] || m[2]) : null;
    };

    const out = [];
    for (const [filepath, lines] of this._scanLines()) {
      if (reDocFile.test(filepath)) continue;
      if (/\.map$/i.test(filepath)) continue;   // a source map restates its source in one JSON line
      const hasConstrainedImport = lines.some(l => /\b(?:import|from|require)\b/.test(l) && /\b(?:outlines|guidance)\b/.test(l));
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const trimmed = line.trimStart();
        if (reComment(trimmed)) continue;
        const push = (kind, fw, marker, tag, id = null) =>
          out.push({ name: id || marker, filepath, line: i + 1, kind, framework: fw, marker, tag, id, snippet: trimmed.slice(0, 200) });

        let mm = reWSO.exec(line);
        if (mm) { push('schema', 'LangChain', 'with_structured_output', 'mechanical', firstArg(line, mm.index)); continue; }
        const rm = line.match(reRespModel);
        if (rm) { push('schema', '?', 'response_model', 'mechanical', rm[1] || rm[2]); continue; }  // #119: response_model= is generic (instructor AND OpenAI SDK/pydantic)
        if (reRespFormat.test(line)) { push('format', 'OpenAI', 'response_format', 'mechanical'); continue; }
        if (reJsonMode.test(line)) { push('format', 'OpenAI', 'json-mode', 'mechanical'); continue; }
        const pm = line.match(reParser);
        if (pm) { push('parser', 'LangChain', pm[1] + 'OutputParser', 'mechanical'); continue; }
        const gr = reGrammar.exec(line);
        if (gr && !quotedProse(line, gr.index)) {
          const js = /\.(?:[cm]?[jt]sx?)$/i.test(filepath);
          push('constrained', gr[3] ? 'llama.cpp' : (gr[1] || gr[2] === 'LlamaJsonSchemaGrammar' || js) ? 'node-llama-cpp' : 'llama.cpp', gr[1] || gr[2] || gr[3], 'mechanical'); continue;
        }
        if (hasConstrainedImport && reConstrained.test(line)) {
          push('constrained', 'outlines/guidance', (line.match(/\b(outlines|guidance)\b/) || [])[1] || 'constrained', 'heuristic'); continue;
        }
      }
    }

    let result = out;
    if (filter) {
      const match = makeFilterMatcher(filter);
      result = out.filter(t => match(t.name, t.filepath, t.kind, t.framework, t.marker, t.snippet));
    }
    const kindRank = { schema: 0, format: 1, parser: 2, constrained: 3 };
    result.sort((a, b) =>
      (kindRank[a.kind] - kindRank[b.kind]) || (a.framework || '').localeCompare(b.framework || '')
      || a.filepath.localeCompare(b.filepath) || a.line - b.line);
    return result;
  }

  /**
   * listPipelines(filter) — the connected-flow projection (#116). A PROJECTION,
   * not a marker scan: it harvests the per-cell detector hits, buckets them at TWO
   * granularities, classifies each bucket's pipeline SHAPE by which cells co-occur,
   * and threads the cell identities (model/dataset/schema names) through the stages.
   *
   * Granularity (file → leaf-folder fallback, Andrew's idea): file-level
   * co-occurrence is tight but fails on well-factored code that centralizes a
   * shared step across files (OpenClaw/Moltbook put the LLM call in one client
   * module). So a folder bucket = the LEAF folder (immediate dirname); a
   * folder-scoped pipeline is reported only for a shape NO single file in it
   * already formed (the fallback — no double-reporting).
   *
   * Shape priority (RAG > low-level > training > agent > inference > LLM-app) is by
   * SPECIFICITY / SUBSUMPTION, picking the most informative HEADLINE when several
   * match (all matches are still listed in `shapes`):
   *   - low-level (custom GPU kernels + model/inference) ranks just under RAG: rare
   *     and distinctive (DeepSeek/Mistral MoE kernels), so it headlines when present.
   *   - LLM-app is LAST: it's the generic catch-all (almost any LLM code qualifies);
   *     RAG and agent are SPECIALIZATIONS of it (RAG = LLM-app + retrieval; agent =
   *     LLM-app + tool-loop), so the richer label wins the headline.
   *   - RAG is FIRST: embed+vector-store+search is the most DISTINCTIVE signature
   *     (those cells co-occur ~only in retrieval), so a match is high-confidence.
   *   - training/agent/inference (middle) are all more specific than LLM-app and
   *     rarely co-occur with each other; agent>inference because agent subsumes
   *     LLM-app, inference is a narrower model-running shape.
   *
   * Honest (#106): co-occurrence (file or leaf-folder), NOT traced dataflow;
   * cross-FOLDER / import-graph assembly + a real graph are deferred Phase-2.5.
   */
  listPipelines(filter = null) {
    const reDocFile = /\.(?:md|markdown|mdx|rst)$/i;
    // Harvest (filepath, line, cell, id) from every cell. The `id` is the most
    // useful identity for the stage label (model/schema/dataset/framework name).
    const hits = [];
    // A keyword inside a string literal / doc-string is a MENTION, not usage, and
    // shouldn't anchor a pipeline stage (e.g. a vectorstore docstring "…use CLIP
    // models to create multimodal indexes" shouldn't make the file multimodal,
    // #142). The hit stays in the cell LIST; only pipeline assembly is affected.
    //
    // Conservative + SAFE: skip a record whose source line is itself a string
    // literal (trimmed line starts with a quote). A code line virtually never
    // starts with a bare quote, so this never over-filters real logic.
    //
    // NOTE: indented docstring *body* lines (e.g. marqo.py's `…use CLIP models…`)
    // start with prose, not a quote, so they're NOT caught here. A naive
    // triple-quote range scanner was tried and DESYNCED on transformers' complex
    // docstrings (embedded code examples / @auto_docstring), wrongly dropping
    // real CLIP pipelines (modeling_clip/x_clip/flava). Robust docstring
    // detection needs a language-aware parser → deferred; the big fake
    // module-scope pipelines are handled by the scope-demotion item.
    const isProseHit = (t) => {
      const ln = (this.fileLines.get(t.filepath) || [])[t.line - 1] || '';
      const c = ln.trimStart()[0];
      return c === '"' || c === "'" || c === '`';
    };
    const add = (cell, t, id) => { if (t && t.filepath && !reDocFile.test(t.filepath) && !isProseHit(t)) hits.push({ filepath: t.filepath, line: t.line, cell, id: id || null }); };
    for (const t of this.listModels())       add('model', t, t.name);
    for (const a of this.listArtifacts())     add(a.direction === 'save' ? 'artifact-save' : (a.direction === 'load' ? 'artifact-load' : 'artifact-ref'), a, a.path);
    for (const d of this.listDatasets())      add('dataset', d, d.name);
    for (const t of this.listTraining())      add('training', t, null);
    for (const t of this.listInference())     add('inference', t, t.id);
    for (const t of this.listLlmCalls())      add('llm-call', t, t.model || (t.provider && t.provider !== 'other' ? t.provider : null));
    for (const t of this.listTools())         add(t.kind === 'tool-dispatch' ? 'tool-dispatch' : 'tool-def', t, t.name);
    for (const t of this.listChains())        add('agent', t, t.framework);
    for (const e of this.listEmbeddings()) {
      const cell = e.kind === 'embedding' ? 'embed' : e.kind;   // embed / vector-store / search / chunking / distance
      if (cell === 'distance') continue;
      add(cell, e, e.id || e.framework);
    }
    for (const t of this.listStructuredOutput()) add('structured-output', t, t.id);
    for (const t of this.listKernels())       add('kernel', t, t.name || t.family);  // #116/#93: custom GPU kernels (DeepSeek/Mistral MoE) — the low-level model-impl signal
    for (const t of this.listMultimodal())    add('multimodal', t, t.name || t.family);  // #140: vision / VLM / generative-vision proxies
    for (const t of this.listPostTraining())  add('post-training', t, t.name || t.family);  // #140: fine-tuning / alignment mechanisms (LoRA/SFT/DPO/GRPO/distill)
    for (const t of this.listReasoning())      add('reasoning', t, t.marker || t.kind);  // #146: reasoning-prompt language (CoT/reflection) — heuristic, feeds the `reasoning` shape

    const leafFolder = (fp) => { const n = fp.replace(/\\/g, '/'); const i = n.lastIndexOf('/'); return i >= 0 ? n.slice(0, i) : '.'; };
    // #121: module root = up to & incl. the first path segment after the zip '!'
    // marker (`archive.zip!repo-main`), else the top-level dir. The climb NEVER
    // crosses this — so a combined multi-model index can't fuse two models into a
    // phantom cross-repo pipeline (assembly stays within a repo; comparison is a
    // separate read over the per-model results).
    const moduleRoot = (fp) => {
      const n = fp.replace(/\\/g, '/');
      const bang = n.indexOf('!');
      if (bang >= 0) { const after = n.slice(bang + 1); const s = after.indexOf('/'); return n.slice(0, bang + 1) + (s >= 0 ? after.slice(0, s) : after); }
      const s = n.indexOf('/'); return s >= 0 ? n.slice(0, s) : n;
    };
    // Full ancestor chain of a folder, leaf→root, capped at the module root. Used
    // for claim propagation (block every ancestor, uncapped by depth).
    const folderAncestors = (folder) => {
      const root = moduleRoot(folder); const chain = []; let dir = folder;
      while (dir && dir.startsWith(root)) { chain.push(dir); if (dir === root) break; const i = dir.lastIndexOf('/'); if (i < 0) break; dir = dir.slice(0, i); }
      return chain;
    };
    // Bucket-building chain: leaf folder + up to CLIMB_DEPTH ancestors above it
    // (we only assemble within a couple levels; a deeper flat tree shouldn't
    // collapse into one mega-pipeline).
    const CLIMB_DEPTH = 2;
    const folderChain = (fp) => folderAncestors(leafFolder(fp)).slice(0, CLIMB_DEPTH + 1);
    const fileB = new Map();    // filepath → { cells: Map(cell → {ids:Set, sites:[]}) }
    const folderB = new Map();  // folder   → { cells, files:Set, leaves:Set }
    const bump = (b, cell, id, fp, line) => {
      let c = b.cells.get(cell); if (!c) { c = { ids: new Set(), sites: [] }; b.cells.set(cell, c); }
      if (id) c.ids.add(id); c.sites.push({ filepath: fp, line });
    };
    for (const h of hits) {
      let fb = fileB.get(h.filepath); if (!fb) { fb = { cells: new Map() }; fileB.set(h.filepath, fb); }
      bump(fb, h.cell, h.id, h.filepath, h.line);
      const leaf = leafFolder(h.filepath);
      for (const folder of folderChain(h.filepath)) {
        let gb = folderB.get(folder); if (!gb) { gb = { cells: new Map(), files: new Set(), leaves: new Set() }; folderB.set(folder, gb); }
        bump(gb, h.cell, h.id, h.filepath, h.line);
        gb.files.add(h.filepath); gb.leaves.add(leaf);
      }
    }

    // Shapes, built in priority order — shapes[0] is the headline.
    const classify = (cells) => {
      const has = (c) => cells.has(c);
      const s = [];
      if ((has('embed') && has('vector-store')) || (has('vector-store') && has('search'))) s.push('RAG');
      // low-level = custom GPU kernels co-occurring with model/inference/training —
      // the codebase IS the model's low-level implementation (DeepSeek/Mistral MoE
      // kernels), not a consumer. Distinctive + rare, so it headlines high.
      if (has('kernel') && (has('model') || has('inference') || has('training') || has('artifact-load') || has('artifact-save'))) s.push('low-level');
      // fine-tuning = post-training mechanism (LoRA/SFT/DPO/GRPO/distill) applied
      // to a base model — fine-tune / align an existing model, distinct from
      // pretraining. More specific than generic `training`, so it ranks above it.
      if (has('post-training') && (has('artifact-load') || has('model') || has('training'))) s.push('fine-tuning');
      if ((has('dataset') && has('training')) || (has('training') && has('artifact-save'))) s.push('training');
      // agent = an explicit chains/agents detection, OR (the cross-file case) an
      // LLM call co-occurring with tool-DISPATCH (handling the model's tool_use —
      // the agentic signal, vs tool-def which only declares tools).
      if (has('agent') || (has('llm-call') && has('tool-dispatch'))) s.push('agent');
      if (has('inference') && (has('artifact-load') || has('model'))) s.push('inference');
      // reasoning = the code instructs a model to reason (CoT/reflection prompt
      // language) co-occurring with an actual LLM call. More specific than bare
      // LLM-app, less specific than agent — #146. Heuristic (prose-inferred).
      if (has('reasoning') && has('llm-call')) s.push('reasoning');
      if (has('llm-call') && (has('structured-output') || has('tool-def') || has('tool-dispatch'))) s.push('LLM-app');
      return s;
    };
    const STAGE_ORDER = ['dataset', 'chunking', 'embed', 'vector-store', 'search', 'model', 'multimodal', 'kernel', 'artifact-load', 'training', 'post-training', 'artifact-save', 'inference', 'llm-call', 'reasoning', 'structured-output', 'tool-def', 'tool-dispatch', 'agent'];
    const makeRow = (shapes, scope, location, bucket) => {
      const stages = [];
      for (const cell of STAGE_ORDER) {
        const c = bucket.cells.get(cell);
        if (c) stages.push({ cell, ids: [...c.ids].slice(0, 6), count: c.sites.length, sites: c.sites.slice(0, 50) });
      }
      // Back-edge for the diagram: an agent-shaped pipeline IS a loop — the
      // ReAct call↔dispatch cycle. For framework agents the literal for/while
      // lives in the library, not the user's file, so we key on the agent
      // SHAPE (the defining agentic signal), not a loop construct in source.
      // from = action end (agent/tool-dispatch), to = the model call it iterates
      // back to. Non-agent shapes (one-shot LLM-app, RAG, training) get no loop.
      let loop = null;
      if (shapes.includes('agent')) {
        const present = new Set(stages.map(s => s.cell));
        const from = present.has('agent') ? 'agent' : (present.has('tool-dispatch') ? 'tool-dispatch' : null);
        const to = present.has('llm-call') ? 'llm-call' : (present.has('model') ? 'model' : null);
        if (from && to && from !== to) loop = { from, to };
      }
      return { shape: shapes[0], shapes, scope, location, stages, cellCount: bucket.cells.size, loop };
    };

    // universalRoot = the deepest folder that is an ancestor of EVERY contributing
    // file (the index's whole-repo root), computed from the real path structure —
    // build-agnostic (same whether the index came from a zip or a directory). A
    // climbed pipeline AT this folder spans the entire index ("the repo has these
    // cells somewhere"), too loose to be a real pipeline, so it's dropped. When
    // files share no common folder (a flat index like sklearn: `cluster/…`,
    // `ensemble/…`), universalRoot is '' and nothing is excluded — those top-level
    // submodules are legit assembly targets.
    let universalRoot = null;
    for (const h of hits) {
      const leaf = leafFolder(h.filepath);
      if (universalRoot === null) { universalRoot = leaf; continue; }
      const a = universalRoot.split('/'), b = leaf.split('/');
      let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
      universalRoot = a.slice(0, i).join('/');
      if (!universalRoot) break;
    }

    const out = [];
    // claimedByFolder[folder] = shapes already reported at or below it (by a file or
    // a deeper folder). Reporting a shape propagates it up the whole ancestor chain,
    // so a looser ancestor never re-reports a tighter scope's pipeline.
    const claimedByFolder = new Map();
    const claimUp = (folder, sh) => { for (const anc of folderAncestors(folder)) { let s = claimedByFolder.get(anc); if (!s) { s = new Set(); claimedByFolder.set(anc, s); } s.add(sh); } };
    // 1) file-scoped — tightest.
    for (const [fp, fb] of fileB) {
      if (fb.cells.size < 2) continue;                         // a single cell isn't a pipeline
      const shapes = classify(new Set(fb.cells.keys()));
      if (!shapes.length) continue;
      out.push(makeRow(shapes, 'file', fp, fb));
      for (const sh of shapes) claimUp(leafFolder(fp), sh);
    }
    // 2) folder / module — deepest first, so a shape lands at the TIGHTEST folder
    // that forms it; report only shapes not already claimed below.
    const folders = [...folderB.keys()].sort((a, b) => (b.split('/').length - a.split('/').length) || a.localeCompare(b));
    for (const folder of folders) {
      const gb = folderB.get(folder);
      if (gb.files.size < 2 || gb.cells.size < 2) continue;    // needs genuine cross-file aggregation
      const shapes = classify(new Set(gb.cells.keys()));
      const claimed = claimedByFolder.get(folder) || new Set();
      const fresh = shapes.filter(sh => !claimed.has(sh));     // only shapes no tighter bucket formed
      if (!fresh.length) continue;
      // pure leaf (all files directly in it) → 'folder'; climbed across subfolders
      // → 'module' (looser confidence, disclosed).
      const scope = (gb.leaves.size === 1 && gb.leaves.has(folder)) ? 'folder' : 'module';
      // Don't report a CLIMBED pipeline at the whole-index root (see universalRoot
      // above) — too loose. Subfolders below it are kept.
      if (scope === 'module' && universalRoot && folder === universalRoot) continue;
      out.push(makeRow(fresh, scope, folder, gb));
      for (const sh of fresh) claimUp(folder, sh);
    }

    let result = out;
    if (filter) {
      const match = makeFilterMatcher(filter);
      result = out.filter(w => match(
        w.shape, w.location, w.scope, w.shapes.join(','),
        ...w.stages.flatMap(st => [st.cell, st.ids.join(',')])));
    }
    const shapeRank = { RAG: 0, 'low-level': 1, 'fine-tuning': 2, training: 3, agent: 4, inference: 5, reasoning: 6, 'LLM-app': 7 };
    const scopeRank = { file: 0, folder: 1, module: 2 };
    result.sort((a, b) =>
      (scopeRank[a.scope] - scopeRank[b.scope])
      || (shapeRank[a.shape] - shapeRank[b.shape]) || (b.cellCount - a.cellCount)
      || a.location.localeCompare(b.location));
    return result;
  }

  /**
   * listExplainability(filter) — model-analysis / interpretability /
   * dimensionality-reduction usage (#155, Lane 1 of #95). Two-tier,
   * IMPORT-GATED so prose and tokenizer-vocab JSON don't false-positive
   * (the `"PCA"` BPE token, the transcript saying "LIME"):
   *
   *   Tier A `anchor-import` — `import shap` / `from shap...`, captum, lime,
   *     umap, `from sklearn.decomposition import ...`, `from sklearn.manifold
   *     import TSNE`. Low-FP: these are unambiguous library imports.
   *   Tier B `concept-call` — `shap.*Explainer(`, `LimeTabularExplainer(`,
   *     captum `IntegratedGradients(`/`LayerActivation(`, `UMAP(`, `TSNE(`,
   *     `PCA(`/`KernelPCA(`/`IncrementalPCA(` — counted ONLY in a file that
   *     also has a Tier-A anchor import (so a bare `PCA(` in unrelated code,
   *     or a UI `Text(`-style collision, doesn't fire).
   *
   * Each row carries `kind`:
   *   `attribution`    — shap/lime/captum/SAE post-hoc explanation
   *   `dim-reduction`  — PCA/TSNE/UMAP/scanpy projection
   *   `instrumentation`— manual activation tapping via PyTorch forward/
   *     backward hooks (register_forward_hook & kin). This is Lane 2-3 of
   *     #95 — hand-rolled interpretability with NO library to anchor on, so
   *     it's gated on `import torch` instead and keyed to the specific hook
   *     APIs (bare "hook"/"activation" would FP on git/React hooks and ReLU
   *     activations). Notably this detects exactly what CE's own
   *     --emit-harness generates, closing the #155-detect / #95-emit loop.
   *
   * The pipeline-step vs post-hoc split (#95's "two uses") is a named
   * refinement, not v1.
   */
  listExplainability(filter = null) {
    // [regex, family, library] — Tier-A anchor imports. `lib` gates Tier B.
    const anchors = [
      { re: /^\s*(?:import\s+shap\b|from\s+shap\b)/,                          fam: 'SHAP',   lib: 'shap',    kind: 'attribution' },
      { re: /^\s*(?:import\s+captum\b|from\s+captum\b)/,                      fam: 'Captum', lib: 'captum',  kind: 'attribution' },
      { re: /^\s*(?:import\s+lime\b|from\s+lime\b)/,                          fam: 'LIME',   lib: 'lime',    kind: 'attribution' },
      // Sparse autoencoders / dictionary learning — mechanistic-interp feature
      // decomposition over activations. Library users only; custom SAE
      // nn.Module implementations are Models-cell / #159 'model structure'
      // territory, not import-gated here.
      { re: /^\s*(?:import\s+sae_lens\b|from\s+sae_lens\b)/,                  fam: 'SAE',    lib: 'sae_lens', kind: 'attribution' },
      { re: /^\s*(?:import\s+dictionary_learning\b|from\s+dictionary_learning\b)/, fam: 'SAE', lib: 'dictionary-learning', kind: 'attribution' },
      { re: /^\s*(?:import\s+umap\b|from\s+umap\b)/,                          fam: 'UMAP',   lib: 'umap',    kind: 'dim-reduction' },
      { re: /^\s*from\s+sklearn\.decomposition\s+import\b/,                   fam: 'sklearn.decomposition', lib: 'sklearn-decomp', kind: 'dim-reduction' },
      { re: /^\s*from\s+sklearn\.manifold\s+import\b.*\bTSNE\b/,              fam: 'sklearn.manifold',      lib: 'sklearn-manifold', kind: 'dim-reduction' },
      // sklearn.inspection — sklearn's actual model-agnostic XAI module
      // (permutation importance, partial dependence / ICE). The classical-XAI
      // gap alongside decomposition/manifold.
      { re: /^\s*from\s+sklearn\.inspection\s+import\b/,                      fam: 'sklearn.inspection',    lib: 'sklearn-inspect', kind: 'attribution' },
      // scanpy: single-cell-genomics wrapper that drives PCA/UMAP/t-SNE under
      // the hood (sc.tl.pca/umap/tsne). The #155 motivating case (ngs-analysis
      // scRNA-seq plotting) reaches dim-reduction through scanpy, not sklearn.
      { re: /^\s*(?:import\s+scanpy\b|from\s+scanpy\b)/,                      fam: 'scanpy',                lib: 'scanpy',           kind: 'dim-reduction' },
      // Pixel attribution — Grad-CAM family (the major vision-XAI method).
      // Both ecosystems: pytorch_grad_cam (`GradCAM`) and the Keras side —
      // tf_keras_vis (`Gradcam`, title-case) + tf_explain. Molnar's book uses
      // tf_keras_vis, which the pytorch-only anchor missed.
      { re: /^\s*(?:import\s+pytorch_grad_cam\b|from\s+pytorch_grad_cam\b)/,  fam: 'Grad-CAM',              lib: 'grad-cam',        kind: 'attribution' },
      { re: /^\s*(?:import\s+tf_keras_vis\b|from\s+tf_keras_vis\b)/,          fam: 'Grad-CAM',              lib: 'grad-cam',        kind: 'attribution' },
      { re: /^\s*(?:import\s+tf_explain\b|from\s+tf_explain\b)/,              fam: 'tf-explain',            lib: 'tf-explain',      kind: 'attribution' },
      // Model-agnostic / tabular XAI suites.
      { re: /^\s*(?:import\s+eli5\b|from\s+eli5\b)/,                          fam: 'ELI5',                  lib: 'eli5',            kind: 'attribution' },
      { re: /^\s*(?:import\s+interpret\b|from\s+interpret\b)/,                fam: 'InterpretML',           lib: 'interpret',       kind: 'attribution' },
      { re: /^\s*(?:import\s+alibi\b|from\s+alibi\b)/,                        fam: 'alibi',                 lib: 'alibi',           kind: 'attribution' },
      { re: /^\s*(?:import\s+dalex\b|from\s+dalex\b)/,                        fam: 'dalex',                 lib: 'dalex',           kind: 'attribution' },
      // Counterfactual explanations.
      { re: /^\s*(?:import\s+dice_ml\b|from\s+dice_ml\b)/,                    fam: 'DiCE',                  lib: 'dice_ml',         kind: 'attribution' },
      // Layer-wise relevance propagation.
      { re: /^\s*(?:import\s+zennit\b|from\s+zennit\b)/,                      fam: 'zennit',                lib: 'zennit',          kind: 'attribution' },
      { re: /^\s*(?:import\s+innvestigate\b|from\s+innvestigate\b)/,          fam: 'iNNvestigate',          lib: 'innvestigate',    kind: 'attribution' },
      // Mechanistic interpretability — activation capture / intervention /
      // lenses. The current research frontier; all kind 'instrumentation'.
      { re: /^\s*(?:import\s+transformer_lens\b|from\s+transformer_lens\b)/,  fam: 'TransformerLens',       lib: 'transformer_lens', kind: 'instrumentation' },
      { re: /^\s*(?:import\s+nnsight\b|from\s+nnsight\b)/,                    fam: 'nnsight',               lib: 'nnsight',         kind: 'instrumentation' },
      { re: /^\s*(?:import\s+baukit\b|from\s+baukit\b)/,                      fam: 'baukit',                lib: 'baukit',          kind: 'instrumentation' },
      { re: /^\s*(?:import\s+tuned_lens\b|from\s+tuned_lens\b)/,              fam: 'tuned-lens',            lib: 'tuned_lens',      kind: 'instrumentation' },
      { re: /^\s*(?:import\s+pyvene\b|from\s+pyvene\b)/,                      fam: 'pyvene',                lib: 'pyvene',          kind: 'instrumentation' },
      // Attention / feature visualization.
      { re: /^\s*(?:import\s+bertviz\b|from\s+bertviz\b)/,                    fam: 'bertviz',               lib: 'bertviz',         kind: 'instrumentation' },
      { re: /^\s*(?:import\s+circuitsvis\b|from\s+circuitsvis\b)/,            fam: 'circuitsvis',           lib: 'circuitsvis',     kind: 'instrumentation' },
      { re: /^\s*(?:import\s+lucent\b|from\s+lucent\b|import\s+lucid\b|from\s+lucid\b)/, fam: 'Lucent/Lucid', lib: 'lucent',       kind: 'instrumentation' },
      // Concept-based.
      { re: /^\s*(?:import\s+tcav\b|from\s+tcav\b)/,                          fam: 'TCAV',                  lib: 'tcav',            kind: 'attribution' },
    ];
    // Tier-B concept calls (gated on any same-file anchor). Where a `g` group
    // is given, the captured class is the marker, so variants stay distinct
    // (IncrementalPCA/KernelPCA, LimeTabularExplainer, IntegratedGradients —
    // not collapsed to a generic "PCA"/"captum-attr"); else the fixed `m`.
    const calls = [
      { re: /\b(shap\.\w*Explainer)\s*\(/,                                              fam: 'SHAP',   kind: 'attribution',  g: 1 },
      { re: /\b(Lime\w*Explainer)\s*\(/,                                                fam: 'LIME',   kind: 'attribution',  g: 1 },
      { re: /\b(IntegratedGradients|LayerActivation|GradientShap|Saliency|DeepLift|Occlusion|FeatureAblation|LayerConductance|NeuronConductance)\s*\(/, fam: 'Captum', kind: 'attribution', g: 1 },
      { re: /\b(UMAP)\s*\(/,                                                            fam: 'UMAP',   kind: 'dim-reduction', g: 1 },
      { re: /\b(TSNE)\s*\(/,                                                            fam: 't-SNE',  kind: 'dim-reduction', g: 1 },
      { re: /\b((?:Kernel|Incremental|MiniBatchSparse|Sparse|Truncated)?(?:PCA|SVD))\s*\(/, fam: 'PCA', kind: 'dim-reduction', g: 1 },
      { re: /\b(SparseAutoencoder|SAE|StandardSAE|GatedSAE|JumpReLUSAE)\s*\(/,          fam: 'SAE',    kind: 'attribution',   g: 1 },
      // scanpy tool/plotting namespaces (lowercase, so no clash with PCA( above).
      { re: /\.tl\.umap\s*\(|\.pl\.umap\s*\(/,            fam: 'scanpy', kind: 'dim-reduction', m: 'scanpy umap' },
      { re: /\.tl\.tsne\s*\(|\.pl\.tsne\s*\(/,            fam: 'scanpy', kind: 'dim-reduction', m: 'scanpy tsne' },
      { re: /\.tl\.pca\s*\(|\.pl\.pca\s*\(/,              fam: 'scanpy', kind: 'dim-reduction', m: 'scanpy pca' },
      // Grad-CAM family (vision pixel attribution). pytorch_grad_cam CAPS
      // spelling + tf_keras_vis Title spelling (Gradcam/Scorecam/Layercam).
      // Title-case entries start uppercase so the lowercase instance-call
      // (`gradcam(loss)` after `gradcam = Gradcam(...)`) doesn't double-count.
      { re: /\b(GradCAMPlusPlus|GradCAMElementWise|GradCAM|ScoreCAM|AblationCAM|EigenGradCAM|EigenCAM|XGradCAM|LayerCAM|FullGrad|HiResCAM)\s*\(/, fam: 'Grad-CAM', kind: 'attribution', g: 1 },
      { re: /\b(GradcamPlusPlus|Gradcam|Scorecam|Layercam|Vanilla|SmoothGrad)\s*\(/, fam: 'Grad-CAM', kind: 'attribution', g: 1 },
      // sklearn.inspection methods.
      { re: /\b(permutation_importance|partial_dependence|PartialDependenceDisplay)\s*\(/, fam: 'sklearn.inspection', kind: 'attribution', g: 1 },
      // eli5 / InterpretML / counterfactuals / alibi anchors (distinctive call sites).
      { re: /\b(PermutationImportance)\s*\(/,                                           fam: 'ELI5',        kind: 'attribution', g: 1 },
      { re: /\b(ExplainableBoostingClassifier|ExplainableBoostingRegressor)\s*\(/,      fam: 'InterpretML', kind: 'attribution', g: 1 },
      { re: /\b(AnchorTabular|AnchorText|AnchorImage|CounterfactualProto|CounterfactualRL)\s*\(/, fam: 'alibi', kind: 'attribution', g: 1 },
      // Mechanistic-interp concept calls (gated on those libs' anchors via 'xai').
      { re: /\b(HookedTransformer|HookedSAETransformer|ActivationCache)\b|\.(run_with_cache)\s*\(/, fam: 'TransformerLens', kind: 'instrumentation', m: 'run_with_cache' },
      { re: /\b(TraceDict|Trace)\s*\(/,                                                 fam: 'baukit',      kind: 'instrumentation', g: 1 },
      { re: /\b(head_view|model_view|neuron_view)\s*\(/,                                fam: 'bertviz',     kind: 'instrumentation', g: 1 },
      // Instrumentation (gate: 'torch', NOT an XAI anchor) — PyTorch hook
      // registration = manual activation/gradient tapping. Specific APIs only,
      // so no FP on git/React "hook" or ReLU "activation".
      { re: /\.(register_forward_hook|register_full_backward_hook|register_backward_hook|register_forward_pre_hook|register_module_forward_hook|register_hook)\s*\(/, fam: 'hooks', kind: 'instrumentation', g: 1, gate: 'torch' },
      // NOTE: HF `output_attentions=True` / `output_hidden_states=True` flags
      // were trialed here (gate: 'transformers') and DROPPED — they FP heavily
      // on docstring examples (`>>> model.from_pretrained(..., output_attentions=True)`)
      // and on transformers' OWN internal VLM feature extraction, neither of
      // which is user-driven analysis. Re-adding needs docstring-aware
      // filtering + a consumer-vs-library-internal split (a #155 follow-up).
    ];
    // Skip data + prose: the #155 FPs (tokenizer JSON, transcripts). Source
    // only — same practice as listMultimodal / listReasoning.
    const reSkipFile = /\.(?:md|markdown|mdx|rst|txt|ya?ml|json|jsonl|csv|tsv|lock|ipynb)$/i;
    const reComment = (t) => t.startsWith('//') || t.startsWith('#') || t.startsWith('*') || t.startsWith('/*');

    // `import torch` is the instrumentation gate but is NOT itself an
    // explainability anchor (every model file imports torch) — tracked
    // separately so a bare torch import never emits a row.
    const reTorch = /^\s*(?:import\s+torch\b|from\s+torch\b)/;

    const out = [];
    for (const [filepath, lines] of this._scanLines()) {
      // A notebook converted to its code at build is source, not data; one indexed as raw JSON
      // (an older index) stays skipped, as before.
      if (reSkipFile.test(filepath) && !(isNotebookFile(filepath) && isConvertedNotebookLines(lines))) continue;
      // Pass 1: anchor imports (Tier A) + which XAI libs this file imports,
      // plus the separate torch-imported flag for instrumentation gating.
      const fileLibs = new Set();
      const anchorHits = [];
      let torchImported = false;
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        if (!torchImported && reTorch.test(line)) torchImported = true;
        const a = anchors.find(e => e.re.test(line));
        if (a) {
          fileLibs.add(a.lib);
          anchorHits.push({ name: a.fam, filepath, line: i + 1, kind: a.kind,
            family: a.fam, marker: a.fam, tier: 'anchor-import', tag: 'mechanical',
            snippet: line.trimStart().slice(0, 200) });
        }
      }
      // Process the file if it has an XAI anchor OR imports torch (for the
      // instrumentation pass). A bare torch file with no hooks yields nothing.
      if (fileLibs.size === 0 && !torchImported) continue;
      for (const h of anchorHits) out.push(h);
      // Pass 2: concept calls. Each call's `gate` decides eligibility:
      // default 'xai' needs an XAI anchor in the file; 'torch' needs the
      // torch import. (Kept apart so `PCA(` doesn't fire in a torch-only file
      // and a hook needs no XAI lib.)
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const trimmed = line.trimStart();
        if (reComment(trimmed)) continue;
        for (const c of calls) {
          const gate = c.gate || 'xai';
          if (gate === 'xai' && fileLibs.size === 0) continue;
          if (gate === 'torch' && !torchImported) continue;
          const mm = c.re.exec(line);
          if (!mm) continue;
          const marker = c.g ? mm[c.g] : c.m;
          out.push({ name: marker, filepath, line: i + 1, kind: c.kind, family: c.fam,
            marker, tier: 'concept-call', tag: 'mechanical', snippet: trimmed.slice(0, 200) });
          break;   // first matching call wins per line
        }
      }
    }

    let result = out;
    if (filter) {
      const match = makeFilterMatcher(filter);
      result = out.filter(t => match(t.name, t.filepath, t.family, t.kind, t.marker, t.snippet));
    }
    const kindRank = { 'attribution': 0, 'dim-reduction': 1, 'instrumentation': 2 };
    const tierRank = { 'anchor-import': 0, 'concept-call': 1 };
    result.sort((a, b) =>
      (kindRank[a.kind] - kindRank[b.kind]) || (a.family || '').localeCompare(b.family || '')
      || (tierRank[a.tier] - tierRank[b.tier])
      || a.filepath.localeCompare(b.filepath) || a.line - b.line);
    return result;
  }

}

// #132: uniform test/example tag. The union of the detectors' internal
// reTestPath (which stays separate — it is a PRECISION GATE that excludes
// heuristic Tier-B hits, not a display tag) and the example/demo axis:
// tests, __tests__, spec, examples, benchmarks, demos, samples dirs;
// conftest / test_* / *_test.* / *.test.* / *.spec.* files.
//
// test-options-remaining-commands (2026-11-23): the tag now comes from the one rule in
// test-paths.js (isTestPath), so --exclude-tests / --no-tests drop the same records the
// file listings and the searches drop. The old pattern knew demos/ and conftest (now in the
// shared rule) and not mocks/, bench/ or FooTest.java. The name stays, with the one method
// its importers (server.js, exports.js, imports-from.js) call. `demo/` and `demos/` stay
// tagged here, as before, but are not in the shared rule: the claim tools' own demo corpus
// is a directory named demo/, and the rule is also their test gate.
const reDemoDir = /(?:^|[\\/!])demos?(?:[\\/]|$)/i;
export const reTestExamplePath = { test: (p) => isTestPath(p) || reDemoDir.test(String(p || '')) };

// Stamp `isTest` on every record a listX returns. Three row grains:
// marker cells carry `filepath`; Pipelines rows carry `location` (file or
// folder — the regex is segment-based so both work); Models-Used rows carry
// only `sites` and are test-only iff EVERY harvested site is a test path.
function stampTests(rows) {
  for (const r of (rows || [])) {
    if (r.filepath != null) r.isTest = reTestExamplePath.test(r.filepath);
    else if (r.location != null) r.isTest = reTestExamplePath.test(r.location);
    else if (Array.isArray(r.sites)) r.isTest = r.sites.length > 0 && r.sites.every(s => reTestExamplePath.test(s.filepath || ''));
  }
  return rows;
}

// Prototype mixin, lifted from the carrier class above and Object.assign'd onto
// CodeSearchIndex.prototype in CodeSearchIndex.js. Every list* method is
// wrapped to stamp `isTest` (#132) at this single seam — covers all cells and
// the projections' internal cross-cell calls without touching each method.
export const aimlMethods = (() => {
  const out = {};
  for (const name of Object.getOwnPropertyNames(_AIMLMethods.prototype)) {
    if (name === 'constructor') continue;
    const orig = _AIMLMethods.prototype[name];
    out[name] = name.startsWith('list')
      ? function (...a) { return stampTests(orig.apply(this, a)); }
      : orig;
  }
  return out;
})();

// Seed for the Phase B "9-file fan-out rationalization" CELLS registry (#133).
// First consumer: CSI._aimlSignalFor (digest-aiml-tip) sweeps the marker-cell
// methods. The full registry (route / responseKey / renderer per cell, driving
// metrics/server/api/app/html) is still Phase B. The 13 detectors are CSI-prototype methods (keyed by `method`);
// `prompts` is the one AI/ML command that predates the listX shape and lives in
// its own module by design (src/commands/prompts.js), keyed by module/command.
export const CELL_KEYS = [
  { key: 'models',            method: 'listModels' },
  { key: 'artifacts',         method: 'listArtifacts' },
  { key: 'kernels',           method: 'listKernels' },
  { key: 'multimodal',        method: 'listMultimodal' },
  { key: 'post-training',     method: 'listPostTraining' },
  { key: 'reasoning',         method: 'listReasoning' },
  { key: 'datasets',          method: 'listDatasets' },
  { key: 'training',          method: 'listTraining' },
  { key: 'inference',         method: 'listInference' },
  { key: 'llm-calls',         method: 'listLlmCalls' },
  { key: 'tools',             method: 'listTools' },
  { key: 'chains',            method: 'listChains' },
  { key: 'embeddings',        method: 'listEmbeddings' },
  { key: 'structured-output', method: 'listStructuredOutput' },
  { key: 'models-used',       method: 'listModelsUsed' },
  { key: 'pipelines',         method: 'listPipelines' },
  { key: 'explainability',    method: 'listExplainability' },
  { key: 'prompts',           module: 'commands/prompts.js', command: 'doPromptCatalog' },
];

// #134 drill-down dedupe: generic grouper that collapses a flat detector row list
// into deduped groups. keyFn(row)->string dedup key; pick(row)->the per-site object
// to retain. Each group keeps the first row as `rep` (shared display fields), a
// `count`, and a `sites` array. First-seen order is preserved (rows arrive sorted),
// so grouping never reorders relative to the flat list. Pure; no `this`.
export function groupSites(rows, keyFn, pick) {
  const by = new Map();
  for (const r of (rows || [])) {
    const k = keyFn(r);
    let g = by.get(k);
    if (!g) { g = { key: k, rep: r, count: 0, sites: [] }; by.set(k, g); }
    g.count++;
    g.sites.push(pick ? pick(r) : r);
  }
  return [...by.values()];
}

// #142 drill-down dedupe for the Pipelines PROJECTION. Unlike the marker cells
// above, a pipeline row is a multi-stage flow ({ shape, stages:[{cell, ids, ...}] }),
// so its dedup signature is the shape plus the ordered stage cells with their
// FIRST id. Using the first id only collapses genuine repeats
// (`vector-store(LangChain) → search(LangChain)` over 186 files → ONE group) while
// keeping distinct backends apart (`vector-store(Milvus) → …` stays its own group).
// Rows arrive pre-sorted (file→folder→module), so first-seen order is preserved.
// Pure; no `this`. Returns [{ sig, rep, count, members }] where members are the
// full original rows (each retains its `stages`, so leaf drill still works).
export function pipelineSig(w) {
  return w.shape + '|' + (w.stages || []).map(s => s.cell + (s.ids && s.ids.length ? '(' + s.ids[0] + ')' : '')).join(' → ');
}
export function groupPipelines(flows) {
  const by = new Map();
  for (const w of (flows || [])) {
    const sig = pipelineSig(w);
    let g = by.get(sig);
    if (!g) { g = { sig, rep: w, count: 0, members: [] }; by.set(sig, g); }
    g.count++;
    g.members.push(w);
  }
  return [...by.values()];
}

// Per-cell drill-down spec (the only Kernels-specific part; seeds the Phase B
// CELLS registry). IDENTITY grouping by name `(family, kind, marker, name)`:
// collapse only same-named repeats (the 3 overloaded `Load`s -> `Load x3`;
// `act_quant_kernel x4` across version-dirs), while substantially different names
// (BitCast, Store, Zero) keep their own rows. Rationale (Andrew, on real data):
// distinct names are not clutter — clutter is the *same* thing over and over; pure
// `(family,kind,marker)` category grouping was too aggressive. The name shows in
// the left pane; each group's `sites` are its per-occurrence locations.
export const KERNELS_DRILLDOWN = {
  keyFn: k => `${k.family}|${k.kind}|${k.marker}|${k.name || ''}`,
  pick:  k => ({ name: k.name, filepath: k.filepath, line: k.line, snippet: k.snippet, tag: k.tag }),
  row:   k => ({ family: k.family, kind: k.kind, marker: k.marker, name: k.name, tag: k.tag }),
};

// #140 Multimodal / Vision. Same identity-grouping shape as KERNELS_DRILLDOWN:
// collapse only same-(family,kind,marker,name) repeats; distinct markers keep
// their own rows. name === marker for this cell, so the key is effectively
// (family, kind, marker).
export const MULTIMODAL_DRILLDOWN = {
  keyFn: t => `${t.family}|${t.kind}|${t.marker}|${t.name || ''}`,
  pick:  t => ({ name: t.name, filepath: t.filepath, line: t.line, snippet: t.snippet, tag: t.tag }),
  row:   t => ({ family: t.family, kind: t.kind, marker: t.marker, name: t.name, tag: t.tag }),
};

// #155 Explainability / Analysis. Same identity-grouping shape; the tier
// (anchor-import vs concept-call) joins the dedup key so an anchor import and
// a concept call of the same family stay distinct rows.
export const EXPLAINABILITY_DRILLDOWN = {
  keyFn: t => `${t.family}|${t.kind}|${t.tier}|${t.marker}|${t.name || ''}`,
  pick:  t => ({ name: t.name, filepath: t.filepath, line: t.line, snippet: t.snippet, tag: t.tag }),
  row:   t => ({ family: t.family, kind: t.kind, tier: t.tier, marker: t.marker, name: t.name, tag: t.tag }),
};

// #140 Post-training / Fine-tuning. Same identity-grouping shape as
// MULTIMODAL_DRILLDOWN: collapse only same-(family,kind,marker,name) repeats;
// distinct markers keep their own rows. name === marker for this cell, so the
// key is effectively (family, kind, marker).
export const POSTTRAINING_DRILLDOWN = {
  keyFn: t => `${t.family}|${t.kind}|${t.marker}|${t.name || ''}`,
  pick:  t => ({ name: t.name, filepath: t.filepath, line: t.line, snippet: t.snippet, tag: t.tag }),
  row:   t => ({ family: t.family, kind: t.kind, marker: t.marker, name: t.name, tag: t.tag }),
};

// #146 Reasoning. Same identity-grouping shape as POSTTRAINING_DRILLDOWN:
// collapse only same-(family,kind,marker,name) repeats; distinct markers keep
// their own rows. name === marker for this cell, so the key is effectively
// (family, kind, marker).
export const REASONING_DRILLDOWN = {
  keyFn: t => `${t.family}|${t.kind}|${t.marker}|${t.name || ''}`,
  pick:  t => ({ name: t.name, filepath: t.filepath, line: t.line, snippet: t.snippet, tag: t.tag }),
  row:   t => ({ family: t.family, kind: t.kind, marker: t.marker, name: t.name, tag: t.tag }),
};

// #134 batch-1 identity cells (Models, Artifacts, Datasets, Tools). Same shape as
// KERNELS_DRILLDOWN: keyFn (name-identity, collapse only genuine repeats), pick
// (per-site fields), row (left-pane / response identity fields from the group rep).
// Models has no line/snippet (a class), so its sites carry filepath + method_count.
export const MODELS_DRILLDOWN = {
  keyFn: m => `${m.framework}|${m.name}`,
  pick:  m => ({ name: m.name, filepath: m.filepath, line: m.line, base: m.base, method_count: m.method_count }),
  row:   m => ({ framework: m.framework, base: m.base, name: m.name, ambiguous: m.ambiguous, ...(m.heuristic ? { heuristic: true, kind: m.kind } : {}), ...(m.own ? { own: true } : {}), ...(m.unimported ? { unimported: true } : {}), method_count: m.method_count }),
  sort:  (a, b) => b.method_count - a.method_count,   // biggest classes first (parity with the old route)
};
// Basename of a model-artifact path (./models/foo.gguf -> foo.gguf) so the same
// artifact referenced across version-dirs collapses to one identity; HF hub ids
// (org/model) and bare ids are kept whole. Mirrors metrics.js basenameIfPath.
function artifactBasename(v) {
  if (!v) return '';
  const looksPath = /^(?:\.{1,2}[\\/]|[\\/]|[A-Za-z]:[\\/])/.test(v)
    || /[\\/][^\\/]*\.(?:gguf|safetensors|onnx|ckpt|pth|pt|bin|h5)$/i.test(v);
  return looksPath ? (v.split(/[\\/]/).pop() || v) : v;
}
export const ARTIFACTS_DRILLDOWN = {
  keyFn: a => `${a.family}|${a.format}|${artifactBasename(a.name)}`,
  pick:  a => ({ name: a.name, filepath: a.filepath, line: a.line, snippet: a.snippet, tag: a.tag }),
  row:   a => ({ family: a.family, format: a.format, name: artifactBasename(a.name), marker: a.marker, tag: a.tag }),
};
export const DATASETS_DRILLDOWN = {
  keyFn: d => `${d.family}|${d.kind}|${d.name || ''}`,
  pick:  d => ({ name: d.name, filepath: d.filepath, line: d.line, snippet: d.snippet, tag: d.tag }),
  row:   d => ({ family: d.family, kind: d.kind, name: d.name, marker: d.marker, tag: d.tag }),
};
export const TOOLS_DRILLDOWN = {
  keyFn: t => `${t.framework}|${t.kind}|${t.name || ''}`,
  pick:  t => ({ name: t.name, filepath: t.filepath, line: t.line, snippet: t.snippet, tag: t.tag }),
  row:   t => ({ framework: t.framework, kind: t.kind, name: t.name, marker: t.marker, tag: t.tag }),
};

// #134 batch-2 marker-driven cells. Default key = (group, kind, marker, identity),
// where identity is the resolved name/model where one exists, else the marker.
export const TRAINING_DRILLDOWN = {
  keyFn: t => `${t.family}|${t.kind}|${t.marker}|${t.name || ''}`,
  pick:  t => ({ name: t.name, filepath: t.filepath, line: t.line, snippet: t.snippet, tag: t.tag }),
  row:   t => ({ family: t.family, kind: t.kind, marker: t.marker, name: t.name, tier: t.tier, tag: t.tag }),
};
export const INFERENCE_DRILLDOWN = {
  keyFn: t => `${t.family}|${t.kind}|${t.marker}|${t.name || ''}`,
  pick:  t => ({ name: t.name, filepath: t.filepath, line: t.line, snippet: t.snippet, tag: t.tag }),
  row:   t => ({ family: t.family, kind: t.kind, marker: t.marker, name: t.name, id: t.id, tier: t.tier, tag: t.tag }),
};
export const LLMCALLS_DRILLDOWN = {
  keyFn: t => `${t.provider}|${t.kind}|${t.marker}|${t.model || ''}`,   // model is the identity; name is just the marker
  pick:  t => ({ name: t.name, filepath: t.filepath, line: t.line, snippet: t.snippet, tag: t.tag }),
  row:   t => ({ provider: t.provider, kind: t.kind, marker: t.marker, model: t.model, name: t.name, lvc: t.lvc, tier: t.tier, tag: t.tag }),
};
export const CHAINS_DRILLDOWN = {
  keyFn: t => `${t.framework}|${t.kind}|${t.marker}|${t.name || ''}`,
  pick:  t => ({ name: t.name, filepath: t.filepath, line: t.line, snippet: t.snippet, tag: t.tag }),
  row:   t => ({ framework: t.framework, kind: t.kind, marker: t.marker, name: t.name, tier: t.tier, tag: t.tag }),
};
export const EMBEDDINGS_DRILLDOWN = {
  // name === marker for embeddings; a model named in a string groups by the model, so each one has its own row
  keyFn: t => `${t.framework}|${t.kind}|${t.marker}${t.marker === 'embedding-model' ? '|' + (t.id || '') : ''}`,
  pick:  t => ({ name: t.name, filepath: t.filepath, line: t.line, snippet: t.snippet, tag: t.tag }),
  row:   t => ({ framework: t.framework, kind: t.kind, marker: t.marker, name: t.name, id: t.id, tier: t.tier, tag: t.tag }),
};
export const STRUCTURED_OUTPUT_DRILLDOWN = {
  keyFn: t => `${t.framework}|${t.kind}|${t.marker}|${t.name || ''}`,   // name = id||marker (schema is the identity)
  pick:  t => ({ name: t.name, filepath: t.filepath, line: t.line, snippet: t.snippet, tag: t.tag }),
  row:   t => ({ framework: t.framework, kind: t.kind, marker: t.marker, name: t.name, id: t.id, tag: t.tag }),
};

/**
 * Is position at of a line inside quoted prose? A marker word in a help line, a message or
 * a docstring opener names the thing; it is not a use of it. A string that is one token
 * ("pgvector" as a config value, a name in an export list) is not prose.
 */
function quotedProse(line, at) {
  let q = null; let start = -1;
  for (let k = 0; k < at; k++) {
    const ch = line[k];
    if (ch === '\\') { k++; continue; }
    if (q) { if (ch === q) q = null; } else if (ch === '"' || ch === "'" || ch === '`') { q = ch; start = k; }
  }
  if (q === null) return false;
  let end = line.length;
  for (let k = at; k < line.length; k++) { if (line[k] === '\\') { k++; continue; } if (line[k] === q) { end = k; break; } }
  return /\s/.test(line.slice(start + 1, end).trim());
}

/**
 * Is a model-family word at [at, at+len) of a line a USE of the family, as against a
 * mention? A use is code-shaped: the identifier it belongs to is called, constructed,
 * subclassed, imported or reached as an attribute (`CLIP(cfg)`, `models.ResNet`,
 * `class WhisperAdapter`, `from x import ViT`), or it is a one-token string longer than the
 * bare word (`'resnet50'`, `"openai/whisper-large-v3"`: a model named as a value). A bare
 * word in running text, in a slash-separated list, or alone in a string (`'SSD'` in a list
 * of labels) is a mention.
 */
function familyUsedAsCode(line, at, len, bare) {
  let q = null; let start = -1;
  for (let k = 0; k < at; k++) {
    const ch = line[k];
    if (ch === '\\') { k++; continue; }
    if (q) { if (ch === q) q = null; } else if (ch === '"' || ch === "'" || ch === '`') { q = ch; start = k; }
  }
  if (q !== null) {
    let end = line.length;
    for (let k = at; k < line.length; k++) { if (line[k] === '\\') { k++; continue; } if (line[k] === q) { end = k; break; } }
    const body = line.slice(start + 1, end).trim();
    // (Not a backtick string: in Python and in docstrings a backticked word is markup.)
    return q !== '`' && !/\s/.test(body) && body.toLowerCase() !== String(bare || '').toLowerCase() && /^[\w./:@-]+$/.test(body);
  }
  // Outside a string: widen to the whole identifier, then look at what touches it.
  let a = at; let b = at + len;
  while (a > 0 && /[\w$]/.test(line[a - 1])) a--;
  while (b < line.length && /[\w$]/.test(line[b])) b++;
  const before = line.slice(0, a); const after = line.slice(b);
  // Touching, with no space: "ViT (used by the smaller models)" in a trailing comment is prose.
  if (/^[(\[<]/.test(after) || /^\.[A-Za-z_$]/.test(after)) return true;
  if (/(?:\.|\bnew\s+|\bclass\s+|\bextends\s+|\bimport\s+(?:\{\s*)?(?:[\w$]+\s*,\s*)*|\bfrom\s+[\w.]+\s+import\s+(?:\(\s*)?(?:[\w$]+\s*,\s*)*)$/.test(before)) return true;
  return false;
}

/**
 * The model family of a weights file, where it can be told without guessing: from the
 * file's naming convention (whisper.cpp's ggml-small.en.bin) or from a folder of its path
 * (whisper-models/). Null when the base name already says it, or nothing does.
 */
const _FAMILY_LABEL = { whisper: 'Whisper', piper: 'Piper', bark: 'Bark', kokoro: 'Kokoro', llava: 'LLaVA', clip: 'CLIP', 'stable-diffusion': 'Stable Diffusion', sdxl: 'SDXL', flux: 'FLUX', yolo: 'YOLO', llama: 'Llama', mistral: 'Mistral', qwen: 'Qwen', gemma: 'Gemma', deepseek: 'DeepSeek', nomic: 'Nomic', jina: 'Jina', bert: 'BERT' };
function weightsFamily(id) {
  if (!id || typeof id !== 'string') return null;
  const base = id.split(/[\\/]/).pop() || '';
  if (/^ggml-(?:tiny|base|small|medium|large)(?:[-.][\w.-]*)?\.bin$/i.test(base)) return 'Whisper';
  const dir = id.slice(0, id.length - base.length);
  if (!dir) return null;
  const m = /(?:^|[\\/._-])(whisper|piper|bark|kokoro|llava|clip|stable-diffusion|sdxl|flux|yolo|llama|mistral|qwen|gemma|deepseek|nomic|jina|bert)(?=[\\/._-]|$)/i.exec(dir);
  if (!m) return null;
  const word = m[1].toLowerCase();
  return base.toLowerCase().includes(word) ? null : _FAMILY_LABEL[word];
}
