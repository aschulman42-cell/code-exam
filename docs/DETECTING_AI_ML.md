# Detecting AI/ML in a codebase

"AI/ML" is, of course, **Artificial Intelligence / Machine Learning** — large language models
(LLMs), deep learning, neural networks, reinforcement learning, embeddings, and the surrounding
tooling.

"AI" shows up in CodeExam in three distinct senses, and it's worth separating them before
reading the rest of this page, which is about the third:

- CodeExam was **built** with heavy AI help.
- You **may optionally use** a cloud or local model *during* an examination (see
  [`LOCAL_LLM.md`](LOCAL_LLM.md)).
- CodeExam **detects** AI/ML in the *target* code — and this is the one that surprises
  people: **it uses no AI at run time.**

The detectors are mechanical — pattern matches, AST scans, inheritance resolution,
call-site harvesting — so they are deterministic and reproducible: run them twice on the
same index and the counts are identical, because there is no model in the loop to vary.
That is the property the whole non-LLM side of CodeExam has, and it is what makes these
counts trustworthy in a way an LLM's *judgment* is not: they are **computed, not guessed.**
(A model's verdict — cloud or local — is generated text that can be wrong, or, as #325
showed starkly for a local model, fabricated outright.)

That doesn't mean no AI was involved; it was, at authoring time. The detector rules were
produced by CodeExam's **investigation-to-spec** workflow
(`.claude/skills/investigation-to-spec`): an LLM studies a framework through CodeExam's own
digests, then distills what it finds into a deterministic spec — tagging each rule
*mechanical*, *heuristic*, or *human-or-LLM-seam* and "retiring the LLM out of the runtime
wherever possible." The AI/ML suite came from exactly this: a tour across PyTorch,
Transformers, scikit-learn, Keras, TensorFlow, LangChain, and DSPy. **The LLM is the
planner; the shipped artifact is mechanical rules.** AI's knowledge is baked into fixed
code, not called by it — CodeExam's general pattern.

## Contents

