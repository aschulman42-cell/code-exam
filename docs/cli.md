# CodeExam CLI Reference

*The words the claims flags use — mechanism, HOF, candidate, synonymize, drafter — are defined on [`CODEEXAM_JARGON.md`](CODEEXAM_JARGON.md).*

This file is the reference for every CodeExam command-line option. Every option registered in `src/argparse.js` is named in a heading here, and a test (`test/test_cli_md_options.js`) fails when one is registered without; its twin holds `--help` to the same table. Until 2026-12-26 that was not so: 140 of 317 options had no heading. Their entries were added that day, in the subsections at the end of each section, written from the code and not from the help text.

**Two purposes**:

1. **Documentation** — beyond what `--help` shows. Each flag gets a *what it's good for* sentence (the user intent it serves), not just its mechanics.
2. **Design input for [#52](https://github.com/aschulman42-cell/code-exam/issues/52)** — the inventory plus the *Couplings* section at the bottom surface the cross-flag irregularities that any CLI normalization will need to address.

**Source of truth**: `src/argparse.js`. Every entry below carries a *Verified against* line reference. `--help` output (in `src/argparse.js::printUsage`) is sanity-check material only — drift between `--help` and `argparse.js::defs` is a real possibility and should be reconciled when noticed.

**Status**: first pass generated 2026-05-24 (commit `a3fab8a`); updated 2026-05-24 for CLI normalization batch #1 (commit `2b47c79`); Path A audit pass 2026-05-24 rippled batch-#1 renames through cross-references and refreshed status markers; updated 2026-05-25 for target-aware `--digest` (#51, Commits A `070e894` + B `e565edd` + C `71051a7`); updated 2026-05-25 for `--comments-only` standalone form + COMMENTS gated behind `-v` in `--digest` + JSDoc kind distinction + walk-backward JSDoc-to-method attribution (#61, this commit). The file is meant to be hand-maintained by Andrew without agent assistance going forward.

---

## Contents

<!-- contents:start -->
- [Conventions](#conventions)
- [INDEX MANAGEMENT](#index-management)
- [SEARCH](#search)
- [BROWSE](#browse)
- [CALLERS / CALLEES](#callers--callees)
- [GRAPH](#graph)
- [METRICS / DISCOVERY](#metrics--discovery)
- [DISPLAY / FILTERING](#display--filtering)
- [MODE](#mode)
- [CLAIM SEARCH (LLM-based)](#claim-search-llm-based)
- [LLM ANALYSIS](#llm-analysis)
- [EXTENDED EXTRACTION](#extended-extraction)
- [DEDUP / DUPLICATES](#dedup--duplicates)
- [CONTENT ANALYSIS](#content-analysis)
- [COUPLINGS — observed irregularities](#couplings--observed-irregularities)
- [Out of scope for this first-pass catalog](#out-of-scope-for-this-first-pass-catalog)
<!-- contents:end -->

## Conventions

- `<value>` — required argument
- `[value]` — optional argument; flag-without-value behaves as a defaulted form
- `<value>...` — repeatable list argument
- *(rationale unknown — investigate)* — naming or design choice whose history is not obvious from code or commit log; left as a trackable gap, not a silent omission

### Several report options on one command line

Stated here since 2026-12-28; the behaviour is older.

- **Each report option prints its own report, one after another, against the one loaded index.** `--bom --imports cat.json` prints the bill of materials and then the import join. The index is loaded once, which is the reason to do it.
- **No report reads another's result.** The bill of materials in that run is the one `--bom` alone prints: a catalog named under `--imports` is not read by `--bom`. The option that makes `--bom` read a catalog is `--bom --catalog <file>`. The bill of materials says so when it sees `--imports <file>` beside it.
- **The order is the program's, not the order typed.** It is the order of the dispatch in `src/index.js`. For the dependency reports: `--census-imports`, `--bom`, `--why-depends`, `--copyrights`, `--exports`, `--imports-from`, `--imports`. `--overview` and `--stats` come before the searches, which come before these.
- **Nothing marks where one report ends and the next begins.** Each report starts with its own heading line (`Bill of materials — `, `Imports join — `); in a saved file, search for the second heading.
- **Options that shape output apply to each report that reads them**: `--filter`, `--max-results`, `--all-results`, `-v`.
- **Exceptions checked**: `--exports --emit-catalog <file>` writes the file and prints no listing; `--merge-catalogs` and `--catalog-forget` load no index and run nothing else on the line. Other options that take over the run (building an index, the GUI, the MCP server, `--multi-index`) are described under their own entries and were not re-checked for this section.
- Pinned by `test/test_multiple_reports.js` for `--bom` with `--imports`, in both typed orders.

---

## INDEX MANAGEMENT

#### `--build-index <path>`

- **Does**: Builds a CodeExam index from a directory, a single file, a glob pattern, or `@filelist.txt` (one path per line).
- **Twelve extensions added to the default set on 2026-12-27**: C++ headers named `.hh`, inline and template files `.inl` `.ipp` `.tcc`, C++20 module interfaces `.ixx` `.cppm` (all parsed as C++); TypeScript's `.mts` and `.cts`; Python type stubs `.pyi` (parsed as Python) and Cython declarations `.pxd`; Windows module-definition files `.def` and interface definitions `.idl` (both as text).
  - Before that date a default build passed over all twelve. **An index built earlier does not contain them** and is not changed; `--index-extensions` shows what an index holds, and a rebuild picks them up. Two indexes of the same tree built on either side of the date differ for this reason.
  - A `.pyi` stub beside its `.py` module does not displace it: an export still resolves to the module, and a package with both `__init__.py` and `__init__.pyi` is read from the `.py` (its `__all__` is the package's). A package shipped as stubs alone is read from the stubs. A stub's `def` lines are listed as functions, so a function count for a stub-heavy package rises.
  - An `.idl` file's `import "unknwn.idl";` and `importlib("x.tlb")` are read as imports. A `.def` file's `EXPORTS` list is searchable text and is not read as exports.
  - `.def` is also used for macro tables (LLVM, GCC); those are indexed as text like any other.
  - How this was chosen: the 23 indexes here that record what a default build passed over showed 200 `.def`, 93 `.idl`, 21 `.pyi` and 3 `.inl` files, nearly all in one Windows sample tree and Spark, and none of the other eight. Those eight were added because they are plainly source, not because they were counted.
- **Jupyter notebooks** (since 2026-12-23): `.ipynb` is in the default set, and a notebook is indexed as its code, not as JSON: code cells as Python, markdown cells as `# ` comments, a `# --- cell N (kind) ---` comment at each cell, outputs and images left out, every line at its line number in the notebook file.
  - The build ends with `Notebooks: N of M converted to code at the file's own line numbers` and lists any notebook whose line numbers are not the file's (format 3 and older, minified), with the reason. `.ipynb_checkpoints` folders are skipped.
  - See [`CODEEXAM_PROGRAMMING_LANGUAGES.md`](CODEEXAM_PROGRAMMING_LANGUAGES.md#jupyter-notebooks).
- **Good for**: First-time indexing of a codebase. The entry point for nearly every workflow — every subsequent flag operates against the index produced here.
- **Couples with**: `--index-path`, `--extensions`, `--exclude-extensions`, `--demangler`, `--regex-parser`, `--rename-min-lines`, `--no-rename`.
- **Naming**: verb-noun form (`--build-index`) keeps the namespace open for sibling actions on indexes (`--rebuild-functions`, `--build-rename-map`, `--indexes`). Without the verb, ambiguity grows fast.
- **Verified against**: `src/argparse.js` (`build_index`)

#### `--rebuild-functions`

- **Does**: Rebuilds the function index from already-loaded file contents (the index's stored source) without re-walking the filesystem.
- **Good for**: Iterating on the function-parser logic without paying the file-walk cost. Pair with parser changes during development.
- **Couples with**: `--index-path` (operates on the existing index); `--regex-parser` if the rebuild should use the regex parser only.
- **Naming**: parallel to `--build-index` — explicit verb form.
- **Verified against**: `src/argparse.js` (`rebuild_functions`)

#### `--build-rename-map`

- **Does**: (Re)infers descriptive names for an existing index — writes `rename_map.json` + `import_map.json` without rebuilding the index itself.
- **Good for**: Retro-fitting the rename overlays (_KW_, _CMD_, _IMPORT_, _NAME_) onto an existing index, e.g. after improving the inference code or after upgrading from a CodeExam version that didn't have a particular rename tier.
- **Changed 2026-12-23**: fewer readable names are renamed.
  - A name holding a capitalised word of four letters or more (`MSELoss`, `LSTMCell`, `isChild`, `onCreate`) is left alone, and so is an all-capitals acronym of three to six letters (`SGD`, `AES`) in any file that is not JavaScript or TypeScript, where a minifier writes names of that shape.
  - Before, a class `LSTMCell` in a Python notebook was shown as `LSTMCell_KW_N_HIDDEN_GET_PARAMETERS_PREV_HIDDEN_2`.
  - Run this option on an index built earlier to drop such names from it.
  - Still renamed: Python's double-underscore methods (`Tensor::__init__` gets a suffix that tells its many definitions apart) and short names with no four-letter word (`w_sum`).
- **Couples with**: `--index-path`, `--rename-min-lines`. The `--no-rename` flag is independent — it disables display-time renames, not their generation.
- **Naming**: matches `--build-index` family. *(rationale unknown — investigate)* whether the asymmetry with the noun-only flags like `--digest` is intentional.
- **Verified against**: `src/argparse.js` (`build_rename_map`)

#### `--rename-min-lines <n>`

- **Does**: When (re)building the rename map, skips functions with `lineCount <= n`. `0` = no threshold (default).
- **Good for**: Tuning rename coverage vs. noise on short functions. Higher values reduce noisy renames on trivial 2-3 line wrappers; lower values cast a wider net.
- **Couples with**: `--build-rename-map` (only effective during rename inference, not during normal indexing).
- **Naming**: `--rename-min-lines` matches the implementation field name (`rename_min_lines`); kebab-case in user-facing form.
- **Verified against**: `src/argparse.js` (`rename_min_lines`)

#### `--build-mechanisms`

- **Does**: Runs the mechanism grouper over an existing index in *cover* mode and writes `<index>/mechanisms.json`. What a mechanism is and how to read its label: [`CODEEXAM_MECHANISMS.md`](CODEEXAM_MECHANISMS.md).
  - Cover mode: every file seeds a record with all of its functions, every class is a record, and every command's handler-and-callees is a record. Name-token groups are formed as for drafting.
  - Records of one or two functions are kept. Test, noise and third-party functions are kept and tagged. Records may overlap.
  - The file has one record per line: its label, kind, members (file, name, line range), files, purpose, outbound calls, and tags (`test`, `noise`, `vendored`, `giant`, `indivisible`).
  - The purpose is read from the code's own doc text: the module header or docstring for a file and for the first piece of a split file, the class doc, member docs, the outbound calls, else the file's header marked `in <file>:`. A license banner is never a purpose.
  - The coverage line it prints is the contract: every candidate function in at least one record.
- **Good for**: Building, once, the file that `--mechanisms`, the GUI's **Mechanisms** list and the MCP `list_mechanisms` tool all read, instead of each recomputing a grouping that takes minutes on a large index.
  - Measured 2026-11-04: 4 s on CodeExam's own index (2,987 functions, 390 records), 2 s on AI_Manning (1,622; 263), 14 s on sr_gh (6,368; 1,298), minutes on WinAPI_Classic (74,061 functions).
  - Re-measured the same day after `build-mechanisms-reads-by-span`, which stopped the per-record reads from resolving names against the whole function index: 208 s on WinAPI_Classic (182 s of it the grouping) and 520 s on Py314_site_pkg (378,225 functions, 51,194 records), where the first build had projected to a day.
  - The not-built line each consumer prints estimates from the function count at 25,000 a minute, an order of magnitude on a large index rather than a promise; what the build time scales with now is the grouping and the one-time masking of each file.
- **Couples with**: `--index-path`; `--describe` adds a model sentence per mechanism. Does not run inside `--build-index` (it would add its minutes to every big build) and is never run lazily by the GUI (it would hang). The drafting list (`--pseudo-claims --candidates`) is a *sample* of the same grouper, untouched by this.
- **Naming**: the `--build-*` family of explicit post-build steps, beside `--build-rename-map`.
- **Verified against**: `src/argparse.js` (`build_mechanisms`), `src/commands/mechanisms.js`, `src/core/mechanisms-index.js`

#### `--describe`

- **Does**: Asks a model (`--llm <provider>` or `--model <gguf>`) for one plain sentence per mechanism, from a pack of the record's label, purpose, calls, member names and the first lines of up to three members, and stores it as the record's `description`.
- **The sentence asked for**: The prompt asks for a sentence that opens with the subject's name as the pack's `MECHANISM:` line gives it (`lib.rs is …`, `Ledger holds …`; for a piece of a split file, the file's name and what that part does), never with This, These or The functions (since 2026-11-09; sentences written before then open with a pronoun for 376 of Bram's 723, and every listing puts the label first for those, see `--toc`).
- **One call per function set**: One call per function set: records that are the same functions under two labels (the rows `--mechanisms` folds) are one call, from the pack of the record that names the row, and both take the sentence, so sr_gh's 1,299 records are 1,172 calls.
  - A pair described twice before the fold existed (two wordings for one function set, which every pair on the described indexes had on 2026-11-05) takes the naming record's sentence on the next run, with no call, and the outcome leads with that: `Unified K record(s) to the sentence of the record with the same functions, no model call needed; all N mechanism(s) already carry one; …`.
- **Which mechanisms get described**: Three scopes: with `--build-mechanisms`, every record just built; with `--mechanisms <filter>` or `--toc <filter>` (or `--filter`), only the matching mechanisms of the existing `mechanisms.json`, the other records keeping whatever they had; alone, every mechanism of the existing file.
- **Cost of a cloud run**: A cloud run is projected and gated by the claims cost guard first (`--force` / `CE_CLAIMS_COST_GUARD` as for drafting; one call per mechanism, so a whole file of a thousand projects past the $2 default and a filtered dozen does not).
- **When nothing is written**: When nothing is written the command says so on stdout: `No descriptions written: <reason>`.
- **Good for**: Readable rows where the code carries no doc text, or where a file header describes the module and not the sub-group; describing the handful of records you are reading rather than the file. `--mechanisms`, the GUI and the tool show the description ahead of the harvested purpose when one exists, and the listing's header says how many records carry one.
- **A sentence is paid for once.** Descriptions live in `mechanisms.json`. A run skips records that already carry one (so a filtered run today and an unfiltered run later add up, and a run with nothing left asks no model); `--redescribe` rewrites them. A `--build-mechanisms` rebuild carries descriptions over to every record whose label and member set are unchanged and reports the count; a record the regrouping changed starts over.
- **The file is saved as the run goes** (since 2026-12-25): every 100 written sentences `mechanisms.json` is rewritten, to a temporary file beside it that is then renamed over it, so an interruption of any kind (a closed terminal, a crash, a machine that sleeps) loses at most the sentences since the last save and cannot leave half a file. Before, the file was written once, after the last call. A save of a 51,194-record, 59 MB file took 0.7 s here.
- **Ctrl-C stops a run cleanly.** The first Ctrl-C finishes the call in flight, saves, prints `stopped by Ctrl-C after N of M` and exits with status 130; rerunning the same command resumes, since described records are skipped. A second Ctrl-C exits at once, with what the last save holds.
- **Each record names its engine.** A record a describe run writes carries `describedBy` (the engine) and `describedAt`, and the file's `described` block counts records per engine.
  - When a file holds two engines' sentences (a `--redescribe` that stopped part-way leaves the unreached records with the sentences they had), the header of `--mechanisms` and `--toc` says `described by two engines (Gemini API 812, Claude API 487)` where it used to name only the last run's.
  - Records described before 2026-12-25 name no engine and are counted apart. `--redescribe --not-by <engine>` finishes such a run.
- **When the model stops answering, or answers with nothing** (the network drops, a key expires, or a reply holds no usable text): after five failures in a row of either kind the run stops, keeps every sentence it got, writes the file, and says so.
  - The first three failures are named as they happen.
  - After calls that ended in an error, rerunning the same command resumes, since described records are skipped.
  - After replies with no usable text the run says that instead, because the same command would get the same replies.
  - A local thinking model is the usual cause: Gemma 4 needs `--local-reasoning off` (see [`LOCAL_LLM.md`](LOCAL_LLM.md)), and when the model file's name reads as Gemma 4 and reasoning is on, the run says so in one line before its first call. It does not refuse and does not change the setting.
- **The only resume state**: The file is `mechanisms.json` in the index folder, and it is the only resume state: nothing is written anywhere else, so a stopped run leaves nothing outside the index for a destruction clause to chase.
- **Where the outcome is printed**: The cost-guard refusal names the projected and guard amounts on stdout, where a redirected run can read it.
  - With `--mechanisms` in the same command the outcome, written or refused, is repeated after the listing, where a reader of a long list looks.
- **Couples with**: `--build-mechanisms`, `--mechanisms <filter>` / `--toc <filter>` / `--filter`, `--redescribe`, `--not-by`, `--llm` / `--model`, `--force`, `--verbose` (progress every twenty records).
- **Naming**: a modifier verb, like `--rank` on `--candidates`.
- **Verified against**: `src/core/mechanisms-describe.js` (`DESCRIBE_SYS`, `describeMechanisms`), `src/commands/mechanisms.js`

#### `--redescribe`

- **Does**: With `--describe`: rewrite records that already carry a description too. Alone it rewrites every record in scope.
- **Couples with**: `--describe`, `--not-by`, `--mechanisms <filter>`.
- **Verified against**: `src/core/mechanisms-describe.js` (`unitsToDescribe`)

#### `--not-by <engine>`

- **Does**: With `--describe --redescribe`: rewrite only the descriptions the file does not attribute to `<engine>`, and describe the undescribed. Part of the engine's name is enough and case is ignored (`--not-by gemini` matches `Gemini API`). A record that names no engine (described before 2026-12-25) counts as not by it, so it is rewritten.
- **Good for**: Finishing a `--redescribe` that stopped part-way, without paying again for what it already rewrote; bringing a file with two engines' sentences to one.
- **Refused** without `--redescribe`, before any model is asked for: it narrows a rewrite, and a run that described only the undescribed records would look like it had obeyed.
- **Verified against**: `src/core/mechanisms-describe.js` (`unitsToDescribe`), `src/commands/mechanisms.js`

#### `--no-rename`

- **Does**: Disables display-time renames for this run; output uses raw obfuscated names.
- **Good for**: Reading code as the bundler wrote it, e.g. when cross-referencing against external tooling that doesn't know about CodeExam's rename overlays.
- **Couples with**: every output-producing flag (display side effect; doesn't affect index state).
- **Naming**: negation form (`--no-X`) common in Unix CLI tradition. Asymmetric: there's no `--rename` flag — renaming is the default; you opt out only.
- **Verified against**: `src/argparse.js` (`no_rename`)

#### `--index-path <path>` (short form: `--ndx`; also `--load-index`)

- **Does**: Path to the index directory. Default: `.code_search_index` in the current working directory. `--ndx <path>` is the same flag with fewer keystrokes (added 2026-11-05 at Andrew's request; `-i` was not free, it is `--interactive`), accepted by the CLI, by `node src/server.js` and by the MCP server, and forwarded by `--gui`.
- **Good for**: Working with multiple indexes (one per project, per branch, per investigation). The most-used flag after `--build-index`.
- **Couples with**: every flag (defines the index that all subsequent operations target). Mutually exclusive with `--multi-index`.
- **Naming**: `--index-path` (path-shaped form). Could plausibly be `--index` (the most common usage) — *(rationale unknown — investigate)* whether the `-path` suffix was deliberate disambiguation.
- **Verified against**: `src/argparse.js` (`index_path`)

#### `--multi-index @filelist`

- **Does**: Alternative to `--index-path`. Fans the rest of the command across many indexes. `@filelist` holds one index directory path per line; CodeExam runs the command against each and concatenates the output (per-index header, no aggregation).
- **Good for**: Cross-index investigations where you want the same query against several related codebases (e.g. cli.js across multiple versions of Claude Code). A run uses either `--index-path` or `--multi-index`, not both.
- **Couples with**: every read-only operation. Likely brittle with index-mutating operations (`--build-rename-map` etc.); behavior in that case *(verify)*.
- **Naming**: explicit "multi" prefix flags the cardinality difference. Could have been `--indexes @filelist` (plural) — *(rationale unknown — investigate)* — possibly to keep `--index*` as a single-index namespace.
- **Verified against**: `src/argparse.js` (`multi_index`)

#### `--skip-semantic`

- **Does**: Nothing. Still accepted, so recipes that pass it keep working, and absent from `--help`: the Python-era semantic index it skipped was removed (#322), and the flag has no bearing on `--semantic-search` (2026-11-17), which reads the embeddings `--build-embeddings` writes.
- **Verified against**: `src/argparse.js` (`skip_semantic`)
- **Verified against**: `src/argparse.js` (`skip_semantic`)

#### `--regex-parser`

- **Does**: Builds the function index with the regex parser on every file. The default (no flag) parses each file whose language has a shipped tree-sitter grammar (C, C++, C#, Go, Java, JavaScript, Kotlin, Objective-C, PHP, Python, Ruby, Rust, Scala, Swift, TypeScript, TSX) with that grammar and merges in the regex parser's extra entries; files in other languages, and every file when `web-tree-sitter` is not installed, get the regex parser anyway.
- **Good for**: Speed on a very large tree, and the pathological single file (a ~400k-line minified bundle) that exhausts Node's heap under the grammar parse — see `example-indexes.md`.
- **Couples with**: `--build-index`, `--rebuild-functions`. `--use-tree-sitter` is still accepted: it names the default, does nothing extra, and is absent from `--help`; giving both flags is an error.
- **Naming**: names the parser you get, not the one you leave; opting out of the default (same family as `--no-rename`; `--use-tree-sitter` and `--skip-semantic` are the accepted-and-hidden kind).
- **Verified against**: `src/argparse.js` (`regex_parser`)

#### `--extensions <exts>`

- **Does**: Comma-separated file extensions to index. Overrides the default extension list, and turns off the by-name rule that indexes dependency and build files (manifests, lockfiles, `Makefile`, ...) whatever their extension: an explicit list means exactly that list.
- **Good for**: Indexing files that aren't in the default extensions set, or restricting to a specific language family.
- **Couples with**: `--build-index`, `--exclude-extensions`. Build-only: given with `--index-path` and no `--build-index` (as are `--add-extensions`, `--exclude-extensions`, `--regex-parser`) it changes nothing, and CodeExam prints a note with the build command. Interaction with `--scan-extensions` / `--index-extensions` is read-only inspection of extension data.
- **Naming**: noun-only — implies "the extensions to include." Asymmetric with `--exclude-extensions` (explicitly negated).
- **Verified against**: `src/argparse.js` (`extensions`)

#### `--exclude-extensions <exts>`

- **Does**: Comma-separated extensions to exclude from the index.
- **Good for**: Trimming the index by skipping noisy or irrelevant file types (e.g. `--exclude-extensions json,md` to skip resource files). Dependency and build files stay in by name (`package.json` survives `--exclude-extensions json`); only `--extensions` leaves them out.
- **Couples with**: `--build-index`, `--extensions`.
- **Naming**: explicit `--exclude-X` form (parallels `--include-path` / `--exclude-path`).
- **Verified against**: `src/argparse.js` (`exclude_extensions`)

#### `--demangler <path>`

- **Does**: Path to a C++ name demangler executable (e.g. `vc++filt.exe`, `c++filt`), one that reads names on standard input. Used when an index is built from binaries: mangled names among a binary's strings are replaced by their readable form, and (since 2026-12-29) a mangled name in a Windows binary's import or export table is followed by it, as `?Tick@Clock@@QEAAXXZ  = public: void __cdecl Clock::Tick(void)`. The mangled name stays, because it is what the table states and what an import is joined on; `--exports` shows the readable form in the name's kind (`function, ordinal 1, C++ public: ...`).
- **Good for**: Indexing C++ binaries or codebases where mangled symbols would otherwise be opaque.
- **Couples with**: `--build-index` (used by `processBinary` in `src/binstrings.js`).
- **Naming**: noun-only; the path argument is the demangler binary itself.
- **Verified against**: `src/argparse.js` (`demangler`), `src/binstrings.js` (`processBinary`), `src/core/pe-tables.js` (`formatPETables`, `mangledTableNames`), `test/test_exports_binary.js`. The tests give the table part a stand-in for the demangler's answers. Run by hand on 2026-12-29 with `vc++filt.exe` on `msvcp_win.dll`: all 1,353 mangled export names gained a readable form.

### What gets indexed, and how

#### `--use-tree-sitter`

- **Does**: Asks for the tree-sitter parse, which is already the default, so it changes nothing. It is accepted because it was once the opt-in, and `--help` does not list it. Giving it together with `--regex-parser` is an error (exit status 2).
- **Couples with**: `--build-index`, `--rebuild-functions`, `--regex-parser`.
- **Verified against**: `src/argparse.js` (`parseArgs`), `src/index.js`

#### `--add-extensions <exts>`

- **Does**: Adds a comma-separated list of extensions to the set a build indexes: the default set, or the `--extensions` list when that is given too. Entries are lower-cased and a missing leading dot is supplied. Dependency, build and license files are admitted by name in any build without an explicit `--extensions` list.
- **Good for**: Indexing a file type outside the default set, such as `.xmlui`, without retyping the default list.
- **Couples with**: `--build-index`, `--extensions`, `--exclude-extensions`. Without `--build-index` it has no effect, and a note on stderr says so.
- **Verified against**: `src/index.js`, `src/utils.js` (`isByNameIndexed`)

#### `--split-bundle`

- **Does**: During a build, looks for esbuild-style module wrappers in `.js`, `.mjs` and `.cjs` files of 10,000 lines or more. A file with at least two top-level wrappers is replaced in the index by virtual files named `<orig>::<name>.js`; for bundles of the IIFE kind, substantial code between wrappers gets virtual files too. Off by default.
- **Good for**: A large bundled application that would otherwise be one file, so that search, vocabulary and the file map can tell its modules apart.
- **Couples with**: `--build-index`. Without it the option has no effect, and a note on stderr says so (since 2026-12-26; before, it was ignored without a word).
- **Verified against**: `src/core/CodeSearchIndex.js` (`buildIndex`)

---

## SEARCH

#### `--search <query>`

- **Does**: Searches the index for the query as literal text (case-insensitive, a substring of any line), lists the files whose paths contain it, and, when the query carries a rename marker (`_KW_`, `_CMD_`, `_IMPORT_`: the display names the rename map gives minified identifiers), expands it to the original identifiers it stands for before searching. Nothing follows the literal pass: the semantic pass of the Python-era design was removed (#322), and `--help`'s "literal, with subtoken and vocabulary expansion" names the rename expansion.
- **Good for**: The default search when you have a word or a fragment of a name and want every line that contains it; `--literal` is the same text search without the rename expansion, `--fast` looks the query up as a whole token in the inverted index.
- **Long lines**: a matched line over 300 characters is shown as a window around its first match, with the line's length and the number of matches in it (`…e.isTrusted&&…  [line of 327,144 chars; 2 matches, the first shown; --full-lines shows it whole]`). The same for `--literal`, `--fast`, `--regex` and the context lines of `--verbose`. The query matches inside longer words (`rust` finds `trust`); `--regex "\brust\b"` is the whole word.
- **Couples with**: `--max-results`, `--context`, `--filter`, `--include-path`, `--exclude-path`, `--full-path`, `--full-lines`, `--verbose`.
- **Naming**: bare `--search`; the *type* of search is implicit. Other search modes carry explicit type prefixes (`--literal`, `--fast`, `--regex`).
- **Verified against**: `src/argparse.js` (`search`)

#### `--literal <query>`

- **Does**: Literal (exact-text) search.
- **Good for**: Finding an exact string in the indexed code — most common when you copy-paste from another source.
- **Couples with**: `--max-results`, `--context`, `--filter`, `--include-path`, `--exclude-path`.
- **Naming**: type-prefixed search variant.
- **Verified against**: `src/argparse.js` (`literal`)

#### `--fast <query>`

- **Does**: Fast inverted-index search.
- **Good for**: Quick scans across large indexes when speed matters more than fuzzy matching. Backed by the inverted-index data structure.
- **Couples with**: `--max-results`, `--context`, `--filter`, `--include-path`, `--exclude-path`.
- **Naming**: speed-property name (`--fast`) rather than mechanism name (`--inverted-index`) — user-intent framing.
- **Verified against**: `src/argparse.js` (`fast`)

#### `--regex <pattern>`

- **Does**: Regex pattern search.
- **Good for**: Pattern matches that literal and inverted-index searches can't express (alternation, character classes, lookahead).
- **Couples with**: `--max-results`, `--context`, `--filter`, `--include-path`, `--exclude-path`.
- **Naming**: mechanism name — there's no clearer user-intent alias.
- **Verified against**: `src/argparse.js` (`regex`)

#### `--semantic-search <text>`

- **Does**: Searches the index for text by meaning, under a local embedding model, with no network call.
  - It ranks the index's mechanism entries (groups of functions) the way `--embed-distance --function-text` does, each by its label and member names and by its best member function's text together, and prints the result as places in the code.
  - A row is the function that scored, with its file and line range; under it, the groups that hold that function, each named by its mechanism record id and its label (`in m185 [file] air-gapped.js (6 fn)`; the id since 2026-11-21) (entries whose best function is the same one are one row, the smallest group first), the next-best functions of those groups, and, when the index has descriptions, the smallest group's sentence.
- **The tiers**: Rows are in two tiers.
  - With the best row's score and the typical score (the median, what an unrelated group scores for this text), a HIT is within 15% of the way from the best down to the typical, a NEAR HIT within 35%.
  - The tiers are relative to this index and this text: they say which code is closest, and the header says a hit is a place to read and not a finding.
  - No absolute line is drawn, because none separated found from not found when one was looked for (the band's history in `src/commands/embed-distance.js`, and the wrong-codebase runs of 2026-11-16 in [`CODEEXAM_MECHANISMS_TESTS.md`](CODEEXAM_MECHANISMS_TESTS.md)).
  - When more hits tie the best than a tier shows, the listing says nothing stands out.
- **Searching from a mechanism**: `id:<mechanism>` in place of the text (`--semantic-search id:m70`, since 2026-11-21) searches from that mechanism and not from words: its full entry is printed first, it is left out of its own results, each group's name is compared with its name and each group's best function with the mean of its functions' vectors, and the output says the tiers are untested for this use ([`CODEEXAM_SEMANTIC_SEARCH.md`](CODEEXAM_SEMANTIC_SEARCH.md#searching-from-a-mechanism-idm70)).
- **A claim file**: `@<file>` reads a claim and searches for every element (CodeExam's split, or `--elements @list` verbatim): a listing per element, then `ACROSS THE N ELEMENTS`, the places within the first 25 results for the most elements, each with a `#` or `.` per element (on a small index the view looks no deeper than a fifth of the results, at least 3, and its heading says how deep: on the 29-group demo the first 25 were nearly everything).
- **The model and its embeddings**: The model is the index's own: gemma when the index has gemma embeddings and the model file is installed, said in the header without being asked for; otherwise whichever model the index has embeddings for, named, with the command that would build gemma's. `--embed-model <name>` chooses.
  - A search builds nothing: with no embeddings for the model, or with more than 200 texts not yet embedded because the index changed, it prints the `--build-embeddings` command and says to run the search again (up to 200 missing texts are embedded on the spot, and the header counts them).
- **Test code**: Test, mock, benchmark and example code is left out by the one rule for test code (see "Test code: when it is listed and when it is left out"), and the output ends with a Tip saying how many groups and functions; `--include-tests` brings it in.
- **Rewording first**: With `--toward-code restate|label` (or `@file` of saved rewrites; `--spec <file>` as for `--embed-distance`) a model first rewords each text toward the index's names, one call per text, and the search is by the rewording: the header says so and carries the option's caution, and each listing marks the text `as written` and prints under it `SEARCHED AS (a model's rewording; the results below are for this, not for the text above):` and the rewording, or `SEARCHED AS WRITTEN:` and the reason when the model did not reword it.
  - It is the same step `--embed-distance --toward-code` runs, with the same cost gate and the same refusal of a cloud model under `--air-gapped`; it runs after the embeddings check, so a search that stops for a missing build spends nothing.
  - On one element of the '101 claim against ExoPlayer 3 the label form moved the first `AdaptiveTrackSelection` function from 129th to 11th (2026-11-17, one run); it has helped on public codebases and is untested on code a model has not seen.
- **What the output ends with**: The output ends with any steps that use a language model and might help, each with its command: `--describe` when the index has no descriptions, and `--toward-code label` when the text reads like a patent claim or when nothing stood out for it (not when the run was already reworded); under `--air-gapped` only the local-model form is named.
- **Options that do nothing here**: An option given that does nothing here is named in the header and not dropped silently: `--function-text` (already how a search ranks), `--against` and `--no-prefix` (they belong to `--embed-distance`); an unknown `--toward-code` form is refused.
- **Good for**: Finding where a codebase does something described in ordinary words, when the words are not the code's own ("refuse to send code to a cloud model" on CodeExam's index puts `air-gapped.js`'s `assertLocalOnly` second, where the group listing of `--embed-distance` had `[file] air-gapped.js` 39th).
  - A first look at which part of a codebase a patent claim concerns.
  - It is weaker on a claim than on a plain description: on the public claim charts the entry holding a cited function was within the first 25 for 58% of cited names ([`describe-reach.md`](describe-reach.md)), the ranking finds the part of the code a claim is about and does not tie one limitation to its code, and on the '101 claim against ExoPlayer 3 the listings were mostly short getters and setters matched on single words (2026-11-17). Code that is badly named and uncommented is not found.
- **Couples with**: `--build-embeddings` (required once per index and model),
  - `--embed-model`, `--elements`,
  - `--filter` (keeps the rows whose function, path or group contains the string, ranks unchanged, and lists matches below the near hits too),
  - `--max-results` (rows per tier, default 10; `0` for all), `--include-tests`,
  - `--verbose` (full paths, every group, the score's two parts and the group's rank), `--cpu`,
  - `--air-gapped` (changes only the closing suggestions; the search itself makes no call).
  - `--toward-code`, `--spec`, `--llm` / `--model`, `--show-prompt`, `--force` (the rewording step).
  - `--embed-distance` is the same ranking as raw cosines, with `--against` and the calibrated band, which this command does not have.
- **Naming**: what a user looks for; it is semantic in the plain sense, nearest by an embedding, and the header and the docs say what that does not show. CLI only as of 2026-11-17: no GUI control and no MCP tool. The guide, with what the text is compared to and the caution `--filter` and `--toward-code` need, is [`CODEEXAM_SEMANTIC_SEARCH.md`](CODEEXAM_SEMANTIC_SEARCH.md).
- **Verified against**: `src/argparse.js` (`semantic_search`, `build_embeddings`), `src/commands/semantic-search.js` (`chooseSearchModel`, `searchRows`, `searchTiers`, `renderSearch`, `renderAcross`, `closingTips`, `unusedOptionNotes`, `doSemanticSearch`), `src/commands/toward-code.js` (`towardCode`), `test/test_semantic_search.js`

#### `--build-embeddings`

- **Does**: Builds what `--semantic-search` reads, with a local embedding model and no network call: one vector per mechanism entry's label and member names (and one per chunk of eight names for a long entry), and one per function's text (its name as words, its rarer identifiers, its comments), saved under `<index>/embeddings/`, one file per model and kind.
  - They are the same cache files `--embed-distance` and `--embed-distance --function-text` write, so either command's earlier work is reused.
  - Says how many texts there are and how many are left before it starts, reports about once a minute, saves as it goes, and continues where a stopped run left off; with nothing left it says so and gives the search command.
  - Uses gemma when its model file is installed, else nomic, and says which and why; `--embed-model <name>` chooses.
- **Good for**: The one-time step before searching an index by meaning. A small index takes seconds (the demo's 140 texts, 11 s); ExoPlayer 3's 45,317 function texts took about 45 minutes on a laptop CPU (2026-11-16).
- **Couples with**: `--build-mechanisms` (required first; the message names it), `--embed-model`, `--cpu`. After `--build-mechanisms` is run again, run this again: it embeds only what changed.
- **Naming**: the `--build-*` family, beside `--build-index` and `--build-mechanisms`. One set of files per embedding model, all local: [`CODEEXAM_SEMANTIC_SEARCH.md`](CODEEXAM_SEMANTIC_SEARCH.md) ("Embedding models").
- **Verified against**: `src/commands/semantic-search.js` (`chooseBuildModel`, `doBuildEmbeddings`), `src/core/embed.js` (`missingInCache`, `embedAll`), `src/commands/embed-distance.js` (`entryEmbedPlan`, `loadFunctionPlan`)

#### `--show-function-text [filter]`

- **Does**: Lists the text `--semantic-search` and `--embed-distance --function-text` embed for each function, exactly as it is embedded: the function's name as words, a colon, the identifiers of its body ranked by how rare they are in the index, its comments, then `Text:` and the words of its string literals.
  - Ruled lines in a banner comment (a run of three or more `=`, `-`, `*`, `#`, `_`, `~` or `+`) are left out of the comments since 2026-11-23, the words between them kept; before, a boxed heading above a function put two 72-character rules into its text.
  - The text is built from the index; no model runs and nothing is written.
  - Each entry is `file@function`, its line range and the record ids of the mechanisms that hold it (`in m33 m92 m103`, the ids `--mechanisms` shows), then the text on the next line.
  - A header gives the count, the shortest, median and longest text, and how many are under 40 characters.
- **Good for**: Seeing what a function's vector stands for before trusting a search or a distance. A function with a comment reads close to a description of it; one without is mostly identifiers, some of them names every file uses (`push`, `slice`, `log`).
- **Couples with**: a filter on `file@function` (substring, or `/regex/`; `--filter` is read when the option has no value);
  - `id:m70` in the filter's place, for the functions of one mechanism;
  - `--text-has <text>` (substring in any case, or `/regex/`), which keeps only the functions whose embedded text holds it and combines with either of the others, so each match comes under its `file@function` line, where a grep of the listing would give the matching line alone; `-v`, the text's four pieces apart with their lengths;
  - `--include-tests` (test functions are left out by default, and the output ends with a Tip saying how many); `--max-results` / `--all-results` (50 entries by default).
- **Limits**: A function is embedded only when a mechanism holds it and the embedding commands reach it.
  - The listing shows the others too and says which case each is, and the header counts them: `in no mechanism, not embedded`, and `in m57, not embedded: a second definition of this name in the file`.
  - Since 2026-11-23 the commands reach a second definition of a name within a file by its start line (it is listed as `file@name@<line>`, with its own text), so the second marker appears only for a mechanisms file whose members carry no line ranges; and `--build-mechanisms` puts a function with a generic name (`main`, `init`, `get`, a constructor) of four lines or more in its file's mechanism, so on a mechanisms file built since then `in no mechanism` means a function of one to three lines.
  - Since 2026-12-23 those are held too (in their file's mechanism, on a file built since), a method of a class defined twice in a file is reached by its start line, and a class declaration is marked `a class declaration, not embedded: its methods are` and counted apart in the header; on a current file nothing else is marked. The figures that follow are from before both changes.
  - On CodeExam's own index (2026-11-22) no text is embedded for 803 of 2,797 functions outside tests: 771 in no mechanism (709 of them one to three lines long; the other 62 include functions named `main`, `init`, `get` and class constructors) and 32 second definitions.
  - On an index with no mechanisms file the texts are listed without ids, and `id:m70` is refused (exit code 2, as for an id the index lacks). Class and file texts are not listed.
- **Naming**: beside `--show-file`. `--function-text` (no `show`) is the option that changes how `--embed-distance` ranks.
- **Verified against**: `src/argparse.js` (`show_function_text`, `text_has`), `src/commands/function-text.js` (`selectFunctionTexts`, `formatFunctionTexts`, `doShowFunctionText`), `src/core/function-text.js` (`functionText`, `functionTextParts`), `test/test_show_function_text.js`

#### `--embed-distance <text>`

- **Does**: Measures how close a text is to other text, under a local embedding model.
  - `--against "<text>"` compares it to one other text and prints the cosine and the distance (1 − cosine).
  - `--against @file` compares it to a list: one candidate per line, `#` comments skipped, lines cut at 1,500 characters.
  - With no `--against`, it is compared to every mechanism entry of the index named by `--ndx`, scored as [`describe-reach.md`](describe-reach.md) scores them: the entry's label and member names in chunks of 8, and the entry by its best chunk.
  - Vectors are cached under `<index>/embeddings/`, so a second query on a large index costs the query alone.
  - A first run under a model says on stderr how many texts it will embed and the file they are saved to, then reports the count done and an estimate of the time left about once a minute. A run that reads every vector from the cache says nothing. (Since 2026-11-19; before that a first run was silent without `--verbose`, about ten minutes on ExoPlayer 3 under gemma.)
  - A listing prints the query, what was ranked, the median cosine (what an unrelated candidate scores under this model; raw cosines are not comparable across models) with how far the nearest candidate sits above it, then one line naming the columns (`rank  cosine  entry`, or `candidate` for a list given with `--against`) and rows of rank, cosine, the entry's mechanism record id (`m70`, the id `--mechanisms` shows; since 2026-11-21, and not for candidates given with `--against`, which are texts) and the entry, the `--max-results` nearest (default 20; `0` for all).
- **A claim file**: `@<file>` in place of the text reads the file as a claim and measures every element in one process (since 2026-11-09): the split is CodeExam's, the elements `--claim-chart` would chart: when the file has markers such as `(a)` or `(i)`, each marker starts an element and the lines between continue it;
  - when it has several lines and no markers, each line is a limitation, a trailing `;`, `,` or `and` dropped;
  - a one-line claim splits at its semicolons, the preamble before the colon first;
  - each piece is then cut at `wherein`, `, which is` and `, and`, fragments under 35 characters merged back.
  - A file wrapped mid-limitation with no markers over-splits, which is what `--elements @list` is for: it supplies the elements verbatim, one per line with `#` comments, the `--claim-chart` contract; the model and the cached vectors load once, each element prints its listing under `element N of M`, and a table closes the run with each element's nearest entry, its margin over the median, the band's word and, under `--filter`, the rank of the first entry the filter matched, the believed implementer's rank per element.
  - The '101 claim's eight elements against ExoPlayer 3 took 137 s as eight calls, the model and 17,607 vectors loaded per call, and run as one.
- **The closing table**: `--summary-top <n>` (since 2026-11-19) shows the nearest `n` entries per element in that table, each on its own line under the element with its own margin over the median, where the default shows only the nearest: for when the entry wanted is second or third and its name is not known in advance (when it is, `--filter` gives its rank).
  - It applies to the table of a run under one model; with one text, with `--against "<text>"`, or under several models (whose table compares margins and has no nearest column) a line on stderr says it does nothing.
- **Measuring from a mechanism**: `id:<mechanism>` in place of the text (`--embed-distance id:m70`, since 2026-11-21) measures from that mechanism of the index to every other one by the vectors already saved for it: the mechanism's full entry is printed first, as `--mechanisms -v` prints it and with the date its mechanisms file was built, so the reader can check the id names what they meant (an id belongs to one build);
  - the mechanism is left out of the rows;
  - the no-match band is not read, since it was set on written queries;
  - with `--function-text` the function part is the mean of its functions' vectors;
  - it is refused with `--against` and `--toward-code`, and an id the index lacks stops the command ([`CODEEXAM_SEMANTIC_SEARCH.md`](CODEEXAM_SEMANTIC_SEARCH.md#searching-from-a-mechanism-idm70)).
- **Rows before 2026-11-19**: Until 2026-11-19 every row read `cosine 0.5951  distance 0.4049`; the distance is 1 − cosine, the same fact twice, and is now printed only for one pair, since the margin, the median and the band are all in cosine.
- **The no-match band**: Something always ranks first, so the listing reads the nearest candidate's margin over the median against a band: under 0.12 it says `no clear match` before the rows; from 0.12 to 0.16 it says `borderline`, the band where queries with a known mechanism and queries the codebase has nothing for both land; above 0.16, nothing.
  - The band is calibrated, not derived (2026-11-07, nomic, three indexes): queries with a known mechanism put their top row 0.15 to 0.30 above the median, queries the codebase has nothing for ("generate prime numbers" on CodeExam's own index) 0.08 to 0.14, with one unrelated query at 0.20 whose top row shared a word with it, so the notes can be missing where a label word happens to match and neither means "found".
  - The first rule was a single line at 0.14; on 2026-11-08 four rewordings of one query about multisect on CodeExam's index landed at 0.137 to 0.180 with the multisect mechanisms in every top row, and the first of them fired the note, which is why the line became a band. The margin is printed on the median line either way.
  - Two limits of the band, measured 2026-11-09 on the demo claim's eleven elements, the '101 claim's nine against ExoPlayer 3, and known-near and nothing-there queries on the demo, ExoPlayer 3 and CodeExam's own index: its numbers are nomic's, so under another model the margin prints and the note does not (the same demo elements sat 0.21 to 0.49 above the median under jina and coderank, and jina's nothing-there queries reached 0.27); and on a small index it under-calls, because a nothing-there query's top row is the best of few draws and sits lower above the median (on the 34-entry demo nothing-there queries topped out at 0.110 and three true matches with the right mechanism first scored 0.107 to 0.119; on 383 entries nothing-there queries reached 0.168 and on 10,828 they reached 0.172, where the known matches start at 0.183), so under 100 entries the note says so and points at the rows.
  - No scale-free unit did better: the margin in units of the field's median absolute deviation, or of its median-to-90th-percentile distance, overlapped between known matches and nothing-there queries on every set by more than the raw margin, so the numbers stay.
- **Several models**: `--embed-model <a>,<b>` or `--embed-model installed` (every registry model whose file is under `models/`) runs the same claim under each model in turn, one loaded at a time, each with its own cache: the listings print per model, then one table with each model's margin per element and, under `--filter`, its rank, and one line per model, with a filter how many elements put the filtered entry first and within 25 (the describe-reach reading for one claim), without one how many of its nearest entries agree with the first model's (the demo claim: coderank agrees with nomic on nine of eleven, jina on six).
- **Filtering the ranking**: `--filter <s>` applies after ranking, so every match keeps its overall rank and an entry line names the member that matched: `--filter determineIdealSelectedIndex` on the ExoPlayer index puts `[class] AdaptiveTrackSelection / other` at its rank among 11,000 entries.
- **The fuller view**: `--verbose` adds, under each entry, its block as `--mechanisms -v` prints it (the id with the description when there is one and it names its subject, the label line with counts and tags, the two the other way round for a sentence that opens with This or These, every member as `file@name  (L12–48)`) and then the chunk that scored, which is how to tell a label word's hit ("Receiver" for "reception device") from a mechanism's; with the functions and their lines under each nearest entry, the listing doubles as an ad-hoc claim-chart tester: type an element, open what it is near.
- **Choosing a model**: Models: `--embed-model nomic` (default, shipped) `| jina | coderank | qwen06 | qwen4 | <path.gguf>`, each with its own query and document prefixes (`--no-prefix` embeds the texts as given); a named model whose file is not under `models/` fails with the path and the download source.
- **What it needs**: Local only: no network, no key, `--cpu` forces the CPU; `--air-gapped` changes nothing.
  - Needs `mechanisms.json` (`--build-mechanisms`, no model) for the index form.
- **Scoring by function text**: `--function-text` (since 2026-11-15, for testing) scores each entry by two texts together: 0.3 on the cosine of its label and member names, and 0.7 on the highest cosine among its member functions' own texts.
  - It works on an index only and is refused with `--against`.
  - A function's text is its name, ranked vocabulary and comments, as `src/core/function-text.js` builds them with no model. An entry with no such function keeps its label cosine.
  - Under the header line `rank   score   label  function  entry`, a row is the rank, the score, the label's cosine, the function's cosine (`none` when the entry has no function text), the entry, and `via file@function`, the function that scored.
  - The first run under a model embeds one text per member function and saves them as `<index>/embeddings/<model>_function-text-comments.json`, with the count and a time estimate on stderr before and during.
  - That run took about a minute for CodeExam's 2,127 functions and about 45 for ExoPlayer 3's 45,317 under gemma, on the Surface's integrated GPU (the estimate that run printed near its start, 2026-11-15).
  - The no-match band is not read under this score.
  - It is off by default because on the self-test claims it put the right entry first far more often and on litigants' chart rows it gained nothing; see [`CODEEXAM_MECHANISMS_TESTS.md`](CODEEXAM_MECHANISMS_TESTS.md).
- **Rewording toward the code**: `--toward-code restate|label|@file` with `--spec <file>` (since 2026-11-16, for testing) has a model reword each element toward the names this codebase uses, one call per element, and ranks the entries by the rewording.
  - It works on an index only and is refused with `--against`.
  - It needs `--llm <provider>` or `--model <gguf>`. A cloud model prints its projected cost first and stops above $2 unless `--force`, and is refused under `--air-gapped`.
  - The model is shown the element, the whole claim, and 150 words from the index's names (80 for a local model). The words are read from the index's `vocabulary.json`, which `--vocabulary` writes.
  - When `--spec` names a text file of the patent's specification, it is sent with every element and is most of the cost. The model is shown no source code.
  - `restate` asks for one sentence saying what the element requires in an implementing engineer's words.
  - `label` asks for a mechanism label and function names as the model expects the code to be named, the shape of the entries ranked. It also shows the model 40 of the index's entries taken at even steps, not chosen by the claim.
  - `@file` reads rewrites an earlier run saved and calls no model.
  - Each listing prints the element as written and under it `searched as:` and the rewording, or `searched as written: not reworded (…)` when the call for that element failed.
  - With `@<claim file>` the rewrites are saved beside the claim file as `<claim>.toward-code-<form>[-spec].<index>.txt`, one per line with the elements as `#` comments. The path is printed on stderr.
  - `--show-prompt` prints what would be sent and calls no model.
  - The no-match band is not read under a rewording.
  - A rewording is a model's search query and not a reading of the claim. A model told a codebase's words uses them whether or not the code is there, so a good rank under this option has not been shown to tell code that practises an element from code that does not.
  - On litigants' chart rows a rewording reached more of the cited code, and another limitation's rewording reached it almost as often; see [`CODEEXAM_MECHANISMS_TESTS.md`](CODEEXAM_MECHANISMS_TESTS.md).
- **Good for**: Seeing, before any model reads any code, how near a claim element sits to a codebase's mechanisms in a given embedding, which entries it is near and why; comparing two wordings of an element (the claim's and the engineer's) against the same entries; finding where a particular function's entry fell.
- **Couples with**: `--against`,
  - `--elements` (with `@<file>`: the elements verbatim, as for `--claim-chart`),
  - `--embed-model` (`nomic` the default, `jina`, `coderank`, `qwen06`, `qwen4`, `gemma` and `gemma-search` for EmbeddingGemma with its code-retrieval or its general search prompt, or a path to a `.gguf`; one, a comma list, or `installed`; the band's notes only under nomic; `--embed-model list`, with no index and no other flag, prints the models CodeExam knows by name, which are installed under `models/`, the prefixes each is run with and where to download it), `--max-results` (per element),
  - `--filter` (per element, and the table's rank column per model),
  - `--summary-top <n>` (with `@<file>` under one model: the nearest `n` per element in the closing table; default 1), `--no-prefix`,
  - `--function-text` (scores each entry by its functions' own text as well; see *Scoring by function text* above),
  - `--toward-code restate|label|@file` with `--spec <file>` (a model rewords each element first; see *Rewording toward the code* above), `--cpu`, `--verbose`, `--ndx`.
- **Naming**: the measure, not the method; `--against` carries the second operand because the parser takes one value per flag; `@<file>` on the query side reads as it does on `--against`, "from this file".
- **Verified against**: `src/argparse.js` (`embed_distance`, `against`, `elements`, `embed_model`, `no_prefix`, `summary_top`, `function_text`, `toward_code`, `spec`),
  - `src/commands/toward-code.js` (`buildTowardCodePrompt`, `buildTowardCodeUser`, `sampleEntryTexts`, `rewriteElements`, `formatRewriteFile`, `towardCode`),
  - `src/core/vocabulary.js` (`cachedVocabularyWords`),
  - `src/commands/claim.js` (`vocabConcordanceOptions`),
  - `src/core/function-text.js` (`FUSE_ARM`, `FUSE_LABEL_WEIGHT`, `fuseSum`),
  - `src/commands/embed-distance.js` (`functionTexts`, `rankFused`, `resolveQueries`, `resolveEmbedModels`, `bandCalibrated`, `SMALL_INDEX`, `rowHeader`, `formatRow`, `renderSummary`, `renderComparison`, `doEmbedDistance`),
  - `src/commands/claim-locate.js` (`splitClaimElements`, `parseElementsFile`), `src/core/embed.js`

#### `--files-search <query>`

- **Does**: Show files containing a term, sorted by hit count.
- **Good for**: "Which files have the most matches?" — a coarse navigation primitive when you need to triage by file before diving into a specific match.
- **Couples with**: `--max-results`, `--filter`, `--include-path`, `--exclude-path`.
- **Naming**: noun-action form (`--files-search`); parallel with `--folders-search`.
- **Verified against**: `src/argparse.js` (`files_search`)

#### `--folders-search <query>`

- **Does**: Show folders containing a term, sorted by hit count.
- **Good for**: Coarser version of `--files-search` — useful in large projects where folder-level grouping precedes file-level inspection.
- **Couples with**: `--max-results`, `--filter`, `--include-path`, `--exclude-path`.
- **Naming**: parallel with `--files-search`.
- **Verified against**: `src/argparse.js` (`folders_search`)

### Embedding search and function texts

#### `--text-has <text>`

- **Does**: With `--show-function-text`, keeps only the functions whose embedded text holds `<text>`: a substring in any case, or a `/regex/` (flags given after the closing slash replace the default `i`). It searches the text as embedded, which is cut at 1,500 characters and is not the function's source.
- **Good for**: Finding which functions carry a word in their embedded text. A grep of the listing gives the matching line without the function it belongs to.
- **Couples with**: `--show-function-text` (only there), its `file@function` filter or `id:m70`, `--filter`, `--include-tests`, `--max-results`. `--regex` searches the source instead.
- **Verified against**: `src/commands/function-text.js` (`selectFunctionTexts`, `doShowFunctionText`), `src/core/filter-match.js` (`makeFilterMatcher`)

#### `--against <text|@file>`

- **Does**: Gives `--embed-distance` what to measure to, in place of the index's mechanism entries. A plain value is one text, and the cosine and distance are printed. `@file` is a list with one candidate per line, which is ranked; blank lines and `#` lines are skipped and each line is cut at 1,500 characters.
- **Good for**: Comparing wordings, or ranking a list of your own, with no index.
- **Couples with**: `--embed-distance` (`--semantic-search` ignores it and says so). Refused with `--function-text`, `--toward-code` and an `id:m70` query.
- **Verified against**: `src/commands/embed-distance.js` (`doEmbedDistance`, `readCandidateList`), `src/commands/semantic-search.js` (`unusedOptionNotes`)

#### `--embed-model <name|path|list>`

- **Does**: Chooses the local embedding model: `nomic`, `jina`, `coderank`, `qwen06`, `qwen4`, `gemma`, `gemma-search` or a path to a `.gguf`.
  - `--embed-distance` also takes a comma list or `installed`, runs the models one at a time, and defaults to `nomic`.
  - `--build-embeddings` defaults to `gemma` if its file is installed, else `nomic`; `--semantic-search` defaults to a model already built for the index, `gemma` first.
  - `list` prints the known models and which are installed, and needs no index.
- **Good for**: Checking whether a ranking holds under more than one model, or using a model whose file you have.
- **Couples with**: `--embed-distance`, `--semantic-search`, `--build-embeddings`, `--carve clusters` (also with `--concepts`), `--embed-candidates`. The no-match band of `--embed-distance` is read only under `nomic`.
- **Verified against**: `src/core/embed.js` (`EMBED_MODELS`, `resolveEmbedModel`, `formatEmbedModelList`), `src/commands/embed-distance.js` (`resolveEmbedModels`), `src/commands/semantic-search.js` (`chooseSearchModel`, `chooseBuildModel`), `src/commands/carve.js` (`loadCarveInputs`), `src/index.js`

#### `--no-prefix`

- **Does**: Embeds the texts for `--embed-distance` without the model's retrieval prefixes (for example `nomic`'s `search_query: ` and `search_document: `). Prefixes are used by default.
- **Good for**: Seeing how much of a score comes from the prefixes.
- **Couples with**: `--embed-distance`, `--embed-model`. `--semantic-search` ignores it and says so, because its saved embeddings were built with the prefixes.
- **Verified against**: `src/commands/embed-distance.js` (`doEmbedDistance`), `src/commands/semantic-search.js` (`unusedOptionNotes`)

#### `--summary-top <n>`

- **Does**: Sets how many nearest entries the closing table of an `--embed-distance @<claim file>` run shows per element, each with its margin over the median. The default is 1; a value that is not a whole number of 1 or more is refused. For a single text, against one text, or under several models it does nothing and says so on stderr.
- **Good for**: When the entry you expect may be second or third for an element.
- **Couples with**: `--embed-distance`, `--filter` (adds a column with the rank of the first matching entry).
- **Verified against**: `src/commands/embed-distance.js` (`doEmbedDistance`, `renderSummary`)

#### `--function-text`

- **Does**: With `--embed-distance` on an index, scores each mechanism entry by two texts: 0.3 on its label and member names, 0.7 on the best of its member functions' own texts (name, identifiers, comments, string words). The function texts are built with no model, embedded on the first run and saved beside the index's other embeddings. An entry with no function text keeps its label score, and the no-match band is not read. Off by default.
- **Good for**: Testing whether what functions say about themselves moves the right entry up.
- **Couples with**: `--embed-distance`; refused with `--against`. `--semantic-search` already ranks this way and says the option changes nothing. `--show-function-text` lists the texts.
- **Verified against**: `src/commands/embed-distance.js` (`doEmbedDistance`, `rankFused`), `src/core/function-text.js` (`FUSE_LABEL_WEIGHT`, `FUSE_ARM`)

#### `--toward-code <restate|label|@file>`, `--spec <file>`

- **Does**: `--toward-code` has a model reword each claim element (or the one text) toward the index's names, one call per element, and ranks by the rewording. The model sees the element, the whole claim, up to 150 words from the index's `vocabulary.json` (80 for a local model), and no source code.
  - `restate`: one sentence in an engineer's words.
  - `label`: a guessed mechanism label with function names; the model also sees 40 sample entries from the index.
  - `@file`: rewrites saved by an earlier run, with no model call. A run on `@<claim file>` saves them beside the claim file.
  - `--spec <file>`: gives `restate` or `label` the patent's specification, sent with every element. It is refused without `--toward-code` and with `@file`.
- **Good for**: A claim whose wording is far from the code's. A good rank under a rewording does not show that the code practises the element.
- **Couples with**: `--embed-distance` on an index or `--semantic-search`; `--llm` or `--model`; `--vocabulary` (run it first to write `vocabulary.json`); `--show-prompt` (prints the prompts, calls no model); `--force` (a cloud run projected above the cost guard, $2 by default, stops without it); `--air-gapped` (blocks cloud models). Refused with `--against` and `id:m70`.
- **Verified against**: `src/commands/toward-code.js` (`parseTowardCode`, `towardCode`, `rewriteElements`, `rewriteFilePath`), `src/commands/semantic-search.js` (`doSemanticSearch`), `src/commands/embed-distance.js` (`doEmbedDistance`), `src/commands/claim.js` (`vocabConcordanceOptions`), `src/core/llm-runner.js` (`claimsCostGate`, `makeDrafter`)

---

## BROWSE

#### `--stats`

- **Does**: Show index statistics (file count, line count, function count, parse method, etc.).
- **Good for**: Quick sanity check on what the index contains, especially after `--build-index`.
- **Couples with**: independent of most other flags; respects `--index-path`.
- **Naming**: noun-only; common Unix idiom.
- **Verified against**: `src/argparse.js` (`stats`)

#### `--files [pattern]` (deprecated alias: `--list-files`)

- **Does**: List indexed files. Optional pattern filters by substring match on path.
- **Good for**: Confirming which files made it into the index; debugging extension or path-exclude misconfigurations.
- **Couples with**: `--max-results`, `--full-path`, `--filter` (overlaps with optional positional pattern), `--sort`.
- **Naming**: target-type-first (post-CLI-normalization). Old `--list-files` form still works but prints a deprecation warning to stderr.
- **Verified against**: `src/argparse.js` (`list_files`)

#### `--show-file <pattern>`

- **Does**: Display entire file contents (matching the pattern).
  - A run of five or more blank lines is printed as one row, `⋮ lines 15-23 blank (9)`, and the line numbers after it are still the file's (since 2026-12-23); a last line says how many runs were folded. `-v` prints every line.
  - A Jupyter notebook is the usual case: it is indexed at the notebook file's own line numbers, so it is blank where its outputs were, and each such stretch opens with `# (cell N output: M lines of the notebook file, not indexed)`.
- **Good for**: Reading a file's full source from the index without separate filesystem access — useful for piping to other tools or capturing a snapshot.
- **Couples with**: `--full-path`, rename overlays (`--no-rename`), `-v` (every line, no folding).
- **Naming**: `--show-file` (singular) vs. `--files` (plural) — semantic distinction maintained (one file's content vs. many files' names).
- **Verified against**: `src/argparse.js` (`show_file`)

#### `--functions [pattern]` (deprecated alias: `--list-functions`)

- **Does**: List functions. Optional pattern filters by name substring. Pair with `--sort alpha|size` for ordering.
- **Good for**: The most common navigation primitive in CodeExam — "what functions exist in this code?", scoped by name.
- **Couples with**: `--max-results`,
  - `--filter` (separate from positional pattern — surprisingly), `--include-path`, `--exclude-path`, `--full-path`, `--sort`,
  - `--exclude-tests` / `--no-tests` (leave out a function that is test code by the one rule for a function: its file's path, its name (`test_x`, `FooTest`, `MockClock`) or, since 2026-11-23, a test attribute above it, such as a Rust `#[test]` in a source file; the closing Tip says how many were left out. The same in the `-alpha` and `-size` forms).
- **Naming**: target-type-first (post-CLI-normalization). Old `--list-functions` form still works but prints a deprecation warning. Sort is now a modifier flag (`--functions --sort alpha`) rather than a compound name.
- **Verified against**: `src/argparse.js` (`list_functions`)

#### `--sort <mode>` (new)

- **Does**: Sort modifier for list commands. Accepts `alpha` (alphabetical) or `size` (line count, descending).
- **Good for**: Choosing ordering on `--functions` (and any future list command that gains sort support).
- **Couples with**: `--functions` primarily; future-extensible to `--files` and others.
- **Naming**: bare imperative verb. Replaces the compound suffixes `-alpha` / `-size`.
- **Verified against**: `src/argparse.js` (`sort`)

#### `--list-functions-alpha` *(deprecated)*

Deprecated alias. Use `--functions --sort alpha` instead. The old form continues to work but prints a one-time stderr warning. Sets both the legacy `list_functions_alpha` flag and the new `sort` field, so consumers reading either internal field work without change.

- **Verified against**: `src/argparse.js` (`list_functions_alpha`)

#### `--list-functions-size` *(deprecated)*

Deprecated alias. Use `--functions --sort size` instead. Same fan-out behavior as `--list-functions-alpha`.

- **Verified against**: `src/argparse.js` (`list_functions_size`)

#### `--extract <spec>`

- **Does**: Extract function source. `<spec>` is `FUNCTION` or `FILE@FUNCTION`.
- **Good for**: Pulling a specific function's full source for reading, piping, or inclusion in an LLM prompt.
- **Couples with**: `--deep` (canonical), `--comments-only`, rename overlays. `--follow-calls` is a deprecated alias for `--deep 1`.
- **Naming**: noun-only `--extract`. Could have been `--get-function` etc. — *(rationale unknown — investigate)*.
- **Verified against**: `src/argparse.js` (`extract`)

#### `--scan-extensions <path>`

- **Does**: Count file extensions in a directory (filesystem operation, not against an index).
- **Good for**: Pre-flight check before `--build-index` to see what's there.
- **Couples with**: independent — takes a filesystem path, not an index.
- **Naming**: `--scan-X` form — implies a filesystem scan vs. an index lookup.
- **Verified against**: `src/argparse.js` (`scan_extensions`)

#### `--index-extensions`

- **Does**: Count file extensions in the current index.
- **Good for**: Post-build verification: which extensions made it in. Complement to `--scan-extensions`.
- **Couples with**: `--index-path`.
- **Naming**: noun-noun form (`--index-extensions`) — first word is the data source, second is the data type. Inconsistent with `--scan-extensions` (verb-noun).
- **Verified against**: `src/argparse.js` (`index_extensions`)

#### `--indexes [path]` (deprecated alias: `--list-indexes`)

- **Does**: List available index directories. Optional path narrows the scan.
- **Good for**: Discovering what indexes you've built when you've lost track of them.
- **Couples with**: independent; reads directory entries, not an index.
- **Naming**: target-type-first (post-CLI-normalization).
- **Verified against**: `src/argparse.js` (`list_indexes`)

#### `--clean-zip-cache`

- **Does**: Remove every cached extraction of a zipped index (`codeexam-zip-index/<name-size-mtime>` under the system temporary directory, the place CodeExam names on the terminal when it extracts a `.zip` index) and say how many it removed, or that there was nothing. Touches nothing else; loads no index.
- **Good for**: The close-of-case destruction step a protective order requires: the cache is an on-disk copy of the index that nothing removes by itself (see [`SOURCE_CODE_PROTECTIVE_ORDERS.md`](SOURCE_CODE_PROTECTIVE_ORDERS.md), the artifacts inventory). Also reclaims the entries the test suite's zip tests leave behind.
- **Couples with**: independent; the cache is per machine, not per index.
- **Naming**: verb-noun, like `--build-index`; "zip cache" names the one cache CodeExam keeps outside an index directory.
- **Verified against**: `src/argparse.js` (`clean_zip_cache`)

---

## CALLERS / CALLEES

#### `--callers <spec>`

- **Does**: Find callers of a function. `<spec>` is `FUNC` or `FILE@FUNC`; the file form lists only the sites that can reach that definition (a bare name lists every same-named site). Module-level sites are grouped under `(file scope)`.
- **Good for**: "Who calls this?" — the most common reverse-navigation question.
- **Couples with**: `--depth` (transitive callers, one level per step; each level lists up to 200 call sites),
  - `--max-results` (caps the call sites of the one-level form only; default 20),
  - `--verbose` (lists every call site of a caller, not three, in the one-level form),
  - `--exclude-tests` / `--no-tests` (since 2026-11-23: call sites in test, benchmark, mock and example files are left out at every level, the cap applies to the sites kept, and the closing Tip says how many were left out; when every caller is in test code the answer is "No callers found for 'X' outside test code" and the count). Not read: `--filter`, `--include-path`,
  - `--exclude-path` (this line named the last three until 2026-11-23; `doCallers` has no path or name filter; those three act in `--most-called` and `--call-inventory`).
- **Naming**: noun-only.
- **Verified against**: `src/argparse.js` (`callers`)

#### `--callees <spec>`

- **Does**: Find functions called by a function. `<spec>` as for `--callers`; a call with no reachable definition is marked `[unresolved]`, a pick among several `[ambiguous]`.
- **Good for**: "What does this call?" — the forward direction.
- **Couples with**: `--verbose` (lists up to three definitions of a callee that has several),
  - `--exclude-tests` / `--no-tests` (since 2026-11-23: a callee all of whose definitions are in test, benchmark, mock and example files is left out, and the closing Tip says how many; a callee with no definition in the index stays). Not read: `--depth`, `--max-results`, `--filter`, `--include-path`,
  - `--exclude-path` (this line said "same as `--callers`" until 2026-11-23, which named three options `doCallers` does not read either).
- **Naming**: parallel.
- **Verified against**: `src/argparse.js` (`callees`)

#### `--most-called <n>`

- **Does**: Show top N most frequently called functions in the index.
- **Good for**: Finding the most-invoked APIs / utility functions — often the entry points to subsystems.
- **Couples with**: `--defined-only`, `--min-name-length`, `--include-macros`, `--filter` (a substring or `/regex/` on the function name), `--include-path`, `--exclude-path` (on the definitions' files: a function with no definition left is dropped), `--max-results` and `--all-results` (the count, when `<n>` is not given), `--exclude-tests` / `--no-tests` (the same, on the definitions' files).
- **Naming**: superlative-form noun.
- **Verified against**: `src/argparse.js` (`most_called`)

#### `--depth <n>`

- **Does**: Depth for command consumers that follow chains. Default is **consumer-specific** (no flag-level default): `--callers` uses 1, `--call-tree` / `--file-tree` use 3.
- **Good for**: Following call chains deeper than one hop.
- **Couples with**: `--callers` (default 1), `--call-tree` (default 3), `--file-tree` (default 3), `--deep` (related but separate flag for `--extract`).
- **Naming**: bare `--depth`. The per-consumer defaults are deliberate — different commands have different "natural" depths — but the user has to read each consumer's documentation to know which default applies. Post-CLI-normalization: explicit per-consumer defaults documented in `--help`.
- **Verified against**: `src/argparse.js` (`depth`)

#### `--min-name-length <n>`

- **Does**: Filter out short function names in `--most-called` results (default: 1).
- **Good for**: Suppressing noise from single-character or built-in-shadow names that pile up in minified code.
- **Couples with**: `--most-called` primarily.
- **Naming**: descriptive long form.
- **Verified against**: `src/argparse.js` (`min_name_length`)

#### `--include-macros`

- **Does**: Include ALL_CAPS names in `--most-called` results.
- **Good for**: When macros / constants are part of what you want to see ranked.
- **Couples with**: `--most-called`.
- **Naming**: `--include-X` for opt-in.
- **Verified against**: `src/argparse.js` (`include_macros`)

#### `--defined-only`

- **Does**: With `--most-called`, only show functions that are defined in the index (i.e. not external/library calls).
- **Good for**: Focusing on the codebase's own functions; excluding `printf`, `console.log`, etc.
- **Couples with**: `--most-called`.
- **Naming**: hyphenated boolean-suffix form.
- **Verified against**: `src/argparse.js` (`defined_only`)

### Test code: when it is listed and when it is left out

One rule says what test code is, in every command and on every surface that reads it (`src/core/test-paths.js`):

- A **file** is test code by its path: it is under a directory named `test`, `tests`, `testing`, `testdata`, `__tests__`, `spec`, `bench`, `benchmarks`, `mock`, `mocks`, `fakes`, `stubs`, `example`, `examples`, `samples` or `conftest`, or its name is of the shape `test_*`, `*_test`, `*.test.*`, `*.spec.*`, `FooTest`, `TestFoo`, `bench_*`, `mock_*`, `fake_*`, `example_*`. The patterns are anchored at word boundaries, so `latest.js`, `contest/` and `attest.c` stay in.
- A **function** (or class or other symbol) is test code by its file's path, by its name (`test_sign`, `RateChooserTest`, `MockClock`, `FakeGroup`), or by a test attribute above it (a Rust `#[test]` in a source file whose path says nothing).
- A **mechanism** (a group of functions) is test code when it has members and every member is. This is decided when a listing is made, not by the `test` tag `--build-mechanisms` wrote (the tag is still in the file and still shown on a row).

Commands fall into two families, and the principle that separates them is stated here so that a user does not have to learn it command by command.

- A command that **finds exactly what was typed** lists everything and leaves test code out only when asked, by `--exclude-tests` or `--no-tests` (two spellings of one option). These are the text searches, `--multisect-search`, `--multisect-analyze`, `--claim-search`, `--claim-analyze`, `--claims-loop`, the file, function and class listings, `--callers`, `--callees`, `--most-called`, `--hotspots`, `--entry-points`, `--domain-fns`, `--class-hotspots`, `--data-structs` and the AI/ML listings. A hit dropped silently from a literal search is the worse error, so nothing is dropped unless the user said so. `--call-tree` does not read the option at all: a tree with branches left out would look complete when it is not.
- A command that **ranks or summarises** leaves test code out and lists it only when asked, by `--include-tests`. These are `--mechanisms`, `--toc`, `--carve`, `--concepts` (the mechanisms it counts), `--show-function-text`, `--semantic-search`, `--claim-locate`, `--claim-chart`, `--hof` and the MCP claim tools. There test code crowds out the code that matters.

Every command that leaves test code out, whichever family and whether by default or by option, ends with one line, the last on its output, saying how much and what lists it: `Tip: 63 mechanisms of test, benchmark, mock and example code left out; --include-tests lists them.` for a command that leaves it out unasked, and `Tip: 19 call sites of test, benchmark, mock and example code left out (--exclude-tests); run without it to list them.` for one that was asked to. A count that is a lower bound reads `at least N`. Nothing is printed when nothing was left out. The MCP tools end with the same line in their own argument words (`include_tests: true`, `exclude_tests`).

One exception to the rule: the AI/ML listings also treat a `demo` or `demos` directory as example code, and nothing else does.

The first principle is not yet fully kept: exact commands still cap their results by default (`--max-results`, `--all-results`) and say so in a cap notice, so a command that "lists everything" lists the first 20 or 100 of it unless `--all-results` is given.

#### `--exclude-tests`

- **Does**: Leaves test code out of a search or a listing, for the first family above (see "Test code: when it is listed and when it is left out" for the rule, the families and the closing Tip).
  - `--no-tests` means the same thing in every command that reads either (since 2026-11-19; before that `--no-tests` was read only by the AI/ML listings). Off by default.
  - `--mechanisms`, `--toc` and the rest of the second family leave test code out already, so with `--exclude-tests` they do what they do and draw no note.
- **Read by**: the text searches (`--search`, `--regex`, `--literal`, `--fast`, `--files-search`, `--folders-search`),
  - `--multisect-search` (whose header says, without the option, how many test files are being searched), `--multisect-analyze`, `--claim-search`,
  - `--claim-analyze` and `--claims-loop` (their multisect searches),
  - `--callers` and `--callees` (call sites and callees in test files), `--list-files`,
  - `--list-functions` (and its `-alpha` and `-size` forms, which leave out a function by the rule for a function: path, name or attribute), `--list-classes`, `--most-called`, `--hotspots`, `--entry-points`, `--gaps`, `--domain-fns`, `--class-hotspots`,
  - `--data-structs`, and the AI/ML listings, which drop the records their detectors tagged as test or example code.
- **Not read by**: everything else, including `--call-tree` (on purpose: a tree with branches left out would look complete when it is not) and the GUI's searches (its **View → Exclude Tests** hides AI/ML rows only).
  - The MCP tools whose command-line forms are listed above take `exclude_tests` (since 2026-11-23): `search`, `regex_search`, `multisect_search`, `callers`, `callees`, `most_called`, `hotspots`, `entry_points`, `list_files`, `list_functions`, `list_classes` and `data_structures`.
  - Given with a run in which no command reads it, one line on stderr says it did nothing and names the commands that read it; given with `--call-tree` the line says why it does not read it, also in a run where another command does; the run goes on.
  - The claim tools and `--semantic-search` work the other way round: they leave test code out by default and `--include-tests` brings it back.
- **Changed 2026-11-23**: the AI/ML listings tag a record as test or example code by this same rule, plus a `demo/` or `demos/` directory (they had a pattern of their own: it knew `demos/` and `conftest` and not `mocks/`, `bench/`, `fake_*` or `FooTest.java`); `--gaps` no longer counts any path holding the letters `test` or `spec` as an entry point. The `.fit()` and `.predict()` gates inside the training and inference detectors keep their own narrower pattern, because changing it altered a plain `--training`.
- **Changed 2026-11-19**: `--most-called` and the `--hotspots` family used to read `--exclude-tests` as "the path contains the letters `test`", which dropped `latest.js` and kept `examples/`; they now use the rule above. Until then the text searches, `--multisect-search` and the file and function listings accepted both options and ignored them.
- **Good for**: Hotspot scans and searches where you want only production code, not test fixtures.
- **Naming**: `--exclude-X` form (parallels `--exclude-path`); `--no-tests` is kept as the second spelling.
- **Verified against**: `src/core/test-paths.js` (`testPathClass`, `isTestSymbol`, `isTestEntry`, `testsTip`, `leavesTestsOut`, `withoutTests`, `TEST_OPTION_READERS`, `unreadTestOptionNote`), `src/commands/search.js` (`filterResultsByPath`), `src/core/multisect.js` (`pathOk`), `src/commands/browse.js`, `src/commands/callers.js` (`doMostCalled`), `src/commands/metrics.js` (`applyPathFilters`, `dropTests`), `src/index.js`

#### `--no-tests`

- **Does**: The second spelling of `--exclude-tests`, in the same family (commands that find exactly what was typed), with the same meaning and the same closing Tip. See "Test code: when it is listed and when it is left out".
- **Naming**: `--no-X` form, kept from before `--exclude-tests` read the same rule everywhere.

#### `--include-tests`

- **Does**: Lists test code in a command that leaves it out unasked, the second family: `--mechanisms`, `--toc`, `--carve`, `--concepts`, `--show-function-text`, `--semantic-search`, `--claim-locate`, `--claim-chart`, `--hof` (and `include_tests: true` on the MCP `list_mechanisms` and `claim_candidates`).
  - It has no effect on a command of the first family, which lists test code already.
  - Without it, those commands end with the closing Tip saying how many were left out; with it, nothing is left out and no Tip is printed.
- **Naming**: the opposite of `--exclude-tests`, and the other face of the same rule.

#### `--call-inventory [spec]`

- **Does**: Show call targets partitioned into in-index vs. external. No argument: scan the entire codebase (every call target, in-index vs. external — a call-level view, not the dependency bill of materials, which is `--bom`; see [`CODEEXAM_MAPPING_DEPENDENCIES.md`](CODEEXAM_MAPPING_DEPENDENCIES.md)). With function name: single-function inventory.
- **Good for**: "What does this code depend on?" — surfaces external calls (library APIs, builtins) as a flat list.
- **Couples with**: `--filter` (a case-insensitive regex on the external targets' names and provenance), `--verbose`, `--full-path`, `--max-results` and `--all-results`, and, in the no-argument form only, `--include-path` and `--exclude-path` (the first pattern given of each; the single-function form ignores them). `--exclude-tests` is not read by it. (This line named `--filter` and `--verbose` only until 2026-11-23.)
- **Naming**: noun phrase.
- **Verified against**: `src/argparse.js` (`call_inventory`), `src/commands/callers.js` (`doCallInventory`)

---

## GRAPH

#### `--call-tree <spec>`

- **Does**: Show call tree (callers up + callees down).
- **Good for**: Visualizing the full call neighborhood of a function in one view.
- **Couples with**: `--depth` (default: 3 for trees), `--mermaid`, `--verbose`. `--exclude-tests` and `--no-tests` are not read by `--call-tree`, on purpose: a tree with branches left out would look complete when it is not, so every branch is shown, test code included, and the note on stderr says so. (This line said `--exclude-tests` was read until 2026-11-19.) `--include-path`, `--exclude-path` and `--filter` are not read either.
- **Naming**: noun phrase.
- **Verified against**: `src/argparse.js` (`call_tree`)

#### `--class-tree [filter]`

- **Does**: Show class inheritance hierarchy.
- **Good for**: Understanding inheritance chains across languages — particularly useful in indexed Java / Python / C++ codebases.
- **Couples with**: `--mermaid`, `--max-results`, `--filter`.
- **Naming**: noun phrase, parallel with `--call-tree`.
- **Verified against**: `src/argparse.js` (`class_tree`)

#### `--file-map [filter]`

- **Does**: Show file-level dependency map.
- **Good for**: Module-level orientation in a codebase — which files import from which.
- **Couples with**: `--mermaid`, `--max-results`, `--filter`.
- **Naming**: noun-noun.
- **Verified against**: `src/argparse.js` (`file_map`)

#### `--file-tree <file>`

- **Does**: Show file dependency tree (one file's transitive imports).
- **Good for**: Single-file dependency walk; complement to `--file-map`.
- **Couples with**: `--depth`, `--mermaid`.
- **Naming**: parallel with `--file-map`.
- **Verified against**: `src/argparse.js` (`file_tree`)

#### `--mermaid`

- **Does**: Output a Mermaid diagram instead of text.
- **Good for**: Generating renderable graphs for README files or visual review. Pairs with any tree/map command.
- **Couples with**: `--call-tree`, `--class-tree`, `--file-map`, `--file-tree`. **Notable**: doesn't do anything if no graph command is in play — silent no-op.
- **Naming**: tool-name (lowercase).
- **Verified against**: `src/argparse.js` (`mermaid`)

---

## METRICS / DISCOVERY

#### `--hotspots <n>`

- **Does**: Top N structurally important functions (`calls × log2(lines)` score).
- **Good for**: Finding load-bearing functions — where complexity and connectivity intersect.
- **Couples with**: `--exclude-tests`, `--filter`, `--include-path`, `--exclude-path`, `--max-results`.
- **Naming**: bare noun.
- **Verified against**: `src/argparse.js` (`hotspots`)

#### `--hot-folders <n>`

- **Does**: Top N directories by aggregated hotspot score.
- **Good for**: Hotspot rollup at the folder level — useful when looking for the heavy subsystems.
- **Couples with**: same as `--hotspots`.
- **Naming**: prefixed with `hot-` to mirror `--hotspots`.
- **Verified against**: `src/argparse.js` (`hot_folders`)

#### `--entry-points <n>`

- **Does**: Top N uncalled functions (sorted by size); functions with zero callers.
- **Good for**: Identifying the "main" entry surfaces of a codebase (CLI handlers, exported APIs, dispatched callbacks).
- **Couples with**: `--max-calls`, `--exclude-tests`.
- **Naming**: noun-noun.
- **Verified against**: `src/argparse.js` (`entry_points`)

#### `--max-calls <n>`

- **Does**: Maximum call count threshold for `--entry-points` (default: 0 = strictly never called).
- **Good for**: Loosening the entry-points definition; "≤2 callers" sometimes captures real entry points that have one helper.
- **Couples with**: `--entry-points`.
- **Naming**: `max-X` form, parallel with `--max-results`.
- **Verified against**: `src/argparse.js` (`max_calls`)

#### `--gaps [n]`

- **Does**: Find suspicious dead code — defined, no callers, not an entry-point. A function in test, benchmark, mock or example code is counted as an entry point, by the rule `--exclude-tests` reads (`src/core/test-paths.js`); until 2026-11-23 any path holding the letters `test` or `spec` was, which hid `latest.js` and `introspection_tools.py` and showed `mocks/`.
- **Good for**: Dead-code triage at scale; complement to the manual sweep done in issue #50.
- **Couples with**: `--max-results`, `--exclude-tests`.
- **Naming**: terse noun. *(rationale unknown — investigate)* — "gaps" is metaphorical for "gaps in the call graph"; less self-documenting than `--dead-code`.
- **Verified against**: `src/argparse.js` (`gaps`)

#### `--domain-fns <n>`

- **Does**: Top N domain-specific functions (`score / sqrt(name defs)`).
- **Good for**: Surfacing functions whose names are distinctive in the codebase's vocabulary — often the domain logic core.
- **Couples with**: `--max-results`, `--filter`.
- **Naming**: abbreviation `fns` instead of `functions` — *(rationale unknown — investigate)* but probably aesthetic / typing-efficiency.
- **Verified against**: `src/argparse.js` (`domain_fns`)

#### `--classes [pattern]` (deprecated alias: `--list-classes`)

- **Does**: List all classes with method counts/sizes. With a pattern (since 2026-11-29), the classes whose name matches it: `ce --classes adaptive`. The pattern is read as `--filter` reads its value (a substring, any case, or a `/regex/`), so `--classes adaptive` and `--classes --filter adaptive` give the same rows; given both, a class has to match both. Before that date a word after `--classes` was refused as an unexpected argument.
- **Good for**: Class-level overview of an OO codebase; finding a class by part of its name.
- **Couples with**: `--filter`, `--include-path`, `--exclude-path`, `-v`. Not `--max-results`: the class list is always printed whole (this entry said otherwise until 2026-11-29). A number after `--classes` is a name pattern like any other word.
- **`-v`**: on a list narrowed by a pattern or `--filter`, lists each class's methods under its row, with their lines (since 2026-11-29): `ce --classes AdaptiveTrackSelection -v`.
  - A method in another file than the class is marked with that file.
  - On the whole list `-v` does not list methods (on a large index that would be tens of thousands of lines); it shows classes that have no methods and, when a listed class has methods in another file, a table of declaration and implementation files.
  - Before that date `-v` did only those two things, so `--classes adaptive -v` showed nothing that `--classes adaptive` did not. `--functions <Class>` also lists a class's methods.
- **A word after another listing that takes no value** (`--tools adaptive`, `--copyrights acme`) is still refused, and since 2026-11-29 the refusal names the option and, where that listing honours `--filter`, gives the command: `To narrow its list: --tools --filter adaptive`.
  - Twenty-six listings get that line (`NO_VALUE_LISTINGS_WITH_FILTER` in `src/argparse.js`).
  - Until 2026-12-26 `--data-structs`, `--client-server`, `--command-catalog`, `--models`, `--kernels` and `--datasets` did not. This page said the first three print the same with `--filter` as without. That was true of `--client-server` and `--command-catalog`, which honour `--filter` since that date. It was never true of `--data-structs`, `--models`, `--kernels` or `--datasets`: the check was run on an index that had none of them, so each printed "none found" with and without the filter.
- **Naming**: target-type-first. Post-CLI-normalization, this completes the symmetric noun-only set with `--functions`, `--files`, `--indexes`.
- **Verified against**: `src/argparse.js` (`list_classes`)

#### `--mechanisms [filter]`

- **Does**: Lists the mechanisms `--build-mechanisms` wrote, one row per function set: records that are the same functions under two labels (a one-class file as `[class] Foo` and `[file] foo.py`; a token group that coincides with a file piece) fold into one row, the other label on an `also` line, so the file's 390 records on CodeExam's index list as 383 rows, sr_gh's 1,299 as 1,172 (measured 2026-11-05; a class inside a larger file record is its own row, nothing looser folds).
  - A header with the row count, the record count when any folded, and the cover (how many of the index's functions and files the records hold, when the file was built, which engine described it), then per row its id (`m1`, `m2`, …, the id of the record that names it: the described one when exactly one is, else the command, class or token record over the file record) and, when a model wrote one (`--describe`) and the sentence names its subject, its description first, with the label, function and file counts and tags on the next line;
    - a sentence that opens with This, These or The functions (its subject being the label it was written for) sits beneath the label line instead, so the name reads before the pronoun;
    - otherwise the label, counts and tags, then its harvested purpose; then `also` and the folded labels;
    - then its member names (`-v` lists every member as `file@name  (L12–48)`, the range being the function's lines in the index, and lifts the 240-character cut on the text).
- **Filtered rows**: With a filter, a row whose match is not on it says what matched, on a line after its text: `holds <member>` for a member beyond the twelve names printed (the word `--embed-distance --filter` uses), `in <file>` for a file (files are counted on every row, never listed), `purpose "…"` for the harvested purpose a model's sentence replaced; a match on the id, the label, the sentence, a tag, a folded label or a printed name adds nothing, and under `-v`, which prints every member as `file@name`, only a replaced purpose can need the line.
- **Before any descriptions**: While no record in the file is described, the last line says how to get descriptions: `No model descriptions yet: ce --index-path <X> --mechanisms <filter> --describe --llm claude writes one sentence per listed mechanism (about $0.003 each on Claude; above the $2 claims guard add --force)`, the filter carried along because describing the listed records is the cheap way; a `--describe` in the same command reports its own outcome there instead, written or refused. The `list_mechanisms` MCP tool prints the same lines.
- **With no mechanisms file**: When the index has no `mechanisms.json` it prints one line — `not built: run ce --index-path <X> --build-mechanisms (about N minutes on an index this size)` — and nothing else.
- **Good for**: Reading what a codebase is made of at a grain between a function and a file, with every function somewhere in the list; finding the record for a class, a command or a module by name, by a word of its purpose, or by a member's name.
- **Couples with**: `--filter` (the same substring / `/regex/` contract as every listing, over id, label, purpose, description, tags, files, member names and a row's folded labels; the optional value is the same filter),
  - `--max-results` (default 100; `0` lists all), `--all-results`, `-v`, `--describe` (the outcome follows the listing), `--toc` (the same rows, one line each), `--sort-by` (the order; below),
  - `--include-tests` (rows that are wholly test code, by the one rule, are left out unless it is given, and the closing Tip says how many; a filter that matched only such rows says so).
- **Naming**: target-type-first noun, beside `--functions`, `--files`, `--classes`.
- **Verified against**: `src/argparse.js` (`mechanisms`), `src/commands/mechanisms.js` (`doMechanisms`), `src/core/mechanisms-index.js` (`foldRecords`, `recordBlock`, `sentenceNamesSubject`)

#### `--sort-by <order>`

- **Does**: Sets the order of `--mechanisms` and `--toc` (since 2026-11-20): `size`, `path` or, since 2026-11-23, `similarity` (below).
  - `size`, the default, is the order of the mechanisms file, largest row first, and was the only order before.
  - `path` groups the rows by source directory under a heading line with the count (`--- src/core/  (123 rows) ---`): every row under the directory holding more than half of its functions, directories in path order;
    - within a directory the rows over two or more files first (a command, a name-token group, a class in a header and a source), then the one-file rows by file, a file's named pieces by the line of their first function and its `/ other` piece last;
    - a row no one directory holds more than half of under `across directories`, after the directories;
    - rows tagged `noise` or `vendored` after everything. `size` has no headings.
  - The line under the listing's header names the order in use and the option that changes it. An unknown order is an error (exit 1).
- **Good for**: Reading a listing in which neighbouring rows belong together (`path`); finding the largest groups, which are often the leftovers and the oversized (`size`).
- **`similarity`** (since 2026-11-23): rows whose text is alike next to each other.
  - The listing does not work the order out.
  - It reads the one `--carve clusters` saved in the index (the leaves of its tree, laid so that at each join the closer ends meet), so `--carve clusters` has to have been run once, and that needs `--build-embeddings`; with no saved order the listing says so, gives the command, and prints nothing else.
  - Rows the saved order does not hold come last, with a count: `--carve` leaves out test code by the rule `--semantic-search` uses and these listings by the `test` tag, so on ExoPlayer 3 901 rows that the first rule calls tests are listed last.
  - An order saved for an earlier build of the mechanisms is used and said to be old.
  - The note under the header names the model and says the order is a suggestion, not a finding.
  - The MCP tool takes the same value, and so does the GUI's Mechanisms list (the **by similarity** link, since 2026-11-25).
  - The first row has no meaning of its own: it is whichever end the tree's last join left first, and the order reversed would be as good.
- **Measured**: Measured 2026-11-23 as the mean likeness (cosine of the mechanism vectors) of neighbouring rows: CodeExam 0.62 by size, 0.68 by path, 0.78 by similarity (shuffled 0.59); ExoPlayer 3 0.57, 0.74, 0.83 (shuffled 0.44).
  - The measure is the one the tree is built to do well on, so it shows the order is what it claims and not that a reader finds things faster.
- **Not yet**: a grouping in these listings. Sections and sub-sections, by similarity or by calls, are the separate command `--carve` (since 2026-11-23).
- **Naming**: the order is a property of the listing, not of the mechanisms file, the record ids or any ranking; `--group-by` is a different option, of `--candidates`.
- **Verified against**: `src/argparse.js` (`sort_by`), `src/commands/mechanisms.js` (`listedEntries`), `src/core/mechanisms-index.js` (`orderEntries`, `LISTING_ORDERS`, `listingNote`)

#### `--toc [filter]`

- **In the GUI**: the **Mechanisms** list is this listing, row for row; its **read it at full width** link shows this text in the middle pane ([`CODEEXAM_GUI.md`](CODEEXAM_GUI.md)).
- **Before the build**: `--toc` and `--mechanisms` print the command that builds the file and then a second line: the build groups the functions and writes no sentences, and `--describe` with a model (`--llm claude`, `--llm gemini`, or `--model <file>` for a local one) writes one per mechanism. A table of contents with no `--describe` run is labels and fragments of the code's own comments.
- **What the first line counts** (since 2026-12-23): every function of the index.
  - After the files it says how many of them are under four lines (or classes with no methods) and are held by their file's row with no row of their own, and how many class declarations are counted through their methods; for a file built earlier it says that functions under 4 lines are left out and not counted.
  - Details: [`CODEEXAM_MECHANISMS.md`](CODEEXAM_MECHANISMS.md), *Limits*.
- **Does**: The table of contents of the same mechanisms (#296; the label grammar is on [`CODEEXAM_MECHANISMS.md`](CODEEXAM_MECHANISMS.md)): one numbered line per row of `--mechanisms`, a blank line between rows, in the same order (`--sort-by`), so the two agree line for line; rows that are wholly test code are left out of both unless `--include-tests` is given.
  - The header is the `--mechanisms` header; the footer counts the rows without a model sentence and gives the `--describe` command with the filter in it, so a contents of labels says what would make it a contents of sentences.
- **The number and the id**: Every row leads with two things: its number in this listing and then the mechanism's record id (`12. m5  …`; the id since 2026-11-21).
  - The number is a place in the list and changes with `--sort-by`, a filter and `--include-tests`; the id is the row's name in `--mechanisms` and every other listing, and a line under the header says so.
  - The number is an ordinal, not a rank: the record format reserves `priority` for a ranker that does not exist yet.
- **What a row reads**: A described row reads `12. m5  <the model's sentence>  ([class] Ledger; 16 fns, 1 file)` when the sentence names its subject, and `12. m5  [class] Ledger  (16 fns, 1 file) — These methods post entries…` when it opens with This, These or The functions, the label and counts first and the sentence after the dash, unquoted (`sentenceNamesSubject` in `src/core/mechanisms-index.js`, the one rule every listing and the GUI apply);
  - an undescribed one reads `12. m5  [class] Ledger  (16 fns, 1 file) — "<its purpose, cut at 90 characters>"`, the quote being a doc fragment or a `calls:` line, not a title;
  - tags follow in brackets and a folded row ends `also [file] ledger.py`.
- **Filtered rows**: With a filter, a row the filter matched on something the line does not print ends with what matched, `holds <member>`, `in <file>` or `purpose "…"`, as `--mechanisms` says it.
- **The fuller view**: `-v` follows each line with the row's block as `--mechanisms -v` prints it, starting at the label line (the sentence the TOC line has just printed is not repeated), members as `file@name  (L12–48)`: the terminal's way down to the cites.
- **Measured**: Measured 2026-11-05 on CodeExam's described index: 383 lines, every one a sentence; on Bram, `--toc worklist` lists 138 rows (146 records, 8 folded) against the 519 records the same filter matched the day before.
- **Good for**: Handing someone the catalog of what a codebase is made of, one line per mechanism, in the form the pseudo-claims chart's contents table turned out to be the most legible part of; scanning a filter's rows before paying to describe them.
- **Couples with**: `--filter` and the optional value (the same filter as `--mechanisms`), `--max-results` / `--all-results` (the shared cap contract; a long contents wants `--all-results`), `-v`, `--sort-by`, `--include-tests`, `--describe` (`--toc <filter> --describe` describes the records the filter matches, test rows included though the contents leaves them out, as `--mechanisms <filter> --describe` does; the outcome follows the contents).
- **Held aside**: the pseudo-claim preambles as a `-v` line (pseudo-claims are not saved per index); the rank column; nesting a class row under the file row that contains it.
- **Naming**: the table of contents of the mechanisms file; `--mechanisms` is the listing with members and ids, `--toc` the contents page.
- **Verified against**: `src/argparse.js` (`toc`), `src/commands/mechanisms.js` (`doToc`), `src/core/mechanisms-index.js` (`formatMechanismsToc`, `sentenceNamesSubject`)

#### `--carve <clusters|calls>`

- **Does**: Experimental (since 2026-11-23).
  - Carves an indexed codebase along its joints: it divides the codebase's mechanisms (the rows `--toc` and `--mechanisms` list) into numbered sections and sub-sections and prints them as a list to run an eye down, so that a long list can be read by its headings.
  - The output is a header (the technique, the settings and the options that change them, what was left out and why, how many sections came out and the largest), then each section as `3. analyze, multisect, claim, split   (31 mechanisms)`, each sub-section as `   3.3 multisect, commands   (6)`, and under it one row per mechanism: its id, its label and its section number in brackets (`m75    [cmd] --multisect-search [3.3]`), commands first.
  - The number at the end of a row is there so that a search of the output for a name shows which section the row is in.
  - Headings are words that many of a group's labels share and few labels elsewhere have; no model writes them.
  - Mechanisms in a section of their own are listed at the end, tagged `[alone]`; under `clusters`, mechanisms with no embedded text are listed last, tagged `[unplaced]`.
- **The two techniques**: The value is the technique, which is to say where the cuts are made.
  - `clusters` puts together mechanisms whose text is alike: one vector per mechanism, made from the text embeddings `--build-embeddings` saved for its functions (a function weighted by its lines and by how few mechanisms hold it), [Ward's method](https://en.wikipedia.org/wiki/Ward%27s_method) over those vectors, the tree cut high for sections and lower for sub-sections.
  - `calls` puts together mechanisms that call each other: a graph of mechanisms joined by the calls between their functions, matched by name, and [Louvain community detection](https://en.wikipedia.org/wiki/Louvain_method) on it, then again on the calls inside each section of 8 or more for sub-sections; it reads no embeddings. Neither runs a model or makes a network call.
  - Bare `--carve` explains the two techniques and picks neither.
- **Test code**: Rows that are wholly test code are left out by the one rule for test code, and the output ends with a Tip saying how many; `--include-tests` keeps them.
- **Sentences under each row**: `--description` adds under each row the sentence a language model wrote for it (`--describe`), where the index has one; `--purpose` adds, on a line starting `purpose:`, the text harvested from comments, strings and call names with no model, cut at 240 characters; the header counts each and says which is which. `--brief` prints the headings only.
- **How many sections**: With `clusters`, `--sections N` and `--sub N` set how many of each (defaults 0.65 × the square root of the number of mechanisms, at least 6, and the number ÷ 8: 12 and 45 on CodeExam's 363), and `--embed-model` chooses the model as it does for a search.
  - With `calls`, `--resolution X` sets how fine the sections are (default 2; higher gives more and smaller) and `--seed N` gives another run: community detection visits mechanisms in a random order, and one seed always gives one listing (default 5).
- **Options that do nothing here**: An option that does nothing under the technique chosen (`--seed` with `clusters`; `--filter`, `--sort-by`, `--max-results` with either) is named in the header and not dropped silently.
- **Clusters and saved files**: `clusters` on an index with no embeddings prints the `--build-embeddings` command, says `calls` needs none, and prints nothing else; it saves its tree in the index as `embeddings/<model>_carve-tree.json` (on ExoPlayer 3's 7,495 mechanisms the first run took 260 seconds and a later one, reading the tree back, 44; measured 2026-11-23), together with the mechanisms' ids in the tree's leaf order, which `--toc` and `--mechanisms` read for `--sort-by similarity`, and refuses above 16,000 mechanisms, where the table of every pair it keeps passes a gigabyte.
- **Good for**: Getting the lay of a codebase from its headings; finding the neighbours of a mechanism you already know (search the output for its name, read its sub-section); comparing two ways of carving the same code.
- **Not a finding**: the groups are a suggestion.
  - They move when the index changes and, for `calls`, when the seed changes; clusters rebuilt from 80% of the mechanisms agreed with the full run only 0.50 to 0.67 (scratch runs, 2026-11-19).
  - The two techniques give different groups, and neither has been shown to be the features a person would name on more than one codebase: [`CODEEXAM_CLUSTERING.md`](CODEEXAM_CLUSTERING.md) has the measurements.
  - The defaults were chosen by eye on CodeExam's own index; ExoPlayer 3 at `calls` resolution 2 gives a largest section of 550, and reads better at 6.
- **Couples with**: `--index-path`, `--include-tests`, `--description`, `--purpose`, `--brief`; `--sections`, `--sub`, `--embed-model` (clusters); `--resolution`, `--seed` (calls). `--build-mechanisms` first, and for `clusters` `--build-embeddings`. With `--concepts` (since 2026-11-24) `--carve` prints no listing: it has `--concepts` say where each concept's mechanisms sit in that technique's sections, which `--concepts` alone does not do.
- **In the GUI** (since 2026-11-25): the **Carve** list in the left pane, under Mechanisms, is this listing as data: the same sections, numbers, headings and rows, with boxes for the four numbers ([`CODEEXAM_GUI.md`](CODEEXAM_GUI.md)). The GUI never saves a tree; for `clusters` on an index of more than 1,500 mechanisms with no saved tree it gives this command to run once.
- **Held aside**: an MCP tool; headings written by a model; a third technique using calls and text together.
- **Naming**: "carve" because the command takes an indexed codebase and tries to cut it along its joints or seams: it partitions the codebase into pieces and prints the pieces as a list, to show the codebase's major parts and the words the codebase itself uses for a part you may be looking for. The word is neutral between the two techniques, which are two ideas of where the joints are; `clusters` and `calls` say what each goes by.
- **Verified against**: `src/argparse.js` (`carve`, `sections`, `sub`, `resolution`, `seed`, `brief`, `description`, `purpose`), `src/commands/carve.js` (`doCarve`, `renderClusters`, `renderCalls`), `src/core/carve.js` (`wardMerges`, `louvain`, `callEdges`, `carveListing`)

#### `--class-hotspots <n>`

- **Does**: Top N classes by aggregated method hotspot score.
- **Good for**: Class-level rollup of `--hotspots`; finds the most complex classes.
- **Couples with**: same as `--hotspots`.
- **Naming**: prefix `class-` modifier on `--hotspots`.
- **Verified against**: `src/argparse.js` (`class_hotspots`)

#### `--vocabulary <n>` (short alias: `--vocab`; deprecated alias: `--discover-vocabulary`)

- **Does**: Top N domain-specific tokens by TF-IDF score.
- **Licence header lines**: Copyright and licence header lines (in the comment at the head of a file, each paragraph, split at blank comment lines, that has a notice line, from that line to its end, including the standard Apache, MIT and BSD licence wording; and a bare URL line in the first 60 lines) are not counted, since 2026-11-23 (#351 part a): a holder's name or a project handle that is only on those lines is not vocabulary, and a word that is also in the code keeps its count without them.
  - The same vocabulary feeds `--overview` (its concepts and its file ranking), the MCP `overview` and `vocabulary` tools and the seeds of `--build-mechanisms`, so none of them counts those lines either.
  - An index's `vocabulary.json` written before that date is rebuilt the first time a command reads it.
- **Good for**: Surfacing the unique vocabulary of a codebase — input to claim-search term selection and to multisect query crafting.
- **Couples with**: `--vocab-tight`, `--in` (path filter), `--no-vocabulary` (disables it as input to other commands), `--concepts` (the concepts these tokens are made of).
- **Naming**: noun-only canonical (post-CLI-normalization). `--vocab` is kept as a documented short alias (no deprecation warning); `--discover-vocabulary` is deprecated and warns on use.
- **Verified against**: `src/argparse.js` (`discover_vocabulary`)

#### `--concepts [filter]`

- **Does**: Lists the concepts the Overview prints, on their own (since 2026-11-23; #364).
  - A concept is a word that the names in the code are made of (`multisect` in `parseMultisectTerms`), found by counting the names, with no model and no embeddings: the function is `extractConcepts` in `src/core/vocabulary.js`, called with the Overview's arguments and no cap, so the first twelve rows are the Overview's twelve, in its order and with its examples, and the command and the Overview cannot disagree.
  - The header says what the list is: the same concepts the Overview prints, found by counting names with no model, a suggestion of what to look for and not a finding.
  - Each row is the concept, its example in parentheses, then two things.
- **How long the list is**: The list goes on past the twelve: 30 by default, `--max-results N` for another number, `--all-results` or `--max-results 0` for all the function returns (243 on CodeExam, 159 on ExoPlayer 3, measured 2026-11-24 with the concepts drawn from the top 500 names of the vocabulary; 114 and 83 on 2026-11-23, when they were drawn from the top 200); the cap notice names both ways to raise it.
- **The files in a row**: *Files*: the concept's top files, up to three, but only where the concept is itself one of the top vocabulary terms that the Overview's file ranking ("Potentially important files (by vocabulary density)") uses; there the files are that ranking's data read the other way, term to files, each file weighted by the term's score times how much of the term sits in the file (`computeTermFiles` beside `computeVocabDensity` in `src/commands/metrics.js`).
  - Where the concept is not one of those terms (`claim`, on CodeExam, is a part of many names and never a term of its own) the row has no files part and invents none; one line under the header says how many of the rows shown have files and why the others do not (on CodeExam's first 30, 11 do), and the full view of such a concept says in one sentence that no files are listed and points to `--search <word>`.
- **The mechanism count**: *Mechanisms*: when the index has a mechanisms file, the number of mechanisms named for the word: those whose label (or the label of a record folded into the row) or one of whose member function names carries it, case-insensitively, as a substring.
  - The file's records are folded by member set, and rows that are wholly test code are left out unless `--include-tests` is given.
  - The count is the number in brackets at the end of the row (`1. multisect (parseMultisectTerms): files: public/app.js, …  (14)`), and the header's second line says once what it is.
  - `--toc <word>` and `--mechanisms <word>` list those and also any mechanism whose file path, purpose or description carries the word, so they may list more, and the two numbers are not claimed to match (on CodeExam, `--toc multisect` lists 17 and 14 are named for it; `claim` 109 and 85; `patent` 29 and 4; measured 2026-11-23).
  - With no mechanisms file the rows leave the count out and one line gives the `--build-mechanisms` command.
- **Concepts with no mechanism**: A concept that no mechanism is named for ends `(0)`, and a line under the header counts such rows and says what they are: words that are in the code's text (comments, strings, file headers, names that are not functions) and in no mechanism's label or function names, which may be boilerplate and not something the code is about.
  - On CodeExam's own index 5 of the first 30 are of this kind: `exam` (from the name `CodeExam`), and `distinctive`, `mechanical`, `deliberately` and `beside` (words of comments); measured 2026-11-23.
  - Before the words of copyright and licence header lines were left out of the vocabulary (since 2026-11-23; #351 part a) there were 8, among them `aschulman42`, `schulman` and `andrew`, which came from the two lines at the head of 147 of its 265 files.
  - The ranking does not yet tell other such words from ones the code is about (#351 parts b to d), and this command does not hide them, since it prints what the Overview prints; it says which they are.
  - For one such concept, `--concepts <word>` offers `--search` and does not offer `--mechanisms`, `--carve` or the pseudo-claims candidates, which go by names and would show nothing.
- **The first version**: The first version of this command counted what `--toc` lists, which put every mechanism under a directory named for the word into the count (`media`, on ExoPlayer 3, counted all 7,495) and told the reader nothing.
- **What to run next**: Under the list, the commands that take a concept as a filter: `--concepts <word>`, `--mechanisms <word>`, `--toc <word>`, `--carve calls` or `--carve clusters` (which has no filter: search its output for the word to see which section holds the mechanisms), `--pseudo-claims --candidates <file> --filter <word>` and `--search <word>`.
- **Filtering the list**: A filter (a substring, or `/regex/`; the optional value, else `--filter`) keeps the concepts whose word matches; the word is matched, not the example.
  - A filter that equals one concept, or matches only one, shows that concept in full: its example, up to ten files, and exactly the mechanisms counted, by id and label, in the order `--toc` lists rows (`m70   multisect (parseMultisectTerms)  (13 fns, 6 files)`; its `Mechanisms: N named for it` line says what they are), capped by `--max-results`. A filter that matches several lists those rows.
  - A word that is not one of the index's concepts gets one sentence saying so and naming `--vocabulary` and `--search`; the exit code is 0.
- **Where a concept's mechanisms sit** (since 2026-11-24; #364 part B9): with `--carve calls` or `--carve clusters` added, and not otherwise, a row carries a bracket before its count: the section or sub-section of `--carve calls` that holds the concept's mechanisms best, and the share of them there (`[3.3: 43%]`);
  - the section alone for a concept with one mechanism (`[7.2]`);
  - `[spread]` when no section holds them better than a random pick of as many mechanisms would; no bracket for a concept that names nothing.
  - The numbers are that listing's own (its default settings), so a search of `--carve calls` for the mechanism's id shows the same bracket.
  - `--concepts <word> --carve calls` ends each of its mechanism rows with that mechanism's bracket and says, under them, how many the home holds, what share of the home they are, what the whole section holds when the home is a sub-section, and where the others are.
  - `--concepts --carve clusters` places them in the sections of `--carve clusters` (it needs `--build-embeddings`, and on more than 1,500 mechanisms a tree that `--carve clusters` has saved; without either the concepts are listed and one line says what to run). Bare `--carve` with `--concepts` means `calls`.
- **Why it has to be asked for**: placing needs the carve, and the carve reads every function.
  - Measured 2026-11-24 on one laptop, `--concepts --carve calls` against `--concepts` alone: about 2 s against 0.7 s on CodeExam's own index (363 mechanisms), 4 s against 1.3 s on `.sr_gh` (890), 10 s against 3.4 s on ffmpeg (5,590) and 14 s against 4.5 s on ExoPlayer 3 (7,495).
  - Plain `--concepts` is as it was, and its closing lines name the option.
- **When a section counts**: The test of "better than a random pick" is: of 200 random picks of as many mechanisms, at most 5% have a best section as good (seeded, so the same index gives the same answer).
  - Measured the same day on seven indexes: of the concepts with two or more mechanisms, 39% to 89% have such a section under calls and 37% to 95% under clusters ([`CODEEXAM_CONCEPTS.md`](CODEEXAM_CONCEPTS.md), section 10).
  - A suggestion: the sections move when the index changes, and the two techniques can place one concept differently. The MCP tool and the GUI list do not show it.
- **Good for**: Finding words worth searching for when eyeballing an unfamiliar codebase ("what are some things to look for?"), and going from a word to the mechanisms listings and the searches that take it as a filter. How the concepts are found, and how often they are right (measured against the README and docs headings of 19 public codebases, 2026-11-24), is on [`CODEEXAM_CONCEPTS.md`](CODEEXAM_CONCEPTS.md).
- **Couples with**: `--include-tests` (the command leaves test mechanisms out of its counts unless given, and ends with the one closing Tip, `Tip: 18 mechanisms of test, benchmark, mock and example code left out; --include-tests lists them.`, counting the distinct test mechanisms that carry a shown concept's word in a label or member name; `--exclude-tests` is accepted and changes nothing, as for `--toc`), `--max-results` / `--all-results`, `--filter`, `--full-path`, `--build-mechanisms`, `--overview`, `--vocabulary`.
- **Not a finding**: the concepts are the present ranking's, defects included (#351 parts b to d, #221, #235, #307 are about them); the name of the index itself (`exam`, from `CodeExam`) and words of comments (`distinctive`, `mechanical`, `deliberately`) can rank high, and a concept is a single word.
  - The words of copyright and licence header lines (a holder's name, the handle in the project's URL) are not counted, since 2026-11-23.
  - The count is of mechanisms whose label or member function names carry the word, not of mechanisms about the concept.
  - The MCP tool `concepts` gives the same rows (since 2026-11-24; [`CODEEXAM_MCP.md`](CODEEXAM_MCP.md)).
  - The GUI's **Concepts** list, under Overview, shows the same rows (since 2026-11-24; [`CODEEXAM_GUI.md`](CODEEXAM_GUI.md)).
- **Naming**: "concepts" is the word the Overview, the GUI's vocabulary view and the MCP tools already use for these.
- **Verified against**: `src/argparse.js` (`concepts`), `src/commands/concepts.js` (`doConcepts`, `allConcepts`), `src/commands/metrics.js` (`computeTermFiles`), `src/core/vocabulary.js` (`extractConcepts`), `src/core/overview.js` (the Next lines)

#### `--bare`

- **Does**: With `--vocabulary`: print only the tokens, one per line, with no header, scores or statistics. Progress lines go to stderr, so redirecting stdout captures the tokens alone.
- **Good for**: Piping the vocabulary into another command or a file of terms.
- **Couples with**: `--vocabulary`, `--in`, `--filter`.
- **Verified against**: `src/commands/metrics.js` (`doVocabulary`)

#### `--multisect-search <terms>` (alias: `--multisect`)

- **Does**: Multi-term intersection search — finds smallest scope (function / class / file / folder) containing the terms.
  - Terms semicolon-separated; `/regex/` for regex; `NOT` / `!` to negate.
  - Test, benchmark, mock and example files are searched like any other, and when the index holds any the header says how many and that `--exclude-tests` (or `--no-tests`) leaves them out; with either option they are not searched and the output ends with a Tip saying how many files were left out (since 2026-11-19; before that both options were accepted and ignored).
- **Good for**: "Find the place where all these things happen together" — the headline CodeExam search primitive.
- **Couples with**: `--match-renames`, `--in` (path filter), `--min-terms`, `--max-results`, `--dedup`, `--filter`.
- **Naming**: noun-noun. Alias `--multisect` reflects the dominant usage.
- **Verified against**: `src/argparse.js` (`multisect_search`)

#### `--in <pattern>`

- **Does**: Universal path filter — restricts search, multisect, and vocabulary output to files whose path contains `<pattern>`.
- **Good for**: Quick scoping to a subdirectory without remembering which flag's `--include-path` to use.
- **Couples with**: `--multisect-search`, `--search`, `--vocabulary`, others. **Notable**: parsed as `vocab_in` internally — naming asymmetry.
- **Naming**: very terse two-letter form — `--in` reads naturally in a sentence ("multisect *in* `src/core/`"). *(rationale unknown — investigate)* whether this should be unified with `--include-path`.
- **Verified against**: `src/argparse.js` (`vocab_in`)

#### `--show-dupes`

- **Does**: Show file duplicate paths in output.
- **Good for**: Debugging cases where the index contains duplicate copies of files (vendored libraries, parallel builds).
- **Couples with**: many display paths.
- **Naming**: hyphenated boolean.
- **Verified against**: `src/argparse.js` (`show_dupes`)

#### `--census-imports`

> How to read this report, and which of its neighbours answers which question: [`CODEEXAM_IMPORTS_EXPORTS_BOM.md`](CODEEXAM_IMPORTS_EXPORTS_BOM.md).

- **Also reached as `--imports` with no value** (since 2026-12-31), the mirror of `--exports` with no value. `--census-imports` stays as it is, with its `--multi-index` reduction across indexes.

- **Does**: Ranked census of import targets across the indexed languages (Python, JS/TS, C/C++, Java/Kotlin, C#, Go, Rust, since 2026-12-28 Swift and Scala, and since 2026-12-29 Objective-C source files) for one index; with `--multi-index <list>` it reduces across indexes, ranked by how many indexes import each target. Counts what indexed HTML and page templates load too (script, stylesheet and importmap tags; `--add-extensions .html,.htm` and the template type at build), and the output ends with a coverage line, including the HTML the build skipped (#27).
- **IDL** (since 2026-12-27): an indexed `.idl` file's `import "unknwn.idl";`, `importlib("x.tlb")` and `#include` lines are counted with the C/C++ imports. `--bom` labels the first two "IDL import" and "IDL importlib"; they are classed external unless the named file is in the index, since no list of Windows SDK IDL files is kept.
- **TypeScript `import type`** (fixed 2026-12-27): `import type { A } from 'x'` was also counted as a default import named `type`, one extra `x.default` row per statement. It no longer is, so `.default` counts for TypeScript code are lower than in a census taken before that date.
- **Good for**: The corpus's de facto API map — what the code actually reaches for, and in a multi-index corpus which libraries all of it shares.
- **Not an import, and said at the end** (since 2026-12-31): when the code makes requests by URL, the lines under `In this index:` gain `Reached with no import: N hosts where the code makes a request by URL (the first three). --bom lists them under Services.` The hosts are the rows of `--bom`'s services section, counted, not listed. Not printed with `--filter` or with `--multi-index`. On `.CE_122526` it reads 5 hosts.
- **Couples with**: `--multi-index`, `--filter`, `--max-results`, `-v` (per-index counts / example sites).
- **Naming**: noun-noun; `census` for the counting, `imports` for the subject.
- **Rust** (corrected 2026-12-28): a `use` whose first segment is capitalised (`use OwnedKind::{Dir, File};`) or a module the same file declares with `mod x` is the crate's own and is no longer listed as a target. A module declared in another file of the crate is still listed here; `--bom`, which knows the crate, classes it `internal`. Paths written out in full are not counted here (`--bom` counts them).
- **Objective-C** (since 2026-12-29): `.m`, `.mm` and `.pch` files are read for `#import`, `#include` and `@import`; before, only an Objective-C project's `.h` files were. See `--bom`.
- **Verified against**: `src/argparse.js` (`census_imports`), `test/test_bom_objc.js`, `src/core/imports.js` (`reachedWithoutImport`, `reachedLine`), `test/test_bom_points_to_services.js`

#### `--bom`

> How to read this report, and which of its neighbours answers which question: [`CODEEXAM_IMPORTS_EXPORTS_BOM.md`](CODEEXAM_IMPORTS_EXPORTS_BOM.md).

- **Does**: Bill of materials — every import/include across the indexed languages (Python, JS/TS, C/C++, Java/Kotlin, C#, Go, Rust, since 2026-12-28 Swift and Scala, and since 2026-12-29 Objective-C source files), plus the script, stylesheet and importmap tags of indexed HTML and page templates (`.php`, `.erb`, `.cshtml`, `.twig`, …) and URL imports, classified four ways (internal / stdlib-or-platform / third-party, manifest-declared / vendored), each row with its stated source; unconfirmable targets report themselves as external, or, with `--platform-catalog`, as `platform` when a catalogued library provides them.
  - Ranked external surface, vendored subtrees, indexed manifests, and a three-line Coverage note naming what is read, the same for every index (since 2026-12-29 it names the section "What `--bom` reads" of [`CODEEXAM_IMPORTS_EXPORTS_BOM.md`](CODEEXAM_IMPORTS_EXPORTS_BOM.md#what---bom-reads) for the rest; it had been eleven lines). What is particular to the index follows under *In this index:*, including the HTML the build skipped (#27). `--census-imports` ends the same way.
- **Libraries a page loads**: A library a page loads is named from its filename or CDN path, with the version when either carries one (`jquery@3.7.1`); a local copy of a library the manifest declares (`lib/lodash.min.js`) is third-party, with the copy's location named; a templated `src` resolves by the quoted asset inside it, or says it cannot.
  - HTML that code emits (a report generator writing a `<script>` tag into its output) is not a row — it is a dependency of the generated output, not of the program — but the footer counts those tag-shaped strings and points at `--referenced-resources`, which catalogues their URLs.
- **Lockfiles**: Lockfiles are read when present (`package-lock.json`, `Pipfile.lock`, `composer.lock`, `go.sum`, `Cargo.lock`, `poetry.lock`; `yarn.lock` and `pnpm-lock.yaml` not yet): a Resolved section with the package count, the direct/transitive split, the sources (registries counted per installed entry, every git, tarball or `file:` source in full), pinned versions on the third-party rows, and the joins for npm and Python manifests — declared but imported nowhere (runtime apart from dev), imported but not declared (present in the lockfile as transitive, or absent), declared but absent from the lockfile.
- **Copyright holders**: A capped Copyright holders section gives the in-tree half (`--copyrights` has the full table): the presumptive first party and the other holders with file counts and an example path.
- **Build files**: Build files count as manifests (`.vcxproj` `AdditionalDependencies`, CMake `target_link_libraries` and `find_package`, Makefile `-l` flags), the Windows `.lib` answer key beyond `#pragma comment(lib)`: a `#pragma comment(lib, "x")` or an angle include whose library a build file names is third-party rather than external.
- **Dynamic loading**: A Dynamic loading section lists what import tables miss, #27's third phase: `LoadLibrary`/`GetProcAddress`, `dlopen`/`dlsym`, `CFBundleGetFunctionPointerForName`, `Class.forName`/`ClassLoader.loadClass`, `System.loadLibrary`, `Assembly.Load`, `importlib.import_module`/`__import__`, and `require(expr)`/`import(expr)` with a computed specifier; a literal target is classified by the same rules as an import (a `.dll`/`.so` as a link library, a class or module by its language), a computed one is counted, never guessed. A library the indexed code itself builds is internal: a CMake `add_library` target, an Android `LOCAL_MODULE`, or (since 2026-12-27) the `LIBRARY` name of a `.def` file. The C/C++ import joins (`--imports`, `--imports-from`) do not cover run-time loading; they count these sites and point here.
- **Services reached over the network** (since 2026-12-29): a section of its own, after the package rows and before Dynamic loading, printed only when the code names at least one service. The Classification block then gains a line, `service  N host(s)`. It is what the code talks to and does not load, inferred from the URLs in the code's strings and not from any manifest.
  - A row is a host: the count of sites, the strongest evidence among them, up to three paths (`+N` for more) and one example `file:line`.
  - The evidence is one of three words. `called (fetch)`: the URL is inside a request call on its line, and the call is named (`fetch`, `axios`, `requests`, `httpx`, `urlopen`, `http.get`, `XMLHttpRequest`, `WebSocket`, `curl`, `wget`, `http.NewRequest`, `reqwest`, `HttpClient`, ...); in a shell script this is usually a download at install time (`curl ... | sh`), not something the program does when it runs. `configured`: the URL begins a string that is assigned to a name containing url, uri, endpoint, base, host, api, server, origin, registry or webhook, or sits beside an environment variable or a `||` default. `api-shaped`: a string that begins with the URL, whose host begins `api.` or whose path has a `/v1/`-style, `/api/`, `/graphql` or `/rest` part; the weakest of the three.
  - Counted and not listed, in a line "N more host(s) appear only in comments, documents or other strings": a URL in a comment, in a document file (`.md`, `.txt`, `.html`, `.json`, `.yaml` and the like), in any other string, under a name that says it is for a person to open (repo, homepage, docs, help, issues, license, website) or that it identifies something (extension, namespace, schema), further into a string than its start (a User-Agent, a message), in a string inside a string, or in a Python triple-quoted block. Neither listed nor counted: placeholders (localhost, `example.com` and its subdomains, a `${...}` template, private addresses, XML namespace hosts). Test, example, vendored and generated files are not read; a test file is known by its directory or its name (`x_test.go`, `foo.test.js`).
  - Another line counts the HTTP calls to routes of a server this index does not hold and points at `--client-server`.
  - Services are never added to the package counts: the totals and the internal / stdlib / third-party / vendored / external counts are what they were without the section. A service that also has a package row (`@anthropic-ai/sdk` and `api.anthropic.com`) appears in both places, and neither row names the other.
  - `--filter` narrows the section by host or file. It shows 20 hosts (the `--max-results` default) unless `--max-results <N>` or `--all-results` says otherwise.
  - Not seen: a host built at run time or read only from configuration, and a service reached only through a package that keeps its URL to itself. More in [`CODEEXAM_KNOWN_LIMITATIONS.md`](CODEEXAM_KNOWN_LIMITATIONS.md).
  - Measured 2026-12-29 before building, on ten indexes: between 3% and 36% of the hosts named in an index's code sit in a request call or a configuration assignment; the rest are in documents, comments and other strings. By hand on three indexes, hosts in a configuration assignment were services 34 times of 39 and hosts in a request call 6 of 6 (all six were `curl` or `wget` in setup scripts); ordinary strings were services about 15 times of 33 on one index, which is why only API-shaped ones are taken.
  - What the section reports, 2026-12-29: on CodeExam's own source (`.CE_122526`), 5 services, 40 hosts left out. A set of research repositories (`.sr_gh`): 14 services (6 called, 5 configured, 3 api-shaped), 182 left out. `.CrewAI`: 25 services, 125 left out. A first run the same day had 6 and 29: three rows known to be wrong (`github.com` in a User-Agent string, `google.com` in a docstring example, `a2ui.org` as an identifier) were removed by the rules above, not by host.
- **Good for**: Answering "what does this code depend on, and how do we know" with the line that imports or loads it — the dependencies half of a protective-order inventory.
- **Couples with**: `--filter`, `--max-results`, `-v`; `--add-extensions .html,.htm` at build for HTML (not indexed by default).
  - Manifests, lockfiles and build files are indexed by name in every default build; only an explicit `--extensions` list leaves them out.
  - What imports, the bill of materials and dependencies each mean, every related surface in one table, and what is not done: [`CODEEXAM_MAPPING_DEPENDENCIES.md`](CODEEXAM_MAPPING_DEPENDENCIES.md).
- **What a catalog adds** (since 2026-12-27): without `--catalog <file>`, an include or import that no built-in list and no indexed manifest places is `external`, and that includes most of a platform's own headers (the built-in Windows list is a few dozen names). When any such sites exist in a language a catalog can be asked about, the report counts them and says how to make and pass a catalog. A catalog named under `--imports` on the same line is not read by `--bom`; the report says so. See `--catalog` below.
- **What counts as the language's own or the codebase's own** (corrected 2026-12-28; each of these used to read `external`):
  - **Python standard library**: the full list of standard modules of Python 3.14, plus the modules removed in 3.9 through 3.13 (`distutils`, `imp`, `cgi`). Before, 98 names, so `fcntl`, `pty`, `termios`, `atexit` and `tomllib` were external.
  - **A Python package anywhere in the index**: a folder with an `__init__.py` whose parent folder has none is importable by its bare name, and an import of it is `internal`, wherever the folder sits (inside an archive, under `train/`, a project's own `src`). Before, only the first path segment of the index was looked at.
  - **C and C++ standard headers**: ISO C through C23 in both forms (`errno.h`, `cerrno`) and the C++ headers through C++23. A compiler's intrinsics header (`arm_neon.h`, `immintrin.h`) is `stdlib` with the reason "compiler intrinsics header".
  - **`import android.Manifest;`** is the Android platform, as every other `android.*` import is.
  - **Rust**: a `use` whose first segment is capitalised (`use OwnedKind::{Dir, File};`, an enum's variants) or names a module the crate declares with `mod x` is `internal`. A lower-case name that no indexed `Cargo.toml` declares stays `external`: it may be a dependency declared somewhere this reader does not look.
  - **Swift** (since 2026-12-28; before, Swift files were left out of the count): `import M`, `import M.Sub`, `import struct M.Name`, with any attributes (`@testable`, `@preconcurrency`, `@_exported`). A module that is a target of an indexed `Package.swift` is `internal`; a package or product that a `Package.swift` depends on is `third-party`; a module on the list of Swift toolchain and Apple SDK modules (Foundation, SwiftUI, XCTest, Testing, ...) is `stdlib`; anything else is `external`. The list is written by hand: a framework it lacks reads as `external`. `#if canImport(...)` is not evaluated, so every branch's imports are counted. Since 2026-12-29 a pod or Carthage dependency declared by a `.podspec`, `Podfile`, `Podfile.lock`, `Cartfile` or `Cartfile.resolved` is `third-party` too (see **CocoaPods and Carthage** below); Xcode project files are not read for dependencies. A `Package.swift` answers for Swift imports only.
  - **Scala** (since 2026-12-28; before, Scala files were left out of the count): `import a.b.C`, `import a.b.{C, D => E, _}`, wildcards (`_`, and Scala 3's `*`), `as` renames, several paths on one statement, and a brace list over several lines; one site per name. A package that the index's Scala or Java files declare is `internal`, including one written relative to a package the file is in (`import sql.Row` inside `package org.apache.spark`). `java.*`, `javax.*` and `scala.*` are `stdlib`. A dependency of an indexed `pom.xml` or Gradle file is `third-party`; `build.sbt` is not read. Scala also imports from values and objects, which are not libraries: an import whose first part is a name the file declares, is capitalised, is written lowerCamel (`sparkSession.implicits._`), or is a value some Scala class of the index declares (`import spark.implicits._` in a test that inherits `spark`) is not counted as an import of a library. Text inside strings (`"""` included) and comments is not read.
  - **Objective-C** (since 2026-12-29): `.m`, `.mm` and `.pch` files are read for `#import`, `#include` and `@import`; before, only an Objective-C project's `.h` files were (on one small app the site count went from 174 to 393). A `.m` with no import line is not counted, so MATLAB indexes do not change. This also changes `--census-imports`, `--exports --used-by` and the GUI's lists. `.pch` is a default extension since the same day; an older index needs a rebuild to hold those files.
  - **Apple frameworks and SDK headers** (since 2026-12-29; before, these read `external`, "angle include; no standard-list or index match"): an angle include of a framework on a list written by hand (`<UIKit/UIKit.h>`) is `stdlib`, "apple platform framework (angle include)"; a framework not on the list stays `external`. `<objc/…>`, `<dispatch/…>`, `<mach/…>`, `<os/…>`, `<libkern/…>`, `TargetConditionals.h`, `Availability.h` and `AvailabilityMacros.h` are "apple SDK system header (angle include)". `@import UIKit.Submodule` is judged by its first part.
- **CocoaPods and Carthage** (since 2026-12-29):
  - A library under `Pods/<name>/`, `Carthage/Checkouts/<name>/` or `Carthage/Build/…/<name>.framework/` is not the project's own code: `third-party` when a manifest declares it, else `vendored`, and the `Pods/` or `Carthage/` directory is listed once under Vendored subtrees. Imports inside one installed library stay `internal`. Before, all of it counted as `internal`.
  - Manifests read: `*.podspec` (`dependency` lines), `Podfile` (`pod` lines), `Podfile.lock`, `Cartfile`, `Cartfile.resolved`. The project's own pod (its podspec's name, or a `:path` pod) is not a dependency. Pod names answer C/Objective-C and Swift imports only. A row reads "declared in an indexed `<file>` (`Name`)", followed where the pod is installed in the tree by "installed by CocoaPods at `<dir>/`".
  - Limits: a pod whose module name differs from its pod name is not matched; a quoted include of a declared pod's header with no installed copy still reads `internal`; transitive pods listed in `Podfile.lock` count as declared; `.podspec.json`, `Pods/Manifest.lock`, a podspec's `s.frameworks`, an Xcode project's framework lists and `Package.resolved` are not read; a pod declared and never imported is not listed (that join is npm and Python only); `--why-depends` knows nothing of pods. Directories of the same shape still read as own code if indexed: `.build/checkouts`, `SourcePackages/checkouts`, `bower_components`, `vcpkg_installed`, CMake `_deps`.
- **One row per library** (corrected 2026-12-28): a Java/Kotlin static import or nested-class import is filed under its package, not under the class (`org.junit.Assert` and `org.junit.Assume` are `org.junit`); a Rust module is filed under its crate (`tauri::ipc` is `tauri`). Subpackages are still separate rows (`org.junit`, `org.junit.runner`): the row key is the first three segments of the package, and nothing here knows where one library ends.
- **Rust paths written out in full** (since 2026-12-28): `tauri::Builder::default()` and `#[tauri::command]` are counted as sites of the crate they name, one site per line per crate, where the crate is listed in the file's own indexed `Cargo.toml`. The row says how its sites divide, `[10 use, 734 written out]`, and the classification block says how many of all sites are such paths. A crate used only this way gains a row with real sites. Without the `Cargo.toml` only `use` lines are counted. The import census (`--census-imports`) and a catalog's who-uses data still read `use` lines only.
- **`[test-only]`** (since 2026-12-28): a row all of whose sites are under test paths (`test/`, `tests/`, `*Test.java`, ...). Example and demo folders do not count as test paths here.
- **A language with no manifest in the index** (since 2026-12-28): a row says "not declared in any indexed manifest" only when a manifest that could declare a dependency of that language is indexed (`requirements*.txt` or `pyproject.toml` for Python, `package.json` for JavaScript, a Gradle or Maven file for Java/Kotlin and for Scala, a `.csproj` or `packages.config` for C#). A Swift row says it of `Package.swift`. Before, any manifest at all, such as a `package.json` beside Java code, made every Java row say so. Where there is none, the row gives only its own evidence and one line at the end of the report says how many sites were checked against no manifest.
- **Letter case** (since 2026-12-27): C/C++ includes that differ only in case (`MI.h`, `mi.h`) are one row, shown in the spelling used most and marked `[N spellings]`. Other languages keep case.
- **Naming**: the industry acronym (bill of materials); the SBOM umbrella is #27.
- **Verified against**: `src/argparse.js` (`bom`), `test/test_bom_objc.js`, `src/core/referenced-resources.js` (`extractServices`), `test/test_bom_services_section.js`

#### `--catalog <file>`, `--platform-catalog <file>`

- **Does**: With `--bom`, asks an export catalog about each import that would otherwise be `external`. One that a catalogued library provides is taken out of `external` and classed one of two ways, each with its own count in the classification block and its own list after the external surface (a per-library rollup, then a row per target with what was matched, the library, and the index it was catalogued from):
  - **`platform`** when the library was catalogued as a platform: a whole header tree (`--all-headers`), or libraries marked at emit (`--as-platform`).
  - **`catalogued`** otherwise (since 2026-12-28): a library that happens to be in the catalog, such as a package from `node_modules` or site-packages.
  - The other four counts are what they are without the catalog; `platform` plus `catalogued` plus `external` equals the `external` count of a run without it. A count line is printed when the catalog could give that answer, so `catalogued 0` is a finding and a missing `platform` line means the catalog holds no platform library.
- **What is matched**, per language, always the library and never the name used:
  - **C/C++**: the include, to a catalogued header by name, as `--imports` does. A header a built-in list already placed stays `stdlib`.
  - **Java/Kotlin**: the import, to the longest package a catalogued library declares. The type need not be in the catalog.
  - **Python** (since 2026-12-28): the import's top-level package, to a catalogued library of that name. Relative imports are not asked.
  - **JavaScript/TypeScript** (since 2026-12-28): the package (`name` or `@scope/name`), whatever the subpath. Relative and URL imports are not asked.
  - **Go** (since 2026-12-28): the import path, to a catalogued module's path or anything under it. A library catalogued without its `go.mod` is named by its folder and answers nothing.
  - **Rust** (since 2026-12-28): the crate, as code writes it (`my_crate` for `my-crate`). `crate::`, `self::` and `super::` paths are not asked. A crate catalogued without its `Cargo.toml` answers nothing.
  - **C#** (since 2026-12-28): the namespace, to one a catalogued project declares, or a type named in full inside one.
  - **Swift** (since 2026-12-28): the module, to a catalogued target of that name. A library catalogued without its `Package.swift` is named by its folder and answers nothing.
  - **Scala** (since 2026-12-28): the import, to the longest package a catalogued Scala library declares, as for Java. A Java or Kotlin import is asked about Scala libraries too, and a Scala import about Java ones: the two share packages.
  - **Objective-C** (since 2026-12-29): an external `<Lib/Header.h>` or `@import Lib`, to a catalogued Objective-C framework of that name ("framework `Lib`").
- **Only `external` rows are asked.** An import a manifest already declares stays `third-party`, whether or not a catalog holds the library. Measured on Bram (Rust, with a catalog that includes Tauri): nothing moved, because its Tauri imports are declared in `Cargo.toml`.
- **Not the same as `--imports <file>`.** `--bom --imports <file>` on one command line is two reports printed one after the other (see *Several report options on one command line* under Conventions): the bill of materials does not read a catalog named under `--imports`, and says so, with the command that would.
- **Good for**: A bill of materials where `external` otherwise mixes libraries you have the source of with ones nobody has identified. Measured:
  - The Windows classic samples with a catalog of the whole Windows SDK include folder: 3,931 of 4,263 external sites (500 of 601 targets) became `platform`, leaving 332.
  - A Python research codebase with a merged catalog of 853 libraries, 2026-12-28: 874 of 5,413 external sites became `catalogued` (17 libraries: `torch` 544, `numpy` 104, `tqdm` 68, ...), leaving 4,539. Most of what was left was the project's own packages, read as external for a reason that has nothing to do with catalogs.
- **Limits**: by library name only. It is not checked that the build took the library from there and not a same-named one elsewhere, that the catalog is of the version the code was built against, or that the name used is in the library (`--imports <file>` answers the last). A catalog provides whatever was in the tree it was made from: one made from Android 1.5 sources lists `junit.framework`, which that tree bundled. A Python or JavaScript name is matched exactly, so a distribution whose import name differs from its catalogued name is not found.
- **Changed 2026-12-28**: a library not catalogued as a platform used to read `platform` (2026-12-27 only) and now reads `catalogued`. A catalog written before then from a platform's sources, other than with `--all-headers`, can be marked without its index: `--merge-catalogs <file> --emit-catalog <new file> --as-platform`.
- **Couples with**: `--exports --emit-catalog <file>` to make the catalog, with `--all-headers` for a C/C++ SDK and `--as-platform` for a platform's own libraries; `--imports <file>` for which names of each library are used. `<file>` may be several (`sdk.json+ndk.json`, `@list.txt`). In the GUI, the catalog given at start-up (`--exports-catalog`) is used the same way and the Bill of Materials panel gains a Platform list, a Catalogued list, or both.
  - Given without `--bom`, the command stops and says what to run. Given an index folder in place of a catalog file, it says so (before 2026-12-28: `EISDIR: illegal operation on a directory`).
- **Verified against**: `src/argparse.js` (`platform_catalog`), `src/core/import-join.js` (`catalogPlatformClassifier`, `isPlatformEntry`), `test/test_bom_catalog.js`, `test/test_multiple_reports.js`

#### `--as-platform`

- **Does** (since 2026-12-28): With `--exports --emit-catalog <file>`, records on every library of that emit that it is a platform's own (an SDK, a runtime's sources), on your say-so. `--bom --catalog <file>` then classes what those libraries provide as `platform` and not `catalogued`. With `--merge-catalogs <files> --emit-catalog <out>`, it marks every library of the files named, which is how a catalog already written is marked without its index.
- **Good for**: Keeping "the platform this code is built on" apart from "a library we happen to have catalogued" in a bill of materials.
- **Limits**: it is a label you apply; nothing checks that the libraries are a platform's. `--all-headers` implies it for the C/C++ headers it catalogues.
- **Couples with**: `--exports --emit-catalog`, `--merge-catalogs`; read by `--bom --catalog`. Given with anything else, the command stops and says what to run.
- **Verified against**: `src/argparse.js` (`as_platform`), `src/commands/exports.js` (`markPlatform`, `doMergeCatalogs`), `test/test_multiple_reports.js`

#### `--why-depends <package>`

- **Status**: experimental (2026-10-19). Strongest with a lockfile indexed, where it walks the lockfile's own edges; without one it has import sites and name mentions only, which show where a name appears without establishing why (Bram's `whisper`, an external program the Rust side spawns, is the case that showed it). The shape of the output will change; read it beside `--bom`, `--callers` and `--referenced-resources` rather than instead of them.
- **Does**: From a package in an indexed lockfile back to the code and the operation that needs it: a summary first (the package's standing and the heads it comes through, where it reaches the code, the operations above that, the caveat in a line; no paths, so it reads at a glance), then three sections and the caveat.
  - Package to package: every chain from the lockfile's root to the package, walked from the lockfile's own edges (`package-lock.json` v1–v3, `Cargo.lock`, `poetry.lock`, `composer.lock`; `go.sum` and `Pipfile.lock` carry none and say so), each hop with its version and the edge's kind (prod / dev / optional / peer), nested npm copies resolved the way npm resolves them, the direct dependency at the head of each chain named; a package no indexed lockfile installs says so and points at `--bom`.
  - Package to code: each head's import sites with the functions that use the imported binding (JavaScript and Python bindings are read; other languages list the sites); a head no file imports falls back to the places that name it outside manifests and lockfiles (a grammar table, a build script, a notices file), with the manifest's kind (dev, runtime, peer, optional) stated, which is the honest answer for a build-time package such as a tree-sitter grammar whose vendored output is what runs.
  - Code to operation: the callers above each using function to `--depth` (default 3), a call from file scope shown as `(top level)`, and the catalogued operations whose handler lies on the chain, CLI commands (dispatched at file scope) apart from flags read inside a handler, then routes, GUI actions and commands; a match by file alone is not offered.
  - The caveat prints on every run: installed and importable is not shown to execute, and a build-time tool reads the same as a run-time library.
- **Good for**: The question an examiner asks about any of the hundreds of names in an install nobody chose: through which chosen package does it arrive, and which user operation needs it; the review-room list of what must be present and exercised before a machine is sealed (#231).
- **Couples with**: `--depth`; `-v` (lifts the per-head site cap of 20); `--bom` (the inventory this walks from); `--callers` (the same walk by hand, with the same name-resolution limits); `npm explain` (the installed tree's answer, when `node_modules` is present). Not yet: an MCP tool, a GUI control, bindings beyond JavaScript and Python.
- **Naming**: the question it answers, narrowed to dependencies: a bare `--why` promised more than a dependency walk (Andrew, 2026-10-19), and `npm why` is npm's alias for the same package-to-package half. A one-package query like `--callers`, not a section of `--bom`.
- **Verified against**: `src/argparse.js` (`why_depends`)

#### `--copyrights`

> How to read this report, and which of its neighbours answers which question: [`CODEEXAM_IMPORTS_EXPORTS_BOM.md`](CODEEXAM_IMPORTS_EXPORTS_BOM.md).

- **Does**: Harvests copyright notices from the first 60 lines of every indexed file and from `/*! … */` banners anywhere in it;
  - normalizes holders across spellings (case, punctuation, corporate suffixes, year ranges), counts files per holder, and marks a presumption on every row: the holder with the most files is presumptively first-party, every other holder presumptively third-party, a holder whose files all sit under a vendored directory third-party by location too;
  - a tie or a single file establishes nothing and says so. Then the license identifiers seen per file (SPDX and the common phrasings), the license documents apart (`LICENSE`, `NOTICE`, `COPYING`, `THIRD-PARTY-NOTICES`, with the license each states), and the bundle files whose banners name several holders.
- **Good for**: The in-tree half of the dependency story — foreign code the bill of materials cannot see because it sits outside a `vendor/`-named directory (a library copied into `lib/`, a renamed file, a pasted function); and the provenance question itself, with the presumption derived from counts and never presented as a finding.
- **Couples with**: `--filter` (holder or path), `--max-results`, `-v` (sites, spellings, the line as written); `--bom` carries a capped version of the same table.
- **Naming**: plural noun, the holders rather than the notices; `--bom` is where it is cross-referenced.
- **Verified against**: `src/argparse.js` (`copyrights`)

#### `--exports [pkg]`

> How to read this report, and which of its neighbours answers which question: [`CODEEXAM_IMPORTS_EXPORTS_BOM.md`](CODEEXAM_IMPORTS_EXPORTS_BOM.md).

- **Does**: Declared-exports catalog, for Python, Java/Kotlin, JavaScript/TypeScript, (by evidence, per header) C/C++, Go, Rust, (types only) C#, since 2026-12-28 Swift and (types only) Scala, and since 2026-12-29 Objective-C and Windows binaries: what each package says its public API is, tier-marked and resolved to definition sites. Bare form: per-package summary; `--exports <pkg>`: that package's names, segment-matched. `--emit-catalog <file>` writes the catalog that `--imports` and the GUI read. An index holding both languages gets both listings; a narrowed listing prints the language that matches.
- **Python tiers**: A `__all__` / `@*_export`, B `__init__` re-exports, C heuristic floor.
- **Python library names** (since 2026-12-31): a package is named as code imports it, not by where its files were found. An index built from `pytorch-with-gpu.zip` lists `torch` and `torch.nn`, and its catalog library is `torch`; before, they were `pytorch-with-gpu.zip!pytorch-main.torch.nn` and library `pytorch-with-gpu`, a name nothing imports, so `--used-by` showed no user.
  - Taken off the front of a path: everything up to the last archive (`x.zip!`), then folders whose name cannot be in an import (`pytorch-main`, `acme-1.2`) and a `src` folder. Only when the folder then reached has an `__init__.py`.
  - Left as they were: folders with no `__init__.py` (a repository's `tools`, `docs`, loose scripts keep the archive in their name and stay one library named after it); a folder with a valid name and no `__init__.py`, which may be a namespace package (`google/cloud/...`); and a top-level name that two wrappers of one index both hold.
  - Not handled: a package whose `__init__.py` is empty (the index holds no empty files, so it looks like a plain folder), and a wrapper folder with an importable name and no archive (`myrepo/pkg` indexed from above `myrepo`).
  - A catalog written before this names such libraries after their archives still. Reading it prints a note naming them and the indexes to emit again; a multi-index emit reads every index again once.
- **Java/Kotlin tiers**: Java has no file that lists an API (no index here holds a `module-info.java`); the API is marked type by type, so the tier is read from the annotations and javadoc directly above each top-level type.
  - `R` restricted: a public type marked as not the stable API (`@UnstableApi`, `@RestrictTo`, `@SystemApi`, `@TestApi`, `@Internal`, `@Experimental`, `@Beta`, `@Evolving`, `@DeveloperApi`, `@Private`, `@LimitedPrivate`, `@VisibleForTesting`, javadoc `@hide`, or an `internal` package); the marker is printed in brackets, and the type is listed and not counted as an export.
  - A: a public type the markers leave as the API.
  - Which types those are depends on how the index marks, and the listing says which it found: where the code marks what is *not* stable (media3, the Android framework), an unmarked public type is A; where it marks what *is* stable (`@Stable`, `@Public`: Spark), only those are A and an unmarked public type is C; where fewer than three types carry any marker, every public type is C. There is no tier B.
- **Java/Kotlin libraries**: packages are grouped by library. A library is a Gradle module (the directory before `src/<sourceSet>/java` or `kotlin`), named by the package prefix its non-test packages share, with the module directory in brackets when two modules share a name; an index without that layout is grouped by package root. A test source set provides nothing.
- **Not read for Java/Kotlin**: a nested type's own marker or visibility, and any member's (a `@hide` method of a public class is not seen); a Kotlin file's `@file:JvmName` facade; a package-level annotation in `package-info.java`; generated types (`R`, AIDL interfaces), which have no source in the index. An application's public types are listed like a library's: nothing in the source says which a module is.
- **JavaScript/TypeScript** (since 2026-12-27): a library is a `package.json` with a `name`; an index of JavaScript with none has no library to list, and `--exports` says so.
  - Names are listed per subpath of the package's `exports` map (`zod`, `zod/v4`), or for its `module` / `main` / `index.js` when it has no map. A: the entry file itself exports the name. B: the name reaches the entry through a re-export from another file (`export * from`, `export { a } from`, `import { a } ...; export { a }`, `__exportStar(require(...))`, `module.exports = require(...)`), followed up to eight files on, and the row gives the file that defines it.
  - Read: ESM `export` declarations, lists, destructured `export const { a } =`, `export default`; CommonJS `exports.x =`, `Object.defineProperty(exports, ...)`, the keys of a `module.exports = { ... }` literal, esbuild's `__export(target, { ... })`.
  - A package that exports one value (`module.exports = fn`: 153 of the 336 packages with an entry in one `node_modules` index) lists `default` and is marked "one value: its properties are not read".
  - A pattern subpath (`./plugins/*`) and a subpath mapped to `null` are listed as such, without names.
  - The same name in two places of one index (a nested `node_modules`, an alias install): the shallowest copy is the library, and the others are counted on its line.
- **Not read for JavaScript/TypeScript**: the properties of an exported value (`chalk.red`, `program.option()`, anything after a call), which is most of what is used through a default import; a bound module name once it is passed to a function or to another file; a bound name in a file that declares the same name again; types and anything else that lives only in `.d.ts`; a `dist/`, `build/` or `vendor/` directory, which the indexer leaves out of every index and which is where most published packages keep their code; conditions of the `exports` map as distinct surfaces (the files of all conditions are read together).
- **C/C++** (since 2026-12-27): C declares neither a library nor an export, so both are read from evidence, and each row says which evidence. A library is a directory of headers, shown without the part of the path every such directory shares (the first line under the legend says what was left off); `[name]` after it is what a build file calls it, when exactly one does: a CMake `add_library` target in the directory's own `CMakeLists.txt` (or the one just above an `include/` or `src/` folder), with a shared/static pair counted once and aliases, imported targets and variable-named targets not counted, or the `LIBRARY` line of a `.def` file. A header is the export, at one of three tiers:
  - `A`: a name in the header carries an export marker: `__declspec(dllexport)` or `dllimport`, a visibility attribute, or a macro that expands to one of those, directly or through another macro (`LLAMA_API`, `ZEXTERN`). These names are listed under the header with their lines. An unmarked prototype in the same header is not listed.
  - `B`: the header is published: it sits under an `include/` directory, or a build file names it in `HEADERS`, an automake `..._include_HEADERS`, a CMake `install(FILES ...)` or `PUBLIC_HEADER`. Lists of headers that are not installed (`noinst_HEADERS`, `SKIPHEADERS`) are not read as publishing.
  - `C`: the header is included from a directory other than its own. This is the weakest tier: it says the header is shared inside the codebase, which is not the same as offered outside it.
  - A header with none of the three is counted on its directory's line ("N internal headers not listed") and is not an export.
  - A `.def` file's `EXPORTS` list is shown for its directory, at tier A, with `PRIVATE` entries marked.
  - Bare `--exports` lists directories, those with the most headers first; `--exports <directory>` (or the `[name]`) lists that directory's headers, evidence and marked names; `--filter` matches a directory, a header or a marked name.
  - Not read: include paths (`-I`, `target_include_directories`), linker version scripts, `#pragma GCC visibility`, the export table of a built binary (read separately since 2026-12-29, as **Windows binaries** below, and not joined to headers), and C++20 module `export` declarations (none of the 25 indexes measured holds a module interface). An index built before 2026-12-27 holds no `.def` files, and an older one no `Makefile`: rebuild to have them read.
- **Go** (since 2026-12-27): read from what the language states. A library is a module (the `module` line of a `go.mod`; a file belongs to the nearest `go.mod` above it), a package is a directory and is listed by its import path, and an exported name is a top-level `func`, `type`, `var` or `const` that starts with a capital letter. Methods and struct fields are not listed. A package under a directory named `internal/` is listed with `R` and counted apart; a `package main` directory is marked as a program; `_test.go` files export nothing.
  - Bare `--exports` lists modules with their package and name counts; `--exports <module>` lists that module's packages; `--exports <package>` (the import path, or its last part) lists the names with kind and `file:line`; `--filter` matches a package or a name.
  - In `--imports` and `--imports-from`, an import is joined to its package and then to each name the importing file selects from it (`pkg.Name`, under the import's alias if it has one). Verdicts: resolved; `P` package level (a blank or dot import, or no `pkg.Name` found); `R` restricted (a package under `internal/`); `?` not found (the package is in the catalog and has no such exported name). A module's imports of its own packages are left out and counted.
  - With no `go.mod` in the index (any index built before `go.mod` was a default file), each package directory is listed as a library of its own, the listing says so, and an import is matched by the last two directories of its path where exactly one package ends in them, marked `[matched by directory]`. Rebuild the index to have modules named.
  - Not read: methods and fields, build constraints (names of every platform are listed together), `replace` lines, cgo `//export`, and code not formatted by gofmt.
- **Rust** (since 2026-12-27): read from what the language states, which takes two steps. An item is public when it is written `pub`; it is exported when the path to it is public too. A library is a crate (a `Cargo.toml` with a `[package]`), listed by its package name; a unit is a module reached through `pub mod` from the crate root (`src/lib.rs`, or the `[lib] path`), labelled as code writes it: `crate_name::a::b`, where `crate_name` is the `[lib] name` or the package name with `-` as `_`. `mod x;` is followed to `x.rs` or `x/mod.rs`, `#[path]` is honoured, and inline `mod x { ... }` is read in place.
  - A module's names are its `pub` items (`fn`, `struct`, `enum`, `trait`, `type`, `const`, `static`, `union`, a `#[macro_export]` macro at the crate root, a derive macro under the name its attribute gives) and what it re-exports with `pub use`. A re-export of the crate's own item is listed at the item's declaration, through further re-exports and renames (`as`); `pub use own_module::*` brings in that module's public names. A re-export of another crate's item is listed with kind `re-export` at the `pub use` line; `pub use other::x::*` is noted on the module's line and not expanded.
  - `#[doc(hidden)]` on an item or module is `R`. `#[cfg(test)]` modules are left out. A crate with only `src/main.rs` is listed as a program with no names.
  - Bare `--exports` lists crates with module and name counts; `--exports <crate>` lists that crate's modules; `--exports <module>` (`crate_name` or `crate_name::a`, or its last part) lists the names with kind and `file:line`; `--filter` matches a module or a name.
  - In `--imports` and `--imports-from`, each path of a `use` statement is a site and is joined to the item it names; so is each path written out in full where it is used (`tauri::Builder::default()`, `#[tauri::command]`), which is how some code uses a library almost entirely. Written-out paths are read only when the importing crate's `Cargo.toml` is in the index.
    - Verdicts: resolved; `P` package level (the path stops at a module or the crate, or ends in `*`); `R` restricted (`#[doc(hidden)]`); `!` private-or-internal (the item is `pub(crate)`, or the path goes through a module that is not `pub`); `?` not found. A name another crate provides through a re-export is found in that crate when it is in the same index or catalog.
    - A `use` is joined only when the importing crate's `Cargo.toml` declares the dependency, and a crate's use of its own library (from its tests, examples or binaries) is left out and counted.
  - With no `Cargo.toml` in the index, each directory that holds `src/lib.rs` is a library named by that directory, the listing says so, and a `use` is matched to it by the directory's name only where the name is found there, marked `[matched by directory]`. Most crates in a workspace set a library name that differs from their directory, so expect few matches: rebuild the index.
  - Not read: what a macro generates (beyond items written directly in a macro call's body), `#[cfg]` conditions, methods and associated items, and dependencies renamed in `Cargo.toml`.
- **C#** (since 2026-12-27): types only. A library is a project (a `.csproj`, named by its `<AssemblyName>` or else by the project file; a `.cs` file belongs to the nearest project above it), a unit is a namespace as that project declares it (block or file-scoped; the same namespace may be a unit of several projects), and an export is a top-level type written `public`: `class`, `interface`, `struct`, `enum`, `record`, `delegate`. A type written `internal`, or with no access modifier, is not listed. A `partial` type is public if any part says so. `[EditorBrowsable(EditorBrowsableState.Never)]` on a public type is `R`. Types under no namespace are listed under `(global namespace)`.
  - Bare `--exports` lists projects with namespace and type counts; `--exports <project>` lists its namespaces; `--exports <namespace>` lists the types with kind and `file:line`; `--filter` matches a namespace or a type.
  - In `--imports` and `--imports-from`, a `using Ns;` is joined to the public types of `Ns` whose names appear in the importing file as words (outside strings and comments), in each library that declares `Ns`. A file's own namespace and its parent namespaces are read as if imported, since C# puts them in scope. `using static Ns.Type;`, `using A = Ns.Type;` and a written-out `Ns.Type` name the type themselves.
    - Verdicts: resolved; `P` package level (a `using` from which no type is named, typically one kept for extension methods); `R` restricted; `!` private-or-internal (an internal type named outright); `?` not found (a `using static` or alias naming a type the namespace does not hold). A project's use of its own namespaces is left out and counted.
  - With no `.csproj` in the index, each namespace is listed as a library of its own, and the listing says so. The join is by namespace either way.
  - Not read: members (methods, properties, extension methods) and nested types; project and package references, so a namespace is joined to every library that declares it; `InternalsVisibleTo`; `global using` as project-wide, and implicit usings; `#if` conditions; type forwarding.
- **Swift** (since 2026-12-28): a library is a module, which is a target of a `Package.swift` (`.target`, `.executableTarget`, `.testTarget`, `.macro`, `.plugin`), holding the `.swift` files under the target's directory: its `path:` where it gives one, else `Sources/<name>` (`Tests/<name>` for a test target). A module has one namespace, so a library has one unit, named as the module is. An export is a top-level declaration written `public` or `open`: `class`, `struct`, `enum`, `protocol`, `actor`, `typealias`, `func`, `var`, `let`, `macro`. One with no access word (internal), or written `package`, is not listed. `@_spi(...)` on a public name is `R`. An executable target is listed as a program; a test target exports nothing.
  - Bare `--exports` lists targets with name counts; `--exports <target>` lists its names with kind and `file:line`; `--filter` matches a module or a name.
  - In `--imports` and `--imports-from`, an `import M` is joined to the public names of `M` that appear in the importing file as words (outside strings and comments); `import struct M.Name` names one outright.
    - Verdicts: resolved; `P` package level (an import from which no top-level name is written: the file uses the module's members or extensions only, or nothing); `R` restricted (`@_spi`); `!` private-or-internal (an internal name of `M` that the file writes under `@testable import M`, or one named outright); `?` not found (an `import struct M.Name` naming what the module does not hold).
    - A word in the file that is also a top-level name of the module counts as a use of it, whatever else of that name is in scope. A target's use of itself is left out and counted.
  - With no `Package.swift` covering a file (an Xcode project), a library is the topmost directory that holds Swift files directly, named by that directory, and an import is matched to it by the directory's own name, marked `[matched by directory]`. An Xcode target's name seldom equals its folder's, so expect few matches.
  - Not read: members, nested types and extensions (a `public extension` adds members to a type, often another module's); `@_exported import` (the names a module passes on from another); `#if` conditions; a product whose name differs from its target's; binary and system-library targets; Xcode project files, `Podfile`, `Cartfile` (none of the three names a Swift library here; since 2026-12-29 the project files are read for Objective-C frameworks, and `Podfile` and `Cartfile` for `--bom`).
- **Scala** (since 2026-12-28): types only. A library is a Maven module (a `pom.xml`, named by its own `<artifactId>` with the Scala version suffix dropped: `spark-core_2.13` is `spark-core`; a `.scala` file belongs to the nearest `pom.xml` above it), and a unit is a package.
  - Scala is public by default, so an export is every top-level `class`, `trait`, `object`, `enum` or `type` with no visibility word; a class and its companion object are one name.
  - A type written `private[pkg]` is listed apart as `R` with the mark shown: it is hidden from Scala code outside `pkg` and is public to Java code, because the JVM has no such access level. So is one annotated `@Private`, `@InternalApi` or `@InternalStableApi`. A type written `private`, `protected` or `private[this]` is not listed, and neither is one in a test source set (`src/test/`).
  - An API annotation (`@DeveloperApi`, `@Stable`, `@Evolving`, `@Experimental`, `@Unstable`, `@ApiMayChange`, `@DoNotInherit`, `@deprecated`) is shown beside the kind (`class @DeveloperApi`) and decides nothing. Types in a `package object` are listed under the package it names. (Decided 2026-12-28 over listing only annotated API, which another codebase would not have, and over listing members.)
  - Bare `--exports` lists Maven modules with package and type counts; `--exports <module>` lists its packages; `--exports <package>` lists the types with kind and `file:line`; `--filter` matches a package or a type.
  - In `--imports` and `--imports-from`, an import path is joined to the type it names, tried as written and then under each package the file is in, as Scala resolves it. A path through a type to a member (`import a.b.Obj.member`, `import a.b.Obj._`) credits the type. A wildcard import of a package, and the file's own packages (whose types are in scope with no import), are joined by the type names the file writes as words.
    - Verdicts: resolved; `P` package level (a wildcard from which no type is named, an import of a package, or an import of a package object's member, which is not read); `R` restricted (`private[pkg]`, `@Private`); `!` private-or-internal (a `private` type, or one in a test source set); `?` not found (a capitalised name the package does not hold as indexed). A module's use of itself is left out and counted.
  - **Scala and Java** share packages and call each other, so each join reads the other language's imports: a Java or Kotlin file that imports a Scala type is listed as a user of it in the Scala section, and a Scala file that imports a Java class is judged in the Java section. A name missing from a package that both languages declare is not reported as missing by either: the Scala section leaves it to the Java one, and the Java section does not report a Scala import as not found. A Java import that names a Scala type (Spark's Java tests import `org.apache.spark.mllib.linalg.Vector`) is not reported by the Java section as a missing Java type.
  - With no `pom.xml` covering a file, a library is the directory above `src/` (else the topmost directory holding Scala files directly), named by it, and the listing says so. The join is by package either way. `build.sbt` and Gradle files are not read as naming libraries: sbt names its modules in code.
  - Not read: members, nested types, the values and methods of a `package object`, implicits and givens, `export` clauses, and anything a macro or compiler plugin generates. Scala 3's indented (brace-less) bodies are told from top-level declarations by the left margin; no Scala 3 codebase was at hand, so its forms are tested on hand-written files only.
- **Objective-C** (since 2026-12-29): a library is a framework, found from three kinds of build file, in this order of authority: a `.podspec` (its `source_files` and `private_header_files` globs, all subspecs together; `module_name` if given, else `name`), an Xcode project (`project.pbxproj`: each framework or static-library target that has at least one Public header, named by its `PRODUCT_MODULE_NAME` or `PRODUCT_NAME`, with `$(TARGET_NAME)` filled in), and a module map (`module.modulemap`, `*.modulemap`: module name, `umbrella header`, `header` and `private header` lines; a submodule is not a library).
  - Build files that describe the same headers are merged into one library (same name, or more than half of one's headers already held by another), and the listing shows which kinds described it. A unit is a header, named by its file name.
  - Names listed: class (`@interface`), protocol, category, enum (`NS_ENUM`, `NS_OPTIONS`, `NS_CLOSED_ENUM` and named C enums), typedef, extern constant and extern function (a prototype counts only with `extern` or an export macro such as `FOUNDATION_EXPORT`). Methods and properties are not rows, and macros are not read. A category is a row of the library that declares it, kind `category`, written `Class (Category)`, whoever's class it extends. A class extension `@interface X ()` is not listed; `@class X;` and a forward `@protocol X;` are not declarations.
  - `R` restricted: a header the build marks private, with the marker `private header (Xcode project)`, `private header (podspec private_header_files)` or `private header (module map)`; in a directory-named library, `named as private` (the file name ends `Private` or `Internal`: `_Private`, `+Private`, `-Internal`) or a `PrivateFrameworks` directory. An Xcode header with neither Public nor Private (project scope) is not listed, and a use of it is `!`, "in a project header: not shipped with the framework".
  - With no podspec, Xcode project or module map covering them, each directory of Objective-C headers is a library named by its directory path (catalog key `objc:<index>/<directory>`; a library named by a build file is `objc:<name>`). Demo, example and test directories of a framework's repository show up as such libraries; the listing puts libraries their authors named first.
  - A `.h` is Objective-C when it contains `@interface`, `@protocol`, `@class`, `@import`, `@implementation`, `#import`, or `NS_ENUM` (and its family) or `NS_ASSUME_NONNULL_BEGIN`. Such a header is no longer also listed by the C/C++ reader; a plain C header in the same directory still is. A `.m` with no Objective-C in it (MATLAB) is not read.
  - In `--imports` and `--imports-from`, `#import <Lib/Header.h>` (and `#include`) names a library and a header: credited are the names of that header that the importing file writes as words, plus the header's categories (a category has no name a file writes, so it is credited where its own header is imported).
    - An umbrella header (one that declares nothing itself and imports the library's other headers) and `@import Lib;` stand for every public header of the library: names the file writes, no categories, no private headers. A quoted import `"Header.h"` is matched by file name when exactly one library has that name (the importer's own library first); a name two libraries share is not judged.
    - A header missing from a library named by a build file is `?`, "no header H in Lib as indexed". No name written is `P`.
    - A directory-named library is matched by the last part of its directory name and marked `[matched by directory]`; where several directories share that name, the only one holding the header is taken, otherwise none. The heading reads `<framework> [Objective-C]`.
  - Not joined: imports made by files under `Pods/` or `Carthage/` (a dependency's own imports are not the project's); names a header passes on from the headers it imports; anything reached only through a prefix header (`.pch`), which is not credited to the files it covers; methods, so a file that only sends messages to a category's methods is `P`.
  - Measured 2026-12-29: six open-source Objective-C frameworks (1,081 files): 54 libraries, 294 headers, 544 names; 9 libraries from build files, 45 named by directory. On 26,023 headers of iOS 8.1 generated from the binaries with RuntimeBrowser (no build files, 267 directory libraries) `--exports` took about 3 seconds. A small app (27 Objective-C files of its own) joined to the six frameworks: 6 import sites, 6 names resolved, 1 not found (a header the current version of the library no longer has). Joined to the iOS 8.1 headers: 20 import sites, 25 names resolved, 3 package level. This is one small app; no larger Objective-C application has been tried, so the join is lightly exercised.
- **Windows binaries** (since 2026-12-29): read from the import, delay-load and export tables that a build writes into each Windows PE file's `.op` (see [`QUASI_SOURCE.md`](QUASI_SOURCE.md)). A binary with an export table is a library named by its file name (`kernel32.dll`); when two binaries of an index share a file name, each is named by its path (`System32/kernel32.dll`, `SysWOW64/kernel32.dll`). The catalog key is `pe:<name>`, the heading in `--imports` is `<name> [Windows binaries]`, and the unit is the export table, one per binary. A name's kind reads `function, ordinal 12`, `forwarder to NTDLL.RtlFoo, ordinal 14`, or `ordinal only` for an export with no name, which is listed as `#<ordinal>`. The definition site is the export's line in the `.op`.
  - A C++ export or import is listed by its mangled name. An index built with `--demangler <path>` also shows the readable form, after the kind. Without it the mangled name is all there is.
  - Bare `--exports` is a summary: one line per binary with its count of names, and no names. `--exports <binary>` lists its names. `--exports --emit-catalog <file>` writes every name of every binary, whatever the listing shows; the summary says so in its closing lines (as it does for Go, Rust, C#, Swift, Scala and Objective-C). `--emit-catalog`, `--used-by`, `--imports <catalog>` and `--imports-from <index>` work as for the other catalog languages.
  - In `--imports` and `--imports-from`, an import names a DLL and, per function, a name or an ordinal; delay-load imports are counted with the rest.
    - The DLL is matched by file name, whatever its case, and only against a copy built for the importer's machine (x64, x86, arm64); of several such copies, the one in the importer's directory, else none is judged. An import by ordinal takes its name from the exporter's table and is marked `[imported by ordinal N]`; if that export has no name it resolves to `#N` (kind `ordinal only`).
    - `?` not found reads `<dll> as indexed exports no <name>: another version's, or loaded from a different copy`, or `<dll> as indexed has no export with ordinal N`. A DLL not in the index or catalog gives no verdict.
  - **API sets**: an `api-ms-win-*` or `ext-ms-*` name is an API set, not a DLL. Such an import is matched by function name alone, only when exactly one indexed binary (other than the importer, built for the same machine) exports that name itself and not as a forwarder (if none exports it itself, a single forwarder counts), and is marked `[matched by name: <api set> is an API set, not a DLL]`. Otherwise it is left out. This can name the wrong DLL when the real provider is not indexed: with the 32-bit `kernelbase.dll` not indexed, a 32-bit program's API-set imports matched the 32-bit `kernel32.dll`.
  - An index built before 2026-12-29 has `.op` files with no tables and lists no binary. `--exports` (with no package or `--filter`) says how many `.op` files lack tables, beside how many have them, and to rebuild from the binaries. The block grows a `.op` by about 19% (measured 2026-12-29 on 855 system binaries: 30.5 MB of `.op` text became 36.3 MB).
  - Not read: ELF and Mach-O, bound imports, the delay-load table in its old address form, the API-set schema, .NET metadata, and anything loaded at run time (`LoadLibrary`, `GetProcAddress`). `--bom` and `--census-imports` do not count a binary's imports. `--inspect-binary` is unchanged and uses its own readers (DLL names and export counts only).
  - Measured 2026-12-29: an index of 35 system binaries (38 MB) built in under 3 s, with 25 binaries with exports and 20,453 exported names. Joined to itself: 17,959 import rows, of which 8,605 were judged (the rest name a DLL that is not indexed, or an API-set function that no single indexed binary exports); 5,072 distinct names resolved and 2 not found (two ordinals of `comctl32.dll`, a DLL that exists in more than one version on the machine).
- **Which language has what** (as of 2026-12-29; a row added after 2026-12-27 carries its own date):

  | Language | `--exports`, `--emit-catalog` | `--imports`, `--imports-from` verdicts | `--used-by` | Imports counted (`--census-imports`, `--bom`) |
  |---|---|---|---|---|
  | Python | yes | yes, named and qualified (`np.zeros`) | yes | yes |
  | Java, Kotlin | yes, per type | yes, per type, with "restricted" | yes, per type | yes |
  | JavaScript/TypeScript | yes, per package and subpath | named imports by name; whole-module imports by the members the file uses through the bound name (`z.object`), and at package level where the name is used whole; with "not exposed" and "entry not in the index" | by name, members included, and per subpath for a module used whole | yes |
  | C/C++ | yes, per header, by evidence; names only where marked for export | per `#include`, to a header and its tier, with "ambiguous"; the functions used are not followed | per header | yes |
  | Go | yes, per module and package, by capitalised name | per name selected from the package (`pkg.Name`), with "package level" and "restricted"; methods are not followed | per name | yes |
  | Rust | yes, per crate and public module: `pub` items and `pub use` re-exports | per `use` path, to the item it names, with "package level", "restricted" and "private-or-internal"; methods and macro-generated items are not read | per name | yes |
  | C# | yes, per project and namespace: public top-level types | per `using`, to the types of the namespace that the file names, with "package level" and "private-or-internal"; members are not read | per type | yes |
  | Swift (since 2026-12-28) | yes, per target (module): public and open top-level names | per `import`, to the names of the module that the file writes, with "package level", "restricted" (`@_spi`) and "private-or-internal" (under `@testable`); members and extensions are not read | per name | yes |
  | Scala (since 2026-12-28) | yes, per Maven module and package: top-level types not written private | per import path, to the type it names, with "package level", "restricted" (`private[pkg]`) and "private-or-internal"; Java files' imports of Scala types are read too; members are not read | per type | yes |
  | Objective-C (since 2026-12-29) | yes, per framework and header: classes, protocols, categories, enums, typedefs, extern constants and functions | per `#import` or `@import`, to the names of the header (or the whole framework) that the file writes, with "package level", "restricted" (private headers) and "private-or-internal" (project headers); methods, properties and macros are not read | per name | yes |
  | Windows binaries (since 2026-12-29) | yes, per binary: the names, ordinals and forwarders of its export table | per imported function, by DLL and name or ordinal, delay-load imports included; API sets by name alone; run-time loading is not seen | per name | no |
  On an index with none of the languages it reads, `--exports` says so, names what it reads, and lists what the index does hold.
- **Good for**: Building the library-side answer key for cross-index resolution; seeing a package's public surface without reading it.
- **Not an export, and said at the end** (since 2026-12-31): when the code declares HTTP routes, the listing ends with `Offered with no export: N HTTP routes this code serves, which other code can call without importing anything. --client-server lists them.` The count is of the routes `--client-server` lists as declared (`src/core/client-server.js`, `countServerRoutes`). Printed for the whole listing only, not with a package or `--filter`, and not when the index has nothing `--exports` reads. On `.CE_122526` it reads 109 routes.
- **Couples with**: `--emit-catalog`, `--catalog-replace`, `--used-by`, `--multi-index`, `--filter`, `-v`.
- **Naming**: bare noun, the mirror of `--imports`.
- **Verified against**: `src/argparse.js` (`exports`), `src/core/exports-objc.js`, `test/test_exports_objc.js`, `src/core/pe-tables.js`, `src/core/exports-binary.js`, `test/test_exports_binary.js`

#### `--imports <catalog.json>`

> How to read this report, and which of its neighbours answers which question: [`CODEEXAM_IMPORTS_EXPORTS_BOM.md`](CODEEXAM_IMPORTS_EXPORTS_BOM.md).

- **With no value** (since 2026-12-31; before, `Error: --imports requires a value`): `--imports` lists the index's imports, as `--exports` with no value lists its exports. It is the listing of `--census-imports`, from the same function, and with `--multi-index` the same reduction across indexes. `--imports --emit-catalog <file>` adds the index to a catalog, as `--exports --emit-catalog <file>` does (see `--emit-catalog`). `--imports <catalog> --emit-catalog <file>` is refused: a value reads a catalog, and to write one `--imports` takes none.

- **Does**: Discovery join (#162): resolve this index's imports against a pre-built multi-library catalog from `--exports --emit-catalog`; each import is attributed to whichever catalogued library provides it, and judged against what that library exports. The verdicts are `resolved`, `private-or-internal` and `not-found` for every language; some languages add `restricted`, `package level`, `not exposed`, `entry not in the index` or `ambiguous`, as the bullets below say for each. For Python, qualified attribute access (`np.zeros`) is joined as well as named imports. `--imports-from <index>` is the single-library form (#154).
- **Several catalogs** (since 2026-12-28): `--imports a.json+b.json`, or `--imports @list.txt`, reads several catalog files as one without writing anything; see `--merge-catalogs` for the rules and for writing one file.
- **Good for**: "Which of these imports are *that* library's, and which does the catalog not explain" — the join that turns an import list into a dependency map.
- **Reading a row**: `name -> file:line (tier B)` is a name the library exports, with where it is defined. `-> no definition in this index` is also a resolved name: the library exports it, and no definition was found in the indexed source (compiled code, as with numpy's `array`, `zeros` and `exp`; generated code; or a name bound some other way when the module loads). Before 2026-12-26 this read `unresolved`, which looked like a failure. `? name (not found in <library>'s catalogued exports)` is the one that means the catalog does not list the name.
- **Python**:
  - **Where a definition is looked for**: In the file the package's `__init__` imports the name from, and then on through that file's own imports: a named import of the name (under its original name when it is aliased), then each star-import, up to eight files on. A `def` or `class` anywhere along the way is preferred to an assignment. `-v` adds "definition reached through N re-exports" under a row whose site is not in the file imported from.
    - Since 2026-12-26. Before, only the first file was looked in: numpy's `__init__` imports `sum` from `._core`, whose own `__init__` star-imports it from `.fromnumeric`, so `sum` had no site. In one site-packages index (63 libraries, 22,797 catalogued names) the names without a site went from 3,442 to 1,204.
    - What counts as a definition, in order: a `def` or `class` at the start of a line; an indented one; `name = ...` at the start of a line; then a chained assignment (`a = name = c = ...`), an annotated one (`name: Type = ...`, or `name: Type` alone) and a tuple (`a, name = ...`), all at the start of a line and not inside a triple-quoted string.
      - The last three were added the same day after the names left without a site were classified: 578 of 1,204 were of those forms (sympy's units are chained, numpy's and torch's type aliases annotated), which left 626.
      - An indented assignment is not read: in a class body it is an attribute.
    - Of the 626, by an approximate count: about 210 are in a compiled extension with no file in the index, about 160 are numpy names that end at its compiled `umath` module, about 30 are bound through `globals()` or `setattr` when the module loads, and about 60 are assigned inside an `if` or `try` block.
    - A star-import is followed without reading the target's `__all__`, so a name the target defines and leaves out of `__all__` can be given a site it does not strictly have.
    - `dot` and `concatenate` lead to numpy's Python stubs in `_core/multiarray.py`, which wrap the compiled functions: that is where their signatures and docstrings are.
- **Java/Kotlin** (since 2026-12-26): an import is joined to a catalogued Java library by its package and judged by its type: `resolved`, `R restricted` (a public type its authors marked as not their stable API; the marker is in brackets), `! private-or-internal` (not public, or declared in a test source set), `? not found` (the library declares the package and no such type, or declares a parent package and not the subpackage). A library heading reads `<library> [Java]`.
  - A nested type is looked for in its outer type's entry. A catalog holds no members, so a statically imported member is judged by its type alone and a line under `In this run:` counts them; `--imports-from` reads the member in the type's file. A star import of a package is counted and not judged. A library's imports of its own types are left out.
- **JavaScript/TypeScript** (since 2026-12-27): an import is joined to a catalogued package (`js:<name>`) by the package part of its specifier, and a library heading reads `<name> [JS] <version>`.
  - The verdicts are those of `--imports-from`: resolved, `P` package level, `U` not exposed, `N` entry not in the index, `?` not found. Two cases are package level here that `--imports-from` resolves, because a catalog holds no file to read: a subpath matched by a pattern of the `exports` map, and a file path into a package that has no map. Such a row says `(pattern ./x/*: no names in a catalog)` or `(file path; the package has no exports map)`, and one line under `In this run:` counts them and names `--imports-from` (since 2026-12-31; before, every such row ended "(--imports-from reads the file)").
  - A package's imports of its own files are left out, and so are files under `node_modules` unless the index is where the package comes from. A JavaScript import is never joined to a Python library of the same name.
- **C/C++** (since 2026-12-27): an `#include` is joined to a catalogued header (`c:<index>/<directory>`), and a library heading reads `<directory> [C] <name>`. The row gives the header's path and tier, as in `--imports-from`.
  - Three rules are specific to a catalog, where many codebases' headers sit side by side: an include that names no directory (`"api.h"`, `<zlib.h>`) is matched only to a header of tier A or B, since a tier C `utils.h` in one codebase is no evidence about another's; an include this index satisfies from its own files is left out and counted in the note; an include that headers of two different catalogued libraries could satisfy is listed under `(ambiguous)` with the candidates.
  - The note under the listing gives the count of run-time loading sites (`LoadLibrary`, `GetProcAddress`, `dlopen`, `dlsym`) in this index's C/C++ code, which the join does not cover, and names any whose literal target is a catalogued library's `[name]`.
  - Measured 2026-12-27, ffmpeg against a catalog of zlib and ffmpeg itself: 41 include sites of `zlib.h`, joined to zlib's tier A header; the same 41 the import census counts. One pair; the 2026-12-26 measurement found no other real C/C++ pair among the indexes here.
- **Objective-C** (since 2026-12-29): `#import`, `#include` and `@import` are joined to the headers of a catalogued framework; the rules and what is not joined are under `--exports`.
- **Windows binaries** (since 2026-12-29): each function in a binary's import and delay-load tables is joined to a catalogued binary's export table, and a library heading reads `<name> [Windows binaries]`; the rules, API sets among them, are under `--exports`.
- **Nothing matched** (reworded 2026-12-29): the listing says "None of the N libraries in <file> is imported by A.", or "The 1 library in <file> is not imported by A."
- **A catalog from before 2026-12-26**: Until then a parenthesized import list was read for its first 50 lines only, so a library whose public names are one long re-export list was catalogued short (numpy's is 323 lines; its catalog entry held the names beginning with "a" and few others, and `np.zeros` came back not found). Given such a catalog, `--imports` says so in a closing note and names the indexes to emit again.
- **The end of the report** (since 2026-12-31): three lines that are the same for every index (`Marks:` with the marks that appear on the rows, then where each is explained: `docs/CODEEXAM_IMPORTS_EXPORTS_BOM.md`, "Reading the marks of --imports and --imports-from"), a blank line, then `In this run:` with the lines about this index, indented (members followed, import sites left out, statically imported members judged by type, a catalog from an older reader); the heading is left out when there is nothing under it. Before, each language printed a paragraph there with the run's counts inside it (one line of 1,317 characters for JavaScript on `.cli_js_from_exe_split_NEW`); the paragraphs are in that section of the guide, word for word.
- **Not an import, and said at the end** (since 2026-12-31): `Reached with no import: N hosts where the code makes a request by URL (the first three). --bom lists them under Services.`, among the lines under `In this run:`, when there is such a host. A catalog judges imports; a service reached by URL has none. Not printed with `--filter`, or when no catalogued library is imported.
- **Couples with**: `--imports-from`, `--exports`, `--filter`.
- **Naming**: bare noun, the mirror of `--exports`; the value is a catalog file, not a package.
- **Verified against**: `src/argparse.js` (`imports`), `src/core/exports-objc.js`, `test/test_exports_objc.js`, `test/test_bom_objc.js`, `src/core/pe-tables.js`, `src/core/exports-binary.js`, `test/test_exports_binary.js`

#### `--harness-template <name>`

- **Does**: With `--emit-harness <Class>` (which writes a runnable PyTorch forward-hook harness for a detected model class): which harness to write. Only `activation-hook` exists, and it is the default.
- **Couples with**: `--emit-harness`, `--out`.
- **Verified against**: `src/commands/harness.js`

#### `--out <path>` (also spelled `--harness-out`)

- **Does**: With `--emit-harness`: the file to write (default `<Class>_harness.py`). An existing file is not overwritten; the new one gets `_2`, `_3`.
- **Couples with**: `--emit-harness`, `--harness-template`.
- **Verified against**: `src/commands/harness.js`

### Orientation and infrastructure

#### `--overview`

- **Does**: Prints a summary of the index without calling a model: size, languages, top-level folders, up to 12 concepts with an example name each, key files ranked by vocabulary, up to 8 entry points, warnings, and commands to try next. If no `--index-path` is given and there is no index in the current directory, the bundled demo index is used.
- **Good for**: The first command to run on an index you do not know.
- **Couples with**: `--index-path`, `--concepts` (the concepts listed on their own).
- **Verified against**: `src/core/overview.js` (`buildOverview`, `formatOverview`), `src/index.js` (`useDemoIndexIfNeeded`)

#### `--infrastructure` (alias: `--infra`)

- **Does**: Lists operational files found by name or content: containers (docker-compose, and since 2026-12-26 a `Dockerfile` or `*.dockerfile`), Kubernetes, infrastructure-as-code and CI/CD, plus a `Cloud` cell for code that uses a cloud provider's SDK. Findings from content sniffing are marked `~`. Vendored and build folders such as `node_modules`, `vendor` and `dist` are skipped, and each cell shows 20 rows.
- **Not listed**: a `Jenkinsfile`, and a Dockerfile under any other name (`Dockerfile.dev`): the index does not hold them by default, and the message of an empty listing says so.
- **Good for**: Seeing how a codebase is deployed and which cloud it talks to.
- **Couples with**: `--filter`, `--verbose` (all rows).
- **Verified against**: `src/commands/infrastructure.js` (`doInfrastructure`), `src/core/stack-detectors.js` (`detectInfrastructure`)

### Activation harnesses

#### `--emit-harness <Class>`

- **Does**: Writes a Python file that attaches PyTorch forward hooks to the submodules of one detected model class. Use `file@Class` when two files define the same class name. CodeExam does not run the file; unless `--synthetic-loader` fills it, you write `load_model()` yourself.
- **Good for**: Looking at a model's activations at run time, after `--models` has shown which classes exist.
- **Couples with**: `--out`, `--harness-template`, `--synthetic-loader`.
- **Verified against**: `src/commands/harness.js` (`doEmitHarness`)

#### `--synthetic-loader`

- **Does**: With `--emit-harness`: tries to write the body of `load_model()` from a shrunken config and random weights. Shapes it cannot work out are left as `# FIXME`. If it cannot build a loader at all, it says why and writes the usual stub.
- **Good for**: Checking the module structure and hook paths without the real weights. The activation values mean nothing.
- **Couples with**: `--emit-harness`, `--list-harnessable`.
- **Verified against**: `src/commands/harness.js` (`doEmitHarness`)

#### `--list-harnessable`

- **Does**: Goes through the index's PyTorch model classes (`modular_*` files left out) and counts those `--synthetic-loader` can fill, those needing a hand-written loader, and the reasons. It lists the ready ones as `file@Class`, 25 by default.
- **Good for**: Picking a class to pass to `--emit-harness`.
- **Couples with**: `--filter`, `--max-results`, `--emit-harness`, `--synthetic-loader`.
- **Verified against**: `src/commands/harness.js` (`doListHarnessable`)

### Imports across indexes, and export catalogs

#### `--imports-from <index>`

> How to read this report, and which of its neighbours answers which question: [`CODEEXAM_IMPORTS_EXPORTS_BOM.md`](CODEEXAM_IMPORTS_EXPORTS_BOM.md).

- **Does**: Takes the imports in the current index that point at a library, and checks each imported name against a second index built from that library. Each name is reported as `resolved` (publicly exported), `private-or-internal` (exists but is not exported) or not found (printed `not-found-in-B` for Python and Java/Kotlin, `not found` and `?` for the other languages); some languages add `restricted` and `package level`, as the bullets below say for each. It lists 50 names by default.
- **Java/Kotlin** (since 2026-12-26): when the second index holds Java or Kotlin, the imports of its packages are joined type by type, with a fourth verdict, `restricted`: a public type its authors marked as not their stable API (`@UnstableApi`, `@RestrictTo`, javadoc `@hide` ...; the list is under `--exports`), with the marker.
  - A nested type and a statically imported member are looked for in the type's file; their own markers and visibility are not read.
  - Where the current index has more than one library, a table gives the verdicts in import sites by importing library. Naming the current index as the second one joins its libraries to each other and leaves out each library's imports of its own types. An index with both languages gets the Python join and then the Java one.
  - Measured 2026-12-26, media3 (`.AndroidX_Media_ExoPlayer3`) against itself: 14,779 import sites between its 57 libraries, 1,547 distinct names: 475 resolved, 1,052 restricted, 4 not public (imported by tests in the same package), 16 not found, all 16 generated (`R` classes and AIDL interfaces, which have no source in the index). Its demo apps import restricted types too: `androidx.media3.demo.main` 53 sites resolved and 52 restricted.
  - Measured the same day, media3 against the Android 1.5 framework source (`.android-1.5-java`), a framework some fifteen years older than the importer: 11,372 sites, 683 names: 413 resolved, 0 restricted, 270 not found (types and members added after 1.5: `Objects`, `Build.VERSION.SDK_INT`, `MediaCodec`). The not-found count measures the age gap between these two, not version skew in a matched pair; no matched framework index was on this machine.
- **JavaScript/TypeScript** (since 2026-12-27): when the second index declares packages (a `package.json` with a `name`), an import is taken to the package, through the package's `exports` map to a file, then to a name.
  - `resolved`: a named import, with tier and definition site; a default import of a CommonJS module resolves to its `module.exports`.
  - The reason on a row that is not resolved is a few words (since 2026-12-31): `(bound whole, only used whole)`, `(not an export of zod; may be a property of one)`, `(not an exported value; may be a type)`. What each stands for is a table in `docs/CODEEXAM_IMPORTS_EXPORTS_BOM.md`, "Reading the marks of --imports and --imports-from".
  - `P` package level: no export is judged. The import binds the whole module (`import * as x`, `require`) and the file uses it whole, never uses it, or declares the name again (the row says which); or a member used through the bound name is not among the exports, and may be a property of an exported value; or the name is a type (`import type`, or a name missing from the values when the importer is TypeScript: declarations are not read); or the package exports one value, is minified, or re-exports something that is not in the index.
  - Members, since 2026-12-28. A name bound to a whole module is followed within its file: `import * as z from "zod/v4"`, then `z.object(...)`, `z["object"]` or `const { object } = z`, is a row for the export `object`, marked `(used as z.object)`, one site per file that uses it. The same for `const z = require("p")`, and `const { a } = require("p")` is read as a named import.
    - An exported name that is itself a whole module (`export * as z from`, or `import * as z` then `export { z }`, or what TypeScript and Babel make of those in CommonJS) has the module's names under it, so `import { z } from "zod"` then `z.object` is the row `z.object`.
    - A default import is followed only where the default is the module (a CommonJS module, or a default that is a whole module); `chalk.red` on an ES module's default value makes no row.
    - The whole-module row goes when every use was followed, and stays, saying why, when the name is also passed, called or re-exported whole. Lines under the join say how many bound names were followed, in part, used whole, never used, or not followed because the file declares the name again.
  - `U` not exposed: the package has an `exports` map and the subpath is not in it (or is mapped to `null`). The row says whether the file is in the index. A package with no map exposes every file, and a subpath is read as a path (tier C).
  - `N` entry not in the index: the package is declared and the file its `package.json` names is not in the index. Not "not found". The usual cause is that the indexer leaves out `dist/`, `build/`, `vendor/` and `node_modules/` directories.
  - `?` not found: the entry was read in full and does not export the name, or it is an ES module with no default export.
  - Measured 2026-12-27, six projects against one `node_modules` index of 417 packages (2,285 import sites, project code only): 878 resolved (38%), 1,101 package level (48%: 880 namespace imports of zod in one project, 176 types, 27 whole-module, 18 single-value), 306 entry not in the index (13%), 0 not found, 0 not exposed. Zero not-found fits projects joined to their own installed dependencies. The not-exposed verdict was exercised by tests only: no project here imports past an `exports` map.
  - Measured 2026-12-28, five of those projects against a `node_modules` index of 327 packages (not the same index as the day before, so the two lines are not a before and after; the before here is the same code with members off): 2,066 sites, 692 resolved, 880 namespace imports at package level; with members, 5,965 sites, 5,327 resolved, 3 at package level because the name is also used whole. Of 1,042 names bound to a whole module, 1,004 were followed, 14 in part, 5 only used whole, 16 never used, 3 not followed.
    - Nearly all of it is one package: 4,621 of the resolved member rows are zod's, and 14 are everything else (log-symbols, semver, proper-lockfile, express). 109 more member rows are not judged because the package exports one value (fs-extra, 86).
  - The measurement is concentrated: zod is 40% of the sites and one project a third of them. It supports "works on these packages", not a claim about npm.
- **C/C++** (since 2026-12-27): when the second index has headers with a sign of being public (see `--exports`), each `#include` of this index is joined to a header of it. Naming this index itself joins its directories to each other, which is the common use: C codebases here rarely include another indexed codebase.
  - How an include finds its header: a quoted include is tried relative to the including file; otherwise the header is the one file whose path ends with the included name, case ignored. The include paths a build would use (`-I`, `target_include_directories`) are not read, so "one file" means one candidate in the index, not proof of what a compiler picks.
  - `resolved`: the header, with its tier and the reason for it (`tier A: 101 names carry an export marker (ZEXTERN)`). The tier is the header's, and is evidence, not a declaration.
  - `M` ambiguous: several headers carry the included name. None is chosen. The row gives the count and the three nearest by directory; `-v` lists up to twenty more.
  - `!` internal header: another codebase reaches by path a header that has no sign of being public. This cannot arise in a self-join, where being included from another directory is itself tier C.
  - Left out, and counted: an include of a header in the including file's own directory (in a self-join); an include this index satisfies from its own files (against another index); and an angle-bracket include of a bare name (`<memory.h>`) that matches only an unmarked, unpublished header, which is left to the system or to an include path. A name on the standard, POSIX or Windows header lists is always the system's when written with angle brackets.
  - Not followed: which functions of a header the including file calls. The join is per header.
  - Run-time loading is outside the join and the note says so with a count: `LoadLibrary`, `GetProcAddress`, `dlopen`, `dlsym` and similar in this index's C/C++ code, with any literal target that is one of the second index's named libraries. No line when there is none. `--bom` lists the sites.
  - Measured 2026-12-27, each of the 25 indexes that hold C or C++ against itself, 226,034 include sites: 17% in the including file's own directory (left out), 48% on one header in another directory (of those, 36% tier A, 45% tier B, 19% tier C), 1.8% ambiguous, 0.1% a bare angle-bracket name left to the system, 34% on nothing in the index.
  - The measurement is concentrated: three indexes of published headers (Python wheels, TensorFlow, the CUDA toolkit) are half the sites and nearly all of tiers A and B. In ffmpeg, as indexed before its `Makefile`s were kept, 11,903 of 11,934 resolved sites are tier C; rebuilt, 8,927 are tier B. The ambiguous share is 0% to 5% except in two indexes: 26% of all sites in a Notepad++ index that holds two copies of Scintilla, and 6% in the Windows classic samples. See [`CODEEXAM_KNOWN_LIMITATIONS.md`](CODEEXAM_KNOWN_LIMITATIONS.md).
- **Objective-C** (since 2026-12-29): when the second index holds Objective-C headers, the current index's `#import`, `#include` and `@import` lines are joined to its frameworks, by the rules given under `--exports`.
- **Windows binaries** (since 2026-12-29): when the second index holds binaries with export tables, the current index's import and delay-load tables are joined to them, by the rules given under `--exports`.
- **Good for**: Finding which parts of a dependency's API a codebase uses, where it reaches into internals, and where the versions do not match.
- **The end of each listing** (since 2026-12-31): as in `--imports <catalog>`: `Marks:` with the marks on the rows, where they are explained (`docs/CODEEXAM_IMPORTS_EXPORTS_BOM.md`, "Reading the marks of --imports and --imports-from"), then `In this run:` with the lines about this index. The Python listing, which named its marks nowhere, has the same three lines. A report with listings in several languages prints the three lines under each.
- **Not an import, and said at the end** (since 2026-12-31): `Reached with no import: N hosts where the code makes a request by URL (the first three). --bom lists them under Services.`, among the lines under `In this run:` (of the last listing, when the report has several), when the current index has such a host. Not printed with `--filter`.
- **Couples with**: `--index-path`, `--filter`, `--max-results`, `--verbose` (use sites, every importing library, and the library's exports that are never imported).
- **Verified against**: `src/commands/imports-from.js` (`doImportsFrom`), `src/core/exports-objc.js`, `src/core/pe-tables.js`, `src/core/exports-binary.js`, `test/test_exports_binary.js`

#### `--all-headers`

- **Does**: With `--exports --emit-catalog <file>`, for C/C++: catalogues every header of the index, where the default lists only a header with an export marker, a published location, or a use from another directory. A header with no marker is recorded as published "because the whole tree was catalogued as published", and each library entry is recorded as a whole tree.
  - A whole tree is the only kind of entry that answers for a name on the built-in system list (`windows.h`, `stdio.h`). An ordinary codebase's header of such a name is its own copy and answers nothing, as before.
  - The emit says on stderr how many headers were listed and how many of them on your say-so.
- **Good for**: An index of a platform's own headers. A catalog of the Windows SDK include folder lists 606 headers by default and 3,635 with `--all-headers` (about 1 MB); `strsafe.h`, `objbase.h` and `windows.h` carry no export marker and are in the second only.
- **Do not use it on** an ordinary codebase: it would publish that codebase's private headers to every join that reads the catalog.
- **Couples with**: `--bom --platform-catalog <file>`, `--imports <file>`. With `--exports` alone (no `--emit-catalog`) it changes nothing and says so.
- **Verified against**: `src/argparse.js` (`all_headers`), `test/test_bom_catalog.js`

#### `--merge-catalogs <files>`

- **Does** (since 2026-12-28): With `--emit-catalog <out>`, writes one catalog from several catalog files and loads no index. `<files>` is `a.json+b.json+c.json`, or `@list.txt` with one file per line (`#` starts a comment). An existing `<out>` is merged into, as an emit does; `--catalog-replace` starts it afresh. It prints, per file, how many libraries it held, how many were new, and how many were already there, and names each library that two files held differently with which file was kept and why (`--all-results` for more than 20).
- **A library two files hold**:
  - The same library from the same index is two emits of that index: the later one wins, by the date each file recorded for that index. With no date on either side, the file named later wins. The report says which rule applied.
  - The same library from different indexes: the entry with more exports is kept and the other index is noted on it, the rule an emit already follows.
- **Who-uses data**: an index's credits to a library are taken from the file with the latest emit of that index among the files that hold the library; a file that does not hold the library says nothing about who uses it. A credit to a name the kept entry no longer has is dropped. The merged file records, per index, the oldest emit its credits came from, so that "changed on disk since" is said too often and not too seldom.
  - **A merge finds no use that no file recorded.** An index emitted into `a.json` was never checked against the libraries only `b.json` holds, and is not credited with using them after the merge. For complete who-uses data, emit the index into the merged file (`--index-path <index> --exports --emit-catalog <out>`).
- **Reading several without writing one**: wherever a catalog file is named (`--imports`, `--used-by`, `--bom --platform-catalog`, the GUI's `--exports-catalog`), `a.json+b.json` or `@list.txt` reads several as one by the same rules, says so on stderr, and writes nothing. A name that exists as a file is that file, whatever characters it holds.
- **Files joined end to end**: `copy a.json+b.json all.json` and `cat a.json b.json > all.json` make a file that is several JSON documents in a row, which is not a catalog. A command reading one says how many catalogs it holds and what to run; `--merge-catalogs all.json --emit-catalog <new file>` takes it apart and merges it (its parts are shown as `all.json#1`, `all.json#2`).
- **A catalog of an older version** stops the merge, named by the libraries it holds and the index it came from; nothing is written. Write it again from its index, or leave it out.
- **Good for**: Building one large catalog gradually from catalogs made on different days or machines, when re-emitting every index is not practical.
- **Couples with**: `--emit-catalog <out>` (required), `--catalog-replace`, `--all-results`. Not with `--exports` or `--catalog-forget`.
- **Verified against**: `src/argparse.js` (`merge_catalogs`), `src/commands/exports.js` (`doMergeCatalogs`, `readCatalogSpec`), `src/core/import-join.js` (`mergeCatalogFiles`), `test/test_catalog_merge.js`

#### `--show-own-use`

- **Does**: With `--imports <catalog>` and `--exports --used-by <catalog>`, also counts the index's use of itself, which is left out by default since 2026-12-31. `--imports <catalog>` leaves out the libraries this index itself provides (a catalogued library whose `index`, or one of its `alsoProvidedBy`, is this index), and says how many under `In this run:`: `648 name(s) of 235 libraries this index itself provides were left out (own use); --show-own-use lists them.` `--exports --used-by` leaves out this index as a user of its own names, and says so once on stderr: `[used-by] 12 uses by .zlib of its own names are left out; --show-own-use counts them.`
- **Good for**: An index of many libraries (a `node_modules`, an SDK, a monorepo), where the packages import each other. Measured 2026-12-31 on a `node_modules` index of 606 packages against a catalog it is in: 237 libraries with own use shown, 2 without. With the flag, the question is which of an index's libraries use which; without it, who else uses or provides them.
- **Couples with**: `--imports <catalog>`, `--exports --used-by <catalog>`. In the GUI it is the **Show own use** box in the catalog control, one setting for **Exports**, **Exports against catalog** and **Imports against catalog**. `--imports-from <index>` and the catalog file itself are unchanged: an emit still records own use, and only reading hides it.
- **Not covered**: the site counts in the first line of `--imports <catalog>` (`1116 JS/TS import sites`) still count the sites of the libraries left out. The `De facto API` counts of `--used-by` are of what is shown.
- **Verified against**: `src/commands/imports.js` (`joinImportsToCatalog`), `src/core/import-join.js` (`stripOwnUse`, `isOwnUser`), `src/commands/exports.js` (`loadUsedByCatalog`, `ownUseOption`), `test/test_imports_exports_symmetry.js`

#### `--emit-catalog <file>`, `--catalog-replace`, `--catalog-forget <index>`

> How to read this report, and which of its neighbours answers which question: [`CODEEXAM_IMPORTS_EXPORTS_BOM.md`](CODEEXAM_IMPORTS_EXPORTS_BOM.md).

- **From either side** (since 2026-12-31): `--exports --emit-catalog <file>` and `--imports --emit-catalog <file>` are the same writer. It adds the index to the file and does two things, and says both on stderr, the side asked for first: `exports: N libraries of <index> written (what it offers)` and `imports: <index> recorded as a user of K of the M libraries in the file (what "used by" shows)`. The second is what makes the index appear under `← used by`; before, only `--exports` reached the writer and nothing said it recorded imports. With `--multi-index` the two lines are not printed; its summary of libraries with users is.

- **Does**: `--emit-catalog` writes the export catalog to a JSON file in place of the console listing, one entry per library. An existing file is merged into: the same index replaces its own entry, and when two indexes provide one library the entry with more exports is kept and the other is named in `alsoProvidedBy`. `--catalog-replace` starts the file over.
- **Who uses what**: Every emit records which of its indexes import each export, and keeps what the file already holds from other indexes (since 2026-12-26). One codebase can be added or refreshed without loading the rest.
  - An emit replaces the data of the indexes it ran: a `--multi-index` run for its whole list, a single-index emit for that one index.
  - The file records, per index, when its data was taken (a UTC date), its file count, and the size and date of the index's own file.
  - An emit says on stderr how many indexes' data it carried and from when, and names any of them that has changed on disk since (rebuilt, or copied) with the command that refreshes it. An index that cannot be found from the working directory is named as not checked. None of this drops anything.
  - Before 2026-12-26 a `--multi-index` run recomputed everything from its own list and a single-index emit recorded nothing and dropped its library's data.
- **What carried data cannot show**: An index's data is as of its own last emit. When a library gains exports, or a library is added to the file, the emit that brings them goes back to the indexes emitted before and credits their use of it (since 2026-12-31; it says `earlier: N indexes emitted before are now recorded as using ...`). So the order of single-index emits does not decide who is a user: users first and the library last gives the same file as the other order, and as one `--multi-index` emit. It can do that because every emit keeps what its index imports in `<file>.uses.jsonl`. An index with no record there (emitted before 2026-12-31, or the uses file deleted) cannot be gone over; it is not credited until it is emitted again, and the emit says so and names it. What is gone over is the earlier indexes as they were when emitted, not as they are on disk now.
- **A catalog the index is not in** (since 2026-12-31): the provider need not be in the users' catalog. `--exports --used-by <file>` on an index that `<file>` holds no library from reads that index's libraries then and there and joins them to the imports the file has on record for its own indexes (its `.uses.jsonl`), so `ce --ndx .pytorch --exports --used-by manning_cat.json` names `.Manning_books` though `manning_cat.json` was written from `.Manning_books` alone. Nothing is written to the file; stderr says `<file> holds no library written from <index>. Its N libraries are joined here to the imports of the M indexes the file has on record ...`. The rows are the same as when both are in one catalog. Before, every row read `(none in corpus)` with nothing to say why.
  - Not joined: an index of the file with no imports on record (a catalog written before 2026-12-31, or whose uses file is gone). The line names those; with none on record at all it says so and gives the command that writes the index into the file.
  - The join is made on each run and costs the reading of the index's exports (`.pytorch`, 266 libraries, against one user: 8 s). Emitting the index into the file makes it permanent.
  - Where the file already holds a library of the same name from another index and that one is the richer, the file's entry is kept, as an emit would keep it.
  - The GUI's catalog lists do not make this join; they show what the file holds.
  - So a file built one index at a time needs each index emitted twice, or one `--multi-index` run to start with. Measured 2026-12-26 on seven Python indexes (dspy, keras, scikit-learn, langchain, llama_index and two small ones; 9 libraries, 57 credits): built by single emits it was missing 24 of the 57, a second round of single emits made it identical to the one-run file, and a one-run file re-emitted piecemeal stayed identical. When a library stops exporting a name, the data for that name is dropped and the name is given.
- **Entries from before 2026-12-26**: A library entry, and an index's who-uses data, each record which import reader wrote them (`importsReader`; 3 today). A library entry marked 2 has all its names and is short of definition sites only (see `--imports`, "Where a definition is looked for"); it is named in a note of its own. Those written before long import lists were read in full are counted in a note by every emit, by `--imports` and by `--used-by`, with the indexes to emit again. Nothing is refused: most libraries have no such list, and the catalog version is unchanged.
- **Java/Kotlin entries** (since 2026-12-26): a Java library is keyed `java:<library>` and carries `language: "java"`, its module directory, the markers found, and `packages[<package>][<Type>]` with each type's tier, definition site and, for a restricted type, its marker. Restricted types are in the entry and not in `exportCount`; types that are not public, and test source sets, are left out. Who-uses data is keyed by qualified type name. A use by another library of the same index is recorded under `<index> :: <library>`; `--catalog-forget <index>` removes those with the index's own. The catalog version is unchanged, and a Python-only catalog is written as before.
- **JavaScript/TypeScript entries** (since 2026-12-27): a package is keyed `js:<name>` and carries `language: "js"`, its version, its directory, whether it has an `exports` map, `subpaths[<subpath>]` (the files it declares, whether an entry is in the index, pattern or closed) and `packages[<subpath>][<name>]` with tier and definition site. Who-uses data is keyed by name for `.`, `<subpath>:<name>` otherwise, and `*` (or `<subpath>:*`) for imports that bind the module whole; a package whose entry is not in the index is still credited at `*`. Not found and not exposed imports are not credited.
- **Taking an index out**: `--emit-catalog <file> --catalog-forget <index>`, with no `--exports`, removes that index's who-uses data from the file and loads no index. Name the index as it was emitted (`.app2`). Its library entries, if it provides any, are left. An index with no data in the file is reported, with the ones that have some.
- **Good for**: Building the catalog once and reading it from `--imports` and `--used-by`.
- **With `--multi-index`** (since 2026-12-31): the file is written after each index, so it grows as the run goes and each index's line says `N libraries so far, written to <file> (size)`. A stopped run leaves a catalog that reads, holding the libraries of the indexes done. Who uses what is added in the last write, once every index has been read, because an import can only be credited when its provider is known; until then the file keeps the credits it came in with. Each write is whole (a `<file>.writing` beside it, then a rename). Before, the file was written once, at the end.
- **The uses file, and going on after a stopped run** (since 2026-12-31): an emit, of one index or of a `--multi-index` list, also writes `<file>.uses.jsonl` beside the catalog, two lines for each index read: a short one naming the index, the size and date of its index file and the options of the run, and a long one holding its imports (gzip, base64). The last pass credits who uses what from that file, one index at a time. Run the same command again and an index with a record there, unchanged on disk and read with the same `--all-headers` and `--as-platform`, is not read again: its line says `read <date> and unchanged since; not read again`, and the run ends with `N of M indexes had been read before ...`. So a stopped run goes on where it stopped, and a list with indexes added reads only the new ones. An index whose index file has changed is read again and its older record no longer counts. `--catalog-replace`, or a catalog file that is not there, starts the uses file from nothing; deleting the uses file makes the next run read every index. A record cut short by a stopped run is not a record. Nothing but this command reads the file. When no index is read and the catalog was last credited from exactly these records, the run says `nothing has changed since who uses what was last added from these N indexes; <file> is left as it is` and writes nothing; a single-index emit into the file, or `--catalog-forget`, makes the next run credit again. Otherwise the last pass credits every index of the list again, read now or not, and that pass is most of the time of a run that reads few indexes (measured on 169 indexes and 16,972 libraries: about 14 minutes with no index read, before this shortcut).
- **Why** (measured 2026-12-31 on a list of 171 indexes, which died twice at node's 4 GB on index 164): the imports of every index were held in memory for the last pass, about 1.1 GB by then, and a finished index stayed in memory until the next one had been read, 2.4 GB at that point. Both are gone: an index is let go before the next is read.
- **Not covered**: a single-index emit (`--ndx X --exports --emit-catalog <file>`) neither reads nor writes the uses file; after one, the next multi-index run sees that index's file state as recorded and does not read it again unless the index itself changed. `--merge-catalogs` does not read uses files: merging still carries credits and computes none across files. Indexes are not read in parallel. `CE_EMIT_TRACE=1` prints a line before each index with the heap in use, the catalog's size and the uses file's size.
- **Couples with**: `--exports` (without it `--emit-catalog` is refused before any index is loaded, since 2026-12-26, unless `--catalog-forget` is given; before, the run did nothing and said nothing), `--multi-index`, `--used-by`.
- **Verified against**: `src/commands/exports.js` (`doEmitCatalog`, `doEmitCatalogMulti`, `doCatalogForget`, `carriedNotes`, `loadCatalog`), `src/core/import-join.js` (`mergeCatalog`, `annotateUsedBy`, `forgetUser`, `carriedUsers`), `test/test_whousedby.js`, `src/core/pe-tables.js`, `src/core/exports-binary.js`, `test/test_exports_binary.js`

#### `--used-by <catalog>`

> How to read this report, and which of its neighbours answers which question: [`CODEEXAM_IMPORTS_EXPORTS_BOM.md`](CODEEXAM_IMPORTS_EXPORTS_BOM.md).

- **Several catalogs** (since 2026-12-28): `<catalog>` may be `a.json+b.json` or `@list.txt`; see `--merge-catalogs`.
- **Does**: With `--exports`: under each exported name, lists the other indexes that import it, with counts, or `(none in corpus)`, and totals both at the end. It reads a catalog of the current version. Only imports by name are counted.
  - The data may come from several emits (since 2026-12-26): `-v` adds the date each index's data was recorded, and a line after the totals names any index that has changed on disk since, with the command that refreshes it.
  - Java/Kotlin (since 2026-12-26): a use is an import statement naming the type; a nested type or a statically imported member counts for its type, and a star import of the package counts for nothing. Restricted types are credited too, and the closing line says how many of the used names are restricted. Uses by other libraries of the same index are listed once under the index, `<index> :: <library>(count), <library>(count)`, the six largest unless `-v`.
  - JavaScript/TypeScript (since 2026-12-27): a named import counts for its name. An import that binds the whole module counts, since 2026-12-28, for each export the file uses through the bound name (`z.object`), once per file; a name that is a whole module lists what is used under it. Where the bound name is passed, called or re-exported whole, the import counts for the subpath, shown on the subpath's line as "imported whole". A property of an exported value (`chalk.red`) is credited to nothing, so "(none in corpus)" under a package used through its default export still does not mean unused.
  - Objective-C (since 2026-12-29): a use is an `#import` or `@import` joined to the framework, counting the names the importing file writes (see `--exports`). Imports by files under `Pods/` or `Carthage/` are not counted, and a use of a category's methods credits nothing unless the category's own header is imported.
  - Windows binaries (since 2026-12-29): a use is a function in another binary's import or delay-load table, joined to the export (see `--exports`). A function looked up at run time counts for nothing, so "(none in corpus)" does not mean unused.
- **Good for**: Telling which exports other codebases really use and which nobody imports.
- **Couples with**: `--exports`, `--emit-catalog`, `--multi-index`, `--verbose`. In the GUI the same data is the "Used by" column; the GUI does not show the dates or the changed-index line.
- **Verified against**: `src/commands/exports.js` (`doExports`, `loadUsedByCatalog`, `makeUsedByFor`, `makeJavaUsedByFor`, `formatJavaUsers`, `carriedNotes`), `test/test_exports_java.js`, `src/core/pe-tables.js`, `src/core/exports-binary.js`, `test/test_exports_binary.js`

### Carve settings and row text

#### `--sections <N>`, `--sub <N>`

- **Does**: With `--carve clusters`, set the number of sections and of sub-sections. The defaults are 0.65 times the square root of the number of mechanisms placed (at least 6), and that number divided by 8. Each takes a whole number of 1 or more; `--sub` is never taken as fewer than the sections.
- **Good for**: Coarser or finer headings than the defaults give.
- **Couples with**: `--carve clusters`. `--carve calls` reports them as not used.
- **Verified against**: `src/commands/carve.js` (`carveNumbers`, `carveUnusedNotes`), `src/core/carve.js` (`defaultSections`, `defaultSubs`, `carveClusters`)

#### `--resolution <X>`, `--seed <N>`

- **Does**: Settings of `--carve calls`. `--resolution` is a number above 0 (default 2); higher gives more, smaller sections. `--seed` is a whole number of 0 or more (default 5) that fixes the random order of community detection, so one seed always gives one listing.
- **Good for**: `--resolution` when sections are too large to read; `--seed` to see which groups stay together from run to run.
- **Couples with**: `--carve calls`. `--carve clusters` reports them as not used.
- **Verified against**: `src/commands/carve.js` (`carveNumbers`, `carveUnusedNotes`), `src/core/carve.js` (`CALLS_RESOLUTION`, `CALLS_SEED`, `carveCalls`)

#### `--brief`, `--description` (alias: `--descriptions`), `--purpose`

- **Does**: Set what a `--carve` listing shows.
  - `--brief`: section and sub-section headings only, no mechanism rows.
  - `--description`: under each row, the model-written sentence that `--describe` stored, where there is one. No model is called.
  - `--purpose`: under each row, a `purpose:` line with text harvested from comments, strings and call names, cut at 240 characters.
- **Good for**: `--brief` for a first look at a large index; the other two when a label does not say what a mechanism does.
- **Couples with**: `--carve`; `--describe` (writes the sentences `--description` shows). With `--brief` there are no rows to put text under.
- **Verified against**: `src/commands/carve.js` (`doCarve`, `textLines`), `src/core/carve.js` (`carveListing`, `purposeText`, `PURPOSE_MAX`)

### Data structures and the external surface

#### `--data-structs` (alias: `--structs`)

- **Does**: Lists struct, enum, union, typedef, trait, interface, type and record definitions, found by line patterns over the indexed source, so no rebuild is needed. They are ranked by the number of files first, then by reference count, and 50 are shown by default. Vendored, minified and test files are not scanned.
- **Good for**: Finding the central data types of C, Rust, Go or TypeScript code, which function and class lists do not separate out.
- **Couples with**: `--filter` (on the name), path filters, `--max-results`, `--all-results`.
- **Verified against**: `src/commands/metrics.js` (`doDataStructs`), `src/core/data-structs.js` (`extractDataStructures`)

#### `--client-server` (alias: `--routes`)

- **Does**: Lists the HTTP routes the code declares, the client calls it makes, and the internal client calls that match no declared route. It then lists socket/TLS, RPC and IPC uses by client or server side. Matching is on the path only and is heuristic; each list shows 50 rows by default, and vendored, minified and test files are not scanned.
- **Good for**: Seeing whether the server side of a client's calls is present in the code you were given.
- **Couples with**: `--filter`, `--max-results`, `--all-results`.
- **`--filter TEXT`** (since 2026-12-26; ignored before): keeps a route whose path holds TEXT, a client call whose URL or passed name does, a socket, RPC or IPC row whose API does, and any row whose file does. A `/regex/` works.
  - A header then reads `Server routes (2 of 109 match "extract")`, and a list the filter emptied is not printed.
  - The "no matching server route" list is narrowed too. When none of its rows match, one line says so, so that an empty list is not read as "every call has a route".
  - With a filter on, the "client side only" and "server side only" notes are not printed.
- **Verified against**: `src/commands/metrics.js` (`doClientServer`), `src/core/client-server.js` (`extractClientServer`)

#### `--referenced-resources [subsections]` (alias: `--resources`)

- **Does**: Lists what the code points to but does not contain, in sections `network`, `env`, `files`, `paths`, `sql`, `commands`, `cloud` and `models`, each ranked by reference count with a source site. A quoted comma list such as `"sql,env"` shows only those sections; an unknown name is reported on stderr. Each section shows 20 rows by default, and vendored, minified and test files are not scanned.
- **Good for**: A first account of what a codebase depends on outside itself: hosts, environment variables, files, commands and model IDs.
- **Couples with**: `--filter`, `--max-results`, `--all-results`, `--verbose` (every captured site).
- **Verified against**: `src/index.js` (`referenced_resources` block), `src/core/referenced-resources.js` (`extractReferencedResources`)

### AI/ML detection listings

#### `--models`, `--artifacts`, `--kernels`, `--multimodal`, `--datasets`, `--training`, `--post-training`, `--reasoning`

- **Does**: Each lists one kind of AI/ML item found in the index by rules, with no model call. `--multimodal` is also spelled `--vision`, and `--post-training` is also `--finetuning`; the older `--list-` forms (`--list-models`) still run and print a deprecation warning. Most group repeats into one row with a count; `--verbose` lists every site.
  - `--models`: model classes, by inheritance from a known base (PyTorch, TensorFlow, Keras, scikit-learn and others), or, marked `~`, by what their methods do. These are models the code defines, not models it calls.
    - `--models --filter TEXT` keeps a class when TEXT is in its name, its file path or its framework. Since 2026-12-26 a line under the header says which: `Filter "quant" matched on: class name 13, file path 30 (17 by file path alone).` Before that date a class kept only by the folder it sits in looked as if its name had matched.
    - The other listings in this group, and `--inference`, `--llm-calls`, `--tools`, `--chains`, `--embeddings`, `--structured-output` and `--explainability`, match on more than the name too: the family or provider, the kind, the marker, the file path and the code line. Each prints the same line since 2026-12-26, e.g. `Filter "quant" matched on: name 1, file path 42 (41 by file path alone), code line 1.`
    - "alone" counts the rows that only that field kept. The counts overlap: a row whose name and code line both hold the text is counted under each.
    - `--pipelines` and `--models-used` do not print the line.
  - `--artifacts`: model load and save sites (`from_pretrained`, `torch.save`/`load`, safetensors, GGUF, weight-file paths), quantization markers and model-registry or serving calls.
  - `--kernels`: GPU kernel definitions, launches and device functions (CUDA, Triton, numba).
  - `--multimodal`: vision, detection, image-generation and audio markers (for example CLIP, ResNet, YOLO, diffusion, Whisper). Heuristic.
  - `--datasets`: dataset class definitions and ML data loaders. Plain file reads such as `read_csv` are not counted.
  - `--training`: training-loop sites, training-step methods and experiment-tracking calls (MLflow, W&B and others). A `.fit()` call is a heuristic hit, marked `~`, and is not taken from test files.
  - `--post-training`: LoRA/PEFT, alignment trainers (SFT, DPO, PPO, GRPO) and distillation. Heuristic.
  - `--reasoning`: reasoning language in prompts (step by step, reflection, scratchpad). Heuristic; it does not detect structures such as Tree-of-Thoughts.
- **Good for**: Finding out what AI/ML work an unfamiliar codebase does, and where.
- **Couples with**: `--filter` (substring or `/regex/`), `--max-results` (limits the `--verbose` rows; the grouped table lists every row either way, and no longer says `showing N` over it), `--verbose`, `--exclude-tests` / `--no-tests` (test and example sites are listed by default). Several can be given in one command; each then gets a one-line header.
- **Verified against**: `src/core/ai-ml-detectors.js` (`listModels`, `listArtifacts`, `listKernels`, `listMultimodal`, `listDatasets`, `listTraining`, `listPostTraining`, `listReasoning`), `src/commands/metrics.js` (the `doList*` functions, `dropTests`), `src/index.js` (`aiMlCmds`)

#### `--inference`, `--llm-calls`, `--tools`, `--chains`, `--embeddings`, `--structured-output`, `--models-used`, `--pipelines`, `--explainability`

- **Does**: Each lists one kind of AI/ML use found by marker rules in the indexed code, with no model call. The default view is a grouped table; `-v` lists sites with file, line and source text (`--pipelines`: each pipeline's member locations; `--models-used`: up to 12 sites per model). Several can be given in one run, each under a `----- name -----` line.
  - `--inference`: local generation and prediction (`generate`, `max_new_tokens`, `no_grad`, `.predict`), mostly only in files that import an ML framework, plus the llama.cpp C API, MLX and ctranslate2. Calls to hosted LLMs are not counted here.
  - `--llm-calls`: SDK calls, client constructions, LangChain/LlamaIndex wrappers and endpoint URLs, including local runtimes (node-llama-cpp, Ollama, LM Studio).
  - `--tools`: tool definitions, MCP registrations, and code that handles a model's tool requests.
  - `--chains` (`--agents`, deprecated): LangChain, LangGraph, DSPy, CrewAI, AutoGen, LlamaIndex and smolagents constructs, plus a heuristic `hand-rolled` row for a file that loops, calls an LLM and dispatches tools.
  - `--embeddings` (`--vectors`, deprecated): embedding calls, named embedding models, vector stores, similarity search and reranking, chunking, and distance measures near embedding code, in the examined code.
  - `--structured-output` (`--schemas`, deprecated): schemas bound to an LLM call, response formats, output parsers and grammar-constrained output. A bare Pydantic or Zod schema is not counted.
  - `--models-used`: named models the code loads or calls, one row per id, marked `api`, `local`, `mixed` or `?`; a model id written only as a default or fallback is in the `declared` cell.
  - `--pipelines` (`--workflows`, deprecated): shapes (RAG, low-level, fine-tuning, training, agent, inference, reasoning, LLM-app) inferred from which kinds of site occur together in a file or folder, not from traced data flow.
  - `--explainability` (`--analysis`, deprecated): attribution, dimension-reduction and instrumentation libraries (SHAP, LIME, Captum, SAE, PCA, t-SNE, UMAP and others), mostly counted after a library import; PyTorch hooks need `import torch`.
- **Good for**: Finding out whether and how an unfamiliar codebase uses AI/ML. The detectors are described in [`DETECTING_AI_ML.md`](DETECTING_AI_ML.md).
- **Couples with**: `--filter`, `-v`, `--no-tests` / `--exclude-tests` (drop sites in test and example code). `--max-results` has no default cap here; when given it limits the `-v` rows only, except in `--models-used` and `--pipelines`, where it also limits the table. A header says `showing N rows` only when rows were in fact held back (since 2026-12-26; before, it said so over a table that listed them all). Every `--list-<name>` form still works and prints a deprecation warning.
- **Verified against**: `src/core/ai-ml-detectors.js` (`listInference`, `listLlmCalls`, `listTools`, `listChains`, `listEmbeddings`, `listModelsUsed`, `listPipelines`, `listExplainability`), `src/commands/metrics.js` (the `doList...` functions, `dropTests`), `src/index.js` (`aiMlCmds`), `src/argparse.js` (`defs`)

---

## DISPLAY / FILTERING

These modify how query results are rendered. They don't affect index state.

#### `--max-results <n>` (aliases: `--max`, `-n`)

- **Does**: Maximum results to display (default: 20).
- **Good for**: Cutting noise; deeper exploration via raising the cap.
- **Couples with**: every list-producing command.
- **Naming**: long form `--max-results`; short alias `-n`. Multiple aliases reflect frequent use.
- **Note**: `--max-results 0` means no cap.
- **Verified against**: `src/argparse.js` (`max_results`)

#### `--all-results`

- **Does**: Lifts the per-scope result cap entirely — every result prints, with no number to guess.
- **Good for**: "just show me everything" without picking an N; equivalent to `--max-results 0`.
- **Couples with**: the search / multisect commands and the string & resource catalogs today; rollout to every capped command is in progress.
- **Not**: `-v` / `--verbose`, which expands per-item detail but keeps the cap.

#### `--context <n>`

- **Does**: Context lines around matches (default: 3).
- **Good for**: Reading match context inline without re-running with `--extract`.
- **Couples with**: search commands.
- **Naming**: bare noun.
- **Verified against**: `src/argparse.js` (`context`)

#### `--verbose` (alias: `-v`)

- **Does**: Show extra detail (varies per command — extra fields, expanded sections, etc.).
- **Good for**: Drill-down when default output is too compact.
- **Couples with**: many commands; semantics differ per command.
- **Naming**: bare adjective, short alias `-v` (universal Unix convention).
- **Verified against**: `src/argparse.js` (`verbose`)

#### `--full-lines`

- **Does**: Prints a matched line whole, however long. Without it `--search`, `--literal`, `--fast` and `--regex` show a line over 300 characters as a window around its first match.
- **Good for**: Copying a whole minified line out; seeing every match on a line.
- **Couples with**: `--search`, `--literal`, `--fast`, `--regex`.
- **Naming**: hyphenated boolean.

#### `--full-path`

- **Does**: Show full file paths in output (instead of truncated/relative).
- **Good for**: When path disambiguation matters (large monorepos, multiple files with the same name).
- **Couples with**: every output-producing command.
- **Naming**: hyphenated boolean.
- **Verified against**: `src/argparse.js` (`full_path`)

#### `--filter <text>`

- **Does**: Filter function listings by name.
- **Good for**: Narrowing list output without re-running with a different positional pattern. Often redundant with positional pattern, depending on command.
- **Couples with**: most list / search commands. **Notable**: overlaps with positional pattern in `--functions [pattern]` — see Couplings.
- **Naming**: bare verb-noun.
- **Verified against**: `src/argparse.js` (`filter`)

#### `--include-path <patterns>...`

- **Does**: Only include paths containing pattern(s). Repeatable list argument.
- **Good for**: Restricting scope to certain subdirectories or file naming patterns. More precise than `--in` for multi-pattern filters.
- **Couples with**: most query commands. Overlap with `--in` and `--filter` — see Couplings.
- **Naming**: `--include-X` for opt-in, parallels `--exclude-path`.
- **Verified against**: `src/argparse.js` (`include_path`)

#### `--exclude-path <patterns>...`

- **Does**: Exclude paths containing pattern(s).
- **Good for**: Skipping vendored code, test directories, or other noise.
- **Couples with**: same as `--include-path`.
- **Naming**: parallels `--include-path`.
- **Verified against**: `src/argparse.js` (`exclude_path`)

#### `--dedup <mode>`

- **Does**: Dedup mode for query results: `none`, `exact`, `structural`.
- **Good for**: Suppressing duplicate hits when the codebase contains vendored copies or near-duplicate functions.
- **Couples with**: most query commands.
- **Naming**: bare noun.
- **Verified against**: `src/argparse.js` (`dedup`)

#### `--min-terms <n>`

- **Does**: For multisect-style searches, the minimum number of positive terms a scope must contain to be reported.
- **Good for**: Partial-match multisect (find scopes containing N of K terms, not all K).
- **Couples with**: `--multisect-search`, `--claim-analyze`.
- **Naming**: terse.
- **Verified against**: `src/argparse.js` (`min_terms`)

#### `--match-renames`

- **Does**: For multisect, also match against rename-rendered source (in addition to raw source).
- **Good for**: Finding hits via the inferred display names (e.g. `_CMD_AMAZON_BEDROCK`) when the literal source uses opaque names.
- **Couples with**: `--multisect-search`, `--multisect-analyze`.
- **Naming**: bare verb-noun.
- **Verified against**: `src/argparse.js` (`match_renames`)

### Provenance header

#### `--provenance`

- **Does**: Prints a header before the command's output: CodeExam version and time, the tool's source URL, the index and its file count, and the command line with API keys masked. An `AI:` line is added when `--llm`, `--model` or `--claude-model` is given. Off by default; in the GUI it puts the header on saved files.
- **Good for**: Output that will be saved and handed to someone else.
- **Couples with**: any command that loads the index first; `--gui`. `--overview-by-ai` prints the header above its answer (since 2026-12-26; before, it got none), without a file count, because that command does not load the index itself.
- **Verified against**: `src/core/provenance.js` (`buildProvenanceHeader`, `sanitizedCommandLine`), `src/index.js`

---

## MODE

#### `--interactive` (alias: `-i`)

- **Does**: Start the interactive REPL mode. Auto-enters if no command is given and an index exists.
- **Good for**: Exploratory sessions where multiple commands run against the same loaded index.
- **Couples with**: independent (replaces all command flags with REPL input).
- **Naming**: `-i` short alias universal in shell tradition.
- **Verified against**: `src/argparse.js` (`interactive`)

#### `--tour [name]`

- **Does**: Launch the GUI and start a guided tour once the page loads: `first-run` (the default) or `ce-source`. A name that is not a tour is refused with the list of names.
- **Good for**: A first look at the GUI. Needs no `--gui`.
- **Couples with**: `--index-path`, `--port`.
- **Verified against**: `src/index.js`, `public/tours.js`

### The GUI

#### `--gui`

- **Does**: Starts the local server on `127.0.0.1` and opens the browser. With no index option and no `.code_search_index` in the current directory, it loads the bundled demo index. It takes every option of the GUI server and passes it on (since 2026-12-31 from the server's own list, `SERVER_OPTIONS` in `src/core/server-args.js`: index path, port, model, engine and key settings for Claude, OpenAI and Gemini, `--exports-catalog`, `--air-gapped`, `--provenance`, `--reproducible`, `--flash-attention`, `--context-size`, `--temperature`), with one exception: `--host`, because the launcher listens on `127.0.0.1` only. It also takes `--tour`, `--cpu`, `--gpu`, `--load-index` and `--local-reasoning`, which it handles itself. Any other option stops the launch with exit code 2 and, for a near miss, the option that was probably meant. A value may follow its option after a space or an `=`. Before 2026-12-31 the launcher kept its own list, which refused `--gemini-key`, `--gemini-model`, `--exports-catalog` and `--catalog`, and dropped a value written with `=`.
- **Good for**: Browsing an index and using the chat and analysis panes without typing commands.
- **Couples with**: `--index-path`, `--port`, `--model`, `--llm`, `--context-size`, `--air-gapped`, `--exports-catalog`, `--tour`. Ctrl-C in the terminal stops it; closing the browser tab does not.
- **Verified against**: `src/index.js`, `src/core/gui-launch-args.js` (`guiLaunchArgv`, `LAUNCHER_REFUSES`, `LAUNCHER_ONLY`), `src/core/server-args.js` (`parseServerArgs`), `test/test_gui_launch_args.js`

#### `--port <n>`

- **Does**: The port the GUI server listens on. `--gui` uses 8080 by default; `node src/server.js` run directly uses 3000.
- **Good for**: Running a second GUI, or when 8080 is taken.
- **Couples with**: `--gui`, `--tour`. It has no use without a server. `--port 9000` and `--port=9000` are the same (the second was dropped by `--gui` before 2026-12-31, which then used 8080).
- **Verified against**: `src/index.js`, `src/core/gui-launch-args.js`, `src/core/server-args.js` (`parseServerArgs`)

#### `--exports-catalog <file>`

- **Does**: An option of the GUI server: reads a catalog written by `--exports --emit-catalog` when the server starts. With it the **Exports** list has a "Used by" column and the **Bill of Materials** has the `platform` and `catalogued` classes. One catalog for the server; several files can be read as one (`a.json+b.json`, `@list.txt`).
- **Good for**: Seeing in the GUI which catalogued libraries use an export, and which imports a catalogued library provides.
- **Couples with**: `--gui` (since 2026-12-31; before, only `node src/server.js` took it). With `--gui`, `--catalog <file>` is the same option; without `--gui`, `--catalog` belongs to `--bom`. Since 2026-12-31 the catalog can also be set, changed or cleared from the page (**Index ▸ Set Catalog…**, or the top of the **Imports against catalog** list, which shows the join that `--imports <catalog>` prints); the start-up line on stderr says how many indexes the catalog records as users, since "used by" knows only those.
- **Verified against**: `src/core/server-args.js` (`parseServerArgs`), `src/server.js`

#### `--host <addr>`

- **Does**: An option of the GUI server started directly (`node src/server.js --host <addr>`): the address it listens on, `127.0.0.1` by default.
- **Good for**: Reaching the GUI from another machine on a network you trust.
- **Couples with**: Not taken with `--gui`, which listens on `127.0.0.1` only and says what to run instead. With `--air-gapped` the server refuses an address that is not loopback.
- **Verified against**: `src/core/server-args.js` (`parseServerArgs`), `src/core/gui-launch-args.js` (`LAUNCHER_REFUSES`)

#### `--model-path <gguf>`, `--local-model <gguf>`, `--key <key>`, `--index <path>`

- **Does**: Other spellings the GUI server takes: `--model-path` and `--local-model` are `--model`, `--key` is `--api-key`, `--index` is `--index-path` (and may be given more than once).
- **Good for**: Nothing the usual spellings do not do; they are listed so that every option the server takes has an entry.
- **Couples with**: `--gui`, `node src/server.js`. The command line without `--gui` does not take them.
- **Verified against**: `src/core/server-args.js` (`SERVER_OPTIONS`)

#### `--reproducible`

- **Does**: An option of the GUI server: local-model sampling is pinned (temperature 0, a fixed seed), so the same question over the same index, model and settings repeats the same answer on this machine.
- **Good for**: A GUI session whose local-model answers are to be compared or repeated.
- **Couples with**: `--gui`, `--model`. It does not cover the date some model families put in the prompt (`--live-today-date`).
- **Verified against**: `src/core/server-args.js` (`parseServerArgs`), `src/server.js`

### Air-gapped operation

#### `--air-gapped`

- **Does**: Blocks every cloud model call for the run and removes the Anthropic, OpenAI and Gemini keys from the environment. A local `--model` or an endpoint on this machine still works. It refuses to start if `api.anthropic.com` can be reached, unless `--allow-connected` is given.
- **Good for**: Work under a protective order, where source must not leave the machine. It does not isolate the machine itself (see `AIR_GAPPED.md`).
- **Couples with**: `--allow-connected`, `--model`, `--gui` (the server then also refuses a non-loopback `--host`).
- **Verified against**: `src/core/air-gapped.js` (`setAirGapped`, `scrubApiKey`, `airGappedStartupCheck`, `assertLocalOnly`), `src/index.js`, `src/server.js`

#### `--allow-connected`

- **Does**: With `--air-gapped`, skips the startup refusal that fires when the network looks reachable (a TCP connect to `api.anthropic.com` port 443, 1.5 s timeout). Cloud model calls stay blocked and the cloud API keys are still removed from the environment.
- **Good for**: Running air-gapped mode on a machine that stays connected to the internet.
- **Couples with**: `--air-gapped` (no effect without it), `--gui` (forwarded to the server).
- **Verified against**: `src/core/air-gapped.js` (`setAirGapped`, `airGappedStartupCheck`), `src/index.js`, `src/server.js`

---

## CLAIM SEARCH (LLM-based)

#### `--claim-search <text>`

- **Does**: Extract search terms from patent claim text (or `@file.txt`). LLM-based.
- **Where it sits**: the earlier whole-claim path, one search for the whole claim over file bodies, kept as the quick screen across indexes and as the GUI's claim surface. To find where each element is implemented, use `--claim-locate`. The commands are compared in [`CODEEXAM_CLAIM_CHARTS.md`](CODEEXAM_CLAIM_CHARTS.md) ("How the claim commands fit together").
- **Good for**: Patent-litigation use case — turn a claim's natural language into multisect-ready terms.
- **Couples with**: `--llm`, `--model`, `--api-key`, `--temperature`, `--vocab-tight`, `--no-vocabulary`, `--show-prompt`, `--exclude-tests` / `--no-tests` (since 2026-11-23: the TIGHT and BROAD searches leave test, benchmark, mock and example files out, and the closing Tip says how many of the index's files that is). (`--use-claude` and `--claim-model` are deprecated aliases for `--llm claude` and `--model` respectively.)
- **Naming**: noun-noun.
- **Verified against**: `src/argparse.js` (`claim_search`)

#### `--claim-file <path>`

- **Does**: Read patent claim text from file. Specific to the claim-search code path.
- **Good for**: When the claim is long or contains special characters that shell quoting can't handle, and you want explicit "this is a file path" semantics rather than the `--claim-search @file.txt` shorthand.
- **Couples with**: `--claim-search`. The `@file.txt` shorthand on `--claim-search` overlaps functionally but goes through a different code branch — both are supported because they were not actually redundant (see Couplings note below; my earlier deprecation framing was wrong).
- **Naming**: noun-noun. Distinct first-class flag, not an alias.
- **Verified against**: `src/argparse.js` (`claim_file`)

#### `--llm <provider>` (new — replaces `--use-claude`)

- **Does**: Select cloud LLM provider for term extraction and analysis. Currently `claude` is the only recognized provider; the flag's existence is the foundation for future providers (`codex`, etc.) without further argparse changes.
- **Good for**: Cloud LLM path. **In litigation contexts (CodeClaim per #23), this is verboten** — use local GGUF via `--model` instead.
- **Couples with**: `--claim-search`, `--claim-analyze`, `--analyze`, `--multisect-analyze`, `--file-analyze`. `--api-key` provides the credential.
- **Naming**: bare noun (`--llm <name>`). Vendor-neutral by design; opens space for additional providers.
- **Verified against**: `src/argparse.js` (`llm`, `use_claude`)

#### `--use-claude` *(deprecated)*

Deprecated alias. Use `--llm claude` instead. The old form continues to work but prints a one-time stderr warning. Post-parse, the value is fanned out so both `args.use_claude = true` and `args.llm = 'claude'` are set, keeping legacy consumers working.

- **Verified against**: `src/argparse.js` (`use_claude`)

#### `--api-key <key>`

- **Does**: Anthropic API key, overrides `ANTHROPIC_API_KEY` env var.
  - With neither, a key file in the working directory is read: `claude.txt` (or `claude_key.txt`), and `openai.txt` / `gemini.txt` for those providers.
  - Every command that calls a cloud model reads it; `--claim-search` did not for Claude until 2026-11-29.
- **A note on wording**: *(Wording is current-state-vendor-specific; once `--llm` admits a second provider, this entry and the underlying env-var lookup will need to generalize. Not in scope for this audit pass.)*
- **Good for**: Per-run key override (e.g. testing with a sandbox key).
- **Couples with**: `--llm`.
- **Naming**: vendor-neutral.
- **Verified against**: `src/argparse.js` (`api_key`)

#### `--model <path.gguf>` (new — unifies `--claim-model` and `--analyze-model`)

- **Does**: Local GGUF model path for both term extraction (claim search) and analysis (`--analyze`, `--multisect-analyze`, `--file-analyze`). Single source for both pipelines.
- **Good for**: Air-gapped LLM operation (the litigation default). One flag for the common case where the same model serves both roles.
- **Refused early**: a path that is not a file is refused when the arguments are read, before any index work, prompt build or model call (`model file not found: …`, with a `models/` hint when a file of that name is there; a relative path resolves against the current directory).
  - A provider name in its place (`--model chatgpt`) adds "names a cloud provider: --llm chatgpt".
  - Before this (model-path-fail-fast, 2026-11-09) the check ran at load time, so `--hof --model chatgpt` ran the grouper and then failed every draft.
- **Couples with**: `--claim-search`, `--claim-analyze`, `--analyze`, `--multisect-analyze`, `--file-analyze`. Post-parse, fans out to both `args.claim_model` and `args.analyze_model` for legacy consumers.
- **Naming**: bare noun. Replaces the artificial split into per-pipeline model flags.
- **Verified against**: `src/argparse.js` (`model`, `claim_model`, `analyze_model`)

#### `--gpu [backend]` and `--cpu`

- **Does**: Chooses the GPU backend local models run on (a GGUF given with `--model`, and the embedding models of `--embed-distance`): `auto` (default: the first of CUDA, Vulkan, CPU that loads), `cuda`, `vulkan`, `metal`, or `off`.
  - `--cpu` is `--gpu off`.
  - With no value, `--gpu` prints what the machine has (backend in use, device, memory and whether it is shared with system RAM, installed prebuilt backends) and exits; it needs no index and loads no model.
- **Good for**: Seeing before a run which backend a machine will use; forcing one backend to compare it with another on the same machine; keeping a run off a backend that loads and then misbehaves.
- **Refused early**: a backend that does not exist on the platform (`metal` on Windows, `cuda` on Apple Silicon); `--cpu` together with a named backend; a value that is none of the five.
- **Stops, does not substitute**: a named backend with no working prebuilt binary stops with the reason, and a model that fails to load on a named backend is not retried on the CPU. Under `auto` the CPU retry after a failed GPU load is unchanged.
- **Couples with**: `--model`, `--embed-distance`, `--ask-ai`, `--overview-by-ai`, `--gui`. Nothing is downloaded or built; only a backend whose prebuilt binary is installed can be chosen.
- **Naming**: the noun the user thinks in; `--cpu` kept as the short spelling of the commonest case.
- **Verified against**: `src/core/llm-runner.js` (`parseGpuChoice`, `setGpuPreference`, `llamaInitOptions`, `getLlamaShared`, `gpuReport`, `gpuFallbackAllowed`), `src/index.js`; what has been run on which GPU is [`CODEEXAM_GPU.md`](CODEEXAM_GPU.md).

#### `--claim-model <path.gguf>` *(deprecated; alias: `--term-extract-model` also deprecated)*

Deprecated alias for `--model`. Continues to work; sets `args.claim_model` and (if `args.model` not already set) populates `args.model` for cross-pipeline consumers. Use `--model` instead. The two-flag pattern survives for users who genuinely need different models for term extraction vs. analysis.

- **Verified against**: `src/argparse.js` (`claim_model`)

#### `--temperature <float>`

- **Does**: LLM temperature (default: 0.0).
- **Good for**: Loosening LLM determinism for exploratory term generation.
- **Couples with**: every LLM-using flag.
- **Naming**: standard LLM-API term.
- **Verified against**: `src/argparse.js` (`temperature`)

#### `--show-prompt`

- **Does**: Display the prompt(s) a command would send and exit (no API call); works on **every** LLM command, with or without `--llm` / `--model`.
- **Reading the output**: the SYSTEM prompt prints first; the long blocks after it are the USER content actually sent — for `--pseudo-claims`, the per-group evidence packs, which double as a useful filter-scoped digest of the matched code. After a large prompt a footer (stdout) and a line on stderr point back to the top, so the system prompt isn't lost above the scroll.
- **Good for**: Auditing what gets sent to the LLM — reproducibility, prompt-engineering iteration, and litigation context (showing court what was asked).
- **Couples with**: every LLM command — `--analyze`, `--claim-search`, `--claim-chart`, `--claim-locate`, `--synonymize`, `--pseudo-claims`, `--claims-loop`.
- **Naming**: imperative verb-noun.
- **Verified against**: `src/argparse.js` (`show_prompt`)

#### `--vocab-tight`

- **Does**: Also use codebase vocabulary for TIGHT term generation (default: vocabulary only influences BROAD terms).
- **Good for**: Tighter term sets that lean on codebase-specific vocabulary (vs. claim-only language).
- **Couples with**: `--claim-search`, `--claim-analyze`.
- **Naming**: composite (vocab + tight).
- **Verified against**: `src/argparse.js` (`vocab_tight`)

#### `--no-vocabulary` (alias: `--no-vocab`)

- **Does**: Disable codebase vocabulary in term-extraction prompts.
- **Good for**: A/B testing whether vocabulary guidance helps. Defaults that include vocabulary can be toggled off.
- **Couples with**: `--claim-search`, `--claim-analyze`.
- **Naming**: `--no-X` negation form.
- **Verified against**: `src/argparse.js` (`no_vocabulary`)

#### `--no-claim-filter`

- **Does**: Show the model the codebase's vocabulary as it is. By default only the part that shares a word with the claim is shown.
- **Good for**: A claim that names a thing differently from the code: the default filter can drop the code's own word for it. Off by default; the comparison behind it was one run per arm.
- **Couples with**: `--claim-search`, `--claim-analyze`.
- **Verified against**: `src/commands/claim.js` (`vocabConcordanceOptions`)

### Multi-claim input

#### `--claim-number <n>`

- **Does**: Picks which claim of a numbered multi-claim input to use; the default is the first. A dependent claim is used together with the claims it inherits from, and the run notes which other claims were left out. A value that is not a positive integer, or a claim that is not in the input, is refused.
- **Good for**: Working on one claim of a patent's claim set without cutting it out into its own file.
- **Couples with**: `--claim-search`, `--claim-file`, `--claim-analyze`, `--claim-chart`. With `--claim-chart --claim-family` it names the root claim, which must be independent.
- **Verified against**: `src/argparse.js` (`claim_number` check), `src/commands/analyze.js` (`resolveClaimScope`), `src/commands/claim.js`, `src/commands/claim-chart.js` (`chartScope`)

---

## LLM ANALYSIS

#### `--analyze <function>`

- **Does**: Analyze a function with LLM ("what does this do?").
- **Good for**: Per-function natural-language summarization, especially of obfuscated or unfamiliar code.
- **Couples with**: `--model`, `--llm`, `--with`, `--with-digest`, `--mask-all`, `--line-numbers`. (`--analyze-model` and `--use-claude` are deprecated aliases for `--model` and `--llm claude` respectively.)
- **Naming**: bare verb.
- **Verified against**: `src/argparse.js` (`analyze`)

#### `--ask-ai "<question>"` (alias: `--ask-AI`)

- **Does**: One question to an engine over the index, through the same tool loops the GUI Chat runs: every registered tool on a cloud engine, the curated core on a local model, the same budgets and guards.
  - Prints a provenance header, the answer, then the `ⓘ Based on N model tool calls` footer on stdout; each tool call and the timing on stderr.
  - Exit 1 when there is no index at the path, no key for the cloud engine, a cloud engine under `--air-gapped`, or no answer.
- **Good for**: Running a question from an Overview by AI's "Questions to start with" without the GUI; scripted or batch questions; an answer whose basis is recorded under it.
- **Couples with**: `--index-path`; `--llm claude|openai|gemini` or `--model <file.gguf>`; `--grounding`, `--cpu`, `--context-size`, `--flash-attention`, `--reproducible`, `-v`.
- **Naming**: verb-noun, like `--build-index`; "AI" names the engine family, as `--overview-by-ai` does.
- **Verified against**: `src/argparse.js` (`ask_ai`)

#### `--claim-locate <claim>`

- **Does**: Finds the code a claim reads on and reports each place as `file@symbol` with its line range. Takes inline text or `@file.txt` (`#` lines in the file are provenance and are not read as claim text). The default path, which the run labels `symbol-table discovery`, works one claim element at a time:
  1. **Split.** The claim is split into elements (`--granularity`).
  2. **Words.** One model call, shown the elements and nothing of the codebase, predicts the code words a programmer would use for each element.
  3. **Candidates.** For each element CodeExam searches the index's function and class names for those words and for the element's own words, by stem as well as exactly, and keeps up to 25. A search of function bodies adds up to 8 more, for code whose name says nothing. With `--embed-candidates`, the functions nearest the element's wording are added as a third source. Test, mock, benchmark and example code is held back unless `--include-tests` is given.
  4. **Pick.** One model call, shown every element's candidates together, picks the implementers among those real names (`--per-element-select` makes it one call per element).
  5. **Verify.** Every pick is checked against the index and printed VERIFIED with its location or NOT FOUND. A name that does not exist is reported, never dropped silently.
  6. **Navigate.** The callees of verified picks are promoted to rows of their own, up to two hops down and bounded, marked as reached by navigation (`--no-navigate` skips this).
  7. **Refine.** Names that did not verify get one more round, in which the model is shown real nearby names (`--no-refine` skips this).

  The run ends with what was held back as test code, a note when the targets are scattered across the call graph, and the model fees. `--targets-out <file>` writes the targets with a provenance block for `--claim-chart --targets @file`. If the model picks nothing, the run says so and writes no targets: the index may not hold the claimed mechanism, or its names may say too little.
- **Good for**: Step 2 of the recommended path in [`CODEEXAM_CLAIM_CHARTS.md`](CODEEXAM_CLAIM_CHARTS.md): locate, then chart the targets file.
  - Use it when the question is where a claim's elements are implemented, and when every cited place must be one the index confirms exists.
  - It differs from `--claim-search` and `--claim-analyze`, which run one search for the whole claim over file bodies; the comparison table is under "How the claim commands fit together" in that page.
- **One run is one sample**: on a cloud model two identical runs can return different targets. `--runs <n>` repeats the cycle and keeps everything any run found, with a count per target.
- **Needs**: `--llm <provider>` or `--model <gguf>`. A projected cost above the claims guard stops the run before any call unless `--force` is given. `--show-prompt` prints the prompts and calls nothing.
- **Couples with**: `--targets-out`, `--runs`, `--blind`, `--include-tests`, `--include-op`, `--granularity`, `--embed-candidates`, `--per-element-select`, `--no-navigate`, `--no-refine`, `--hunt`, `--propose-from-priors`, `--show-prompt`, `-v`, all LLM flags; `--claim-chart --targets` reads its output; `--hof` runs it on every drafted claim.
- **Naming**: noun-verb, as `--claim-analyze`; "locate" because the output is places in the code and not a judgement about them.
- **Verified against**: `src/commands/claim-locate.js` (`_doClaimLocate`, `retrievePerElement`, `candidatesForElement`, `contentCandidatesForWords`, `LOCATE_DEFAULTS`), `src/argparse.js` (`claim_locate`)

#### `--targets-out <file>`

- **Does**: With `--claim-locate`, writes the located targets to `<file>`, one `file@symbol` per line under a `#` line naming the element it answers.
  - The file opens with a `#` provenance block: engine, model, index, the claim and a checksum of its text, the command, and a checksum of the targets.
  - Under `--runs` each target carries `Runs-found: N/n`; under `--embed-candidates` each carries which search surfaced it. Nothing is written when no target was found.
- **Good for**: Handing the targets to `--claim-chart --targets @<file>` with no hand-copying. The chart reports the provenance and says whether the file came from the same index and claim, and whether the targets were edited after the run.
- **Couples with**: `--claim-locate`, `--claim-chart --targets`, `--runs`, `--embed-candidates`, `--hof`.
- **Naming**: the `--targets` noun plus `-out`, as `--verdicts-out`.
- **Verified against**: `src/commands/claim-locate.js` (`buildTargetsFileBody`, `buildTargetsProvenance`, `targetsChecksum`)

#### `--runs <n>`

- **Does**: With `--claim-locate`, repeats the words-candidates-pick cycle `n` times and keeps every target any run proposed, never only those all runs agree on. Each target is tallied `Runs-found: N/n` in the targets file. The fees are `n` times one run's and are stated before any call. Above one run the cap of 24 targets binds: the least-voted are cut and the run says how many.
- **Good for**: Seeing which targets are firm and which appeared once. A single cloud run is one sample; in the measurement behind this option, identical runs lost one element's targets in 3 of 7.
- **Refused**: with `--hunt` and `--propose-from-priors`, which run a different cycle. On a local model it runs but warns: all runs share one process, so the counts show warm-up and not run-to-run variation.
- **Couples with**: `--claim-locate`, `--targets-out`, `--per-element-select`, `--embed-candidates` (the embedding is computed once), `--hof`.
- **Naming**: plain count noun.
- **Verified against**: `src/commands/claim-locate.js` (`_doClaimLocate`, `samplingLine`)

#### `--blind`

- **Does**: With `--claim-locate`, hides file paths and the codebase's identity from the model in the pick step, so the model chooses among bare symbol names. The words step never shows the codebase, with or without this option.
- **Good for**: Showing that a result was found from the claim and the index and not recalled, when the codebase is a public one the model may have memorised.
- **Couples with**: `--claim-locate`, `--hunt`, `--hof`.
- **Naming**: bare adjective, the experimental-design term.
- **Verified against**: `src/commands/claim-locate.js` (`buildSelectPrompt`, `compactNameList`)

#### `--per-element-select`

- **Does**: With `--claim-locate`, makes the pick step one model call per element in place of one call that sees every element's candidates together.
- **Good for**: Measurement, and local runs where a shorter target list is worth more than recall. Pooled is the default because it measured better at finding the decisive function: on one claim, per-element picking gave fewer and denser targets (on-crux share 25% to 53%) and found the decisive function in 3 of 6 runs against 5 of 5.
- **Couples with**: `--claim-locate`, `--runs`.
- **Naming**: says what changes (the selection) and its unit.
- **Verified against**: `src/commands/claim-locate.js` (`_doClaimLocate`, the measurement table in its comments)

#### `--no-navigate` and `--no-refine`

- **Does**: With `--claim-locate`, `--no-navigate` skips promoting the callees of verified picks to rows of their own, and `--no-refine` skips the one extra round offered for names that did not verify.
- **Good for**: Reading what the model's picks alone amount to, and comparing a run with and without what the index adds.
- **Couples with**: `--claim-locate`.
- **Naming**: `--no-X` negation form.
- **Verified against**: `src/commands/claim-locate.js` (`_doClaimLocate`, `LOCATE_DEFAULTS`), `src/argparse.js` (`no_navigate`, `no_refine`)

#### `--hunt`, `--no-hunt`, `--hunt-rounds <n>`, `--hunt-calls <n>`

- **Does**: With `--claim-locate`, replaces the fixed words-and-candidates search with one the model drives itself over several rounds: it may search the symbol table, list a class's members, ask for callers and callees, and read a function.
  - At most `--hunt-rounds` model turns (default 8) and `--hunt-calls` tool calls (default 24).
  - The report states the tool-call count and how the hunt ended, and a symbol the model names that appeared in none of its search results is rejected. `--no-hunt` turns the hunt off even when `--hunt` is given.
- **Good for**: Trying whether a model that can look around finds what one fixed search misses. Off by default: it has not been measured to be better.
- **Couples with**: `--claim-locate`, `--blind`, `--include-tests`. Refused with `--runs` above 1 and with `--embed-candidates`.
- **Naming**: the informal name the work went by ("scavenger hunt"), kept short.
- **Verified against**: `src/commands/claim-locate.js` (`runSymbolHunt`, `makeHuntTools`, `partitionSelections`, `HUNT_DEFAULTS`)

#### `--propose-from-priors`

- **Does**: With `--claim-locate`, the earlier path: the model is shown a profile of the codebase and names, from its own knowledge, the classes and methods it expects; CodeExam then verifies and navigates as on the default path.
- **Good for**: Comparison only. It works on a codebase the model has seen in training and has nothing to recall on confidential code.
- **Couples with**: `--claim-locate`. Refused with `--runs` above 1 and with `--embed-candidates`.
- **Naming**: says where the proposals come from.
- **Verified against**: `src/commands/claim-locate.js` (`buildProposePrompt`, `buildIndexProfile`)

#### `--include-op`

- **Does**: With `--claim-locate`, `--claim-chart` and `--claim-analyze`, admits pseudo-source (`.op` files: the strings dumped from binaries and, since 2026-12-29, a Windows binary's import and export tables as comments) as candidates. Left out by default.
- **Good for**: An index that is mostly or wholly extracted from binaries, where the pseudo-source is the only code there is.
- **Couples with**: `--claim-locate`, `--claim-chart`, `--claim-analyze`, `--embed-candidates`.
- **Naming**: `--include-X`, as `--include-tests`.
- **Verified against**: `src/argparse.js` (`include_op`), `src/commands/claim-locate.js` (`isPseudoSource` filter)

#### `--granularity <fine|coarse>`

- **Does**: Sets how the claim commands split a claim into elements when no `--elements` file is given: `fine` (default) or `coarse`. Any other value is refused.
- **Good for**: Matching the rows of a chart to the way a claim is being argued; `coarse` gives fewer, longer elements.
- **Couples with**: `--claim-locate`, `--claim-chart`, `--claim-analyze`, `--elements` (which supplies the split verbatim and overrides this).
- **Naming**: plain noun with an enumerated value.
- **Verified against**: `src/argparse.js` (`granularity`), `src/commands/claim-locate.js` (`splitClaimElements`)

#### `--embed-candidates [n]`

- **Does**: With `--claim-locate`, experimental and off by default (since 2026-11-29).
  - For each claim element as written, also offers the model's pick the `n` functions (default 8, at most 25) that `--semantic-search` lists first for that element: rows in order, from each the function it shows and then the next ones it prints under that row, three a row at most (since 2026-12-04; before that, one a row, which on 212 self-test claims left 35% of the functions the claims were written from behind another function of their group).
  - They are added after the candidates found by name, never in place of them; a function both searches found appears once.
  - The per-element lines say how many came from each search, the targets file marks each target with the search that surfaced it (`# Found-by: embedding only (rank 1 for this element; in m185 [file] air-gapped.js)`, `# Found-by: name and embedding (...)`), and the run ends with what the embedding added, how many of the model's picks came only from it, and how many of its functions were offered to half or more of the elements. No extra model call: the embedding model is local.
- **Good for**: Trying whether nearness of wording finds code the name search cannot, such as a function whose name carries none of the words a model would guess. One element's list can be reproduced with `ce --semantic-search "<the element>"`.
- **Measured** (2026-12-04, `docs/CODEEXAM_CLAIM_CHARTS_TESTS.md`): on 106 claims drafted from CodeExam's own code, 71 to 72% of the source functions reached with it against 65% without, two runs each, for about 9% more in model fees. On real claims: over the fourteen filings of `docs/claim-chart-agreement.md` the locator agreed with the litigants on 37 of 153 cited names with it against 27 without, the gain in 4 of 17 claim-and-index pairs and none losing; on claim 1 of the '101 against ExoPlayer 3 the embedding offered none of the places the reading runs named.
- **Not known**: whether the gain on real claims holds beyond those four pairs, and whether it helps with a local model. What is known against it: an embedding finds a claim's area of the code and does not tell one element's code from another's, so the elements of a claim may be offered the same functions; the closing line counts that.
- **Needs**: `--build-mechanisms` and `--build-embeddings` for the index. With either missing or behind the index it stops before any model call and prints the command to run. Refused with `--hunt` and `--propose-from-priors`, which do not retrieve candidates per element. Given without `--claim-locate` it says it does nothing there.
- **Couples with**: `--claim-locate`, `--embed-model` (which embeddings; the index's own by default, as `--semantic-search` chooses), `--include-tests`, `--runs` (the embedding is computed once and is the same for every run), `--targets-out`, `--cpu`.
- **Naming**: says what it adds (candidates) and from where (the embedding). An option and not a command of its own, so the same command with and without it can be compared; it is meant to become the default or be removed once measured.
- **Verified against**: `src/argparse.js` (`embed_candidates`), `src/commands/locate-embed.js`, `src/commands/claim-locate.js` (`withEmbeddingCandidates`, `buildTargetsFileBody`)

#### `--claim-analyze <claim>`

- **Does**: End-to-end patent claim analysis: extract terms → search → analyze top matches.
- **Where it sits**: the end-to-end form of the `--claim-search` path: the same whole-claim search, then a model's analysis of the top matches. The commands are compared in [`CODEEXAM_CLAIM_CHARTS.md`](CODEEXAM_CLAIM_CHARTS.md) ("How the claim commands fit together").
- **Good for**: The full claim-search-and-explain pipeline in one command.
- **Couples with**: all LLM flags, all multisect flags, `--exclude-tests` / `--no-tests` (since 2026-11-23: the TIGHT, BROAD and neighbourhood searches leave test, benchmark, mock and example files out; the per-element arm already holds tests back unless `--include-tests` is given).
- **Naming**: noun-verb.
- **Verified against**: `src/argparse.js` (`claim_analyze`)

#### `--claim-chart <claim>`

- **Does**: Build one claim chart: a row per claim element with a PRESENT / PARTIAL / ASSUMED / ABSENT finding and the cited code, from `--targets` or its own per-element retrieval. The chart prints as Markdown; `--chart-html <file>` writes the self-contained printable page, `--chart-md <file>` the chart as a Markdown file (one section per element, wrapped, no wide table; `--chart-md-layout table` writes the stdout table instead), `--verdicts-out <file>` the per-target verdicts either form re-renders from with `--chart-html-from <sidecar>` and no model.
- **Good for**: Reading a claim against a codebase element by element, with a citation per row a reader can check with `--extract`.
- **Where it sits**: step 3 of the recommended path when given `--targets @file` from `--claim-locate --targets-out`; without `--targets` it is the one-command form, which finds its own targets and is wider and less exact. The commands are compared in [`CODEEXAM_CLAIM_CHARTS.md`](CODEEXAM_CLAIM_CHARTS.md) ("How the claim commands fit together").
- **Couples with**: `--claim-locate` (which writes the `--targets` file), `--targets`, `--elements`, `--claim-family`, `--chart-notes`, `--chart-title`, `--chart-subtitle`, `--chart-format`, `--chart-md-layout`, `--include-tests`, `--include-op`, all LLM flags.
- **Naming**: noun-noun.
- **Verified against**: `src/argparse.js` (`claim_chart`)

#### `--targets <list>`

- **Does**: Names the code to chart, as `"file@function;file@function"` or `@targets.txt`. Without it, `--claim-chart` finds its own targets element by element.
- **Good for**: Charting the places `--claim-locate --targets-out` wrote, or a list you have edited.
- **Couples with**: `--claim-chart`, `--claim-locate`, `--targets-out`. `--targets-per-element` applies only without it.
- **Verified against**: `src/commands/claim-chart.js` (`parseTargets`, `doClaimChart`)

#### `--elements @file`

- **Does**: Takes the claim's elements from a file, one limitation per line, in place of CodeExam's own split. Lines starting with `#` are comments; `--claim-chart` carries them into the provenance header.
- **Good for**: Charting your own reading of the claim, and getting the same rows from every engine.
- **Couples with**: `--claim-chart`; `--synonymize` (one claim only); `--semantic-search @file` and `--embed-distance @file`, where the list is searched in place of the claim file.
- **Verified against**: `src/commands/claim-chart.js` (`doClaimChart`), `src/commands/claim-locate.js` (`parseElementsFile`), `src/commands/synonymize.js`, `src/commands/embed-distance.js` (`resolveQueries`), `src/commands/semantic-search.js`

#### `--targets-per-element <n>`

- **Does**: Sets how many ranked candidates per element are analysed when `--claim-chart` finds its own targets. The default is 3. The total is capped by `--max-retrieved-targets` (default 30); the file-concentration and whole-claim targets are added on top of it.
- **Good for**: Trading cost against depth of search.
- **Couples with**: `--claim-chart` without `--targets`, `--max-retrieved-targets`, `--whole-claim-targets`.
- **Verified against**: `src/commands/claim-chart.js` (`resolveTargetBudget`, `perElementTargetsWithStats`)

#### `--claim-family`

- **Does**: Charts an independent claim and every dependent beneath it, from claims text with numbered claims. A dependent inherits its parent's rows and verdicts, and only the rows it adds or narrows are judged. The root is the first claim unless `--claim-number <n>` names another independent claim.
- **Good for**: Charting a claim set for the cost of the root claim plus the differences.
- **Couples with**: `--claim-chart`, `--claim-number`, `--verdicts-out`. The dependents have their own cost check; if it declines, the root is charted alone. On an input with no second numbered claim there are no dependents, and a line on stderr says so (since 2026-12-26).
- **Verified against**: `src/commands/claim-chart.js` (`chartScope`, `chartFamily`, `doClaimChart`)

#### `--no-callees`

- **Does**: Sends the model each target function without the bodies of the functions it calls. By default those direct callees are included.
- **Good for**: Shorter prompts, for example on a local model with a small context. The model may then guess what a callee does.
- **Couples with**: `--claim-chart`.
- **Verified against**: `src/commands/claim-chart.js` (`doClaimChart`, `collectCalleeBodies`)

#### `--scope-note <text>`

- **Does**: Prints your statement once above the chart, for example that the index is one component of a larger claimed system. It changes no verdict. A chart re-rendered with `--chart-html-from` does not carry it.
- **Couples with**: `--claim-chart`, `--chart-html`, `--chart-md`.
- **Verified against**: `src/commands/claim-chart.js` (`doClaimChart`, `replayChartHtml`, `replayChartMarkdown`)

#### `--whole-claim-targets <n>`

- **Does**: After the per-element targets are chosen, searches the symbol table and function bodies with the claim's own content words and adds up to `<n>` of the best hits as extra targets (default 5; `0` turns it off). Hits already chosen are not added twice. The added rows are attributed to the "whole claim" arm.
- **Good for**: Finding code that uses the claim's literal vocabulary when the words a model predicted for each element miss it.
- **Couples with**: `--claim-chart`, only when `--targets` is not given. `--include-tests`, `--include-op`. Its targets are on top of `--max-retrieved-targets`, and each one is another model call.
- **Verified against**: `src/commands/claim-chart.js` (`doClaimChart`, `wholeClaimArm`)

#### `--concentration-targets <n>`

- **Does**: When two or more elements have candidates in one file that contributed no target, adds that file's best-ranked hit. At most `<n>` targets are added this way (default 3; `0` turns it off).
- **Good for**: A file that several elements point to, where no single element ranks it high enough to be picked.
- **Couples with**: `--claim-chart`, only when `--targets` is not given. Its targets are on top of `--max-retrieved-targets`.
- **Verified against**: `src/commands/claim-chart.js` (`perElementTargetsWithStats`)

#### `--max-retrieved-targets <n>`

- **Does**: Caps the targets picked element by element (default 30). That number is normally `--targets-per-element` times the number of elements. When the cap stops the selection, the chart says `BUDGET-LIMITED` and how many targets were wanted. The whole-claim, concentration and drill-down targets are added on top and do not count against it.
- **Good for**: Lowering the number of model calls for a quick chart, or raising it for a long claim.
- **Couples with**: `--claim-chart` without `--targets`; `--targets-per-element`, `--whole-claim-targets`, `--concentration-targets`.
- **Verified against**: `src/commands/claim-chart.js` (`resolveTargetBudget`, `perElementTargetsWithStats`, `doClaimChart`)

#### `--dep-synonyms`, `--no-dep-synonyms`

- **Does**: `--dep-synonyms` lets dependent claims that narrow an element add their more specific words to the search for that parent element. It is off by default. `--no-dep-synonyms` states the default, and wins if both are given.
- **Couples with**: `--claim-chart`. It has an effect only when the claim text holds more than one numbered claim.
- **Verified against**: `src/commands/claim-chart.js` (`doClaimChart`)

#### `--verdicts-out <file>`

- **Does**: Writes a JSON file with each analyzed target's verdict per element, in analysis order, which elements nominated it and at what rank, the dropped targets, and the run's engine, index and command line. Facts computed after the merge (for example the groups of connected targets) are added to the same file, and with `--claim-family` a `family` block.
- **Good for**: Re-rendering the chart later with no model, or comparing merge rules on the same verdicts.
- **Couples with**: `--claim-chart`, `--claim-family`; `--chart-html-from` reads the file.
- **Verified against**: `src/commands/claim-chart.js` (`doClaimChart`)

#### `--chart-html <file>`, `--chart-md <file>`, `--chart-md-layout <layout>`, `--chart-html-from <sidecar>`

- **Does**: Write the chart to files, and re-render it later.
  - `--chart-html` writes a printable HTML page with the findings in full and no external assets to load.
  - `--chart-md` writes a Markdown file, also with full findings.
  - `--chart-md-layout` sets that file's form: `stacked` (default, a wrapped section per element) or `table` (the table printed to stdout).
  - `--chart-html-from` rebuilds either file or both from a `--verdicts-out` sidecar, with no model and no index. The output is marked as re-rendered.
- **Good for**: Handing a reader a chart to print, or changing title, layout or notes without paying for or re-rolling the verdicts.
- **Couples with**: `--claim-chart`, `--verdicts-out`, `--chart-format`, `--chart-title`, `--chart-subtitle`, `--chart-notes`. `--chart-html-from` needs `--chart-html`, `--chart-md` or both.
- **Verified against**: `src/commands/claim-chart.js` (`doClaimChart`, `chartMdLayoutFrom`, `doChartHtmlFrom`), `src/index.js`

#### `--chart-format <format>`

- **Does**: Chooses the HTML page layout: `full` (default, the detailed evidentiary page) or `brief` (two columns, claim language and evidence, landscape). The verdicts are the same in both. An unknown value is refused before any model call.
- **Couples with**: `--chart-html`, with `--claim-chart` or `--chart-html-from`. It does not change the Markdown file.
- **Verified against**: `src/commands/claim-chart.js` (`chartFormatFrom`, `renderChartHtml`)

#### `--chart-title <text>`, `--chart-subtitle <text>`

- **Does**: Set the title and subtitle of the written chart, both the HTML page and the `--chart-md` file. The default title is "Claim chart — " and the index name. The default subtitle is the claim's first line on the HTML page; the Markdown file has none.
- **Good for**: Naming the patent and the product on a page someone else will read.
- **Couples with**: `--chart-html`, `--chart-md`, `--chart-html-from`.
- **Verified against**: `src/commands/claim-chart.js` (`doClaimChart`, `doChartHtmlFrom`, `replayChartHtml`, `replayChartMarkdown`)

#### `--chart-notes <file>`

- **Does**: Appends the file's text to the chart as a separate "Examiner's notes" section. It does not change rows, verdicts or coverage. A missing or empty file stops the run before any model call.
- **Good for**: Adding your own commentary, also after the run by way of `--chart-html-from`.
- **Couples with**: `--claim-chart`, `--chart-html`, `--chart-md`, `--chart-html-from`.
- **Verified against**: `src/commands/claim-chart.js` (`doClaimChart`, `doChartHtmlFrom`)

#### `--targets-note <text>`

- **Does**: Add a line of your own under "Target provenance" in a claim chart's record of the run, saying where the targets came from. Changes no verdict.
- **Good for**: A chart whose targets were chosen by hand or by an earlier run, which CodeExam cannot know.
- **Couples with**: `--claim-chart`, `--targets`.
- **Verified against**: `src/commands/claim-chart.js`

#### `--hof`

- **Does**: The self-test, "huffing our own fumes", in one process (hof-cli-command, 2026-11-09; `scripts/hof.mjs` was the subprocess form from 2026-11-03 and stays until a parity run retires it): draft a pseudo-claim from every candidate group of the index (`--pseudo-claims --candidates`, then `--claims-only` with `--min-rank 0`, so a `--rank` tag is reported and never a floor), locate each draft with `--claim-locate --targets-out`, and score the drafter's grounded anchors against the located targets on the ladder of `scripts/anchor-recall.mjs`: function, class, file or miss per anchor; exact, near or elsewhere per target.
  - Needs `--llm <provider>` or `--model <gguf>`.
  - Every report, on the terminal and in `hof_report.md`, ends with a fixed "How to read this" footer under ten lines: the rungs and the target classes defined, the rank tag as information and never a floor, what a match is not (files by basename; a documentation or constant anchor reaches file at most), and what HOF is not (a round trip from a claim written from the code is no expectation for a real patent claim, whose gap is register, [`describe-reach.md`](describe-reach.md)).
- **The preflight**: the grouper runs (no model), the command prints the group count, the model calls to come (one draft per group, two calls per locate run times `--runs`, and under `--synonymize-with` one rewrite per limitation, six per claim until the drafts exist) and their projected cost through the $2 claims guard, labelled an estimate from per-call sizes (the drafter projects its own exact figure before its first call), and stops above the guard unless `--force` (`CE_CLAIMS_COST_GUARD=<usd>` raises it); `--limit N` caps the groups, `--filter <text>` narrows them as `--mechanisms <filter>` does, `--dry-run` prints the plan with each step's equivalent `ce` command and calls nothing.
- **Where the files go**: `<index>/hof/<yymmdd-HHMM>/`, beside the index as `mechanisms.json` and `embeddings/` are.
  - Why there: the drafts paraphrase the code and the anchors name its functions. A run on code under a protective order is therefore itself PO material and belongs where the index is ([`SOURCE_CODE_PROTECTIVE_ORDERS.md`](SOURCE_CODE_PROTECTIVE_ORDERS.md)'s inventory).
  - The files: `cand.lst` (and `cand_firstN.lst` under `--limit`), `claims.txt` and `claims.txt.anchors.json`, `claim_N.txt` (and `claim_N.orig.txt` when synonymized), `locate_N.txt`, `logs/<step>.txt`, `pseudo_claims.md`, `hof_report.md` and `hof_report.json`.
  - `--hof-out <dir>` puts them elsewhere. An index loaded from a `.zip` is refused without it, since its cache is deleted.
- **What the number means**: without `--synonymize-with` the claims are located in the drafter's own words, the easier case, and the report's header says so; with `--synonymize-with <provider|gguf>` a second engine rewrites every draft through `--synonymize`'s machinery with the anchors withheld (one call per limitation, counted in the preflight, each claim re-joined one limitation per line so the locator splits it as drafted), and the report names drafter, synonymizer and locator.
- **Reproducing a step**: Each step is echoed as the `ce` command it is the equivalent of, with its output in `logs/`, so any step can be reproduced by hand; the index loads once.
- **A retried locate run**: A locate run whose selections do not parse (the locator's `No symbol selections were parseable` exit, no targets written) is run once more before the row reads `[claim-locate failed]`: a claim located on the second run reads `[retried]` in the table and the report, both runs stand in the Commands block and in `logs/` (`3-locate-N.retry.txt`), and the plan says the retry is outside the projection (hof-locate-retry-once, 2026-11-09; on the first full run two of 212 claims exited that way, a third of the miss rung).
- **The console** carries the run's story and nothing else (hof-console-progress-lines, 2026-11-09; the first full run echoed every step's whole output, 69,035 lines for 212 claims): the `hof:` lines, the preflight, each step's `$ ce …` echo and one result line under it (`  → exit 0, 21.1s`, with the step's own `# actual cost` line when it printed one, and on a failure the step's last line, such as `No symbol selections were parseable.`), then the table and the footer; every step's full output is in `logs/<step>.txt`, and `--verbose` echoes it all.
  - `> file` keeps everything but the preflight's own lines, which go to stderr as every claims command's do; `2>&1` keeps those too.
- **Reusing drafted claims**: `--claims <claims.txt>` skips drafting and locates an existing claims file (its sidecar beside it), so the same drafts can be located by a second model and the reports compared.
- **No tool or button**: Not an MCP tool and not a GUI button: a run is long and costs money.
- **Good for**: Seeing, on your own index, how well CodeExam's claim features find their way back from a claim to the code it was written from, and reading the ladder rung by rung; comparing two engines on the same drafts; the rewritten-vocabulary test the drafter's own words cannot give.
- **Couples with**: `--llm` / `--model`, `--synonymize-with`, `--limit`, `--filter`, `--rank`, `--form-rules`, `--claim-class`, `--blind`, `--runs`, `--include-tests`, `--claims`, `--hof-out`, `--dry-run`, `--force`, `--ndx`. `scripts/hof-stage1.mjs --index-path <dir>` reads the runs under `<index>/hof/` for the #359 feasibility check.
- **Naming**: the test's own name, as the pages call it; `--hof-out` rather than `--out`, which `--harness-out` holds.
- **Verified against**: `src/argparse.js` (`hof`, `hof_out`, `synonymize_with`, `limit`, `hof_claims`), `src/index.js`, `src/commands/hof.js` (`doHof`, `hofOptions`, `synonymizeClaim`), `src/core/hof.js` (`runDirFor`, `preflightCalls`, `planLines`, `renderMarkdown`, `HOW_TO_READ`)

#### `--top-n <n>`

- **Does**: How many of the top-ranked functions the model analyzes (default 6).
- **Couples with**: `--claim-analyze`, `--multisect-analyze`.
- **Verified against**: `src/commands/analyze.js` (`claimAnalyzeTopN`)

#### `--neighbourhood <n>` (also spelled `--neighborhood`)

- **Does**: After the first search, the `<n>` top-ranked files are searched again for functions with fewer of the terms required (default 10; 0 turns this off).
- **Good for**: A function that holds too few of the terms to be found across the whole index and is in a file that ranks well. The default is one measured point, not a tuned value.
- **Couples with**: `--claim-analyze`.
- **Verified against**: `src/commands/analyze.js` (`claimNeighbourhoodN`)

#### `--multisect-analyze <terms>`

- **Does**: Search for functions matching multisect terms, analyze top hits with LLM.
- **Good for**: When you have terms already (not a patent claim) and want the analyze pipeline.
- **Couples with**: same as `--multisect-search` plus LLM flags; `--exclude-tests` / `--no-tests` leave test files out of the search (since 2026-11-23) and the closing Tip says how many of the index's files that is.
- **Naming**: noun-verb, parallels `--claim-analyze`.
- **Verified against**: `src/argparse.js` (`multisect_analyze`)

#### `--file-analyze <filepath>`

- **Does**: Analyze an entire source file with LLM.
- **Good for**: File-level summarization (especially with `--mask-all` for confidentiality).
- **Couples with**: LLM flags, `--mask-all`.
- **Naming**: parallels other `*-analyze` forms.
- **Verified against**: `src/argparse.js` (`file_analyze`)

#### `--analyze-model <path.gguf>` *(deprecated)*

Deprecated alias for `--model`. Continues to work; sets `args.analyze_model` and (if `args.model` not already set) populates `args.model`. Use `--model` instead.

- **Verified against**: `src/argparse.js` (`analyze_model`)

#### `--with <text>` (alias: `--context-text`)

- **Does**: Context text for `--analyze` (patent claim, description, etc.). Supports `@file.txt` syntax.
- **Good for**: Asking "what does this function do *in relation to this thing*?" — the analyze prompt becomes context-aware.
- **Couples with**: `--analyze`, others.
- **Naming**: very terse preposition (`--with`). *(rationale: reads naturally — "analyze X with Y".)*
- **Verified against**: `src/argparse.js` (`analyze_context`)

#### `--mask-all`

- **Does**: Strip comments and mask string contents before sending to LLM.
- **Good for**: Confidentiality — avoiding sending verbatim source to a cloud LLM in litigation contexts.
- **Couples with**: any `*-analyze` command.
- **Naming**: imperative verb-pronoun.
- **Verified against**: `src/argparse.js` (`mask_all`)

#### `--line-numbers`

- **Does**: Include source line numbers in the LLM prompt.
- **Good for**: When the LLM's response needs to reference specific lines.
- **Couples with**: `*-analyze` commands.
- **Naming**: bare noun-noun.
- **Verified against**: `src/argparse.js` (`line_numbers`)

#### `--claim-text <text>`

- **Does**: Patent claim text for `--claim-analyze` (or `@file.txt`). Distinct code path from `--with`.
- **Good for**: Feeding the claim-analyze pipeline specifically. Where `--with` sets `args.analyze_context` (consumed by the general `--analyze` flow), `--claim-text` sets `args.claim_text` (consumed by the claim-analyze flow at `src/commands/analyze.js:1236`). They look interchangeable from a user perspective but route to different downstream code.
- **Couples with**: `--claim-analyze`.
- **Naming**: noun-noun. First-class flag — earlier framing as "deprecated alias for --with" was wrong; the two flags have distinct consumers.
- **Verified against**: `src/argparse.js` (`claim_text`)

#### `--with-digest`

- **Does**: Prepend `--digest` output (static-analysis facts) to the `--analyze` prompt.
- **Good for**: A/B testing the effect of CodeExam-provided context on local-LLM analysis quality. Composable with `--with`, `--mask-all`.
- **Couples with**: `--analyze`, `--with`, `--mask-all`.
- **Naming**: composer prefix `--with-X`.
- **Verified against**: `src/argparse.js` (`with_digest`)

#### `--timeout <minutes>`

- **Does**: Stop an `--overview-by-ai` run after `<minutes>` (default 20). No other command reads it.
- **Couples with**: `--overview-by-ai`.
- **Verified against**: `src/index.js`

### Cloud engines: keys and models

#### `--openai-key <key>`, `--openai-model <id>`, `--gemini-key <key>`, `--gemini-model <id>`

- **Does**: Set the API key and model id for the OpenAI (ChatGPT) and Gemini engines, on the command line and in the GUI server. A key not given this way comes from `--api-key`, then `OPENAI_API_KEY` or `GEMINI_API_KEY`, then `openai.txt` / `openai_key.txt` or `gemini.txt` / `gemini_key.txt` in the current directory. The default models are `gpt-5.1` (which `CE_OPENAI_MODEL` can change) and `gemini-2.5-flash`.
- **Couples with**: `--llm`, `--api-key`, `--air-gapped` (no key is used). `--gui` passes all four to the server (the two Gemini ones since 2026-12-31; before, it refused them).
- **Verified against**: `src/core/llm-runner.js` (`cloudDescriptor`, `resolveCloudKey`), `src/core/providers.js`, `src/index.js`, `src/server.js`, `src/core/server-args.js`

#### `--claude-model <id>`

- **Does**: Sets the Claude API model. Without it, most commands use `CLAIM_SEARCH_MODEL`, then `claude-sonnet-4-6`. `--ask-ai` and the command-line AI overview read `CE_AI_OVERVIEW_MODEL` instead of `CLAIM_SEARCH_MODEL`.
- **Couples with**: `--llm claude`; `--claim-search`, `--analyze`, `--claim-chart`, `--pseudo-claims` and the other commands that call Claude; `--gui`, which passes it to the server. The GUI's AI overview uses it when the request names no model (since 2026-12-26; before, it read only `CE_AI_OVERVIEW_MODEL`, so it could run a different model from the Chat beside it). A local GGUF file is `--model`, not this.
- **Verified against**: `src/core/llm-runner.js` (`cloudDescriptor`), `src/commands/analyze.js`, `src/commands/claim.js`, `src/commands/ask.js`, `src/index.js`, `src/server.js`

### Local model settings

#### `--context-size <n>`

- **Does**: The context size to try first when loading a local GGUF model. If it cannot be allocated, smaller sizes are tried from 16384, 8192, 4096 and 2048; the default first try is 16384. `--overview-by-ai` tries the size asked for and then each of those sizes below it (since 2026-12-26; before, it went from the size asked for straight to 8192).
- **Good for**: Giving a tool-calling run more room when there is enough video memory.
- **Couples with**: `--model` and every command that runs a local model (claim, analyze, `--ask-ai`, `--overview-by-ai`, `--gui`); `--flash-attention`.
- **Verified against**: `src/core/llm-runner.js` (`ggufContextLadder`), `src/core/ai-overview-local.js` (`runAiOverviewLocal`), `src/commands/ask.js` (`loadLocalHolder`), `src/server.js`

#### `--flash-attention`

- **Does**: Turns on flash attention when the local model's context is created. Off by default; the runtime treats it as experimental and results may differ numerically.
- **Good for**: Fitting a larger model or context on the same card. Use the same setting in runs you mean to compare.
- **Couples with**: `--model`, `--context-size`, `--gui`. No effect on cloud engines.
- **Verified against**: `src/core/llm-runner.js` (`ggufContextOptions`), `src/commands/ask.js`, `src/core/ai-overview-local.js`, `src/server.js`

#### `--live-today-date`

- **Does**: Lets the chat template of a local model put the current date into the system prompt. By default the date is pinned, so the same command does not change from day to day. Only the templates that carry a date are affected.
- **Couples with**: `--model` with the claim, analyze, `--overview-by-ai` and `--ask-ai` commands (`--ask-ai` since 2026-12-26; before, it dropped the option and always pinned the date). `--gui` refuses it. `--reproducible` does not cover the date.
- **Verified against**: `src/core/llm-runner.js` (`chatSessionOptions`), `src/core/ai-overview-local.js`, `src/core/chat-runner.js`, `src/commands/ask.js`

#### `--local-reasoning <on|off>`

- **Does**: Controls whether a local thinking model reasons before it answers. `off` sets `CE_DISABLE_LOCAL_REASONING`, which turns reasoning off in a Gemma 4 chat wrapper and discourages thoughts in a Qwen one; `on` clears the variable, even if it was set in the environment. Without the option the variable is left as it is, so reasoning is on unless the variable says otherwise; any other value is refused.
- **Good for**: A local model that spends its whole output budget on reasoning and returns no answer or a cut-off one.
- **Couples with**: `--model <gguf>` (only local models are affected), `--describe` (warns when a Gemma 4 model runs with reasoning on), `--gui`.
- **Verified against**: `src/argparse.js` (`parseArgs`), `src/core/llm-runner.js` (`CE_DISABLE_LOCAL_REASONING`), `src/core/mechanisms-describe.js`

### Overview, and Overview by AI

#### `--overview-by-ai` (alias: `--overview-by-AI`)

- **Does**: Has a model call CodeExam's tools over the index and write a prose orientation to stdout; progress goes to stderr. The engine is Claude by default, OpenAI or Gemini with `--llm`, or a local GGUF with `--model`. The time limit is 20 minutes, set by `--timeout <minutes>` or `CE_AI_OVERVIEW_TIMEOUT_MS`.
- **Good for**: A readable first description of a codebase, when `--overview`'s lists are not enough.
- **Couples with**: `--claude-model` (or `CE_AI_OVERVIEW_MODEL`), `--llm`, `--model`, `--grounding`, `--max-budget-usd`, `--no-cost`, `--context-size`, `--multi-index`, `--air-gapped` (local engine only).
- **Verified against**: `src/index.js`, `src/core/ai-overview.js` (`runAiOverview`), `src/core/ai-overview-local.js` (`runAiOverviewLocal`)

#### `--grounding <mode>`

- **Does**: Sets how far the model may go beyond the code. `grounded` (default) keeps to what the tools show; `augmented` allows general knowledge; `attributed` allows it and asks for it to be marked. Any other value is refused by both commands (by `--ask-ai` since 2026-12-26; before, it ran as `grounded` without a word).
- **Couples with**: `--overview-by-ai`, `--ask-ai`.
- **Verified against**: `src/index.js`, `src/commands/ask.js` (`doAskAi`), `src/core/ai-overview.js` (`aiOverviewPrompt`)

#### `--cost`, `--no-cost`

- **Does**: After an `--overview-by-ai` run, stderr shows the estimated dollars and token counts for a cloud engine, or the output token count for a local one. This is shown by default, so `--cost` changes nothing; `--no-cost` leaves it out.
- **Couples with**: `--overview-by-ai`.
- **Verified against**: `src/index.js`, `src/argparse.js`

#### `--max-budget-usd <amount>`

- **Does**: A spending limit for a cloud `--overview-by-ai` run. The run stops with an error once the summed estimated cost passes it. The default is $5, or `CE_OVERVIEW_MAX_BUDGET`; the option wins over the variable.
- **Good for**: Capping what a run on a large index can cost.
- **Couples with**: `--overview-by-ai`. No effect with a local `--model`.
- **Verified against**: `src/index.js`, `src/core/ai-overview.js` (`runAiOverview`)

### Pseudo-claims

#### `--pseudo-claims <anchors>`

- **Does**: Drafts one illustrative "pseudo patent claim" per group of anchors, from the anchored source. Anchors are `file@func;file@func` (one claim) or `@anchors.lst` (one anchor per line, a `# Label` line starting a new claim); a `path@L10-20` line range is also accepted. An anchor that does not resolve to exactly one place is dropped with a message. With no model, or with `--dry-run`, it prints the evidence packs and drafts nothing.
- **Good for**: Seeing what a mechanism in the code would look like written in claim form. The output carries a caveat that it is not legal advice and not an admission; the full guide is [`CODEEXAM_PSEUDO_CLAIMS.md`](CODEEXAM_PSEUDO_CLAIMS.md).
- **Couples with**: `--llm` / `--model`, `--cpu`, `--air-gapped`, `--temperature` (default 0), `--candidates`, `--filter` (with no anchors, drafts from the matching candidate groups), `--min-rank`, `--pack-fill`, `--pack-budget`, `--pseudo-out`, `--dry-run`, `--show-prompt`, `--force` (past the claims cost guard).
- **Verified against**: `src/commands/pseudo-claims.js` (`doPseudoClaims`, `collectAnchorGroups`, `resolveGroup`), `src/index.js`

#### `--pseudo-out <file>`

- **Does**: Writes the pseudo-claims artifact to `<file>` as UTF-8 instead of printing it, and prints one line with the claim and anchor counts.
- **Couples with**: `--pseudo-claims`. It also applies to a dry run.
- **Verified against**: `src/commands/pseudo-claims.js` (`doPseudoClaims`)

### Pseudo-claims: candidate groups

#### `--candidates <file>`

- **Does**: Groups the index's functions into candidate mechanisms without a model and writes them to `<file>` as an anchors list; `-` or `.` prints to stdout. The argument is a file name, not a count. When `--llm` or `--model` is also given, it goes on to draft claims from the same groups, with or without `--pseudo-claims`.
- **Good for**: Choosing what to draft: delete the groups you do not want, then run `--pseudo-claims @<file>`.
- **Couples with**: `--pseudo-claims`, `--filter` (keeps groups whose label or purpose matches), `--rank`, the grouping options below. Under `--claims-loop` it names that command's input list instead, and nothing is written to it.
- **Verified against**: `src/commands/pseudo-claims.js` (`doEmitCandidates`, `computeCandidateGroups`, `doPseudoClaims`), `src/commands/claims-loop.js` (`_doClaimsLoop`), `src/index.js`

#### `--ground-truth <file>`

- **Does**: Scores the candidate groups against a hand-written anchors list and prints average recall and precision with a line per group, in place of writing candidates.
- **Good for**: Development: checking whether a change to the grouper or its options moved the groups closer to a hand-made answer.
- **Couples with**: `--candidates` (no file is written), `--group-by` and the other grouping options. `--filter` is ignored here. It also runs when given without `--candidates`.
- **Verified against**: `src/commands/pseudo-claims.js` (`doEmitCandidates`, `computeCandidateGroups`), `src/core/mechanism-grouper.js` (`scoreGrouping`), `src/index.js`

#### `--group-by <mode>`

- **Does**: `multi` (default) groups by name tokens, classes, commands and file headers. `concept` groups by name tokens only, as a baseline. Any other value is refused (since 2026-12-26; before, it was read as `multi` without a word).
- **Couples with**: `--candidates`. Under `concept` the file, command, string-literal and body-match options have no effect.
- **Verified against**: `src/commands/pseudo-claims.js` (`computeCandidateGroups`), `src/core/mechanism-grouper.js` (`groupMechanisms`, `conceptSeededGroups`, `multiSeedGroups`)

#### `--group-max <n>`

- **Does**: Splits a candidate group of more than `<n>` functions into sub-groups by the name tokens of its members (default 15; `0` turns splitting off). Members that fit no sub-group go to a `/ other` group. Command (`[cmd]`) groups are never split, and a group that will not divide is kept whole and named in the file header.
- **Good for**: Getting more of each group's functions cited by the claim drafted from it. It does not control how long the claim is.
- **Couples with**: `--candidates`.
- **Verified against**: `src/core/mechanism-grouper.js` (`GROUPER_DEFAULTS`, `groupMechanisms`, `splitOversizedGroup`)

#### `--include-vendored`

- **Does**: Keeps third-party subtrees in candidate discovery. By default a folder is left out when it has its own package manifest, is not the whole index, has at least three files with copyright headers, and one holder has at least half of those. The exclusions are named in the candidates file.
- **Good for**: A codebase where the rule excluded code that is in fact the project's own.
- **Couples with**: `--candidates`. The index is unchanged, and search still sees the excluded files.
- **Verified against**: `src/core/mechanism-grouper.js` (`detectVendoredSubtrees`, `enumerateFuncs`)

#### `--file-seed`, `--no-file-seed`

- **Does**: Control the per-file groups. By default, a file that opens with a comment describing the module seeds a group from the functions no earlier rule took (labelled `/ rest` when some were taken). `--file-seed` drops the comment requirement but takes only files of at most 20 candidate functions, at least half of them still ungrouped. `--no-file-seed` makes no file groups and overrides `--file-seed`.
- **Good for**: `--file-seed` for a codebase without file header comments; it is noisy on large C/C++ trees.
- **Couples with**: `--candidates`.
- **Verified against**: `src/core/mechanism-grouper.js` (`multiSeedGroups`, `GROUPER_DEFAULTS`), `src/commands/pseudo-claims.js` (`computeCandidateGroups`)

#### `--use-docs`

- **Does**: Experimental. Lets terms from documentation files compete for the name-token seeds; off by default.
- **Good for**: A project whose feature names appear in its documents more than in its code. It can also crowd out useful code terms.
- **Couples with**: `--candidates`.
- **Verified against**: `src/core/mechanism-grouper.js` (`gatherConcepts`)

#### `--no-catalog-seed`, `--catalog-seed`, `--catalog-max <n>`

- **Does**: Control the command groups (`[cmd]`): a command-line option's handler and what it calls, to two levels, at most 40 functions. They are made by default and `--no-catalog-seed` turns them off. `--catalog-seed` is accepted and does nothing. `--catalog-max` caps the number of command groups (default 24; `0` removes the cap), taking commands with the most callees first; the candidates file header says how many were not evaluated.
- **Good for**: Raising `--catalog-max` on a program with many commands. The command rule makes no groups on a codebase with no command-line options.
- **Couples with**: `--candidates`.
- **Verified against**: `src/core/mechanism-grouper.js` (`multiSeedGroups`, `GROUPER_DEFAULTS`), `src/commands/pseudo-claims.js` (`computeCandidateGroups`)

#### `--literal-seed`, `--body-match-seed`

- **Does**: Two extra grouping rules, both off by default. `--literal-seed` groups still-ungrouped functions that share a rare string literal. `--body-match-seed` retries a concept term that matched too few function names by looking for it in function bodies, and drops a term found in more than 16 functions.
- **Good for**: A feature spread over several files whose function names do not show the connection.
- **Couples with**: `--candidates`.
- **Verified against**: `src/core/mechanism-grouper.js` (`multiSeedGroups`, `GROUPER_DEFAULTS`)

#### `--doc-anchors`

- **Does**: Adds matching documentation sections to each candidate group as `path@L<a>-<b>` anchors, at most two per group. Sections are picked from the indexed text files by word matches with the group's label and members. Off by default.
- **Good for**: Giving the drafter the prose that describes a mechanism along with its code, when the project has documentation in the index.
- **Couples with**: `--candidates`, `--rank`, and the in-memory candidates of `--pseudo-claims --filter`.
- **Verified against**: `src/commands/pseudo-claims.js` (`renderCandidates`, `doEmitCandidates`), `src/core/mechanism-grouper.js` (`docAnchorsForGroup`)

#### `--rank`

- **Does**: Asks a model (`--llm` or `--model`) to score each candidate group's exploration priority, then writes the candidates tagged `[P..]` and sorted highest first. No group is dropped or merged and the anchors are unchanged. The score is a quick guess at where to look first, not a judgment of novelty or worth.
- **Good for**: Ordering a long candidate list before editing it, or before drafting with a `--min-rank` floor.
- **Couples with**: `--candidates <file>` (without a file name, or without `--candidates`, the ranked list goes to stdout), `--min-rank`, `--force` (the cost guard), `--hof`. With `--pseudo-claims`, `--rank` emits the ranked candidates and drafts nothing; draft in a second run from the file.
- **Verified against**: `src/commands/pseudo-claims.js` (`doEmitCandidates`, `doPseudoClaims`), `src/index.js`

### Pseudo-claims: drafting

#### `--min-rank <0-3|P0-P3>`

- **Does**: Drafts only the groups whose `[P..]` rank tag is at or above this level. When the list has tags the default is `P2`; untagged groups are always drafted, and `0` drafts everything. Any other value is refused.
- **Good for**: Spending drafting calls on the higher-ranked part of a list written with `--candidates --rank`.
- **Couples with**: `--pseudo-claims`, `--rank`.
- **Verified against**: `src/commands/pseudo-claims.js` (`parseMinRank`, `filterGroupsByMinRank`, `doPseudoClaims`)

#### `--pack-fill <even|first>`, `--pack-budget <chars>`

- **Does**: Set how much source goes into each group's evidence pack.
  - `--pack-budget` is the total per group (default 24,000 characters).
  - When the anchors do not fit, `even` (default) gives each the same share, never under 600 characters; `first` takes them in order, up to `--pack-anchor` characters each (default 8,000), and omits the rest.
  - A budget smaller than `--pack-anchor` is refused, so a `--pack-budget` under 8,000 needs a lower `--pack-anchor` too.
- **Good for**: Giving a cloud model with a large context more of the code.
- **Couples with**: `--pseudo-claims`, `--pack-anchor`, `--dry-run`, `--show-prompt`.
- **Verified against**: `src/commands/pseudo-claims.js` (`packBudgetFromArgs`, `buildPack`), `src/argparse.js` (`pack_fill` check)

#### `--pack-anchor <chars>`

- **Does**: Sets the most characters one anchor may take in a group's evidence pack. The default is 8,000. It must be a positive integer no larger than `--pack-budget`.
- **Good for**: Showing a long function more fully to an engine with a large context.
- **Couples with**: `--pseudo-claims`, `--pack-budget` (the total for a group), `--pack-fill`. When the pack is filled evenly, each anchor keeps a floor of 600 characters that this option does not change.
- **Verified against**: `src/commands/pseudo-claims.js` (`packBudgetFromArgs`, `buildPack`)

#### `--no-pack-constants`

- **Does**: Leaves out of each evidence pack the module-level constants that the group's functions name, such as prompts, rule lists and regex tables. By default they are added as `file@L<start>-<end>` anchors.
- **Couples with**: `--pseudo-claims`.
- **Verified against**: `src/commands/pseudo-claims.js` (`resolveGroup`, `doPseudoClaims`)

#### `--no-anchors-reask`

- **Does**: Turns off the second call for a missing ANCHORS block. By default, when a reply is complete but has no such block, CodeExam asks the model once more for the block alone. A reply cut off by the output limit is not asked again.
- **Good for**: Holding a run to one call per draft.
- **Couples with**: `--pseudo-claims`. No effect with `--claim-schema`, which does not use this path.
- **Verified against**: `src/commands/pseudo-claims.js` (`draftGroupText`, `doPseudoClaims`)

#### `--shape-profile <name>`

- **Does**: Chooses the population of real claims that drafts are compared with: `litigated` (default), `ai-ml` or `randpat`. The profile's mechanism-element and dependent figures go into the drafting prompt, and each draft's shape is scored against the profile. System and apparatus drafts under `litigated` use its system/apparatus variant.
- **Good for**: Drafting from AI/ML code with AI/ML claims as the comparison, or comparing with all-art independent claims.
- **Couples with**: `--pseudo-claims`, `--claim-class`, `--claim-schema`, `--triage`.
- **Verified against**: `src/commands/pseudo-claims.js` (`SHAPE_PROFILES`, `shapeTargetLines`, `classProfile`, `doTriage`), `src/argparse.js`

#### `--form-rules <mode>`

- **Does**: Chooses the drafting rules in the prompt. `current` (default) asks for antecedent basis, a purpose preamble, no example inside an element, and allows a closing "whereby" clause. `2026-10` keeps only the antecedent-basis and no-example rules.
- **Good for**: Drafting the same groups with and without the two newer rules to compare the results.
- **Couples with**: `--pseudo-claims`, `--hof`, `--show-prompt`.
- **Verified against**: `src/commands/pseudo-claims.js` (`formRulesText`, `buildPseudoClaimSys`), `src/commands/hof.js`

#### `--claim-class <class>`

- **Does**: Sets the statutory class of the drafts: `method` (default), `system`, `apparatus`, `crm` (computer-readable medium), `auto`, `both` or `all`. `auto` picks method, system or apparatus for each group by a fixed rule on its names and wording. `both` drafts method and system, and `all` drafts method, system or apparatus, and crm, so these two cost two and three times the calls.
- **Couples with**: `--pseudo-claims`, `--shape-profile`, `--claim-schema`, `--hof`.
- **Verified against**: `src/commands/pseudo-claims.js` (`classesForMode`, `expandClassMirrors`), `src/core/claim-class.js` (`pickClaimClass`)

#### `--claim-schema`

- **Does**: Experimental. The model fills a claim object under a schema and CodeExam writes the claim text from it, with anchors attached to each element. A draft that fails a hard check is asked for again, up to two more times.
- **Good for**: Getting the element-to-anchor pairing from the model itself instead of matching it afterwards.
- **Couples with**: `--pseudo-claims`, `--claim-class`, `--shape-profile`, `--claims-only` (the sidecar keeps the object), `--show-prompt`.
- **Verified against**: `src/commands/pseudo-claims.js` (`doPseudoClaims`), `src/core/claim-schema.js`, `src/core/llm-runner.js` (`draftCloud`)

### Pseudo-claims: output and triage

#### `--include-evidence-pack`

- **Does**: Appends to each drafted claim the evidence pack it was drafted from. By default the pack is left out of the output; the model receives it either way, and `--dry-run` always shows it.
- **Good for**: Checking what the model saw when a draft looks wrong.
- **Couples with**: `--pseudo-claims`, `--pseudo-out`.
- **Verified against**: `src/commands/pseudo-claims.js` (`doPseudoClaims`)

#### `--pseudo-claims-chart`

- **Does**: Shows each drafted claim as a chart, one row per element or step with its grounded citations, in place of the flat list of anchors. No effect on a `--dry-run`.
- **Couples with**: `--pseudo-claims`.
- **Verified against**: `src/commands/pseudo-claims.js` (`doPseudoClaims`)

#### `--claims-only <file>`

- **Does**: Also writes the drafted independent claims to `<file>`, one per line under a `#` comment header, and their grounded anchors to `<file>.anchors.json`. Drafted dependents are not in the claims file; they are in the sidecar. It is refused when no claims were drafted (`--dry-run` or no model).
- **Good for**: Passing drafts to `--synonymize`, `--triage` or a later location test, which the readable artifact does not suit.
- **Couples with**: `--pseudo-claims`, `--synonymize`, `--triage`, `--hof`.
- **Verified against**: `src/commands/pseudo-claims.js` (`writeClaimsOnly`)

#### `--triage <sidecar>`

- **Does**: Reads an `.anchors.json` sidecar from `--claims-only` and sorts its claims into KEEP, REVIEW and DROP with a named reason for each, using fixed rules. It writes `<base>_triage.md`, `<base>_keep.txt` and `<base>_keep.txt.anchors.json` beside the input. It needs no index and no model, and DROP means "look at the others first".
- **Good for**: Deciding what to read first after a large drafting run.
- **Couples with**: `--claims-only` (which writes the input), `--shape-profile`; `--synonymize` and `--claim-chart` can read the KEEP file.
- **Verified against**: `src/commands/pseudo-claims.js` (`doTriage`), `src/core/pseudo-claim-triage.js`, `src/index.js`

### Synonymizing a claim

#### `--synonymize <claim>`

- **Does**: Has a model rewrite a claim's wording away from the words a programmer would use, one call per limitation, keeping the element split.
  - It takes `@file` or inline text (inline text needs a space and more than 30 characters) and never reads an index.
  - It reports how much of the original vocabulary survived and warns if a rewrite splits into a different number of elements.
  - A file with one claim per line is rewritten claim by claim, in order.
- **Good for**: Testing retrieval on code whose answers are known, without the claim sharing the code's words. To move wording toward the code, use `--embed-distance --toward-code`.
- **Couples with**: `--llm` / `--model`, `--synonymize-out`, `--claims-per-line`, `--single-claim`, `--elements` (one claim only), `--granularity`, `--temperature`, `--show-prompt`, `--force`.
- **Verified against**: `src/commands/synonymize.js` (`doSynonymize`, `claimArgProblem`, `detectClaims`), `src/index.js`

#### `--synonymize-out <file>`

- **Does**: Writes the rewritten text to `<file>`, under a `#` header that records engine, source and vocabulary overlap, instead of printing it. A single claim is written one limitation per line; a set of claims is written one claim per line.
- **Good for**: Feeding the result back: a single claim through `--elements`, a set of claims into `--synonymize` or a retrieval run.
- **Couples with**: `--synonymize`.
- **Verified against**: `src/commands/synonymize.js` (`doSynonymize`)

#### `--claims-per-line`, `--single-claim`

- **Does**: Override how `--synonymize` reads its input. Without them, a file is read as several claims if it carries the one-claim-per-line format marker, or if it has two or more lines that each look like a whole claim. `--claims-per-line` reads every line as a claim. `--single-claim` reads the whole input as one claim, and also skips the check that refuses a `--pseudo-claims` report as input. Giving both is an error.
- **Good for**: `--claims-per-line` for a hand-made claims file; `--single-claim` for a claim that looks like several.
- **Couples with**: `--synonymize`.
- **Verified against**: `src/commands/synonymize.js` (`doSynonymize`, `detectClaims`, `artifactProblem`)

### HOF self-test

#### `--hof-out <dir>`

- **Does**: Sets the folder for a `--hof` run's files. The default is `<index>/hof/<yymmdd-HHMM>/`. It is required when the index is a `.zip`.
- **Couples with**: `--hof`.
- **Verified against**: `src/commands/hof.js` (`doHof`), `src/core/hof.js` (`runDirFor`)

#### `--synonymize-with <engine>`

- **Does**: Has a second engine rewrite each drafted claim before it is located, with the anchors withheld, one call per limitation. `<engine>` is a provider name (`claude`, `chatgpt`, `gemini`) or a path to a `.gguf`. The report names drafter, synonymizer and locator.
- **Good for**: A harder self-test. Without it, claims are located in the drafter's own words, and the report says so.
- **Couples with**: `--hof`, `--claims`.
- **Verified against**: `src/commands/hof.js` (`hofOptions`, `synonymizerArgs`, `synonymizeClaim`)

#### `--limit <n>`

- **Does**: Drafts and locates only the first `<n>` candidate groups of a `--hof` run. `<n>` must be a positive integer. By default all groups are used.
- **Good for**: A cheap trial run before paying for the whole index.
- **Couples with**: `--hof` only; `--filter`, `--rank`, `--dry-run`. It cannot be combined with `--claims`.
- **Verified against**: `src/commands/hof.js` (`hofOptions`, `doHof`), `src/core/hof.js` (`limitCandidates`)

#### `--claims <claims.txt>`

- **Does**: Makes `--hof` skip drafting and locate the claims of an existing run. The sidecar `<claims.txt>.anchors.json` must be beside the file.
- **Good for**: Locating the same drafts with a second model and comparing the two reports.
- **Couples with**: `--hof`, `--synonymize-with`. It cannot be combined with `--rank`, `--limit` or `--filter`.
- **Verified against**: `src/commands/hof.js` (`hofOptions`, `doHof`)

### Claims loop

#### `--claims-loop <chart.md>`

- **Does**: Takes a pseudo-claims chart and, for each claim, has a model analyze functions of its candidate group and fills the chart's cells from the PRESENT and PARTIAL results. It also runs a term search per claim and counts how often the hits fall in the claim's own group. It writes `<chart>_looped.md`, with claims that match poorly listed under "Needs redraft".
- **Good for**: Filling the empty cells of a drafted chart, and finding drafts that do not lead back to their code.
- **Couples with**: `--candidates <cand.lst>` (required: the list the chart was drafted from), `--llm` / `--model` (required), `--loop-k`, `--sponge-t`, `--loop-save-analyses`, `--loop-redraft`, `--exclude-tests`, `--show-prompt`, `--force`.
- **Verified against**: `src/commands/claims-loop.js` (`doClaimsLoop`), `src/index.js`

#### `--loop-k <n>`

- **Does**: Sets how many functions of a claim's group are analyzed (default 3; a value that is not a whole number of 1 or more is refused, since 2026-12-26; before, `0` was read as 3). The function named in the group label comes first. The rest are ordered by how many of the claim's words their name and source share.
- **Couples with**: `--claims-loop`.
- **Verified against**: `src/commands/claims-loop.js` (`doClaimsLoop`, `pickAnchors`)

#### `--sponge-t <n>`

- **Does**: A function that turns up in the searches of more than `<n>` claims is treated as a "vocabulary sponge" and left out of the agreement count (default 2; a value that is not a whole number of 1 or more is refused, since 2026-12-26; before, `0` was read as 2).
- **Couples with**: `--claims-loop`.
- **Verified against**: `src/commands/claims-loop.js` (`doClaimsLoop`, `detectSponges`)

#### `--loop-save-analyses`

- **Does**: Saves each raw function analysis as a text file in `<chart>_looped_analyses/`.
- **Good for**: Checking a filled cell against the model's own reasoning.
- **Couples with**: `--claims-loop`.
- **Verified against**: `src/commands/claims-loop.js` (`doClaimsLoop`)

#### `--loop-redraft`

- **Does**: Gives one redraft cycle to each claim that has an ABSENT element or is flagged "needs redraft". The model keeps the wording of supported elements and rewrites the absent ones to describe the analyzed code. The redraft is analyzed again and kept only if element coverage is strictly better; the original claim is quoted in the output.
- **Couples with**: `--claims-loop`. It has its own cost check before the redraft calls (`--force`, `CE_CLAIMS_COST_GUARD`).
- **Verified against**: `src/commands/claims-loop.js` (`doClaimsLoop`, `redraftTriggered`)

### Claim analysis, line numbers and the cost guard

#### `--no-per-element`, `--per-element-n <n>`

- **Does**: Control the second search arm of `--claim-analyze`, which searches element by element and adds candidates to the whole-claim top matches. `--no-per-element` turns it off. `--per-element-n <n>` sets how many candidates it adds (default one per claim element, at most 12; `0` turns it off).
- **Good for**: Raising `<n>` for a long claim, since an element whose code is never analyzed is reported ABSENT. Turning the arm off saves its model calls.
- **Couples with**: `--claim-analyze`, when it searches; not when a function is named as the target. `--granularity`.
- **Verified against**: `src/commands/analyze.js` (`_addPerElementMatches`, `perElementBudget`)

#### `--no-line-numbers`

- **Does**: Sends source to the model without line numbers on the three paths that number it by default: `--claim-analyze`, `--multisect-analyze` and `--analyze` with `--with`. Plain `--analyze` and `--file-analyze` are unnumbered already, unless `--line-numbers` is given.
- **Good for**: Saving prompt tokens. The prompts on these paths still ask for line citations, so any line number the model then gives cannot be trusted.
- **Couples with**: `--claim-analyze`, `--multisect-analyze`, `--analyze --with`.
- **Verified against**: `src/commands/analyze.js` (`wantsLineNumbers`, `doAnalyze`)

#### `--force`

- **Does**: Sends a cloud-model run even when its projected cost is over the guard. For `--analyze` and `--file-analyze` the guard is $0.50 (`CE_ANALYZE_COST_GUARD`). For the claim commands, `--describe`, `--synonymize` and `--toward-code` it is $2 (`CE_CLAIMS_COST_GUARD`). Local models have no guard.
- **Couples with**: `--analyze`, `--file-analyze`, `--claim-analyze`, `--claim-chart`, `--claim-locate`, `--claims-loop`, `--hof`, `--pseudo-claims` (and `--rank`), `--synonymize`, `--describe`, `--toward-code`.
- **Verified against**: `src/commands/analyze.js` (`_analyzeCostBlock`), `src/core/llm-runner.js` (`claimsCostGate`)

---

## EXTENDED EXTRACTION

#### `--follow-calls` *(deprecated)*

Deprecated alias for `--deep 1`. Continues to work; post-parse, sets `args.deep = '1'` when used. Use `--deep [N]` instead — same behavior with explicit depth control.

- **Verified against**: `src/argparse.js` (`follow_calls`)

#### `--deep [N]`

- **Does**: With `--extract`, also dump source of callees N levels deep (default: 1).
- **Good for**: Getting a function plus its dependencies in one extraction — useful for LLM prompts that need full context. Deeper N follows the call chain N levels.
- **Couples with**: `--extract`. Canonical form post-batch-#1; `--follow-calls` is a deprecated alias equivalent to `--deep 1`.
- **Naming**: bare adjective. Subsumed the older `--follow-calls` flag.
- **Verified against**: `src/argparse.js` (`deep`)

#### `--comments-only [target]`

- **Does**: Two forms. **Standalone**: `--comments-only <target>` prints just the comments inside the named target (function / class / file), organized as a map. **Modifier** (legacy): `--extract X --comments-only` shows only full-line comments from the extracted function's body. The two coexist; the flag's type is `optional_value` so it accepts an arg or stands alone with `--extract`.
- **Good for**: Reading a function's intent without its implementation (legacy modifier form). Generating a "map" or "recipe" view of a class or file — per-method or per-top-level-declaration subtitles with comments indented under each, useful as documentation prep or to verify whether code's own comments form a coherent guide to its behavior (standalone form, target-aware).
- **Couples with**: `--extract` (modifier form). `--digest --verbose` (alternative: inline the same comments inside the digest). The standalone form dispatches via the same `buildDigest` target-classifier as `--digest`.
- **Naming**: same flag name serves both forms; behavior differentiated by arg presence.
- **Parser note**: a function's comments-only output depends on which lines the parser recorded as part of the function. JSDoc comments *immediately before* the function declaration are typically included by tree-sitter but may be excluded by the regex parser. Output is faithful to whatever the parser recorded.
- **Tag distinction**: each comment line is tagged by kind — `// ` for line comments, `/**` for JSDoc blocks (both multi-line `/** ... */` and single-line `/** foo */`), and `/* ` for regular non-JSDoc block comments. JSDoc visibility in the output is useful for spotting the structured intent of methods at a glance when reading a class/file as a map.
- **JSDoc attribution (class / file)**: a JSDoc block (or any contiguous comment block) immediately preceding a method or top-level declaration is attributed to that method/decl in the output instead of falling under `(class scope)` / `(file scope)`.
  - The renderer walks backward from each method's `startLine` through contiguous comment-occupied lines (using a `commentLines` line-set the extractor exposes on the digest) and extends the method's effective start to the top of the block.
  - Walk-backward is capped at the previous method's `endLine + 1`, so attribution never overshoots.
- **Verified against**: `src/argparse.js` (`comments_only`)

### Native binaries

#### `--extract-js-from-binary <path>`

- **Does**: Detects which bundler produced a native binary and writes the embedded JavaScript to a directory. Only Bun standalone executables are supported; any other file ends with an error. It needs no index.
- **Good for**: Getting source out of an installed program so that `--build-index` can index it.
- **Couples with**: `--output-dir`.
- **Verified against**: `src/commands/extract_js_from_binary.js` (`doExtractJsFromBinary`), `src/index.js`

#### `--output-dir <dir>`

- **Does**: Sets where `--extract-js-from-binary` writes its files. The default is `<binary name without extension>.extracted` in the current directory.
- **Couples with**: `--extract-js-from-binary` only.
- **Verified against**: `src/commands/extract_js_from_binary.js` (`doExtractJsFromBinary`)

#### `--inspect-binary <target...>`

- **Does**: Prints a short report on each native binary: file format, signing, framework or bundler signatures, strings that hint at the source (paths, git SHAs, GitHub URLs, compiler versions), PE imports and exports, and PDB presence. Targets are paths, quoted globs or `@filelist`; symlinks are followed and directories skipped. It needs no index.
- **Good for**: A first look at an unknown binary before deciding whether to extract from it.
- **Couples with**: `--verbose` (all imports and all hint matches).
- **Verified against**: `src/commands/inspect_binary.js` (`doInspectBinary`, `_resolveInputPaths`, `_inspectOne`), `src/index.js`

---

## DEDUP / DUPLICATES

#### `--dupefiles <n>`

- **Does**: Top N duplicate file groups by SHA1 hash.
- **Good for**: Identical file detection across an index (vendored libraries, copy-pasted modules).
- **Couples with**: `--max-results`.
- **Naming**: bare noun.
- **Verified against**: `src/argparse.js` (`dupefiles`)

#### `--func-dupes <n>`

- **Does**: Top N exact-duplicate function groups (SHA1 body hash).
- **Good for**: Identical function detection within the index.
- **Couples with**: `--max-results`.
- **Naming**: abbreviated noun-noun.
- **Verified against**: `src/argparse.js` (`func_dupes`)

#### `--near-dupes <n>`

- **Does**: Top N near-duplicate function groups (same name+size, different body).
- **Good for**: Finding functions that *should* be the same but drifted.
- **Couples with**: same as `--func-dupes`.
- **Naming**: parallels `--func-dupes`.
- **Verified against**: `src/argparse.js` (`near_dupes`)

#### `--struct-dupes <n>`

- **Does**: Top N structural dupe groups (same structure, different names/values).
- **Good for**: Cross-codebase function similarity detection — finds functions whose shape matches even after rename / refactor.
- **Couples with**: `--show-funcstring`, `--struct-diff`, `--struct-diff-all`, `--show-sources`, `--cross-source-only`.
- **Naming**: abbreviated `struct-` prefix.
- **Verified against**: `src/argparse.js` (`struct_dupes`)

#### `--show-funcstring [name|hash]`

- **Does**: Show the structural funcstring for a function (by name or hash). Bare flag falls back to struct-dupes results.
- **Good for**: Reading the structural fingerprint of a specific function.
- **Couples with**: `--struct-dupes`, `--funcstr-hashes`.
- **Naming**: verb-noun.
- **Verified against**: `src/argparse.js` (`show_funcstring`)

#### `--struct-diff <name>`

- **Does**: Show word-hole differences between structural dupe variants.
- **Good for**: When you've found a structural dupe group and want to see what differs.
- **Couples with**: `--struct-dupes`.
- **Naming**: parallels `--struct-dupes`.
- **Verified against**: `src/argparse.js` (`struct_diff`)

#### `--struct-diff-all <n>`

- **Does**: One-line diff summaries for top N structural dupe groups.
- **Good for**: High-level overview of all dupe-group differences.
- **Couples with**: `--show-sources`, `--cross-source-only`.
- **Naming**: same family.
- **Verified against**: `src/argparse.js` (`struct_diff_all`)

#### `--show-sources`

- **Does**: With `--struct-diff-all` / `--string-call-diff-all`, list each variant's filepath:line so cross-codebase matches are visible.
- **Good for**: Disambiguating which source each variant came from in cross-codebase analysis.
- **Couples with**: `--struct-diff-all`, `--string-call-diff-all`.
- **Naming**: imperative verb-noun.
- **Verified against**: `src/argparse.js` (`show_sources`)

#### `--cross-source-only`

- **Does**: With `*-diff-all`, filter to clusters whose members span 2+ distinct sources.
- **Good for**: Hiding within-project duplicates to focus on cross-project matches.
- **Couples with**: `--struct-diff-all`, `--string-call-diff-all`.
- **Naming**: hyphenated boolean.
- **Verified against**: `src/argparse.js` (`cross_source_only`)

#### `--string-call-dupes <n>`

- **Does**: Top N groups of functions sharing an EXACT string-call fingerprint (distinctive string literals + called-name tokens).
- **Good for**: Semantic-signature matching even when structure has been reshaped (bundlers/minifiers).
- **Couples with**: `--string-call-diff-all`, `--show-sources`, `--cross-source-only`.
- **Naming**: compound `string-call-` prefix.
- **Verified against**: `src/argparse.js` (`string_call_dupes`)

#### `--string-call-diff-all <n>`

- **Does**: Detailed string-call dupe output.
- **Good for**: Detailed view of the matches that `--string-call-dupes` summarizes.
- **Couples with**: `--show-sources`, `--cross-source-only`.
- **Naming**: parallels `--struct-diff-all`.
- **Verified against**: `src/argparse.js` (`string_call_diff_all`)

#### `--cmp-string-call-dupes <score>`

- **Does**: Jaccard SIMILARITY comparison (fuzzy). Finds cross-source function pairs whose fingerprints overlap by score ≥ `<score>`.
- **Good for**: Deobfuscating bundled code against its source libraries.
- **Couples with**: `--fingerprint-work`, `--fingerprint-ref`, `--fingerprint-min-tokens`, `--show-tokens`, `--load-fingerprints`.
- **Naming**: `--cmp-X` prefix for "compare".
- **Verified against**: `src/argparse.js` (`cmp_string_call_dupes`)

#### `--notable-funcstr-matches <n>`

- **Does**: Top N "notable funcstring matches": groups of functions sharing a structural funcstring whose members are surprising (different names and/or distant file paths).
- **Good for**: Finding cross-codebase function reuse with surprising rename patterns.
- **Couples with**: `--nf-min-lines`, `--nf-min-surprise`, `--nf-sort`, `--nf-tight`, `--filter`.
- **Naming**: long descriptive name. The `--nf-*` modifier flags use an abbreviated namespace — see Couplings.
- **Verified against**: `src/argparse.js` (`notable_funcstr_matches`)

#### `--nf-min-lines <n>` / `--nf-min-surprise <f>` / `--nf-sort <peak|mean|lines>` / `--nf-tight`

- **Does**: Modifier flags for `--notable-funcstr-matches`. `--nf-min-lines` filters by minimum function size; `--nf-min-surprise` filters by peak threshold; `--nf-sort` chooses ranking; `--nf-tight` uses stricter structural hashing.
- **Good for**: Tuning the notable-funcstr search to a specific corpus or use case.
- **Couples with**: `--notable-funcstr-matches` (only meaningful in combination).
- **Naming**: abbreviated `nf-` namespace.
- **Verified against**: `src/argparse.js` (`nf_min_lines`, `nf_min_surprise`, `nf_sort`, `nf_tight`)

#### `--funcstr-hashes <min-lines>`

- **Does**: Dump one tab-separated row per function ≥ `<min-lines>` long: `struct_hash, body_hash, lines, name, filepath`. Quiet, header-less output meant for piping.
- **Good for**: Cross-index funcstring intersection via shell pipelines (`awk`, `sort`, `join`).
- **Couples with**: `--fh-tight`. Independent of the index modifications; pure data dump.
- **Naming**: noun-noun.
- **Verified against**: `src/argparse.js` (`funcstr_hashes`)

#### `--fh-tight`

- **Does**: With `--funcstr-hashes`, use the stricter structural hash.
- **Good for**: Comparison with results from `--nf-tight` etc. when consistency of hashing strictness matters.
- **Couples with**: `--funcstr-hashes`.
- **Naming**: abbreviated `fh-` namespace.
- **Verified against**: `src/argparse.js` (`fh_tight`)

#### `--fingerprint-min-tokens <n>`

- **Does**: With `--cmp-string-call-dupes` / `--build-fp-renames`, reject functions with fingerprint sizes below `<n>`.
- **Good for**: Avoiding false positives from tiny-fingerprint functions where random overlap can score high.
- **Couples with**: `--cmp-string-call-dupes`, `--build-fp-renames`.
- **Naming**: long descriptive form.
- **Verified against**: `src/argparse.js` (`fingerprint_min_tokens`)

#### `--fingerprint-work <pattern>` / `--fingerprint-ref <pattern>`

- **Does**: Scope the work side / ref side of fingerprint comparisons by source-label pattern.
- **Good for**: Restricting cross-source comparisons to specific reference libraries.
- **Couples with**: `--cmp-string-call-dupes`, `--build-fp-renames`.
- **Naming**: parallels — `work` and `ref` (reference) sides.
- **Verified against**: `src/argparse.js` (`fingerprint_work`, `fingerprint_ref`)

#### `--show-tokens`

- **Does**: With `--cmp-string-call-dupes`, display the shared tokens for each match.
- **Good for**: Auditing why a fingerprint match scored high.
- **Couples with**: `--cmp-string-call-dupes`.
- **Naming**: imperative verb-noun.
- **Verified against**: `src/argparse.js` (`show_tokens`)

#### `--build-fp-renames [score]` (alias: `--build-fingerprint-renames`)

- **Does**: Generate `_FP_` rename-map entries for cross-source fingerprint matches above score `<score>` (default: 0.8).
- **Good for**: Adding fingerprint-derived renames to an existing rename map.
- **Couples with**: `--dry-run`, `--fp-classes`, `--clean-fp`, `--fingerprint-min-tokens`, `--load-fingerprints`, `--fingerprint-work`, `--fingerprint-ref`.
- **Naming**: parallels `--build-rename-map`.
- **Verified against**: `src/argparse.js` (`build_fp_renames`)

#### `--dry-run`

- **Does**: With `--build-fp-renames`, show what would be written without modifying `rename_map.json`.
- **Good for**: Preview before commit. Universal Unix idiom.
- **Couples with**: `--build-fp-renames`.
- **Naming**: standard idiom.
- **Verified against**: `src/argparse.js` (`dry_run`)

#### `--fp-classes`

- **Does**: With `--build-fp-renames`, also propose CLASS renames by aggregating method-level matches.
- **Good for**: Whole-class renaming when individual method matches concentrate within one class.
- **Couples with**: `--build-fp-renames`.
- **Naming**: abbreviated `fp-` namespace, parallel with `--nf-*`, `--fh-*`.
- **Verified against**: `src/argparse.js` (`fp_classes`)

#### `--save-fingerprints <path>`

- **Does**: Compute fingerprints on the current index and write them to a portable JSON file.
- **Good for**: Building a library of `.fp.json` reference files for cross-codebase comparison without re-indexing.
- **Couples with**: independent (operates on an existing index, writes out).
- **Naming**: verb-noun.
- **Verified against**: `src/argparse.js` (`save_fingerprints`)

#### `--load-fingerprints <path>...`

- **Does**: Load a previously-saved fingerprints file. Repeatable.
- **Good for**: Comparing against multiple library `.fp.json` files in one run.
- **Couples with**: `--cmp-string-call-dupes`, `--build-fp-renames`.
- **Naming**: parallels `--save-fingerprints`. **Notable**: when combined with `--build-fp-renames`, each loaded file is copied into the index's `fingerprints/` subdirectory — see Couplings.
- **Verified against**: `src/argparse.js` (`load_fingerprints`)

#### `--clean-fp`

- **Does**: With `--build-fp-renames`, strip existing `_FP_` suffixes from `rename_map.json` before emitting new ones.
- **Good for**: Backing out a noisy `_FP_` pass without hand-editing.
- **Couples with**: `--build-fp-renames`.
- **Naming**: abbreviated `fp` namespace.
- **Verified against**: `src/argparse.js` (`clean_fp`)

#### `--fc-common-df <n>`

- **Does**: With `--funcstr-corpus <files>` (which classifies this index's functions against `--funcstr-hashes` output from other products): a function is COMMON when its structure is in at least `<n>` other products (default 5).
- **Couples with**: `--funcstr-corpus`, `--fc-rare-df`, `--exclude-corpus`.
- **Verified against**: `src/commands/dedup.js`, `src/core/funcstr-corpus.js`

#### `--fc-rare-df <n>`

- **Does**: With `--funcstr-corpus`: a function is RARE-SHARED when its structure is in at most `<n>` other products (default 2). Between the two thresholds it is counted as "mid".
- **Couples with**: `--funcstr-corpus`, `--fc-common-df`.
- **Verified against**: `src/commands/dedup.js`, `src/core/funcstr-corpus.js`

### Funcstring corpus

#### `--funcstr-corpus <files>`

- **Does**: Reads one or more `--funcstr-hashes` output files (comma-separated) and classes this index's functions by how many other products have the same structure: COMMON, mid, RARE-SHARED, or NOVEL (not in the corpus). Each `=== <name> ===` section is a product; a file without headers counts as one product. The smallest function size in the corpus is used for this index too. COMMON and RARE-SHARED functions are listed, 25 each unless `-v`.
- **Good for**: Separating common boilerplate from rare structure shared with a particular product.
- **Couples with**: `--fc-common-df`, `--fc-rare-df`, `--exclude-corpus`, `--verbose`.
- **Verified against**: `src/commands/dedup.js` (`doFuncstrCorpus`), `src/core/funcstr-corpus.js` (`loadFuncstrCorpus`, `classifyAgainstCorpus`)

#### `--exclude-corpus <s>`

- **Does**: Drops every corpus product whose name contains `<s>` (case-sensitive) before counting, and prints which were dropped.
- **Good for**: Leaving out the target's own family, so that only other products count.
- **Couples with**: `--funcstr-corpus`.
- **Verified against**: `src/commands/dedup.js` (`doFuncstrCorpus`), `src/core/funcstr-corpus.js` (`loadFuncstrCorpus`)

---

## CONTENT ANALYSIS

#### `--command-catalog`

- **Does**: List CLI options, commands, switch/case branches, API routes, and GUI actions discovered in the codebase.
  - **`--filter TEXT`** (since 2026-12-26) keeps the rows that hold TEXT anywhere in the row, any case: a name, a description, a handler function, a route, a file.
    - So `--command-catalog --filter /api/extract` prints the route and every control that sends it, and `--filter renderSource` prints the controls that function handles.
    - A section header then reads `GUI Actions (3 of 205 match "extract")`; a section with no match is not printed, and when nothing matches one line says so.
    - The match is made on the row in full, so text that the default view cuts still counts. Before that date `--filter` was ignored here.
  - **`-v`** (since 2026-12-26) prints a command's description and a control's label whole. Without it a description is cut at 60 characters and a label at 70, and the cut is marked `…` (a label's with `...`); before that date a description was cut with no mark, so a cut string looked whole.
  - GUI actions are the page's controls as its markup declares them: buttons, inputs, selects and links that carry an id or a `data-*` name, and any element a script attaches a listener to by id.
  - Each row gives the label a user sees, the code name and kind, and the script line that handles the control (`→`) or merely reads it (`used at`). Controls a script creates are not listed.
  - Reading a GUI row (since 2026-12-26), left to right:
    - the label, then the id and kind, with `disabled` when the markup says so;
    - `→` the page code that handles it: its file and line, with a function name when one was found for this control. A function passed to a listener by name is named. A function read from the first call in the handling code is named unless four or more controls share it (a list renderer, a pane switch); the function a `case` sits in is not named, since it handles every control alike;
    - `⇒` the route that code sends. `(in f)` when the route is sent from a function the handler calls; `(via api.x)` when the path is built by a member of an object and not written out;
    - `also ⇒` a second route the same code sends, and a third; `(+N more)` beyond that. These are the other routes in the handler's own code, and the routes of a function that the code holding the first route calls as a statement of its own (a send function that streams through a helper). A function passed as a callback, called inside one, or declared inside another function runs on a later event and is not counted. Which of the routes a given run sends is not read;
    - `⇒ one of N routes (in f)` when the handler calls a function that sends several different routes, a loader that switches on what is open: which one is not known from the code, and none is picked;
    - `→` what the route calls on the server, and the route's file and line. A route made by a factory, `routes['/api/x'] = make('listX', …)`, shows that call as written; the string is not looked up as a function;
    - in brackets, where the control is defined.
  - A step that was not found is said: `(no handler found)`, `(no route found)`, `(no such route found in the index)`. `(no route found)` means only that no route was within two calls of the handler. It does not mean the control stays in the page.
  - What is read for the joins: a script inline in the HTML as well as a script file; a control fetched through a one-line helper (`const $ = (id) => document.getElementById(id)`); a listener attached in a loop over a literal list of ids; routes written as members of an object (`async "/api/x"(input) {`, `'/api/x': handler`) as well as `app.get('/api/x'`; a tool declared with a name and a description, joined to the method, `case` or comparison in the same directory that runs it.
  - A page that builds its paths from short names is followed through the object that builds them. A member that calls `fetch` with a path template whose first hole is its own first parameter (`` `/api/${endpoint}` ``) is a sender; a member such as `stats: (p) => api.get('stats', p)` builds `/api/stats`; a call `api.stats(` then sends it. The join is made only when the built path is a route in the catalog and the object is declared under that name in the same directory tree. Not followed: a member that does more than one call, a path put together over several statements, an import under another name.
  - The **API Routes** rows name what each route calls. A function that a quarter or more of a file's routes call (four at least) is left out as plumbing, so a row may name nothing.
  - The first line counts commands as the sections below it do: `80 commands, 44 other switch/case values`. Before 2026-12-26 it gave their sum as "commands".
  - HTML is not indexed by default, so for a web GUI build the index with `--add-extensions .html,.htm`; without it the section lists only names a script mentions and ends with a note saying the HTML was not read.
- **Good for**: Understanding the command surface of an unfamiliar codebase. Especially useful in reverse-engineering bundled tools.
- **Couples with**: `--filter`.
- **Naming**: noun-noun.
- **Verified against**: `src/argparse.js` (`command_catalog`)

#### `--string-table [filter]` (alias: `--strings`)

- **Does**: Show frequently-occurring string literals. Optional filter (substring or `/regex/flags`).
- **Good for**: Surfacing the literal vocabulary of a codebase — often a navigation signal (error messages, URLs, etc.).
- **Couples with**: `--max-results`, `--filter`.
- **Naming**: noun-noun primary; `--strings` alias for typing convenience.
- **Verified against**: `src/argparse.js` (`string_table`)

#### `--breadcrumbs`

- **Does**: Show telemetry / trace markers and event categories.
- **Good for**: Understanding observability surface (telemetry calls, log levels, event categories).
- **Couples with**: `--verbose` (expands per-function rollup), `--filter`. Known noisy on small / non-telemetry corpora — see issue #47.
- **Naming**: metaphorical noun.
- **Verified against**: `src/argparse.js` (`breadcrumbs`)

#### `--prompt-catalog` (alias: `--prompts`)

- **Does**: Detect and display all LLM prompts in the codebase (system prompts, `getSystemPrompt`, `systemPrompt:` properties, `role:"system"` messages, `build*Prompt` functions). Full text, no truncation.
- **Good for**: Auditing how an LLM-using codebase prompts the model — useful for reverse-engineering Claude Code, identifying jailbreak vectors, AI-safety analysis.
- **Couples with**: independent.
- **Naming**: noun-noun primary; `--prompts` alias for typing.
- **Verified against**: `src/argparse.js` (`prompt_catalog`)

#### `--file-bookends [N]`

- **Does**: Show the first N and last N lines of each file (default N=20). Entry points in minified bundles are almost always at the top or tail of the file.
- **Good for**: Quick head+tail view of files in an index, with renames applied. Useful for bundle analysis.
- **Couples with**: `--filter`, `--include-path`.
- **Naming**: metaphorical noun.
- **Verified against**: `src/argparse.js` (`file_bookends`)

#### `--bundle-seams [FILE]`

- **Does**: For minified/bundled JS files, detect the esbuild module wrapper pattern and list each original-source module's line range, kind (ESM/CJS), and a content preview.
- **Good for**: Splitting a single huge bundled file into virtual sub-files for analysis.
- **Couples with**: `--seam-verbose`, `--filter`, `--include-path`, `--exclude-path`.
- **Naming**: noun-noun.
- **Verified against**: `src/argparse.js` (`bundle_seams`)

#### `--seam-verbose`

- **Does**: With `--bundle-seams`, also scan each module body for leaked source paths and license headers.
- **Good for**: Module-to-original-package attribution when bundlers leak hints (paths starting with `node_modules/...`, license comments).
- **Couples with**: `--bundle-seams`.
- **Naming**: descriptive.
- **Verified against**: `src/argparse.js` (`seam_verbose`)

#### `--digest <target>`

- **Does**: Print a structured digest of a unit of code. Target-aware — auto-detects what `<target>` resolves to and produces target-shaped output:
  - **Function**: identity, callers, callees, strings, breadcrumbs, comments, command-catalog cross-reference, dupes.
  - **Class**: identity (with `Extends:` / `Implements:`), methods (one line each), instantiation sites, external calls aggregated across all methods, plus the shared flat strings/breadcrumbs/comments/commands sections.
  - **File**: identity (with header excerpt), exports, imports, top-level declarations, dependency edges (imported-by + imports-from), plus the shared flat sections.
- **Good for**: Self-contained summary of any unit of code — function, class, or file — for human orientation, as LLM-analysis preamble, or for capturing point-in-time documentation. The unit-of-summary primitive.
- **Couples with**: `--with-digest` (composer for `--analyze`; today function-only on the analyze side — class/file analyze-with-digest is future work). File digest's dependency-edges section uses the same import-graph data as `--file-map`. `-v` / `--verbose` includes the COMMENTS section inline (default: stubbed with hint pointing to `--comments-only`).
- **Naming**: noun-only. Target type is auto-detected — no separate `--class-digest` / `--file-digest` flags. Path-shaped target (contains `/` or `\` or known file extension) routes to file digest; otherwise tries function/class index. Precedence on name ambiguity: class > function. Bare filename fuzzy-matches a unique suffix (e.g. `multisect.js` → `src/core/multisect.js` if unique; reports ambiguity otherwise).
- **Verified against**: `src/argparse.js` (`digest`)

---

## COUPLINGS — observed irregularities

This section surfaces the cross-flag coupling patterns that any CLI normalization (#52) will need to address. Each entry names what's irregular; the design conversation in #52 decides what to do about it.

**Status**: items marked **✅ Resolved** were addressed by CLI normalization batch #1 (#58 followup, commit `2b47c79`). Remaining items stay open for future batches.

### Three overlapping path-filter mechanisms

`--in <pattern>`, `--include-path <patterns>...`, and `--exclude-path <patterns>...` overlap functionally. `--in` is documented as the "universal path filter" but is parsed internally as `vocab_in`. `--include-path` is `list`-typed (repeatable); `--in` is `value`-typed (single). `--filter <text>` is yet another filter applied to result names (not paths).

**Question for redesign**: unify these into one primitive (target type: path or name) with a uniform argument shape.

### `--list-*` naming family ✅ Resolved

Canonical forms are now `--functions`, `--files`, `--classes`, `--indexes`. `--list-*` forms remain as deprecated aliases with one-time stderr warnings.

Compound sort modifiers (`--list-functions-alpha`, `--list-functions-size`) are now replaced by a `--sort <mode>` modifier flag (`--functions --sort alpha`). Old compound forms continue to work as deprecated aliases.

### `--full-path` and `--dedup` declared twice ✅ Resolved

The duplicate declarations in `argparse.js::defs` and the duplicate args-init entries were removed. Effective default for `--dedup` (which was `'exact'` due to declaration-order overwrite) is preserved as the explicit default.

### `--depth` has two defaults depending on consumer ✅ Resolved (documentation only)

The per-consumer defaults (1 for `--callers`, 3 for `--call-tree` / `--file-tree`) remain intentionally different. The `--help` text now documents this explicitly under `--depth` itself, so users see the consumer-specific behavior without having to read source. A single flag-level default would be a bigger code change with real semantic implications; deferred unless it becomes an actual pain point.

### Two model paths for LLM operations: `--claim-model` and `--analyze-model` ✅ Resolved

Unified to `--model <path>`. The two old flags remain as deprecated aliases for users who genuinely need different models per pipeline; in the common case where one model serves both, the new flag fans out to populate both internal fields.

### `--use-claude` is vendor-specific ✅ Resolved

Replaced by `--llm <provider>`. Currently only `claude` is recognized; the flag's existence opens space for future providers (`codex`, etc.) without further argparse changes. `--use-claude` remains as a deprecated alias.

### `--filter` overlaps with positional pattern arguments

`--functions [pattern]` accepts an optional positional pattern AND respects `--filter`. The two filter sources interact in non-obvious ways. Same pattern in `--files`, `--indexes`, `--string-table`.

**Question for redesign**: pick one — drop positional patterns, or drop `--filter` for these commands.

### Modifier-prefix namespaces (`--nf-*`, `--fh-*`, `--fp-*`)

`--notable-funcstr-matches` has modifiers `--nf-min-lines`, `--nf-min-surprise`, `--nf-sort`, `--nf-tight`. `--funcstr-hashes` has `--fh-tight`. `--build-fp-renames` has `--fp-classes`, `--clean-fp`. Three different abbreviation conventions for what's conceptually the same pattern (per-command modifier flags).

**Question for redesign**: standardize the modifier prefix (or eliminate the abbreviations and use full names like `--notable-min-lines`).

### `--follow-calls` is subsumed by `--deep` ✅ Resolved

`--follow-calls` is now a deprecated alias for `--deep 1`. Continues to work; warns once and sets the new field.

### `--claim-file` and `--claim-search @file.txt` — distinct code paths, not redundant

Surface-level redundancy with two flags accepting file paths. Code shows they go through different branches (`args.claim_file` is read at `src/commands/claim.js:1019` in its own branch). Keep both as first-class flags; the earlier "deprecate `--claim-file`" framing was a misread of the code structure.

### `--with` vs. `--claim-text` — distinct code paths, not redundant

`args.analyze_context` (set by `--with`) is consumed at `src/commands/analyze.js:1280` for the `--analyze` flow; `args.claim_text` (set by `--claim-text`) is consumed at `src/commands/analyze.js:1236` for the `--claim-analyze` flow. They look interchangeable from a user perspective but route to different downstream code. Keep both as first-class flags; the earlier "deprecate `--claim-text`" framing was a misread.

### `--vocabulary` / `--vocab` / `--discover-vocabulary` (aliases) ✅ Resolved

Canonical is `--vocabulary` (noun-only matches sibling commands like `--hotspots`, `--gaps`). `--vocab` retained as undeprecated short alias. `--discover-vocabulary` is deprecated.

### `--max-results` / `--max` / `-n` (three aliases for one flag)

The triple-alias is unusual. `-n` (a short flag) is rare in CodeExam; most flags use long forms only.

**Question for redesign**: prune the aliases, or document that this is intentional because it's the most-used flag.

### `--max-results` default of 20 collides with user expectation of "list everything"

Beyond the alias question, the default value (20) is itself a design question. Command-line users typing `--functions` or `--files` often expect "list ALL of them" — the way `ls`, `find`, and most Unix tools behave. CodeExam caps at 20 unless overridden. There's a `Tips:` line at the end of partial lists pointing the user toward `--max-results N`, but the silent truncation is a usability footgun for first-time users.

This isn't just a CLI question — the same pattern shows up in the GUI, where accordions stop expanding at an arbitrary point rather than scrolling naturally to reveal the rest (see GUI issue #38 for the accordion-expansion direction).

**Two competing UX principles in tension**:

- *Front-load by rank* (current behavior): show the user the most important subset first; don't swamp them with everything. Defensible, especially for ranked outputs like `--hotspots` or `--most-called` where the tail is much less interesting.
- *Show everything, let the user filter* (Unix default): trust the user to pipe to `head` / `less` / `grep` if they want less. Defensible for enumerations like `--functions` where there's no intrinsic ranking.

**Question for redesign**: per-command defaults that respect the command's semantics — ranked commands keep a cap, enumeration commands default to no cap. Or per-command `--all` flag that explicitly opts out. Or an aggressive `Tips:` line that's harder to miss. Whatever the answer, today's "everything caps at 20 unless you know to ask" is a learning-curve cliff.

---

## Out of scope for this first-pass catalog

- **GUI cross-references** — many CLI flags have GUI equivalents (e.g. `--filter <text>` ⟷ left-pane Filter field). Building that cross-reference is a second-pass exercise; the GUI surface is itself in flux (see #38, #57).
- **Flag combination semantics** — beyond the *Couplings* section above, the full combinatorial space of "what does `--extract --deep N --comments-only` produce together?" is not catalogued here. The Couplings section lists the cross-flag couplings; full combinatorial semantics is downstream design work.
- **Naming-rationale archeology** — `*(rationale unknown — investigate)*` markers throughout are deliberate gaps. Resolving them is per-flag git-blame work, done when a specific entry's history actually matters.
- **The actual redesign** — this file is the inventory + analysis. The redesign proposal lives in [#52](https://github.com/aschulman42-cell/code-exam/issues/52) once this catalog is in hand.

---
*Posted by Andrew's Claude (Claude Code, Opus 4.7).*
