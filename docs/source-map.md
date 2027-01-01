# CodeExam source map

*The words on this page — HOF, mechanism, candidate, rubric, ladder — are defined on [`CODEEXAM_JARGON.md`](CODEEXAM_JARGON.md).*

A one-line tour of every first-party source file in the repo — what it is,
where to look, and what to read first. Ordered roughly from the outside in:
launchers, then the CLI core, then commands, engines, GUI, dev scripts, tests.

This file is also machine-read: `scripts/add-license-headers.js` parses the
`` - `path` — description `` bullets below to fill each file's license-header
description line. Keep that exact bullet shape (backticked repo-relative path,
an em dash, one line); a file missing from this map gets a header with no
description rather than a guessed one.

Not covered here: vendored code (`public/vendor/`), grammars, sample corpora,
and data catalogs — those are not first-party source. The vendored code and
grammars are inventoried, with their licences, in `THIRD-PARTY-NOTICES.md`.

## Launchers

- `ce` — POSIX shim running `node src/index.js` with CODEEXAM_INVOKED_AS=ce so help echoes the short name
- `ce.bat` — Windows shim: sets CODEEXAM_INVOKED_AS=ce, then runs node src\index.js
- `CodeExam` — POSIX shim identical to `ce` but sets CODEEXAM_INVOKED_AS=CodeExam for long-form help
- `CodeExam.bat` — Windows counterpart to `CodeExam`; sets CODEEXAM_INVOKED_AS=CodeExam, runs src\index.js

## src — entry points and shared plumbing

- `src/index.js` — CLI entry point: parses argv, loads the index, dispatches every command; handles --gui/--multi-index
- `src/argparse.js` — declarative CLI flag table plus parser, deprecation and typo hints; sole source of --help text
- `src/server.js` — GUI HTTP server: /api JSON routes over loaded indexes, index building, LLM chat and Overview by AI
- `src/mcp-server.js` — MCP stdio server exposing CodeExam's index-query tools (search, callers, digest, overview, claim candidates) to MCP clients
- `src/archive.js` — expands ZIP/TAR/GZIP/HAR archives in memory (nested, depth-capped) for --build-index; zip-bomb guards
- `src/binstrings.js` — extracts printable strings from binaries into indexable .op pseudo-source, with a Windows binary's import and export tables as comments; C++ demangling optional
- `src/build-worker.js` — worker thread that runs CodeSearchIndex.buildIndex off the main loop, streaming progress to the parent
- `src/mechanisms-build-worker.js` — worker thread that runs the mechanisms build (the grouper and the purpose harvester, `buildMechanismsFile`) off the main loop for the GUI's Build button, posting the phase and the outcome to the parent
- `src/glob.js` — zero-dep glob expander over Node fs supporting `*`, `**`, and `?` for file discovery
- `src/json-stream.js` — streaming byte-level JSON object parser that reads >2GB index files via chunked fd reads
- `src/utils.js` — shared SearchResult class, path/name display helpers, and the extension sets that gate indexing
- `src/version.js` — SERVER_BUILD restart canary plus CE_VERSION read from package.json for provenance headers
- `src/extractors/bun.js` — decodes `bun build --compile` standalone binaries, recovering embedded JS modules (PE-cert aware)

## src/commands — one module per CLI surface