<!-- contents:start -->
- [Quick orientation to a codebase that may use AI/ML](#quick-orientation-to-a-codebase-that-may-use-aiml)
- [The three lead views](#the-three-lead-views)
- [The component detectors](#the-component-detectors)
- [Infrastructure and DevOps](#infrastructure-and-devops)
- [Handing off: `--emit-harness`](#handing-off---emit-harness)
- [Reading the detector output](#reading-the-detector-output)
- [Related](#related)
<!-- contents:end -->

## Quick orientation to a codebase that may use AI/ML

What models a codebase loads, the LLM calls it makes, whether it trains or only runs
inference, what orchestration framework wires it together, what operational stack it
deploys on — these are worth knowing on their own, whatever you're examining the code for.
On an unfamiliar codebase they're often the fastest way to learn whether, and how, it uses
AI/ML at all.

## The three lead views

**AI/ML Pipelines (inferred)** — the best lead-in. CodeExam infers end-to-end pipelines
(RAG, training, inference, agent, LLM-app) from the *co-occurrence* of the component cells
below, so you see how the pieces wire together rather than a flat list. On the LangChain
source tree it finds **192 pipelines across 69 groups** (113 RAG, 53 agent, 15 inference,
…), each rendered as a connected flow — e.g. a RAG pipeline read as
`vector-store(Milvus) → search → llm-call → agent`. (Inference is from co-occurrence, not
traced dataflow; confidence is scoped file > folder > module.)

**Models Used vs. Models Defined** — two different questions. *Models Used*
(`--models-used`) is the named models the code actually loads or calls, deduped and tagged
**api** (a hosted id like `gpt-4o`) vs. **local** (a `.gguf` path or a Hugging Face repo
id). A model-shaped literal that no call site consumes — a config-object default, a
`|| 'id'` fallback, a list of candidates — is reported in a `declared` cell: declared in the
code, not necessarily called, with its api/local tag inferred from the id's shape (#345).
*Models Defined* (`--models`) is model *classes* by inheritance — on the scikit-learn
tree, **474 model classes** (`Pipeline` and `ColumnTransformer` extending `BaseEstimator` /
`TransformerMixin`, the gradient-boosting and mixture bases, and so on). One tells you what
the code *uses*; the other, what it *is*.

**Prompts** (`--prompt-catalog` / `--prompts`) — the LLM prompt catalog, with composite
expansion: ternary branches, `${var}` templates, and `[…].join(…)` assemblies merged into
one searchable entry per logical prompt. It detects inline strings, `getSystemPrompt` /
`systemPrompt:`, `role:"system"` messages, and `.md` skill files — and each entry names the
`file@function` it was found in, in the CLI and the GUI alike, so the catalog doubles as a
map to the code that builds each prompt. The catalog recovered from the minified `cli.js`
inside `claude.exe` — the [README](../README.md) image — is this detector run over
quasi-source.

## The component detectors

Each is a GUI accordion and a CLI flag (the older `--list-<name>` spelling of each still
runs and prints a deprecation warning, as do `--agents` for `--chains`, `--vectors` for
`--embeddings` and `--analysis` for `--explainability`); the
Pipelines view above is synthesized from their co-occurrence.

| Detector | Flag | What it finds |
|---|---|---|
| LLM Calls | `--llm-calls` | SDK calls / endpoints (`messages.create`, `ChatOpenAI`, `LlamaChatSession` and the `session.prompt(` that asks it, llama.cpp's `llama_chat_apply_template`; hosted hosts, Ollama's `localhost:11434` and its `/api/chat` family in a file that names Ollama, LM Studio's client and its `localhost:1234` in a file that names LM Studio) |
| Tools | `--tools` | tool / function-calling defs and dispatch (`@tool`, `input_schema`, MCP) |
| Chains / Agents | `--chains` | orchestration (LangChain / LangGraph / DSPy / CrewAI) |
| Embeddings / Vectors | `--embeddings` | embedding + vector-search sites: cloud SDKs and frameworks (`OpenAIEmbeddings`, `embeddings.create`, `SentenceTransformer`), local runtimes (node-llama-cpp `createEmbeddingContext`, llama.cpp `llama_get_embeddings`, Ollama `/api/embed`, an OpenAI-compatible `/v1/embeddings`), an embedding model named by file or id (`nomic-embed-text-v1.5.Q8_0.gguf`, `BAAI/bge-small-en-v1.5`), vector stores (FAISS / Chroma), similarity search |
| Structured Output | `--structured-output` | schema-constrained output (`with_structured_output`, `response_format`) and grammar-constrained output of the local runtimes (`createGrammarForJsonSchema`, `LlamaGrammar`, `json_schema_to_grammar`) |
| Inference | `--inference` | local generation / prediction (`generate`, `no_grad`, `.predict`; the llama.cpp C API `llama_decode` / `llama_sampler_sample`; MLX and ctranslate2 in a file that imports them) |
| Training | `--training` | training sites (PyTorch loops, HF `Trainer`, `.fit`); a loop over the code's own `backward` reads `own code` |
| Datasets | `--datasets` | dataset defs and loaders (`Dataset` / `IterableDataset`, `tf.data`) |
| Artifacts | `--artifacts` | model load/save (`from_pretrained`, GGUF, safetensors, llama.cpp's `llama_model_load_from_file`) + quantization (BitsAndBytes / GPTQ / AWQ) |
| Models (defined) | `--models` | model classes by inheritance (`nn.Module` / Keras / scikit-learn; `own code` when the base class is defined in the index), and `~` rows for a tensor, optimizer, loss or layer class read from its methods |
| Kernels | `--kernels` | GPU kernels (CUDA `__global__`, Triton `@triton.jit`, numba) |
| Multimodal / Vision | `--multimodal` (`--vision`) | vision encoders (CLIP/ViT), CNNs (ResNet), detection/segmentation (YOLO/U-Net), generative (diffusion/VAE) |
| Post-training | `--post-training` (`--finetuning`) | fine-tuning / alignment (LoRA/PEFT, SFT/DPO/PPO/GRPO, distillation) |
| Reasoning / CoT | `--reasoning` | chain-of-thought *prompt language* (`step by step`, reflection) — a signal over prompt text, not a structural detector |

**Embeddings: local runtimes and named models (2026-11-15).** Until this date the Embeddings
detector knew cloud SDKs and Python frameworks only, so a codebase that embeds with a local
runtime showed nothing: CodeExam's own source (node-llama-cpp, five GGUF models named in
`src/core/embed.js`) reported 10 sites, none of them the real ones, and the index of
node-llama-cpp's own source reported none. Three changes:

- **Local runtimes and more providers** are in the marker table, taken from the runtimes'
  public APIs: node-llama-cpp, llama.cpp and llama-cpp-python, Ollama, an
  OpenAI-compatible `/v1/embeddings` endpoint, transformers' `feature-extraction`
  pipeline, fastembed, LlamaIndex (`OpenAIEmbedding`, `get_text_embedding`), Google
  (`embed_content`), the AI SDK (`embedMany`), and a fixed list of providers' classes
  (`BedrockEmbeddings`, `VoyageEmbeddings`, …). It is a list, not any `…Embeddings` name:
  in a model library `BertEmbeddings` is a layer.
- **An embedding model named in a string** is a site with the name as its id, from the
  families that are embedding models by name (nomic-embed, jina-embeddings, bge, e5, gte,
  MiniLM / mpnet sentence models, text-embedding-3 / ada, EmbeddingGemma, Qwen3-Embedding,
  mxbai, arctic-embed, voyage, Cohere embed, titan-embed). Models Used lists them, local
  or api by family.
- **A marker word inside quoted prose is not a site**: a help line, an error message, a
  docstring opener. A string that is one token (`"pgvector"` as a config value, a name in
  an export list) still counts. In an index built before 2026-12-23, so does every line of a
  notebook, where code is itself a JSON string; a notebook indexed since then is converted to
  its code at build and is read like any Python file, here and by the interpretability
  detector, which used to skip notebooks as data. A `.search(` given a regex literal is a
  string search. The counts on this page for notebooks were measured on indexes that held
  them as JSON text.

Rows before and after on twelve indexes at hand (the same index, the detector alone
changed):

| index | before | after | lost | gained |
|---|--:|--:|--:|--:|
| CodeExam's own source | 10 | 27 | 5 | 22 |
| node-llama-cpp | 0 | 8 | 0 | 8 |
| llama.cpp | 10 | 61 | 3 | 54 |
| LM Studio (bundled JS) | 1 | 19 | 1 | 19 |
| LlamaIndex | 1,583 | 1,606 | 704 | 727 |
| LangChain | 3,529 | 3,180 | 575 | 226 |
| CrewAI | 379 | 525 | 125 | 271 |
| AutoGen | 72 | 121 | 4 | 53 |
| a set of agent-book sources | 79 | 102 | 5 | 28 |
| sentence-transformers | 580 | 553 | 31 | 4 |
| DSPy | 23 | 17 | 8 | 2 |
| a set of LLM-book notebooks | 8 | 8 | 0 | 0 |

Four more indexes had no row before or after (x264, a Qwen3 repository, a RAG-book
source set, GhostArch); the last three were not read to see whether they should have one.

What a hand read of samples found (about 10 to 20 rows lost and gained per index, not
every row):

- **Lost rows are prose**: error messages and docstrings (`raise ValueError("… Weaviate
  Python client …")`), the Discord chat dumps under LlamaIndex's docs (9 of the 14 sampled from its 704),
  string constants in decompiled `.pyc` listings that repeat the `.py` beside them. A
  codebase present only as such listings loses the docstring mentions and keeps the names.
- **Gained rows that are thin**: recorded HTTP exchanges in test cassettes
  (`uri: https://api.openai.com/v1/embeddings`, the kind most of CrewAI's 53 new endpoint rows were in the sample) and model names in
  tests are evidence of use but not sites of it; a model id quoted inside a docstring is
  listed; in a minified bundle the match is a line of a string table.
- **Still missed**: an embedding call through a wrapper with none of these names; a model
  id held in a variable or a config file that is not indexed; the families list is a list
  and a model outside it is not seen.

```
node --test test/test_ai_ml_self_detect.js
node src/index.js --index-path <index> --embeddings -v
node src/index.js --index-path <index> --models-used
```

**Local runtimes in the other cells (2026-11-15).** The same gap, looked for in every
detector: 27 local-runtime calls from the runtimes' public APIs were counted on ten indexes
against the lines any detector reported. What no detector reported is now a marker in the
cell where it belongs:

| what | cell | rows gained |
|---|---|---|
| llama.cpp C API that generates and samples: `llama_decode`, `llama_encode`, `llama_sampler_sample`, `llama_sampler_chain_init` | Inference | 167 in llama.cpp, 4 in node-llama-cpp |
| llama.cpp C API that loads a model: `llama_model_load_from_file` | Artifacts | 33 in llama.cpp, 2 in node-llama-cpp |
| `llama_chat_apply_template` | LLM Calls | 10 in llama.cpp |
| node-llama-cpp, where the model is asked: `.prompt(`, `.promptWithMeta(`, `.generateCompletion(`, only in a file that names the library | LLM Calls | 15 in CodeExam, 4 in node-llama-cpp |
| LM Studio: the client constructed or imported; `localhost:1234` only in a file that names LM Studio | LLM Calls | 11 in LM Studio's bundle, 2 in GhostArch, 1 in LlamaIndex |
| grammar-constrained output: `createGrammarForJsonSchema`, `LlamaJsonSchemaGrammar`, `LlamaGrammar`, `json_schema_to_grammar` | Structured Output | 52 in node-llama-cpp, 9 in llama.cpp, 6 in LangChain, 1 in CodeExam |
| rerankers: `CrossEncoder`, `rerank(`, `createRankingContext` | Embeddings (search) | 17 in LangChain, 16 in LlamaIndex, 2 in node-llama-cpp |
| MLX (`load(`, `generate(` as imported from `mlx_lm`) and ctranslate2, each in a file that imports it | Inference | 10 in LangChain, 4 in the notebooks, 2 in LlamaIndex |

No row was lost on any of the eleven indexes in any of the six cells. Before this, on
CodeExam's own source the `LlamaChatSession` constructor was an LLM call and the lines
that ask the model were not; and a C or C++ program embedding llama.cpp showed no
inference, no model load and no LLM call.

What was tightened after reading the rows, and what is still loose:

- `LMStudioClient` as a bare name gave 63 rows in LM Studio's own bundle, nearly all its
  error messages, some inside multi-line templates that no quote test sees. The marker is
  now the client constructed or imported: 8 rows.
- `llama_decode(` inside a log message was a row; a marker in quoted prose is not a site
  in these cells either (32 rows fewer in llama.cpp).
- In a file that imports MLX, `json.load(` and `librosa.load(` were taken for model
  loads; only a bare `load(` or `mlx_lm.load(` counts.
- **Loose**: a function *definition* counts as a site (`int32_t llama_chat_apply_template(`
  in `llama.h`, `def rerank(`); node-llama-cpp's own source gains 52 Structured Output
  rows that are its implementation and re-exports of `LlamaGrammar`, not uses; decompiled
  `.pyc` listings repeat the `.py` rows. The file gate on `.prompt(` held on CodeExam: all
  15 session prompts are reported and the 7 other `.prompt(` lines, readline's
  `rl.prompt()`, are not. A session prompt in a file that never names the library would
  be missed.
- **Not added**: local fine-tuning tools, and speech and image runtimes beyond what the
  Multimodal cell already has (too few lines in these indexes to measure).

**Models Used names the family of a weights file.** A weights file is listed by its base
name, which can hide what it is: Bram's Whisper model is
`~/.local/share/whisper-models/ggml-small.en.bin` and was listed as `ggml-small.en.bin`,
with nothing saying Whisper and no match for `--filter whisper`. The row now reads
`ggml-small.en.bin (Whisper)` and the filter matches. The family is shown only where it
can be told without guessing: from the file's naming convention (whisper.cpp's
`ggml-{tiny,base,small,medium,large}….bin`) or from a folder of the path that names a
model family the base name does not. On eleven indexes 6 of 148 weights-file rows gain
one (`model.bin (Llama)`, `model.Q4_K_M.gguf (Mistral)`, `model.onnx (BERT)`). Limits:
the key that holds the path (`engines.whisper`) is not read; a base name that occurs
under two folders takes the family of the first. The CLI, the GUI and the MCP tool all
print the family.

**Models Used takes model families from the Multimodal cell (2026-11-15).** Models Used
was built from four cells (LLM Calls, Artifacts, Embeddings, Inference) and declared
literals; a model only the Multimodal cell saw was missing from it. That cell is not fed in
whole, because of what it holds: every row is a word matched on a line with no model id,
and many of the words are not models (`multimodal` is 216 of LlamaIndex's 268 rows;
`vision_tower`, `pixel_values`, `bbox`, `Conv2d`, the dataset ImageNet). What is fed:

- **Only markers that name a model family**: CLIP, ViT, ResNet, VGG, Inception,
  EfficientNet, SSD, YOLO, R-CNN, RetinaNet, DETR, U-Net, DALL-E, Stable Diffusion, Imagen,
  Midjourney, Whisper, wav2vec, HuBERT, EnCodec, SpeechT5, AudioCLIP.
- **Only where the family is used, not mentioned**: the identifier it belongs to is
  called, constructed, subclassed, imported or reached as an attribute (`CLIP(cfg)`,
  `models.ResNet`, `class WhisperAdapter`), or it is a one-token string that is more than
  the bare word (`'resnet50'`, `"openai/whisper-large-v3"`). A help line listing
  "CLIP/ViT/ResNet", a message, running text and a bare label in a list are mentions.
  The quoted-prose test alone was not enough: CodeExam's own index got CLIP, ResNet and
  SSD rows from its help text, a test and the detector's own word list. With the
  used-as-code rule it gets one, ResNet, from a test that passes 'resnet50' as a value;
  the CLI marks that row [test] and --no-tests hides it. (A site is tagged test or example
  code by the rule in `src/core/test-paths.js`, the one `--exclude-tests` reads in the file
  listings and the searches (a `test`, `mock`, `bench` or `example` directory), plus a `demo` or `demos` directory, or a
  name like `test_x.py`, `FooTest.java` or `fake_machine.py`. Before 2026-11-23 the detectors
  used a pattern of their own. The Tier-B `.fit()` and `.predict()` gates inside the training
  and inference detectors still use their narrower one, so that a plain listing does not change.)
- **A family joins the concrete model that carries it** as a second cell, with no second
  row: on Bram, `ggml-small.en.bin (Whisper)  artifact,multimodal`.
- **Otherwise one row for the family**, shown as `Whisper (family named, no model id)`,
  with access `?`: the word does not say whether it is the local model or a hosted
  endpoint. Families that are hosted only (DALL-E, Imagen, Midjourney) are `api`. The
  header counts these rows apart.

On eleven indexes: of the Multimodal rows that name a family, the share used as code is
small (Bram 1 of 29, llama.cpp 1 of 43, LangChain 17 of 70, the notebooks 46 of 221), and
they give 15 family rows in all and 4 merges into a concrete model:

| index | family rows added | merged into a concrete model |
|---|---|---|
| node-llama-cpp, GhostArch, the Qwen repository | none | none |
| CodeExam | ResNet (one site, in a test) | none |
| Bram | none | `ggml-small.en.bin` (Whisper) |
| llama.cpp | Whisper | none |
| LM Studio's bundle | YOLO, CLIP, Whisper | none |
| LlamaIndex | DALL-E (api), Whisper, ViT, CLIP | none |
| LangChain | DALL-E (api), ViT, Stable Diffusion | `whisper-medium` |
| CrewAI | DALL-E (api), ViT | none |
| the LLM-book notebooks | ViT | `resnet18_fp32.onnx`, `whisper-tiny` |

Limits, from reading one site per family row:

- **The model id beside the word is not captured.** `WhisperReader(model="whisper-1")`,
  `model: str = "dall-e-3"` and `DEFAULT_CLIP_MODEL = "ViT-B/32"` give a family row,
  where the line names the exact model.
- **A string that contains the word is taken as a model named as a value**:
  `'sunsmarterjieleaf/yolov12'` is one; `"dalle-image-generator"` (a tool's name) and
  `'TiC-CLIP'` (a label) are not.
- **An identifier that contains the word counts** when it is called or assigned from:
  `t.WhisperEngine = "whisper_engine"` in LM Studio's bundle is an enum member.
- The Multimodal cell reports one marker per line, so a line naming two families gives one.
- Cost: Models Used now runs the Multimodal scan too, about 2 of 7 seconds on the
  llama.cpp index (2,801 files).

**`--models` and `--models-used` point at each other.** The two flags are one word apart:
`--models` is model classes the code *defines*, by inheritance; `--models-used` is named
models it *loads or calls*. On Bram `--models` said "No model classes found", true and
easily read as "no models here", while `--models-used` lists 12. An empty `--models` now
adds: "--models lists model classes this code DEFINES. For named models it loads or
calls, see --models-used (12 found in this index)." An empty `--models-used` points the
other way when `--models` has rows. The GUI's empty Models section says the same without
the count. Other pairs a reader could confuse are not cross-pointed (`--embeddings` and
`--models-used`; `--inference` and `--llm-calls`; `--artifacts` and `--models-used`); the
general answer is the command of issue #304.

**A framework is named only on evidence (since 2026-12-23).** A model class is found by what it
extends, and a bare base name (`Layer`, `Model`, `Module`, `BaseEstimator`) is a name anyone
may give a class; `.backward()`, `zero_grad()` and `optimizer.step()` are methods anyone may
write. On an index of the *Grokking Deep Learning* notebooks, which build deep learning on
NumPy with no framework, `--models` said "27 model classes (Keras 27)" because each extends
the notebooks' own `Layer`, and `--training` said "PyTorch 140" for the notebooks' own
`backward`. The label now follows what the index shows:

- **`own code`**: the base class (for `--training`, the method called) is defined in the index
  itself, and for `--training` no file imports PyTorch. The row stays: the class is a model and
  the site is a training loop, whoever wrote the framework. The digest's `Model:` line says the
  same (`own code (via Layer)`).
- **the framework's name**: the base is qualified (`nn.Module`, `keras.layers.Layer`), or it is
  a bare name and some file in the index imports that framework. As before.
- **the framework's name with `?`** (`Keras?`, `PyTorch?`): a bare name, not defined in the
  index, and no import of the framework anywhere in it. Named for the name alone.

An import is read from a line that starts with `import` or `from`; the index is searched as a
whole, so a model file that gets `Layer` through a project module still reads Keras when Keras
is imported elsewhere. A class the index defines that itself extends a framework class is
followed to the framework.

**Code written from scratch (since 2026-12-23).** The detectors are keyed to libraries and
named APIs, so code that implements deep learning itself gave them little to match. Three
things now show it:

- **A model by what its class does.** A class that extends no known model base is still a
  `--models` row when its methods say what it is, marked `~` (heuristic) with the kind in the
  Extends column: `(tensor)` has `backward`; `(optimizer)` has `step` and `zero` or
  `zero_grad`; `(loss)` is named `…Loss` and has `forward` or `__call__`; `(layer)` has
  `forward` and `get_parameters` or `parameters`; `(autograd function)` has both `forward` and
  `backward`; `(base class)` is the root that this code's own model classes extend. `-v` gives
  the methods the kind was read from. On the notebooks index this adds Tensor, SGD,
  CrossEntropyLoss and Layer (27 rows to 44). Counted before adoption: no class of the 14,901
  in the Android 1.5 Java index matches, none in the CodeExam or Bram indexes; elsewhere the
  matches were custom autograd functions in ML code (5 in `.AI_Manning_recent`, 9 in
  `.sr_gh`, 23 and one optimizer in `.transformers`), labelled PyTorch because they extend its
  `Function`. The digest's `Model:` line does not show these rows.
- **Where the code constructs its own models.** `--models-used` lists model ids written as
  literals, so a codebase that builds and runs its own models read "none". It now adds, below
  its table or its "none": "Model classes this code defines and constructs itself: 11 classes at
  386 sites (Tensor ×298, Linear ×38, SGD ×11, …)". A site is the class name followed by an open
  parenthesis, outside its own declaration and not as a method of something else (`nn.Linear(`
  is not a construction of a local `Linear`). Counted by bare name: two classes of one name
  share their sites, and a function of the same name would be counted too. The GUI's Models
  Used section and the MCP `models_used` tool say the same.
- **"None" that may not mean absent.** When the index defines model classes of its own,
  an empty `--embeddings`, `--inference`, `--artifacts`, `--multimodal`, `--post-training`,
  `--explainability`, `--kernels` or `--llm-calls` adds: "This listing finds use of libraries
  and named APIs. This index defines N model classes of its own … so it may implement this
  itself, and that would not show here". `--embeddings` also names a class of the index whose
  name holds "embed" ("this index defines Embedding itself"). These are pointers, not
  detection: hand-written embeddings, softmax, convolution loops or dropout are still not
  found line by line; `--vocabulary` and `--toc` are where they show. The GUI's empty sections
  do not carry this note yet.

**Plain text is not read for concept words (since 2026-12-23).** `--multimodal` and
`--post-training` match words (`latent`, `diffusion`, `DALL-E`, `distillation`), so they skip
files that hold prose or data: Markdown and reStructuredText, YAML, JSON, CSV and TSV, and now
`.txt` and `.log` and the prose files with no extension (`LICENSE`, `README`, `NOTICE`,
`COPYING`, `AUTHORS`, `CHANGELOG`, `CONTRIBUTING`). On the same notebooks index 41 of the 42
multimodal sites were lines of `reviews.txt`, a data file of movie reviews, and the other was "LATENT OR OTHER DEFECTS" in a licence. A concept named only in a README is
therefore not listed here; `--reasoning` and `--explainability` already worked this way.

**Bulk data files are not read at all (since 2026-12-23).** A plain-text file (`.txt`, `.log`,
`.csv`, `.tsv`, `.jsonl`, `.dat`) of over a million characters is data, and no AI/ML listing
reads it. The notebooks index holds three (`reviews.txt`, `ham.txt`, `spam.txt`: 66 of its 78
million characters), and Models Used took 18 seconds, and Pipelines 30, to say "none"; they now
take about 2. A model id or a library call that appears only inside such a file is not listed.

**A Models row leads to its class (since 2026-12-23).** Each row carries the line the class
starts on, so the GUI opens the definition and not the top of the file. A class defined more
than once in one file is one row, at its first definition.

**`--datasets` reads the import form (since 2026-12-23).** `from keras.datasets import mnist`,
`from sklearn.datasets import load_iris` and `from torchvision.datasets import CIFAR10` are
loader rows, named for the first name imported; before, only the attribute path
(`keras.datasets.mnist`) was. Later names on the same import line are not listed.

## Infrastructure and DevOps

Beyond the AI/ML cells, an **Infrastructure** view (`--infrastructure` / `--infra`)
surfaces the non-AI operational stack — Containers, Kubernetes, IaC, Cloud, and CI/CD —
detected mechanically from file shapes (docker-compose files and Dockerfiles, K8s manifests,
Terraform, CI configs) and cloud-SDK usage. A Dockerfile is listed under the names the index
holds by default, `Dockerfile` and `*.dockerfile`; a `Jenkinsfile` is not indexed by default.

## Handing off: `--emit-harness`

Detection is read-only, with one exception you run yourself: `--emit-harness` emits a
runnable PyTorch forward-hook activation harness for a detected model class (`file@Class`
to disambiguate). CodeExam never runs it — it writes the `.py`, and you do.

## Reading the detector output

Detection is **pattern-based**: it favors recall (erring toward flagging rather than
missing), marks its heuristic matches as such rather than hiding them, and keeps distinct
names rather than over-collapsing them (LangChain's **876** chain/agent sites are reported
as 684 chain / 41 graph / 151 agent, with the 28 heuristic matches flagged as such). Two
things to keep in mind:

- **Recall over precision means false positives happen** — read a cell as "worth
  checking," not "confirmed."
- **Minified or obfuscated code degrades detection.** On the minified `cli.js`, the
  Models-Used detector reports a spurious `Response` and the pipeline view collapses to one
  vague "agent" — the names a minifier destroyed can't be recovered (see
  [`QUASI_SOURCE.md`](QUASI_SOURCE.md)). Trust the detectors most on real source, and
  distrust `--models-used` on minified bundles specifically.

The suite has been stress-tested on large real codebases — Claude Code's minified `cli.js`,
Codex's Rust source, and the major framework and model trees (PyTorch, Transformers,
scikit-learn, Keras, TensorFlow; model repos such as DeepSeek, Qwen, Llama). It remains an
area of active development.

## Related

- The **prompt catalog** also serves orientation on any codebase that uses prompts — since
  each entry names the `file@function` it lives in, it doubles as a map to the
  prompt-bearing code — see [`UNCOVER_KEY_CODE.md`](UNCOVER_KEY_CODE.md).
- Detecting AI/ML *inside a minified bundle or a binary* is quasi-source in action —
  [`QUASI_SOURCE.md`](QUASI_SOURCE.md).
- The full **determinism boundary** — which CodeExam commands are mechanical (like these
  detectors) and which involve a model — is enumerated in
  [`REPRODUCIBILITY.md`](REPRODUCIBILITY.md) and [docs/model-support.md](model-support.md).
