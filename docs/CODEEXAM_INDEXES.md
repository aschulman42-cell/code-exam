# CodeExam indexes

**Almost** everything CodeExam does runs off an **index** — a directory of plain-JSON files built
once from a codebase and then queried by the CLI, GUI, and MCP server alike. (A few commands work
straight off the filesystem instead — scanning a directory tree for file extensions with
`--scan-extensions`, distinct from `--index-extensions` which lists the extensions *in* an
existing index; and the binary inspectors `--extract-js-from-binary` and `--inspect-binary`.)
This page covers building and naming indexes, the on-disk format (and why it's plain JSON rather
than a database), loading a shipped index from a zip, and the cross-index catalogs.

## Building and naming an index

```bash
node src/index.js --build-index /path/to/codebase --index-path .myindex
```

Build from a directory, a glob, an archive (`.zip` / `.tar` / `.gz`), an `@filelist`, or even a
**`.har` browser-DevTools capture** — indexing a website's JavaScript straight from a saved
network log (#161); Fiddler `.saz` captures are planned as well.

- **Name it.** `--index-path .name` — you can keep many indexes side by side and list them with
  `ce --indexes`. (`--index-path` defaults to `.code_search_index` when omitted;
  [[open question: retire the `.code_search_index` default name? it has proven confusing]].)
- **Query several at once.** `--multi-index @indexlist` runs the command against each listed index
  in turn.
- **Notebooks.** A Jupyter notebook (`.ipynb`) is indexed by default since 2026-12-23, as its
  code at the notebook file's own line numbers, with outputs and embedded images left out. The
  build prints how many notebooks kept their line numbers and names any that did not. Details:
  [`CODEEXAM_PROGRAMMING_LANGUAGES.md`](CODEEXAM_PROGRAMMING_LANGUAGES.md#jupyter-notebooks).
- **Binaries.** A binary is indexed as a virtual `<binary>.op`, never written to disk: one
  pseudo-function holding its printable strings. Since 2026-12-29, for a Windows PE file, the
  `.op` also carries the binary's import, delay-load import and export tables as comment lines,
  which `--exports` and `--imports` read. An index built earlier has no tables and must be
  rebuilt from the binaries. ELF and Mach-O tables are not read. Details:
  [`QUASI_SOURCE.md`](QUASI_SOURCE.md).
- **Extensions.** After a build, CodeExam reports any *text* extensions it found but did **not**
  index by default and tips the `--add-extensions <list>` you'd rebuild with to include them
  (#191); `--extensions` and `--exclude-extensions` set the extension set explicitly. Twelve
  extensions joined the default set on 2026-12-27 (`.hh .inl .ipp .tcc .ixx .cppm .mts .cts
  .pyi .pxd .def .idl`), and `.pch` (C and Objective-C prefix headers) on 2026-12-29; an index
  built before the date does not contain such files, and
  `--index-extensions` shows what an index holds. HTML is
  not in the default set, by choice (generated HTML such as docs builds and coverage reports
  is common and large, and the indexer has no per-file size cap); `--bom` and
  `--census-imports` read the script, stylesheet and importmap tags of *indexed* HTML and of
  indexed page templates (`.php`, `.jsp`, `.aspx`, `.cshtml`, `.erb`, `.ejs`, `.twig`, `.njk`
  and the like), so a web front end whose libraries arrive that way wants
  `--add-extensions .html,.htm` at build, plus its template type if it is not `.php` or `.hbs`.
  Both reports say so when an index with JavaScript holds no HTML, and an index built from
  archives also knows how many HTML files the expansion skipped (the on-disk census above is
  a live scan at build time, not stored in the index). Tags inside code strings (HTML that a
  program emits) are not rows in either report; the footer counts them and points at
  `--referenced-resources`, where their URLs are catalogued.
- **Dependency and build files are indexed by name**, whatever their extension: manifests
  (`package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `pom.xml`, Gradle and MSBuild
  project files), lockfiles (`package-lock.json`, `yarn.lock`, `Cargo.lock`, `poetry.lock`,
  `go.sum`, `composer.lock`, ...), build files (`Makefile`, `CMakeLists.txt`, `Dockerfile`,
  Bazel files, ...), platform project files (since 2026-12-29: Apple `*.modulemap`,
  `project.pbxproj`, `*.xcconfig`, `Cartfile.resolved`, `Package.resolved`; Windows `*.sln`,
  `*.slnx`, `*.vcproj`, `*.vbproj`, `*.fsproj`, `*.vcxitems`, `nuget.config`; Android
  `gradle.properties`, `gradle-wrapper.properties`, `*.versions.toml`, `Android.bp`,
  `proguard-rules.pro`, `consumer-rules.pro`; an index built before that date does not hold
  them. `*.modulemap` and `project.pbxproj` are read by the Objective-C export reader, and
  `Cartfile.resolved` by `--bom`, as are the Apple manifests `*.podspec`, `Podfile`,
  `Podfile.lock` and `Cartfile`; nothing reads the rest of this list yet: they are indexed
  so that they can be searched and shown) and license documents (`LICENSE`, `COPYING`, `NOTICE`,
  `THIRD-PARTY-NOTICES`, `PATENTS`). A `Makefile` or a bare `LICENSE` has no extension at all, so
  no extension flag could reach it; the by-name rule is what makes `--bom`, `--copyrights` and
  the build-file work possible. Only an
  explicit `--extensions` list turns it off. `--bom` reads six lockfile kinds (`package-lock.json`,
  `Pipfile.lock`, `composer.lock`, `go.sum`, `Cargo.lock`, `poetry.lock`; `yarn.lock` and
  `pnpm-lock.yaml` are recognised but not read yet) and names a `package.json`, `Cargo.toml` or
  `go.mod` that has no lockfile beside it in the tree. What the reports make of these files —
  the classes, the joins, every related surface in one table — is on
  [`CODEEXAM_MAPPING_DEPENDENCIES.md`](CODEEXAM_MAPPING_DEPENDENCIES.md).

Indexes scale: a pure-Node streaming JSON parser handles multi-gigabyte indexes — the largest
tested is **Chromium, ~195K files / ~5 GB**, loaded with `NODE_OPTIONS=--max-old-space-size=8192`.
In the GUI, the memory a large index takes is returned to the OS when you Load Index a different
one (the server's `[load-index]` console lines show it) or when the process exits; closing the
browser tab does neither (see [`CODEEXAM_KNOWN_LIMITATIONS.md`](CODEEXAM_KNOWN_LIMITATIONS.md)).
**Build-time caveat:** Node's default heap is ~4 GB, so *building* a multi-GB corpus (not just
loading it) usually needs `--max-old-space-size=8192` too, and an extreme corpus is best built one
subtree at a time and queried with `--multi-index`; `--build-index` prints a pre-flight advisory
with the exact flags when an input is large enough to risk an out-of-memory crash. (Some of the
earliest large-scale testing was on the Python version, which had no such heap limit.) *Large* is
routine; the other caveat is *pathological single files* — both are in
[`CODEEXAM_KNOWN_LIMITATIONS.md`](CODEEXAM_KNOWN_LIMITATIONS.md).)

**Languages.** Precise structure comes from tree-sitter WASM grammars for **C, C++, Java,
JavaScript, TypeScript, Python, C#, Go, Rust, PHP, Ruby, Kotlin, Swift, Scala, Objective-C** —
the default build, with the regex parser's extra entries merged in; a regex fallback covers
**Lean, Lua, CoffeeScript, Perl, VBScript, AWK**, and `--regex-parser` (or the Build Index
dialog's "Regex parser only" box) builds every file that way. Non-code text — **YAML**
(`.yaml` / `.yml`), Markdown, plain text — is indexed as searchable text (not AST-parsed); the
YAML coverage is what the Infrastructure detectors content-sniff. What each language gets from
each feature, and what the regex tier misses in each, is on
[`CODEEXAM_PROGRAMMING_LANGUAGES.md`](CODEEXAM_PROGRAMMING_LANGUAGES.md).

## The on-disk format — plain JSON, not a database

A built index is just a directory of JSON files — no database server, no binary store. The choice
is deliberate: exact and regex code search wants **lexical precision, not nearest-neighbor
approximation**, and plain JSON stays transparent, diffable, and trivially portable. One search
reads vectors: `--semantic-search` (2026-11-17), from the JSON files under
`<index>/embeddings/` that `--build-embeddings` writes, one vector per mechanism entry's label
and member names and one per function's text; `--embed-distance` reads and writes the same
files when it measures. There is no vector database, and every other search is lexical:
embedding-based retrieval is a layer *on top* of the lexical index (#201 / #202), not a
replacement. Two optional
files join the index's own after later steps: `mechanisms.json`, the cover of the index's
functions in mechanism records that `--build-mechanisms` writes and `--describe` adds sentences
to, and `embeddings/`, the vectors `--build-embeddings` writes and `--embed-distance` caches (and, since 2026-11-23, the tree `--carve clusters` builds from those vectors, one `<model>_carve-tree.json` per model); both are explained on
[`CODEEXAM_MECHANISMS.md`](CODEEXAM_MECHANISMS.md) and both go with the directory. Two more
things can appear there: `fingerprints/`, which `--build-fp-renames` writes (a copy of each
fingerprint file it applied and a `manifest.json` saying when and from where), and `hof/`,
one folder per `--hof` self-test run. The `hof/` runs are not temporary and are kept inside
the index on purpose, since they are derived from that index's code and should be moved or
destroyed with it; [`SOURCE_CODE_PROTECTIVE_ORDERS.md`](SOURCE_CODE_PROTECTIVE_ORDERS.md)
lists what each holds. The fuller
argument is in
[`STRUCTURAL_SEARCH.md`](STRUCTURAL_SEARCH.md). And a vector store useful *here* is a tall order:
it would need a **joint embedding space of text and code**. Models trained on docstring↔code
pairs ([[name the reference — e.g. CodeSearchNet / jina-embeddings-v2-base-code; confirm]]) give
one flavor of that, but what CodeExam specifically needs is an embedding trained to associate the
kind of *technical prose* an examiner works from — a patent claim, say — with the code that
implements it, a different distribution from docstrings. [[Consider making this text↔code
joint-embedding point in STRUCTURAL_SEARCH.md too.]]

The first three files listed below are always present; a standard `--build-index` normally writes the next
four; `vocabulary.json` appears only after `--vocabulary` has run — so most indexes hold 7–8 files
(a lighter build can omit some, e.g. no `func_hashes.json` if the dedup/funcstring pass didn't
run). The build writes those; the rest of the list is what later commands add to the same
directory:

- `literal_index.json` — raw per-file line/content store *(required)*.
- `inverted_index.json` — token → locations map powering search *(required)*.
- `function_index.json` — per-file function / class / symbol structure *(required)*.
- `string_table.json` — deduplicated distinctive long strings (≥8 chars), shared by funcstrings and search. Since 2026-12-24 it includes backtick strings that run over several lines, in JavaScript and TypeScript files; before that only strings that fit on one line were collected. A table built earlier is not updated on its own: delete `string_table.json` (it is rebuilt on next use) or rebuild the index. Until then a digest shows such a string with no count beside it.
- `func_hashes.json` — cached per-function hashes for exact / near / structural dedup and funcstring intersection.
- `rename_map.json` — inferred readable names (`_KW_`, `_NAME_`, `_IMPORT_`, `_CMD_`, `_FP_`; see [`STRUCTURAL_SEARCH.md`](STRUCTURAL_SEARCH.md)).
- `import_map.json` — extracted import/export data feeding the import census and cross-index joins.
- `vocabulary.json` — cached TF-IDF vocabulary (written once `--vocabulary` has run; see [`UNCOVER_KEY_CODE.md`](UNCOVER_KEY_CODE.md)).
- `mechanisms.json` — written by `--build-mechanisms` or the GUI's Build button; `--describe` adds a model-written sentence per record, and a describe run that stops resumes from this file ([`CODEEXAM_MECHANISMS.md`](CODEEXAM_MECHANISMS.md)).
- `embeddings/` — written by `--build-embeddings`, `--embed-distance` and `--carve clusters`; one file per model and text.
- `fingerprints/` — written by `--build-fp-renames`: the applied fingerprint files and `manifest.json`; the same command adds `_FP_` names to `rename_map.json`.
- `hof/<yymmdd-HHMM>/` — written by `--hof`, one folder per run.

**Loading a shipped index from a zip.** `--index-path` also accepts a `.zip` that *contains* a
built index (like the bundled `FIRST_RUN_INDEX.zip`), which CodeExam extracts to a temp cache on
first load. That is distinct from `--build-index` pointing at a zip of a codebase's *source files*
(see [`GETTING_STARTED.md`](GETTING_STARTED.md)).

## Cross-index catalogs

The `--multi-index` fan-out above runs a command across several indexes one after another — it
does **not** load them into a single shared memory, and no command reads two indexes as one. (The
GUI server can *hold* several, started with `--index-path` more than once, and the left pane's
Indexes list switches which one the page works over; it still works over one at a time, and the
Load Index dialog's "Add to existing indexes" box is disabled. See
[`CODEEXAM_GUI.md`](CODEEXAM_GUI.md).) What CodeExam *can* do across indexes is
resolve one codebase against another via a saved catalog. Build a reusable **export catalog** from
one or more libraries with `--exports --emit-catalog <file>` (a v2 catalog also carries who-uses
data), then:

- `--imports <catalog.json>` — attribute this index's imports to whichever catalogued library
  provides each name (a discovery join, #162).
- `--exports --used-by <catalog>` — annotate each declared export with its de-facto consumers
  (the **"Used by"** column in the GUI Exports pane), surfacing public surface that nobody imports.

Coverage differs by direction: **import** extraction is multi-language (Python, JS/TS, C, Java,
C#, Go, Rust, since 2026-12-28 Swift and Scala, and since 2026-12-29 Objective-C source files), while **export** extraction covers **Python and, since 2026-12-26, Java/Kotlin**
(per type, from the code's own API markers; a Java library is a catalog entry keyed
`java:<library>`, and an import of a type its authors marked as not their stable API gets its own
verdict, `restricted`), **and, since 2026-12-27, JavaScript/TypeScript** (per package and subpath:
a library is a `package.json` with a name, keyed `js:<name>`; named imports are judged by name,
and, since 2026-12-28, what a file uses through a name bound to a whole module, such as
`z.object` after `import * as z`, is judged as the export it is; the properties of an
exported value, such as `chalk.red`, are not read).
An index leaves out `dist/`, `build/`, `vendor/` and `node_modules/` directories, so a
JavaScript package whose code is published in `dist/` is listed as declared with its entry not
in the index; to read a project's dependencies, build an index from inside its `node_modules`.
**C/C++, since 2026-12-27**, is read by evidence, because C declares neither a library nor an
export: a library is a directory of headers (keyed `c:<index>/<directory>`, labelled where a
CMake target or a `.def` `LIBRARY` line names it), a header is the export, and its tier says
why it looks public (a name in it carries an export marker; it is published under `include/`
or in a build file's header list; or it is included from outside its own directory). An
`#include` is joined to a header and no further: which functions of it are called is not
followed, and several headers of one name are reported as ambiguous instead of one being
chosen. An index built before 2026-12-27 holds no `.def` files, and one built before
extensionless build files were kept holds no `Makefile`: rebuild to have their evidence read.
**Go, since 2026-12-27**, is read from what the language itself states: a library is a module
(a `go.mod`, keyed `go:<module path>`), a package is a directory, and an exported name is one
that starts with a capital letter. An import names a package, so the names joined are the ones
the importing file selects from it (`pkg.Name`); a package under `internal/` gets the verdict
`restricted`. An index with no `go.mod` (any built before `go.mod` was a default file) lists
each package directory as a library of its own, keyed `go:<index>/<directory>`, and says so:
rebuild to have the modules named as their authors named them.
**Rust, since 2026-12-27**, is read the same way: a library is a crate (a `Cargo.toml` with a
`[package]`, keyed `rust:<package name>`), a unit is a module reached through `pub mod` from
`lib.rs`, and its names are its `pub` items plus what it re-exports with `pub use`, each
resolved to where it is declared. A `use` path names the item, so the join is by path; an item
that is `pub(crate)` or in a private module gets `private-or-internal`, and `#[doc(hidden)]`
gets `restricted`. An index with no `Cargo.toml` lists each directory holding `src/lib.rs` as
a library of its own (`rust:<index>/<directory>`) and matches a `use` to it only where the
name is found there.
**C#, since 2026-12-27**: a library is a project (a `.csproj`, keyed `cs:<project name>`), a
unit is a namespace as that project declares it, and an export is a `public` top-level type;
members and nested types are not read. A `using` names a namespace, so it is joined to the
types of that namespace whose names appear in the file, in every library that declares the
namespace (project and package references are not read). An index with no `.csproj` lists
each namespace as a library of its own (`cs:<index>/<namespace>`).
**Swift and Scala, since 2026-12-28**: a library is a `Package.swift` target (Swift) or a Maven
module (Scala). **Objective-C, since 2026-12-29**: a library is a framework as a podspec, an
Xcode project or a module map describes it (keyed `objc:<name>`), a header is the unit, and an
export is what a public header declares; without those files each directory of Objective-C
headers is a library of its own (`objc:<index>/<directory>`).
**Windows binaries, since 2026-12-29**: a library is a binary with an export table (keyed
`pe:<name>`, the file name, or the path when two indexed binaries share it), and its names are
what the table states. An import is joined by DLL file name and by function name or ordinal.
No other language has an export reader; the
table of which language has what is in [`cli.md`](cli.md) under `--exports`. No default
catalog ships (one covering ten languages and Windows binaries would be too partial); you build your own from the libraries you
care about and pass the filename explicitly. The build is *appendable* — re-emitting merges by
library identity (`--catalog-replace` overwrites) — so one catalog can grow across many libraries.
Catalogs already written can be combined too (since 2026-12-28): `--merge-catalogs a.json+b.json
--emit-catalog all.json` writes one file from several, and `a.json+b.json` (or `@list.txt`) in
place of a catalog name reads several as one without writing. Joining the files themselves
(`copy a.json+b.json`) does not make a catalog; a command given such a file says so and how to
repair it. A merge carries the who-uses data the files hold and finds none they do not.
A catalog of a platform's own C/C++ headers is written with `--all-headers` (since 2026-12-27),
which lists every header of the index and not only the marked or published ones; such a catalog
is what `--bom --catalog <file>` reads to tell a platform's headers from third-party code. For a
platform in another language (an Android source tree), `--as-platform` at emit records the same
thing; without either, what a catalogued library provides reads `catalogued` in the bill of
materials and not `platform` (since 2026-12-28).
Who-uses data grows the same way (since 2026-12-26): an emit records it for the indexes it ran
and keeps what the file holds from the others, with the date each was taken, and names any
index that has changed on disk since. An index's data is as of its own last emit, so emit it
again after a library it uses gains exports; a catalog is best started with one `--multi-index`
run, since one built an index at a time needs every index emitted twice. `--emit-catalog <file> --catalog-forget <index>`
takes a retired codebase out.
A catalog written before 2026-12-26 is short for any library whose public names are one long
import list (numpy, sympy, transformers' `utils`): the list was read for 50 lines. `--imports`,
`--used-by` and the next emit say so and name the indexes to emit again.
For the GUI, start the server with `--exports-catalog <file>` (or `a.json+b.json`, or `@list.txt`) to light up the "Used by" column;
whenever a catalog is loaded, CodeExam notes which one on stderr, so the join's provenance is
visible. Export catalogs and portable fingerprint files (`*.fp.json`) are separate, reusable
artifacts — not part of the index directory. Note that an export catalog carries **symbolic
names** — the exported identifiers, plus who-uses data in a v2 catalog — so a *shared* catalog
leaks that identifying detail even though it contains no source code (the same caveat as the
`.fp.json` note in [`STRUCTURAL_SEARCH.md`](STRUCTURAL_SEARCH.md)).

## Related

- [`GETTING_STARTED.md`](GETTING_STARTED.md) — building your first index and the ways to query it.
- [`STRUCTURAL_SEARCH.md`](STRUCTURAL_SEARCH.md) — why lexical/structural rather than a vector DB; funcstrings and `*.fp.json`.
- [`UNCOVER_KEY_CODE.md`](UNCOVER_KEY_CODE.md) — the vocabulary that `vocabulary.json` caches.