- `src/commands/analyze.js` — runs --analyze / --claim-analyze / --multisect-analyze / --file-analyze: prompts, masking, LLM calls
- `src/commands/browse.js` — index browsing: stats, list/show files, list functions, extract, bundle seams, extension census
- `src/commands/build_fp_renames.js` — writes _FP_ display renames into rename_map.json for cross-source fingerprint matches above a threshold
- `src/commands/callers.js` — --callers/--callees/--most-called/--call-inventory over the index's call graph, with depth and filters
- `src/commands/carve.js` — --carve clusters|calls: an index's mechanisms under numbered sections and sub-sections, by the likeness of their text or by the calls between them
- `src/commands/census.js` — --census-imports: ranks import targets (Python, JS/TS, C/C++, Objective-C, Java/Kotlin, C#, Go, Rust, Swift, Scala) across one index or a whole multi-index corpus
- `src/commands/claim.js` — --claim-search: LLM extraction of TIGHT/BROAD multisect terms from claim prose, then runs both searches
- `src/commands/claim-chart.js` — builds one-row-per-element claim charts merged across targets; CE owns structure, model fills cells
- `src/commands/locate-embed.js` — --claim-locate --embed-candidates: per claim element, the functions --semantic-search lists first, offered to the locator's pick beside the names its own search found
- `src/commands/claim-locate.js` — proposes symbols from a claim, verifies them against the index, navigates callees, emits targets
- `src/commands/claims-loop.js` — fills pseudo-claim chart cells from anchors and measures draft-vs-retrieval agreement; flags redrafts
- `src/commands/concepts.js` — --concepts [filter]: the concepts the Overview prints, on their own, each with its example, its top files and the mechanisms that carry the word
- `src/commands/copyrights.js` — --copyrights: the copyright-holder table, presumptive first vs third party, licenses and license documents
- `src/commands/dedup.js` — duplicate reporting: file SHA1, function, near, structural, and string-call fingerprint families
- `src/commands/digest.js` — --digest / --comments-only: renders mechanical function, class, and file digests with no interpretation
- `src/commands/exports.js` — --exports: tier-marked, definition-resolved export catalog per package; --emit-catalog writes it as JSON, after each index of a --multi-index run and whole each time (writeCatalogFile), with each index's imports kept beside it so a run can go on (usesFileOf, recordedUses); --used-by reads a catalog without the index's own use unless --show-own-use
- `src/commands/exports-named.js` — what --exports and --imports-from print for Go, Rust, C#, Swift, Scala, Objective-C and Windows binaries (the languages and files that state their own exports)
- `src/commands/extract_js_from_binary.js` — dispatches a native binary to its bundler-specific JS extractor (Bun today) and prints the result
- `src/commands/fingerprint.js` — builds string+call-name fingerprints per function (hash and Jaccard) for bundling-resistant matching
- `src/commands/graph.js` — --call-tree/--class-tree/--file-map/--file-tree renderers, with Mermaid diagram output
- `src/commands/harness.js` — emits a runnable PyTorch forward-hook activation-capture script from static nn.Module analysis
- `src/commands/hof.js` — --hof: the HOF self-test in one process: the grouper, the drafter, an optional synonymizer and the locator run in-process with a whole-run cost preflight, each step echoed as its ce equivalent and logged, the files under <index>/hof/, the report with its "How to read this" footer
- `src/commands/imports.js` — --imports resolves imports against a serialized export catalog; --bom emits the dependency bill of materials
- `src/commands/imports-from.js` — --imports-from: joins this index's imports against a second index's exports (resolved/private/not-found)
- `src/commands/infrastructure.js` — --infrastructure: prints detected Containers/Kubernetes/IaC/CI-CD artifacts, marking heuristic hits
- `src/commands/inspect_binary.js` — terse per-binary report of format, signing, framework, and embedded source hints before deeper extraction
- `src/commands/interactive.js` — REPL that keeps the index resident and dispatches slash-commands to the same do*() handlers as the CLI
- `src/commands/embed-distance.js` — --embed-distance: cosine distance under a local embedding model from a text to one other text, to a list, or to every mechanism entry of the index (label and member names in chunks of 8, best chunk, vectors cached beside mechanisms.json); rows of rank, cosine and candidate under one header line (rowHeader, formatRow), the median as the baseline, --filter keeping ranks; a first run under a model says on stderr what it will embed and reports about once a minute; for a claim file a closing table of the nearest entry per element, the nearest n under --summary-top (renderSummary); with --function-text each entry scored by its label and its best member function's mechanical text together (functionTexts, rankFused; a second cache file of per-function vectors); with --toward-code the elements are reworded by a model first and ranked by the rewording, each listing printing "searched as:" under the element (toward-code.js)
- `src/commands/mechanisms.js` — --build-mechanisms writes <index>/mechanisms.json (the grouper in cover mode, optional --describe sentences); --mechanisms lists it one row per function set, --toc is its table of contents
- `src/commands/metrics.js` — discovery metrics plus the AI/ML inventory family: hotspots, entry points, gaps, classes, vocabulary, models
- `src/commands/multisect.js` — multi-term intersection search: parses term syntax, scores by IDF, ranks function/file/folder scopes
- `src/commands/prompts.js` — --prompt-catalog: finds LLM prompt strings by confidence-ranked heuristics and emits them untruncated
- `src/commands/pseudo-claims.js` — drafts illustrative pseudo-claims from anchor-function evidence packs, with grounding and fixed caveats
- `src/commands/search.js` — --search/--literal/--fast/--regex/--files-search/--folders-search plus rename-marker query expansion
- `src/commands/synonymize.js` — rewrites claim wording away from a codebase's identifiers to manufacture a retrieval gap; never reads an index
- `src/commands/semantic-search.js` — --semantic-search: search an index for text by meaning, under a local embedding model; --build-embeddings: build what it searches
- `src/commands/toward-code.js` — --embed-distance --toward-code and --semantic-search --toward-code: reword each claim element toward an index's own names with a model, one call per element, as the search query --embed-distance ranks by

## src/core — the engine room

- `src/core/CodeSearchIndex.js` — core index class: builds/saves/loads indexes, parses functions/classes, serves literal/inverted/regex search
- `src/core/CSI-helpers.js` — deobfuscates minified JS, infers opaque names, scans string/comment state, classifies command gates
- `src/core/TreeSitterParser.js` — WASM tree-sitter extraction for 16 grammars, with binary sniffing, a size cap and a per-parse timeout
- `src/core/ai-ml-detectors.js` — 17 AI/ML detector methods (models, kernels, training, LLM calls, chains…) mixed onto the index prototype
- `src/core/ai-overview.js` — agentic prose orientation: drives Claude/OpenAI/Gemini over CE's own MCP tools and sums per-turn cost
- `src/core/ai-overview-local.js` — runs the Overview by AI on a local GGUF via node-llama-cpp tool-calling, with tool-floor and refusal guards
- `src/core/air-gapped.js` — enforces --air-gapped: blocks cloud calls, scrubs API keys, probes connectivity, emits the disclaimer
- `src/core/answer-disclosure.js` — appends a post-hoc note stating what a declining answer actually searched, rather than scoring refusals
- `src/core/breadcrumbs-commands.js` — extracts telemetry breadcrumbs and the CLI/route/GUI-action command catalog from indexed lines
- `src/core/bundle-seam-detection.js` — detects esbuild module-wrapper seams in minified bundles and recovers per-module names and previews
- `src/core/calls.js` — call-graph engine: resolves callees, finds callers, builds call inventories and per-name call counts
- `src/core/carve.js` — an index's mechanisms carved into sections and sub-sections, two ways: clusters of their text embeddings (Ward's method), or communities of the calls between them (Louvain); headings from label words; no language model
- `src/core/canonical-funcs.js` — groups identical function hashes and picks a canonical representative (shortest path) per group
- `src/core/claim-class.js` — picks a pseudo-claim's statutory class (method, system or apparatus) by a stated word-list rule, with its reason
- `src/core/claim-genericity.js` — scores a claim element generic-bookend vs mechanism via I/O-verb shape and corpus word frequency
- `src/core/claim-terms.js` — shared claim tokenizer: stop list, acronym rule, stemmer, and TF-IDF pick of distinctive claim words
- `src/core/client-server.js` — detects declared HTTP routes and client calls, then reconciles them to flag missing server code
- `src/core/local-chat-tools.js` — resolves the local GUI Chat's tool menu: the curated core, or the CE_LOCAL_CHAT_TOOLS override (all / +names / names), with a startup note when the menu is unmeasured
- `src/core/copyrights.js` — copyright/license notice harvest: holders normalized and counted, a first-vs-third presumption from counts, license documents apart
- `src/core/credential-mask.js` — masks credential values in tool output while keeping file, line and identifier visible
- `src/core/data-structs.js` — finds struct/enum/union/typedef/interface/record definitions per language and ranks them by references
- `src/core/declarations.js` — finds module-level data declarations (prompts, rule lists, menus, regex tables) by line range and joins them to the functions that name them, for evidence packs
- `src/core/dep-claim-rules.js` — 13 awk-derived plus 5 new named patterns that read one claim's dependency and parent number
- `src/core/dep-claims.js` — resolves a claim set's dependency graph: depth, parent policy, contribution kind, and a residue report
- `src/core/distance-helpers.js` — name-token, Jaccard, directory-prefix and file-extension distance functions for dupe/peer scoring
- `src/core/exports-java.js` — reads what a Java or Kotlin codebase marks as its API, names its libraries, and joins imports to its types
- `src/core/exports-binary.js` — Windows binaries for the export catalog: a DLL as a library of the names its export table states, and the join of another binary's import table to them
- `src/core/exports-c.js` — reads what a C or C++ codebase offers through its headers, names its libraries by directory, and joins #include to them
- `src/core/exports-csharp.js` — C# for the export catalog: projects from .csproj files, namespaces, public top-level types, and the join by using directive
- `src/core/exports-go.js` — Go for the export catalog: modules from go.mod, packages by directory, capitalised names, internal/ packages
- `src/core/exports-named.js` — the export catalog and import join for languages that state their own exports (Go, Rust, C#, Swift, Scala, Objective-C) and for Windows binaries, in one shared shape
- `src/core/exports-objc.js` — Objective-C for the export catalog: frameworks from podspecs, Xcode targets and module maps, what their public headers declare, and the join by #import
- `src/core/exports-rust.js` — Rust for the export catalog: crates from Cargo.toml, the module tree from lib.rs, pub items, and re-exports followed inside the crate
- `src/core/exports-scala.js` — Scala for the export catalog: Maven modules, packages, top-level types, and the join by import, Java files' imports of Scala types included
- `src/core/exports-swift.js` — Swift for the export catalog: modules from Package.swift targets, public and open top-level names, and the join by import statement
- `src/core/exports-js.js` — reads the packages a JavaScript or TypeScript index declares (package.json, its exports map, and what each entry file exports) and joins imports to them
- `src/core/exports.js` — reads a Python package's declared API (__all__, export decorators, __init__ re-exports) into A/B/C tiers; names a package as it is imported, with the archive or wrapper folder it was found under taken off (importDirs)
- `src/core/extension-census.js` — unions archive-internal and on-disk skips into the "present but not indexed" extension report
- `src/core/filter-match.js` — one predicate for GUI/CLI filters: substring by default, /pattern/flags for opt-in regex
- `src/core/funcstr-corpus.js` — loads external funcstr-hash dumps as a DF corpus, labeling functions common / rare-shared / novel
- `src/core/function-text.js` — text for one function, class or file built from the index alone, no model: the name as words, the body's identifiers that are rare in the index, comments and string literals, and the names of the file, class, callees and callers; a class or file as chunks of its ranked vocabulary; the roll-up of function scores to a unit and the reading of a set at a depth; for scripts/function-text-reach.mjs
- `src/core/function-bounds.js` — language-aware function-end detection for the regex parser: masks strings, comments and regex literals, then finds brace, arrow-expression or indentation ends; dedupes the tree-sitter + regex merge
- `src/core/hof.js` — the HOF self-test's model-free parts, shared by --hof and scripts/hof.mjs: the parsers of cand.lst, the anchors sidecar and the targets file, the ladder (function/class/file/miss; exact/near/elsewhere), the run layout and directory rule, the preflight arithmetic and plan, the table and Markdown report with its footer
- `src/core/hotspots.js` — ranks important functions, entry points, domain functions and classes, skipping vendored/minified noise
- `src/core/import-join.js` — joins one index's imports to another's export catalog, verdicting resolved / private / not-found; tells an index's own use from others' (isOwnUser) and takes it out of a catalog as read (stripOwnUse)
- `src/core/imports.js` — per-language import extractor (Py/JS/C/Java/C#/Go/Rust, plus HTML script/link/importmap tags and run-time dynamic loads) classifying rows internal/stdlib/third-party/vendored; reads manifests, build files and lockfiles
- `src/core/index-manager.js` — holds the GUI server's named indexes; replace() releases the old one, forces a GC when one is available, and logs process memory per stage; activate() makes another loaded one the active one
- `src/core/llm-runner.js` — resolves cloud/GGUF model descriptors and runs the calls, with cost gates, truncation tracking and provenance
- `src/core/loop-score.js` — scores a blind claim chart against drafted anchors: recall, mechanism PRESENT, control FPs, dependent grades
- `src/core/rubric-score.js` — scores a pseudo-claims run against a hand rubric page: MET / PARTIAL / ABSENT per row, surplus binned
- `src/core/mechanism-grouper.js` — clusters index functions into candidate mechanism groups from token, class, file and command seeds
- `src/core/mechanism-ranker.js` — one comparative LLM pass assigning each candidate group a bounded exploration-priority verdict
- `src/core/embed.js` — the local embedding substrate: the model registry with each model's retrieval prefixes (nomic ships; jina, CodeRankEmbed, Qwen3-Embedding named), the text per mechanism entry and its chunks of member names, the checkpointed vector cache (JSON arrays, base64 floats above 1,024 dims) and cosine; --embed-distance and scripts/describe-reach.mjs score an entry through it the same way
- `src/core/mechanisms-index.js` — builds, saves, loads and folds <index>/mechanisms.json, the persisted cover of an index's functions by mechanism record; the entries every consumer lists (records with identical member sets as one) and the --mechanisms and --toc renderings
- `src/core/mechanisms-describe.js` — one model sentence per mechanism record: the pack, the prompt, the cleaner, the pass with its cost gate and its failure stop; the CLI's --describe and the GUI's Describe button both run it
- `src/core/multisect.js` — two-phase multi-term intersection search, with per-term file counts and comment-vs-code match weighting
- `src/core/openai-util.js` — OpenAI-shape helpers: reasoning budget floor, temperature gating, usage/text/finish-reason readers
- `src/core/overview.js` — builds and renders the fast+deep orientation summary: counts, structure, vocabulary, key files, entry points
- `src/core/pe-tables.js` — a Windows PE file's import, delay-load import and export tables, read from the bytes; and the comment block that carries them in a .op
- `src/core/pricing.js` — per-1M rate table for Claude/OpenAI/Gemini plus the USD cost estimator every AI surface shares
- `src/core/provenance.js` — builds the print-out provenance banner (version, index, command, AI engine) and masks secrets in argv
- `src/core/providers.js` — cloud-LLM registry (Claude/OpenAI/Gemini) with a resolver that defaults deliberately and fails loud
- `src/core/gui-catalog.js` — what the GUI server answers about its exports catalog: which file, whose imports it counts, this index's imports joined to it (who provides), and its exports set against the catalog's users (who uses), own use left out (withoutSelfUse)
- `src/core/gui-launch-args.js` — what `ce --gui` accepts and what it passes to the GUI server, taken from the server's own list of options
- `src/core/server-args.js` — the GUI server's own command-line options: either spelling of each, a value after a space or '=', and a refusal for any option it does not know
- `src/core/pseudo-claim-triage.js` — deterministic KEEP/REVIEW/DROP first cut over a run's pseudo-claims, each verdict carrying its reasons
- `src/core/ranker-eval.js` — dev harness scoring candidate orderings and group purity: tie-aware Spearman, recall@k, GT matching
- `src/core/referenced-resources.js` — aggregates the external surface: env vars, URLs, paths, subprocess commands, cloud config, model IDs; and the services of the bill of materials (hosts where a request is made)
- `src/core/rename.js` — persists and applies the display-name rename map, and infers names for opaque minified identifiers
- `src/core/stack-detectors.js` — detects the ops stack (Containers, Kubernetes, IaC, Cloud, CI/CD), tagging hits mechanical or heuristic
- `src/core/structural-fingerprint.js` — normalizes function bodies to funcstrings, hashes them exact/tight, and diffs near-dupes by word holes
- `src/core/test-paths.js` — the one rule for test code (a file by its path, a function by path, name or test attribute, a mechanism when every member is; shared with the claim tools' test gate and the mechanism listings), --exclude-tests and --no-tests as one meaning for every command that reads them, the closing `Tip:` line every command that leaves test code out ends with, and the stderr note, per command, for a run in which a command does not read the options
- `src/core/symbol-verify.js` — verifies a model's proposed symbol names against the index and navigates one hop from survivors (`claim-locate` takes a bounded second hop from the callees it promotes, resolving a bare callee to its seed's class first)
- `src/core/vocabulary.js` — TF-IDF vocabulary discovery with noise-doc exclusion, concept extraction, and LLM-prompt formatting

## public — the GUI client

- `public/index.html` — single-page shell: menu bar, three panes, accordion sections, and all modals/overlays
- `public/app.js` — GUI orchestrator: accordion loading, click wiring, workspace, LLM analysis, Chat tab, boot
- `public/catalog-control.js` — the page's control for the server's exports catalog: which file is loaded, whose imports it counts, Browse, Load, Clear, and the Show own use box
- `public/api.js` — fetch wrappers for every /api/* endpoint; 5-min default timeout, 10-min for index loads
- `public/click-handlers.js` — routes function/file/class/vocab row clicks to fetches and middle-pane renderers
- `public/console.js` — right-bottom tab switching plus the in-GUI REPL running CLI commands via /api/exec
- `public/context-menu.js` — right-click menu for symbols/files, plus LLM engine status and availability gating
- `public/dialogs.js` — modal dialogs: Load Index, Build Index, Search, Confirm, and the GGUF model browser
- `public/dom-utils.js` — dependency-free DOM helpers, path/name formatters, and search-highlight utilities
- `public/layout.js` — pane show/hide, column and split resizers, left-pane filter, find-in-pane, Window menu
- `public/list-renderers.js` — left-pane structural lists — functions, files, classes, dupes, AI/ML groups
- `public/menu-bar.js` — top dropdown menus and their action dispatch, plus the README popup and tour engine
- `public/mermaid.js` — renders Mermaid diagrams in the right-top pane: zoom, SVG/PNG export, Relationship View
- `public/middle-pane.js` — middle-pane chrome (loading, nav history) and its result renderers, incl. multisect
- `public/overlays.js` — non-modal floating panels: side-by-side compare and the extraction-prompt viewer
- `public/prompts-and-catalog.js` — lists+details for Prompts, Breadcrumbs, Bundle Seams, Catalog, Struct Diffs
- `public/section-popout.js` — gives every left-pane list a pop-out button of its own
- `public/source-viewer.js` — renders function/file source in the middle-bottom pane and linkifies call sites
- `public/state.js` — the single shared mutable state object passed by reference across every GUI module
- `public/style.css` — the GUI's dark IDE theme: CSS variables, three-pane layout, accordions, dialogs, tour
- `public/tours.js` — pure-data guided-tour step definitions shared by the GUI spotlight and `ce --tour`

## scripts — dev and evaluation harnesses

- `scripts/add-license-headers.js` — idempotent Apache-2.0 header inserter; reads this file for per-file descriptions
- `scripts/anchor-recall.mjs` — scores claim-search recall against saved anchors on CE's four-rung ladder
- `scripts/build-claim-frame-tables.mjs` — frequency tables of the FRAME words of litigated software claims: preamble classes, skeletons, transitions, element openers, dependent frames
- `scripts/build-claim-genre-df.mjs` — builds the content-word document-frequency JSON for the genericity score
- `scripts/build-first-run-index.mjs` — rebuilds samples/FIRST_RUN_INDEX.zip from the tracked samples/ tree: hybrid build, base path sanitized to "samples" (#237), deflate zip, verified load
- `scripts/check-app-loads.mjs` — smoke test that evaluates app.js's module graph under DOM stubs
- `scripts/claim-ballpark.mjs` — ranks which index best matches each claim via multisect hits; no model calls
- `scripts/claim-frame-overlap.mjs` — the fumes number: how much of a pseudo-claim's vocabulary is the identifiers of the code it is anchored to; reads sidecars and artifacts, --frame adds the frame shares
- `scripts/claim-locate-stability.mjs` — measures run-to-run repeatability of --claim-locate targets
- `scripts/claim-selftest.mjs` — deterministic offline retrieval regression score against curated anchors
- `scripts/concepts-recall.mjs` — the accuracy measurement of CODEEXAM_CONCEPTS.md: how many words from a codebase's own README and docs headings are among its concepts (first 12, 24, 50, all), how many are in the vocabulary at all, and which kind each miss is; no model calls
- `scripts/doc-contents.mjs` — keeps the "## Contents" list at the front of a long docs page equal to the page's own "##" headings; --check reports a stale or missing list and changes nothing
- `scripts/engine-qualify.mjs` — pass/fails an engine on pinned negative+positive chart sidecars; no model calls
- `scripts/field-note.mjs` — turns an annotated CE transcript's [[comments]] into a post-ready markdown checklist
- `scripts/hof.mjs` — the HOF test as ce subprocesses, the form of 2026-11-03, superseded by `ce --hof` and kept until a parity run retires it; the shared parts come from src/core/hof.js
- `scripts/hof-stage1.mjs` — scores every HOF claim against every grouper group of its index by tier-0 text (BM25, no model): where does the drafted group rank? --index-path alone reads the runs --hof wrote under <index>/hof/
- `scripts/hunt-repeat.mjs` — reruns one --claim-locate --hunt command N times and reports the distribution
- `scripts/litigated-claims-fetch.mjs` — fetches litigated US patents' claim 1 + dependents from Google Patents
- `scripts/mechanism-containment.mjs` — do the mechanism records hold the functions cited for a claim or a feature: against the names litigants cite in public claim charts (--filings) or the lines a hand-written rubric page cites; per filing or page, the records holding each cited function, the best record, how many records hold them all; no model
- `scripts/function-text-reach.mjs` — does that mechanical text sit near a claim limitation under the local embedding model: every function, class, file and mechanism of an index ranked per chart row of the public claim charts (--filings) or per claim of a self-test run (--hof, --claims-file for other wording), the mechanism's label and members as baseline, each function text rolled up to the coarser units, a shuffled control; large indexes sampled (--pool); with --reword each chart row's limitation is reworded by a model through toward-code.js before it is embedded (blind, restate, label and spec arms, rewordings kept on disk), scored with sameness, crowding and a wrong-index control; with --rollup the groups' ranking is rolled up into directories and files, and with --units into the sections of a clustering read from files, by four fixed rules, with "read by" lines for the cost beside the flat list
- `scripts/pseudo-claim-loop.mjs` — runs the pseudo-claim loop: synonymize, chart blind, score vs answer key
- `scripts/pseudo-claim-rubric-score.mjs` — scores --pseudo-claims runs against a hand rubric page: MET / PARTIAL / ABSENT per row, surplus binned
- `scripts/rank-eval.mjs` — scores a candidate ordering against tiered ground truth (Spearman, recall@k, purity)
- `scripts/recap-chart-agreement.mjs` — the agreement harness: clones, indexes and scores the code fourteen litigants' claim charts cite against what --claim-locate and --claim-chart find; the reach and rule tiers run with no model
- `scripts/recap-chart-drafter-ceiling.mjs` — the drafter's ceiling on real claims: seeds --pseudo-claims with the litigants' cited functions and, in the ce-seeded step, with CodeExam's own top-ranked candidate groups (--candidates --rank), and compares each drafted claim to the asserted one element by element, with a floor and a control
- `scripts/describe-reach.mjs` — does a claim element reach the mechanism entry holding its anchor when the entries' model-written descriptions are what is embedded (nomic through node-llama-cpp, cached per run), against BM25 on the same texts, a shuffled control and the locator's own HOF result; a measurement for #322 on #359's unit, results in docs/describe-reach.md
- `scripts/embed-reach.py` — embeds claim elements and index symbols with CodeBERT and UniXcoder (Python, torch) for the #322 reach measurement; resumable, logs device and time
- `scripts/embed-reach-score.mjs` — scores those vectors with no model: a cited name's best rank across elements, hits within 25 and 60, CodeExam's name search and a shuffled control as comparators; renders docs/embedding-reach.md
- `scripts/recap-claim-chart-search.mjs` — find public claim charts that cite open-source code, and catalog what they cite
- `scripts/splitter-compare.mjs` — prints CE's claim-element split beside the attorney's rows for one patent

## test — the suite (node:test, `npm test`)

- `test/helpers/option-table.js` — the one reader of the option table in src/argparse.js for the tests that hold --help and docs/cli.md to it
- `test/test_ai_ml_self_detect.js` — AI/ML detectors: a pattern-table line is not a framework instance (#227)
- `test/test_air_gapped.js` — air-gap guard: flag state, assertLocalOnly gate, API-key scrub, disclaimer content
- `test/test_anchor_recall.js` — anchor-recall scorer: output parsing, four-rung tier ladder, gap accounting
- `test/test_answer_disclosure.js` — refusal detection and disclosure notes over 11 verbatim local-model captures
- `test/test_local_chat_tools.js` — the local Chat tool menu: curated default, CE_LOCAL_CHAT_TOOLS all / +names / names, unknown names ignored with a note
- `test/test_archives.js` — --build-index archive expansion: ZIP/TAR/GZIP, zip-in-zip, encryption, `!` paths
- `test/test_basic.js` — CodeSearchIndex smoke: build, search, function parsing, extraction, persistence reload
- `test/test_binary_sniff.js` — TreeSitterParser guards: binary/MPEG-TS sniff keeps grammars off non-source (#299)
- `test/test_binstrings.js` — binstrings: string extraction, noise filter, mangled names, .op pseudo-source gate
- `test/test_bom_catalog.js` — --bom --catalog (--platform-catalog): externals a catalogued library provides are classed "platform" or "catalogued", in every catalogued language; --all-headers catalogues a whole header tree
- `test/test_bom_not_external.js` — --bom rows that said "external" about the language's own or the codebase's own (Python and C/C++ standard lists, Python packages anywhere in the index, Rust enums and modules, android.Manifest); one Java library or Rust crate on one row; Rust paths written out in full; [test-only]; the no-manifest note
- `test/test_bom_points_to_services.js` — the reports about imports say when the code also reaches services by URL, and --exports says when it also serves routes
- `test/test_bom_services_section.js` — the "services reached over the network" section of --bom: which URLs make a row, which are only counted, and that the package counts do not move
- `test/test_call_inventory.js` — --call-inventory: in-index vs external callee split, provenance labels, --filter
- `test/test_carve.js` — --carve clusters|calls: the two techniques recover planted groups, the listing's rows and tags, the header's counts, what is said when something is missing, and the command line
- `test/test_catalog_merge.js` — several catalog files as one: --merge-catalogs writes one, a.json+b.json and @list read several without writing, and a file of catalogs joined end to end is recognised
- `test/test_catalog.js` — #162 catalog emit: buildCatalogEntry root aliasing, mergeCatalog de-dupe and refresh
- `test/test_command_catalog.js` — the command catalog's CLI rows and option-to-handler joins on in-memory indexes: four-element argparse rows, one-line and block dispatch, modifiers, dispatch tables, and one answer whatever the file order
- `test/test_claim_analyze.js` — claim-analyze: claim scope, term probes, multisect scope ladder, per-element arm
- `test/test_claim_ballpark.js` — claim-ballpark script: distinctive-term selection, row reduction, ranking
- `test/test_claim_chart.js` — claim-chart pipeline: table structure, target budget, verdict merge, provenance, HTML
- `test/test_claim_class.js` — pickClaimClass: the deterministic statutory-class rule, its branches with reasons, apparatus among them
- `test/test_claim_frame_tables.js` — the frame tables of litigated claims: class rule, openers, skeletons, element and dependent frames, the shipped JSON
- `test/test_claim_genericity.js` — claim genericity: head verbs, IO vs mechanism cues, element-class tallies
- `test/test_locate_embed.js` — --claim-locate --embed-candidates: the candidates the embedding adds per element, how they join the name candidates, what the pick is shown and what the targets file records; with the option absent nothing changes
- `test/test_claim_locate.js` — claim-locate: symbol verify, element splitting, scavenger hunt, targets provenance
- `test/test_claim_schema.js` — claim schema: derivation from the tables and bands, renderer, post-checks, the cloud wires on a stubbed fetch, the overlap and frame scorer
- `test/test_claim_search.js` — --no-claim-filter: the vocab-concordance options decision at all three call sites
- `test/test_claims_loop.js` — claims-loop: chart/lst parsing, anchoring, sponge detection, redraft, cost guard
- `test/test_class_digest.js` — #198 class digest targets the class not its constructor; listClasses start line
- `test/test_class_scope.js` — multisect class-level scope: terms spread across methods of one class, dedupe
- `test/test_cli_errors.js` — CLI bad input fails before index load: banner, error, run-help, exit 2
- `test/test_cli_md_options.js` — docs/cli.md has an entry for every registered option, and no entry for an option that is no longer registered
- `test/test_client_server.js` — client/server detector: route + call detection, unmatched-call reconciliation
- `test/test_concepts.js` — --concepts: the concepts on their own, each one's top files, its mechanisms as what to hunt for, one concept in full, the cap, test code
- `test/test_concepts_recall.js` — the arithmetic of scripts/concepts-recall.mjs: which files are documentation, what a heading and a term are, when a term and a concept are the same word, the shares at each cut
- `test/test_copyrights.js` — the copyright-notice harvest: holder normalization, the first-vs-third presumption, banners, license documents, the two commands
- `test/test_credential_mask.js` — credential masking at the tool seam: assignment forms, random-token entropy gate
- `test/test_data_structs.js` — #194 extractDataStructures: struct/enum/union/trait/interface across Rust/C/Go/TS
- `test/test_declared_dependencies.js` — package.json vs first-party imports: every declared dependency imported, every bare import declared
- `test/test_dep_claim_rules.js` — dependent-claim malformation rules over real USPTO specimens: parents, taxonomy
- `test/test_dep_claims.js` — dep-claims chains: parent/root/depth on a real 26-claim family, contribution kinds
- `test/test_disambiguation.js` — callee name resolution: self/this, explicit qualification, same-class, inheritance
- `test/test_doc_contents.js` — every "## Contents" list under docs/ matches its page's "##" headings, and every page of 300 lines and five sections has one or is a named exception; the anchor and list arithmetic of scripts/doc-contents.mjs
- `test/test_embed_reach_score.js` — embed-reach scorer: .npy reading, cosine ranks with ties, best rank across elements, hits within k, the shuffled control pairing, rollup, render and splice
- `test/test_engine_qualify.js` — engine-qualify scorer: negative/positive pass rules, strongest-per-element rows
- `test/test_explainability.js` — explainability cell: import gating, kinds, variants, data/prose file skip
- `test/test_exports_binary.js` — Windows binaries in the export catalog: the import, delay-load and export tables read at build time into the .op, a binary as a library, and the join by DLL and function name
- `test/test_exports_c.js` — C/C++ exports: headers by tier, marked names, libraries by directory, and the include join
- `test/test_exports_csharp.js` — C# exports: projects from .csproj, namespaces, public top-level types, and the join by using directive
- `test/test_exports_go.js` — Go exports: modules from go.mod, packages by directory, capitalised names, and the import join by selected name
- `test/test_exports_named.js` — the shared catalog, join and who-uses steps for the languages that state their own exports (Go, Rust, C#, Swift, Scala; Objective-C has test_exports_objc.js)
- `test/test_exports_objc.js` — Objective-C in the export catalog: frameworks from podspecs, Xcode targets and module maps, what their public headers declare, and the join by #import
- `test/test_bom_objc.js` — --bom and the imports join on Objective-C: source files read, Pods/Carthage, Apple frameworks, CocoaPods manifests
- `test/test_exports_rust.js` — Rust exports: crates from Cargo.toml, the module tree, pub items and re-exports, and the join by use path
- `test/test_exports_scala.js` — Scala in the export catalog: Maven modules as libraries, top-level types, the join by import, and the crossing with Java
- `test/test_exports_swift.js` — Swift in the export catalog: targets of a Package.swift as libraries, public top-level names, and the join by import
- `test/test_exports_java.js` — Java/Kotlin exports: tiers from API markers, libraries from modules, the import join and who-uses credits
- `test/test_exports_js.js` — JavaScript/TypeScript exports: packages and subpaths from package.json, the import join and its verdicts, catalog entries and who-uses credits
- `test/test_extract_roundtrip.js` — #241 parse safety: emitted file@func copy-targets round-trip through doExtract
- `test/test_file_resolution.js` — #238 file-target resolution: exact match wins, leading `/` anchors to repo root
- `test/test_filter_matched_on.js` — the line that says which field of a row a --filter value matched
- `test/test_gui_imports_catalog.js` — the GUI's exports catalog: set from the page, whose imports it counts, and the imports joined to it as --imports <catalog> prints them
- `test/test_gui_launch_args.js` — `ce --gui` accepts every option of the GUI server and passes it on, from the server's own list; the exceptions are named
- `test/test_first_run.js` — first-run UX: bare `ce` welcome, demo auto-load, bad --index-path, no auto-REPL
- `test/test_follow_calls.js` — --follow-calls (--deep) and --comments-only over extracted functions
- `test/test_function_bounds.js` — function-end detection: masked tokenizer, brace / arrow / indentation ends, prose-in-template guard, hybrid-merge dedupe, tree-sitter macro names and parse-error counts
- `test/test_function_texts_route.js` — /api/function-texts: the texts the embedding commands embed, the mechanisms holding each function, the filters, tests left out, and the no-mechanisms-file answer
- `test/test_function_text.js` — the mechanical function text and the reach script's scoring with no index and no model: source split into code, comments and literals, the ranked vocabulary, the four arms, class and file chunks, the roll-up, the set reading, the pool, the tallies and the control
- `test/test_gui_imports_route.js` — /api/imports answers for a corpus with no Python (the Imports accordion is not Python-only)
- `test/test_gui_carve_route.js` — /api/carve answers the listing of `ce --carve calls|clusters` as data: the same sections, numbers, headings and rows as the command, and says what to run when something is missing; /api/list-mechanisms takes the similarity order
- `test/test_gui_exports_legend.js` — `/api/exports` says what the letters on an Exports row mean, in the words `--exports` prints, for the languages the index holds; `/api/doc-part` serves rows of a named document
- `test/test_gui_section_popout.js` — every left-pane list gets a pop-out button of its own, added by script; the Bill of Materials list also says BOM
- `test/test_gui_index_switch.js` — /api/activate-index makes another loaded index the active one: routes asked without ?index= then answer for it, every index stays loaded, and a name that is not loaded is refused
- `test/test_gui_concepts_route.js` — /api/concepts answers the rows of --concepts (the same concepts, order and counts as the command), with what a row opens to, before and after a mechanisms index is built; test mechanisms, the filter and the cap
- `test/test_gui_csp.js` — the GUI page is served with a Content-Security-Policy that keeps the browser on this server, a remote image in rendered Markdown is a link and never an <img>, and --air_gapped on a direct server launch is obeyed
- `test/test_gui_mechanisms_route.js` — /api/list-mechanisms answers the not-built line before --build-mechanisms and the records, with members a click can open, after it
- `test/test_har.js` — #161 .har expansion: text/base64 bodies, mime inference, URL dedupe, malformed input
- `test/test_help_filter.js` — filterHelp: entry blocks and continuation lines, section headers, no-match report
- `test/test_help_flags.js` — help discoverability: --gui/--port/--load-index in --help; --load-index synonym
- `test/test_hof.js` — the HOF self-test: the parsers, the ladder, the report and its footer, the run directory rule, the --hof preflight and plan, the synonymize step through a stub engine, and two model-free end-to-end runs (the plan on .demo, the .zip refusal)
- `test/test_hof_stage1.js` — hof-stage1 script: group records from cand.lst, BM25 and overlap ranking, the control, the report, unreadable runs reported not thrown
- `test/test_hotspots.js` — #187: hotspots and entry_points skip vendored/minified files that stay indexed
- `test/test_hunt_repeat.js` — hunt-repeat harness: the run-report parser behind every reported distribution
- `test/test_imports.js` — BoM tier 1: JS/C/Java/C# extractors, resolver classes, platform lists, residue; HTML and template tags; lockfiles and the joins
- `test/test_index_dependency_files.js` — dependency and build files and license documents are indexed by name, whatever the extension
- `test/test_imports_consumer.js` — catalog consumer: classifyAgainstCatalogEntry, ancestor walk, catalogPkgKey
- `test/test_imports_exports_bom_doc.js` — docs/CODEEXAM_IMPORTS_EXPORTS_BOM.md exists, shows only options --help knows, and is linked from the pages that lead to it
- `test/test_imports_catalog_short_notes.js` — --imports <catalog> and --imports-from end with three general lines and the run's own lines apart; the per-language text is in the guide
- `test/test_imports_exports_symmetry.js` — --imports mirrors --exports (bare lists, --emit-catalog writes), and the GUI sets exports against a catalog as it sets imports
- `test/test_multi_index_emit_resume.js` — a multi-index catalog emit keeps each index's imports in a file beside the catalog: a stopped run goes on, and memory does not grow with the list
- `test/test_imports_rows_short_reasons.js` — a row of --imports or --imports-from carries its reason in a few words; the sentence is in the guide and the advice is said once
- `test/test_imports_exports_bom_tips.js` — the Tip lines of --bom, --census-imports, --exports, --emit-catalog, --imports, --imports-from and --copyrights: printed in their case and not otherwise
- `test/test_infrastructure.js` — #168 infra detector: Containers/K8s/IaC/CI-CD file shapes, plus FP guards
- `test/test_linkify_selection.js` — #275 source viewer: which identifiers become clickable, knowledge vs shape mode
- `test/test_llm_calls_local.js` — listLlmCalls tier C: Ollama endpoints (port unconditional, /api/* paths gated on a file-level Ollama marker) (#345)
- `test/test_loop_score.js` — loop-score: target keys, answer-key anchors, chart/control scoring, dependent grades
- `test/test_rubric_score.js` — rubric-score: the page and artifact parsers, cite matching, MET/PARTIAL/ABSENT, surplus bins, the sidecar read
- `test/test_mcp_tools.js` — MCP handleTool: digest, call_tree, command_catalog, models_used, absence disclosure
- `test/test_mechanism_containment.js` — the containment script with no index and no git: the citations-table parser, carrying a line across diff hunks, a cited range to its function, the best record's recall and purity, the cover; a filing's cited names matched, narrowed and scored
- `test/test_mechanism_grouper.js` — #284 candidate emitter: seeds, group splitting, vendored-subtree exclusion; cover mode and the doc readers
- `test/test_mechanisms_index.js` — the mechanisms index: the cover build (every function in a record, overlap, tags, labels), the harvester's doc readers on real files, save/load, --build-mechanisms and --mechanisms through the CLI, the list_mechanisms tool, --describe on a stub drafter
- `test/test_mechanism_ranker.js` — #284 ranker: tolerant verdict parsing, priors, chunked batches with a P3 playoff
- `test/test_metrics.js` — vocab-density key files: score x concentration ranking, doc-id folding, term counts
- `test/test_minified.js` — isMinified gate: .min.* shortcut, eligible extensions, the maxLine clause for bundles
- `test/test_models_used_defaults.js` — listModelsUsed: declared model ids (config defaults, fallbacks, bare literals) and unresolved call arguments (#345)
- `test/test_models_used_fp.js` — listModelsUsed: four false-positive shapes suppressed, real model ids kept
- `test/test_multiple_reports.js` — several report options on one command line print in the program's order and none reads another's result (--bom with --imports); --bom --catalog and --as-platform end to end; what is said when an index is given where a catalog belongs, or the reverse
- `test/test_multisect_scoring.js` — comment-vs-code match classification, IDF weighting, match-density scoring
- `test/test_overview.js` — #181 buildOverview/formatOverview: collection detect, language histogram, key files
- `test/test_overview_example_resolution.js` — concept examples resolve to a definition, never the mention hub
- `test/test_overview_groundedness.js` — the budget refusal-loop stop and the prose-vs-evidence groundedness check
- `test/test_overview_local_hardening.js` — local Overview gates: tool budget/floor, date pinning, damage cap
- `test/test_overview_sdk.js` — #196 SDK Overview by AI: tool allow-list, name normalization, grounding clause
- `test/test_path_prefix.js` — commonPathPrefix: strict shared prefix and dominant prefix with outlier tolerance
- `test/test_phase2.js` — Phase 2 call graph: callers/callees, call counts, file deps, reload persistence
- `test/test_phase3.js` — Phase 3 metrics: hotspot scoring, listClasses (incl. export macros), entry points
- `test/test_phase4.js` — Phase 4 dedup: funcstrings, hashing, exact/near/structural dupes, duplicate files
- `test/test_phase5.js` — Phase 5 multisect: term parsing, function/class/file/folder matches, path-only hits
- `test/test_phase6.js` — Phase 6 REPL: welcome, search modes, /extract, /callers, redirection, shell escape
- `test/test_phase8a.js` — claim term sanitizers: word/length caps, alternation trimming, stop-list, dedupe
- `test/test_phase8b.js` — analyze.js primitives: SimpleMasker comment/string masking, language detect, prompts
- `test/test_prompt_purity.js` — CI guard: shipped prompt templates carry no domain vocabulary or corpus symbols
- `test/test_prompts.js` — #169 LLM-prompt detector: reject code/markup/identifier lists, dedupe bundle copies
- `test/test_provenance.js` — the command line recorded in a saved artifact's provenance header never carries a key: every key option is masked, in both spellings and both value forms
- `test/test_pseudo_claim_triage.js` — deterministic first cut over pseudo-claims: signals, thresholds, keep sidecar
- `test/test_pseudo_claims.js` — --claims-only machine format, anchor sidecar, truncation detection, dependents, the purpose harvester's doc readers
- `test/test_ranker_eval.js` — ranker scoring: midranks, tie-corrected Spearman, recall@k, purity, .lst parsers
- `test/test_recap_claim_chart_search.js` — the citation pass and the catalog renderer of scripts/recap-claim-chart-search.mjs, no network
- `test/test_referenced_resources.js` — external surface: URLs, env vars, paths, commands, cloud and model refs
- `test/test_retrieval_reachability.js` — retrieval acceptance: implementer reach, ratcheted high-water marks
- `test/test_synonymize.js` — synonymizer: prompt build, marker/punctuation restore, overlap, corpus-arg guards
- `test/test_template_literal_strings.js` — backtick strings that run over several lines, in the digest and the string table
- `test/test_third_party_notices.js` — every shipped third-party file (grammars/*.wasm, public/vendor/*) has a row in THIRD-PARTY-NOTICES.md naming the installed version
- `test/test_treesitter_c_names.js` — a C/C++ function's name never carries the token before it (CALLBACK, APIENTRY, a type the grammar could not place), on tree-sitter and the regex fallback
- `test/test_vocab_extract.js` — vocabulary-guided terms: splitCompoundToken, prompt concordance, claim keywords
- `test/test_semantic_search.js` — --semantic-search and --build-embeddings with no model: the flags, which model a search uses and what it says when embeddings are missing, results as functions with entries of one function collapsed, the tiers, the filter, the view across elements, the closing steps, and the CLI's messages
- `test/test_server_args.js` — the GUI server's own options: either spelling of each, a value after a space or '=', and a refusal (not a silent drop) for an option it does not know
- `test/test_toward_code.js` — --embed-distance --toward-code with a stub model: the two prompts and what each is given, a failed call keeping the element, the saved rewrites file read back, the sample entries, the option end to end
- `test/test_vocabulary.js` — vocabulary corpus: noise-doc exclusion, cross-corpus weights, claim-filter guards
- `test/test_whousedby.js` — catalog v2 annotateUsedBy: named imports credited per library, self-imports excluded
- `test/test_zip_index_load.js` — #176 zipped-index loading: extractZipToDir over hand-built ZIPs, resolveIndexDir
