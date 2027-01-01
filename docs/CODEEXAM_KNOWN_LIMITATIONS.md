# CodeExam known limitations

CodeExam 0.5.x is a work in progress — published so people can try it and send critiques and
requests, not recommended for production use yet. This is the honest list of where it falls
short today; it's kept current as things are fixed.

**A note on the word.** "Limitations" here means CodeExam *features* that don't yet work in
entirely the way one would want — not the "limitations" (the elements or steps) of a patent
claim, which are a different thing entirely and are discussed in CodeExam's claims-handling
documentation ([[claims doc filename — pending the #274 PATENT_CLAIMS / CodeClaim decision]]).

## Local models

The local-model path is the least mature part of CodeExam, and its limits are worth stating
plainly:

- **Model coverage and quality** (#75). Local inference runs GGUF models through a pinned
  `node-llama-cpp` build; which models load, and how well each does per feature, is enumerated
  in [`docs/model-support.md`](model-support.md). Some newer architectures don't load
  cleanly in current testing, so the tested set is what to rely on. Output quality on the local
  path lags the cloud path.
- **A local model can't yet reliably link a claim to the code that embodies it — on its own**
  (#325). Hand a local model a patent claim and ask it to *find* the implementing code without
  the guided pipeline and it usually fails: not for want of search, but because it can't
  connect the claim's wording ("first-come/first-served") to the code's ("FIFO scheduler"),
  and on an open, tool-driven task it tends not to navigate at all — answering from memory
  instead. The rule this yields, for now: **use the guided claim pipeline for local models,
  and a cloud model for independent claim→code analysis.** See [`LOCAL_LLM.md`](LOCAL_LLM.md).
- **Codebase-wide chat exists, in the GUI and on the CLI, and runs air-gapped on a local model;
  what limits it is the weak-navigator problem** (#36, #160). The GUI Chat pane and
  `--ask-ai "<question>"` drive CodeExam's tools — the one table the MCP server registers,
  called in-process by a local model rather than over MCP ([`CODEEXAM_MCP.md`](CODEEXAM_MCP.md),
  "One tool table, three menus") — through the same loops, on a cloud engine or
  a local GGUF with no network. How well a given local model drives them is the per-model
  question in [`model-support.md`](model-support.md) (the GUI Chat row; `--ask-ai` runs the
  same loops and is unmeasured as a surface), and the weak-navigator limit above is why the
  answers vary by model. The claim tools (`claim_elements`, `claim_candidates`,
  `capabilities`) reach Claude Desktop and the cloud Chat only: the local Chat, GUI and CLI
  alike, keeps its curated ten-tool menu (eight measured to work, plus `list_mechanisms` and `concepts`, unmeasured), so a local model does
  not reach them unless started with
  `CE_LOCAL_CHAT_TOOLS=+claim_elements,claim_candidates,capabilities`, an unmeasured menu (see
  [`LOCAL_LLM.md`](LOCAL_LLM.md)).
  (Single-function `--analyze` runs locally today, air-gapped included.)

## Everything else

- **Command-catalog false positives** (#66) — `--command-catalog` and the command section of
  `--digest` can surface regex fragments or example strings as if they were commands. Being
  tightened. A second kind of catalog error, a CLI option joined to the wrong handler or to a
  different one depending on the order files were indexed in, was repaired on 2026-11-15.
  What remains of that kind: an option whose handler call sits more than 20 lines into its
  block, or is a plain method call that is neither `do`-named nor awaited, shows no handler.
  The catalog's **GUI Actions** are read from markup in the index: buttons, inputs, selects
  and links that carry an id or a `data-*` name, and any element a script attaches a
  listener to by id. HTML is not indexed by default, so build with
  `--add-extensions .html,.htm` or the list holds just the names a script happens to
  mention (the section says so when that is the case). Not listed: a control a script
  creates, an opening tag that spans lines, and frameworks' own event syntax
  (`onClick={…}`, `@click`). A control wired in a loop over a class shows "used at" or no
  line. The label is the visible text, else a tooltip or placeholder, and can be a poor
  name; the function shown is the first call in the code that handles the control, which
  can be a shared helper. Shown on CodeExam's own GUI only.
  Since 2026-12-26 a GUI row goes on to the route the handler sends and what that route
  calls on the server (#372). What remains: a route is found within two calls of the
  handler, as a string or through an object that builds paths from short names
  (`api.get('stats')`), so anything further away shows `(no route found)` though the
  control may reach the server. On CodeExam's own page, of 143 controls with handling
  code, 81 show a route, 10 show "one of N routes" (the handler calls a function that
  sends several), 42 show `(no route found)`; the rest are sections and menu entries with
  no server call in reach. A call through an object is followed only for that
  path-building shape, not in general. A second route (`also ⇒`) is shown only from
  a function called as a statement of the code that holds the first; one reached through a
  promise chain or `Promise.all` is missed. "What the route calls" is up to three calls from
  the route's body, which can be helpers. A handler function read from the first call in
  the handling code can still be a helper when fewer than four controls share it. React,
  Vue and Svelte bindings are still not read. Checked row by row on one small app with an
  inline script, by a sample of rows on CodeExam's page, and by counts on three other
  indexes.
- **AI/ML detection is heuristic** (#98 et al.) — the detectors favor recall, so counts are
  presence *signals*, not exact site counts; expect some false positives and misses. Treat the
  accordions as leads to verify in source, not an inventory. See
  [`DETECTING_AI_ML.md`](DETECTING_AI_ML.md).
- **C++ class recognition is incomplete** (#65, #60) — the C++ parser doesn't reliably catch
  class *declarations*; many classes surface only as inferred from `::`-qualified usage, so
  class lists and digests can be partial or mislabeled on C++-heavy trees. See
  [`CODEEXAM_KEY_FEATURES.md`](CODEEXAM_KEY_FEATURES.md).
- **Symbol-lookup ambiguity across same-named symbols** (#85) — multiple classes or functions
  can share a bare name (across files, versions, even languages); `--digest` may merge or
  mislabel them. The digest *body* is usually still right; the *title/target* may be wrong.
  File-qualified targeting exists for the call commands (`FILE@func`, which the GUI always
  sends) and `file@func@LINE` for `--extract`, and call resolution marks its uncertain picks
  `[ambiguous]` (next bullet); the digest's silent first-match pick for a bare target is what
  remains.
- **Bare-name call resolution is precise about what it refuses, not complete** (#85, #148,
  #343) — a call binds to a definition only when the definition is reachable from the call
  site: a function nested in another function only from inside it, a non-exported JS/TS
  function or a C `static` function only from its own file, and never across language
  families. A method call on a receiver (`out.push(`) binds to a free function only when the
  receiver is an import alias of that function's module (`utils.foo(`, Python
  `helpers.compute(`); elsewhere it is **unresolved**, or in languages with no import
  evidence a pick marked **ambiguous**. Among several reachable definitions, the one the caller
  imports wins; otherwise the same-file or closest-directory pick is kept and marked
  `[ambiguous]` (dashed in diagrams), and trees do not descend into it. A file-qualified
  Find Callers (`FILE@func`) lists only the sites that can reach that definition; a bare-name
  Find Callers still lists every same-named site. A C `static` is reachable from its own file and
  from any file that `#include`s the defining file, directly or through another file the index
  holds (by basename), so a header's `static inline`
  reaches every includer (2026-11-03; before that, every caller of a header's
  `static inline` was dropped: 322 call sites on x264). What is not done: dynamic dispatch (a vtable,
  a registry) still resolves statically or not at all; CommonJS `require` and non-ESM aliases
  give no import evidence; the digest's silent first-match pick for a bare target is unchanged.
- **Import / BoM coverage** (#165) — import extraction covers Python, JS/TS, C/C++,
  Java/Kotlin, C#, Go, Rust, (since 2026-12-28) Swift and Scala, and (since 2026-12-29)
  Objective-C source files, plus the tags of indexed HTML and page templates; export
  extraction covers Python, (since 2026-12-26) Java/Kotlin, (since 2026-12-27)
  JavaScript/TypeScript, by evidence and per header, C/C++ (see the C/C++ item just
  below), and Go, Rust and C# (see their items below that), and (since 2026-12-28) Swift and
  Scala (see the item *Swift and Scala imports and exports*), and (since 2026-12-29)
  Objective-C (see the item *Objective-C imports and exports*), and no other language: not
  PHP or Ruby. Since 2026-12-29 the import and export tables of Windows binaries are read too
  (see the item *Windows binaries: imports and exports*), for the export catalog only.
  JavaScript is read per package and subpath. An import that binds a whole module
  (`import * as z`, `import x`, `require`: 63% of the import sites measured 2026-12-27) is
  followed, since 2026-12-28, to the members the same file uses through the bound name, where
  the member is an export (`z.object`): one row per file and member. It is not followed
  where the member is a property of an exported value (`chalk.red`, `program.option()`,
  anything after a call): on the indexes measured that is nearly every use through a
  default import (chalk alone is 4,826 of 5,209 such uses), and those stay at package level
  or under the default export, never "not found". A bound name is followed within its file
  only, and not at all in a file that declares the name again, takes it as a parameter or
  assigns it (3 of 1,042 bindings measured). The gain measured is almost all one package:
  of 4,784 member rows on five projects, 4,641 are zod's. Also not read: types (`.d.ts`) and the properties of a single exported value (`module.exports = fn`: 153
  of 336 packages with an entry in one `node_modules` index) are not read; and because an
  index leaves out `dist/`, `build/` and `vendor/` directories, 13% of the import sites
  measured land on a package that is declared with no entry file in the index. The numbers
  come from six projects and one dependency index, with zod 40% of the sites: they say the
  reader works on these packages, not on npm at large. For
  Java/Kotlin a type's tier is read from the annotations and javadoc directly above it: a
  nested type's own marker or visibility and a member's are not read (a `@hide` method of a
  public class is not seen), a package-level annotation in `package-info.java` is not applied,
  a Kotlin `@file:JvmName` facade is not followed, generated types (`R`, AIDL) read as not
  found, and an application's public types are listed like a library's. Whether an unmarked
  public type is the API is decided per index from the markers it holds, at a floor of three
  marked types; the listing says which reading it took. Measured on two codebases that mark
  what is not stable (media3, the Android 1.5 framework) and one that marks what is (Spark);
  ten other Java indexes on hand mark nothing and get tier C throughout. The static-catalog path still misses dynamically-exported names
  (star-exports, lazy registries) that the live cross-index path resolves. **Until 2026-12-26
  a multi-line import list was read for its first 50 lines (Python) or 30 (Rust, JS/TS; a
  longer JS/TS statement was dropped whole, and a multi-line `export { } from` was not read
  at any length).** In two large Python indexes that was 16 lists in about 14,000 and 977
  names, 272 of them numpy's own public names. Catalogs, `--imports`, `--exports`,
  `--census-imports`, `--bom` and call resolution in such a file were short by those names;
  a catalog emitted before that date says so when read and is corrected by emitting again. A
  statement longer than 5,000 lines is still cut, and reported on stderr. A re-exported name's
  definition is followed through further re-exports (since 2026-12-26; before, one file only);
  what still has no definition site is compiled or generated code, and a star-import is
  followed without reading the target's `__all__`. The full list of
  what is not done is on [`CODEEXAM_MAPPING_DEPENDENCIES.md`](CODEEXAM_MAPPING_DEPENDENCIES.md).
- **The services in the bill of materials are inferred from URLs** (since 2026-12-29) —
  `--bom` lists a host under *Services reached over the network* when a URL in code sits in a
  request call, is assigned to a URL-like name or sits beside an environment variable, or is
  shaped like an API. No manifest declares any of them.
  - **Not seen:** a host built at run time; one that arrives only from configuration or an
    environment variable with no default in the code; a service reached only through a package
    that keeps its URL to itself (an SDK). A URL in a comment, a document file or another
    ordinary string is counted and not listed: on one index, seven Hugging Face inference
    endpoints were plain strings with no API-shaped path and were left out (2026-12-29).
    Test, example, vendored and generated files are not read.
  - **A row can be wrong.** A URL shown to the user cannot always be told from one
    requested, and an identifier that looks like an address is known only by its name
    (extension, namespace, schema). Three such rows seen on 2026-12-29 (`github.com` in a
    User-Agent string, `google.com` in an example inside a docstring, `a2ui.org` as an
    extension identifier) were removed by rule the same day: a setting must begin its own
    string, a Python triple-quoted block is read as a comment, and those names are not
    settings. Docstring-like blocks in other languages are not recognised. The rows on seven
    of the ten measured indexes were not read one by one.
  - **A service and its package are not tied.** `@anthropic-ai/sdk` and `api.anthropic.com`
    are two rows, and neither names the other.
- **C/C++ exports and the include join are evidence, not declarations** (since 2026-12-27)
  — C declares no library and no export, so `--exports` takes a directory of headers as a
  library and a header as an export at one of three tiers: A a name in it carries an export
  marker or a macro that expands to one, B it is published (an `include/` directory, a build
  file's header list), C another directory includes it. What that does and does not support,
  measured on the 25 indexes here that hold C or C++:
  - **The tiers are strong where a library ships its headers and weak inside an ordinary
    source tree.** Of 25,547 headers, 32% are tier A, 43% B, 8% C, and 17% have no tier. But
    three indexes that are mostly published headers (the headers inside Python wheels,
    TensorFlow's, the CUDA toolkit's) hold 70% of the headers and nearly all of A and B. In
    the eight codebases indexed with their implementation (ffmpeg, PyTorch, llama.cpp,
    Notepad++, x264, x265, zlib, the Windows classic samples; 6,941 headers) it is 15% A, 3%
    B, 26% C and 57% none, and PyTorch alone is 940 of the 1,016 tier A headers. In most C
    trees, then, the listing is mainly tier C: headers shared between directories.
  - **Tier A is about a name, not the header.** One marked declaration makes the header tier
    A. An internal header that marks eight helpers for a shared-library build is tier A
    (llama.cpp's `ggml-impl.h` is). Listed names are only the marked ones: an unmarked
    prototype in a public header is not listed, so in a codebase that marks almost nothing (ffmpeg
    marks 70 names, 63 of them in a bundled test tool) there are next to no names, only
    headers.
  - **Tier B depends on what the index holds.** `Makefile`s were not indexed by older builds:
    the ffmpeg index here shows 11 tier B headers, and the same source rebuilt shows 160 (its
    `HEADERS` lists: in libavutil, all 102 listed headers that are in the tree; two more are
    generated by the build and are in no index). Only
    `HEADERS`, install-prefixed and automake `include_HEADERS` variables, CMake
    `install(FILES ...)` and `PUBLIC_HEADER` are read; Meson, Bazel, GN and `.vcxproj` header
    lists are not, and a variable inside a list (`$(ARCH)/x.h`) is not expanded.
  - **A library's name is rarely known.** 22 of 1,737 directories, in 5 indexes, got a name
    from a build file. The rest are shown by directory. A build file names a directory only
    when it has exactly one library target; `project()`, pkg-config files and sonames are
    not read.
  - **An include is matched by name, without include paths.** A quoted include is tried
    beside the including file; otherwise the header is the one file whose path ends with the
    included name. `-I` and `target_include_directories` are not read, so a match is one
    candidate, not what a compiler would pick. Of 226,034 include sites: 17% land in the
    including file's own directory, 48% on one header elsewhere in the index, 1.8% on several
    (reported "ambiguous", none chosen: 2,674 of the 4,120 are in a Notepad++ index holding
    two copies of Scintilla, 1,071 in the Windows samples, where 265 programs each have a
    `resource.h`), and 34% on nothing in the index (system and outside headers). Matching
    ignores case, which is right for Windows trees and can merge two files on others.
  - **A bare `<name.h>` is joined only to a marked or published header.** It was first
    joined to any single file of that name, and `<memory.h>` in 58 unrelated sample programs
    landed on one program's own `memory.h`. Such includes are now left to the system and
    counted (280 sites; 207 of them in the Windows samples). The cost: a project that
    reaches its own unmarked headers by `<name.h>` through an include path loses those rows.
  - **The join stops at the header.** Which functions of it a file calls is not followed, so
    "used by" is per header. Nothing checks that a prototype has a definition.
  - **Run-time loading is outside it.** A library reached by `LoadLibrary`/`GetProcAddress`
    or `dlopen`/`dlsym` is not an include. The join counts those sites in the importing
    code and names a literal target that is one of the listed libraries; `--bom` lists them.
  - **Not read at all:** linker version scripts, `#pragma GCC visibility`, C++20 module
    `export` (no index here has a module interface, so it is untested, not just unbuilt),
    the export table of a built binary (read since 2026-12-29 as a library of its own, and
    not joined to headers), and `.def` files in any index built before
    2026-12-27 (none of the 25 holds one; the reader for them is tested on a fixture only).
  - **Across codebases it has one real example.** ffmpeg includes `zlib.h` at 41 sites, and
    the join puts them on zlib's tier A header. No other pair of indexes here includes one
    another's headers, so the cross-index join is otherwise shown on fixtures.
- **Merged catalogs carry the who-uses data their files hold, and find none of their own**
  (since 2026-12-28) — `--merge-catalogs`, and `a.json+b.json` in place of a catalog name,
  combine library entries fully, and combine who-uses data only as far as it was recorded.
  An index emitted into one file was never checked against a library that only another
  file holds, so after a merge it is not credited with using that library, and `--used-by`
  reads `(none in corpus)` for it. Emitting the index into the merged file fills that in.
  The uses file a `--multi-index` emit keeps beside its catalog (since 2026-12-31) holds
  what a merge would need to find those uses, and `--merge-catalogs` does not read it yet.
  When two files hold the same library from the same index with different contents, the
  one recorded later is kept; a file with no recorded date for that index loses to one
  named later on the command line, which is a rule of thumb and is said in the report. A
  catalog of an older version cannot be merged or read at all; it has to be written again
  from its index. Tried on six real catalogs (550 libraries in all, one library held by
  two of them); a pair of files holding different emits of the same index has been
  exercised in the tests only.
- **What `--bom` calls the language's own or the codebase's own rests on lists and on
  names** (corrected 2026-12-28, where several kinds of row read `external` wrongly; what
  remains approximate is below).
  - **Measured on three indexes.** A Python research codebase: `external` 5,413 → 1,859
    sites and `internal` 682 → 4,220, nearly all from recognising the project's own
    packages (they sit inside archives, not at the top of the index). Bram (Rust): 48 → 16,
    the 16 being script and stylesheet tags. ExoPlayer (Java): 9,066 → 9,053 sites, 68 → 54
    external targets, 20 rows marked `[test-only]`.
  - **A Python package is recognised by `__init__.py`.** A namespace package (a folder with
    no `__init__.py`) is not recognised, and its imports stay `external`. A folder in the
    index that shares a library's name (a copied-in `yaml/` with an `__init__.py`) makes
    every import of that name `internal`, whichever one the code gets at run time.
  - **The Python standard list is that of 3.14 plus removals back to 3.9.** A module
    removed before 3.9 is not on it.
  - **Rust: a lower-case name that no indexed `Cargo.toml` declares stays `external`.** It
    was proposed to call it `internal` when the crate's manifest is indexed, tried, and
    not done: a real dependency declared somewhere this reader does not look would have
    been hidden. Such rows are usually a module reached by a route this reader does not
    follow.
  - **Rust paths written out in full are counted by line.** A line naming a crate twice is
    one site; a path inside a string or a macro's text is counted like any other; a crate
    renamed in `Cargo.toml` (`package = "..."`) was not checked. The counts changed a great deal where
    code uses a crate mostly this way: Bram's `third-party` went from 113 sites to 3,641,
    of which 3,528 are such lines (`serde_json` 2,478, `tauri` 734). The list of
    dependencies did not change.
  - **Subpackages of one library are still separate rows.** JUnit is `org.junit`,
    `org.junit.runner` and `org.junit.rules`; a Go module's packages are a row each.
    Static imports and nested classes no longer add rows of their own.
  - **`[test-only]` is by path.** A test dependency used from a path that does not look
    like a test path is not marked, and JUnit in ExoPlayer is not, because some of its
    sites are in shared test-utility modules outside `test/` folders.
  - **`libavcodec/avcodec.h` and four more FFmpeg headers in ExoPlayer are still
    `external`** although a CMake file there declares dependencies. Not looked into.
  - **Copyright holders that are not holders** (`?xml version="1.0" ...`, a line of Java)
    still appear in ExoPlayer's block. That is the copyright reader, not this change.
- **`platform` and `catalogued` in the bill of materials are a match by name against a
  catalog** (since 2026-12-27; `catalogued`, and languages other than C/C++ and Java/Kotlin,
  since 2026-12-28) — `--bom --catalog <file>` (`--platform-catalog`) moves an import out of
  `external` when a catalogued library provides a C/C++ header of that name, or is or
  declares a Java/Kotlin package, Python top-level package, JavaScript package, Go module,
  Rust crate or C# namespace of that name, and (since 2026-12-29) when a catalogued
  Objective-C framework is the one an external `<Lib/Header.h>` or `@import Lib` names.
  - **`platform` is a label someone applied.** A library reads `platform` when its catalog
    entry was written with `--all-headers` or `--as-platform`, and `catalogued` otherwise.
    Nothing checks that such a library is a platform's. A catalog of a platform's Java
    sources written before 2026-12-28 carries no such mark: its rows read `catalogued` until
    it is marked (`--merge-catalogs <file> --emit-catalog <new> --as-platform`). Tried on
    ExoPlayer: 74 sites `catalogued` with the Android catalog as it was, `platform` once
    marked.
  - **The name used is not checked, in any language.** `import numpy` is `catalogued` when
    the catalog holds `numpy`, whatever is then taken from it. `--imports <file>` is the
    report that says which names resolve.
  - **Python and JavaScript are matched on the exact name.** A distribution whose import
    name differs from the name its catalog entry carries is not found, and a local package
    that shares a catalogued library's name is counted as that library.
  - **Go and Rust libraries catalogued without their manifest answer nothing.** Such an
    entry is named by its folder, which no import could match.
  - **Only `external` rows are asked.** An import a manifest declares stays `third-party`
    and does not say whether a catalog also holds it. On Bram, with a catalog that includes
    Tauri, nothing moved.
  - **Measured on one codebase per new language at most.** Python: a research codebase with
    a merged catalog of 853 libraries, 874 of 5,413 external sites `catalogued` across 17
    libraries, the same 17 the `--imports` join found. JavaScript, Go, Rust and C#: the
    tests' hand-written catalogs only; no real index at hand had externals that a real
    catalog of those languages held.
  - **What is left as `external` may not be external at all.** In that Python codebase the
    largest remaining rows (2,045, 394 and 354 sites) were the project's own packages. That
    is a defect in how `--bom` recognises a project's own code, apart from catalogs.
  - **Not checked: where the build took it from.** A header named `strsafe.h` is counted as
    the catalogued SDK's even if the build's include path found a same-named file
    elsewhere. Nothing reads include paths.
  - **Not checked: the version.** The reason on each row names the index the library was
    catalogued from, and that is all that says which SDK answered. A catalog of a newer or
    older SDK than the code was built with still answers; a header since removed from the
    SDK stays external (the `Nap*.h` headers in the Windows samples).
  - **A catalog provides whatever its tree held.** A catalog made from Android 1.5 sources
    lists `junit.framework`, which that tree bundled, so two JUnit 3 import targets in
    ExoPlayer are attributed to it.
  - **A whole-tree catalog (`--all-headers`) is a claim by the person who made it.** Every
    header of the index is listed as published. Made from an ordinary codebase by mistake,
    it publishes that codebase's private headers, and lets them answer for system names.
  - **Java/Kotlin is answered by package**, so an import of a type the catalog does not
    hold is still placed; C/C++ by header.
  - **Several report options on one line do not combine.** `--bom --imports <file>` prints
    the plain bill of materials and then the join; until 2026-12-28 nothing said so, and it
    was stated once, in an example. It is now in `--help`, `cli.md` (Conventions) and the
    bill of materials itself. No line is printed between the two reports.
  - **`--used-by <index folder>` prints its message once per language section** of the
    exports listing, so twice for an index with Python and JavaScript. Seen 2026-12-28, not
    changed.
  - **Measured on**: the Windows classic samples against the Windows SDK include folder
    catalogued whole (3,635 headers, 14 folders): 3,931 of 4,263 external sites and 500 of
    601 targets became platform; the 332 sites left are Visual C++'s own headers
    (`comdef.h`), headers no longer shipped, linker inputs and type-library names. And
    ExoPlayer against a catalog of Android 1.5 Java sources: 74 of 9,066 external sites
    (`org.json`, `org.xmlpull.v1`, `org.xml.sax`, `junit.framework`); nearly all the rest
    is Guava and test libraries, which no platform catalog would answer. With the
    whole-tree catalog the import join on the Windows samples goes from 615 include sites
    on 55 headers to 8,881 on 615, because system names such as `windows.h` are now
    answered by a whole tree; 44 of those names are in two SDK folders and are reported
    ambiguous. Not measured: any platform other than these two; how often a same-named
    header from elsewhere is wrongly counted.
- **A Python library under an archive or wrapper folder is named as imported, with these
  gaps** (since 2026-12-31; before, it was named after the archive and no import matched it:
  on a catalog of 169 indexes, 87 of 633 Python libraries, none with a user).
  - A package whose `__init__.py` is empty is not seen as a package (the index holds no
    empty files) and keeps the archive in its name.
  - A wrapper folder whose name could be imported, with no archive (`myrepo/pkg` indexed
    from above `myrepo`), is not taken off: it cannot be told from a namespace package.
  - Two repositories that each hold a package `utils` both provide a library `utils`. The
    catalog keeps one, and an unrelated `import utils` elsewhere is credited to it. This was
    so before for indexes with no wrapper; there are now more such names.
  - Other languages were checked on the same catalog and are not affected: Java/Kotlin,
    JS/TS, Rust, C# and Scala match by a declared name. A Go, Swift or Objective-C library
    with an archive in its name is one with no manifest in the index.
  - **Go below its `go.mod`:** an index of a folder under the module root (or one built
    before `go.mod` was taken into indexes, as those of June 2026 were) names each library by
    folder. An import is then matched only to the one folder whose last two path segments
    end the import path, so a package one folder deep in the index finds no user.
- **Go exports are read by the language's own rule, with these gaps** (since 2026-12-27) —
  a module is a `go.mod`, a package is a directory, an exported name starts with a capital
  letter, and an import is joined to the names the importing file selects (`pkg.Name`).
  - **Methods and struct fields are not listed or joined.** `client.Chat.New(...)` joins
    nothing beyond the name that produced `client`. What a codebase uses of a Go library
    is therefore understated wherever the library is used through values.
  - **The names an import uses are read from text, not from types.** A `pkg.Name` inside a
    function where `pkg` is also a parameter, a `:=` or `var` local or a range variable is
    left out; a shadow declared any other way (a struct field of that name, a named
    result) is not recognised and would be counted. A dot import (`import . "path"`) is
    joined at package level only.
  - **An index with no `go.mod` lists each package directory as a library of its own**,
    and matches an import by the last two directories of its path where exactly one
    package ends in them (`[matched by directory]`). None of the indexes built before
    2026-12-27 holds a `go.mod`; rebuild to have modules named and imports matched by
    their full path.
  - **Not read**: build constraints (`//go:build`, `_windows.go`), so names of every
    platform are listed together; `replace` and `require` lines of `go.mod`; a vendored
    copy under `vendor/`, which the indexer leaves out; cgo's `//export`; code not
    formatted by gofmt, where a declaration is not at the start of its line.
  - **What it was measured on**: two codebases with a `go.mod` (the OpenAI Go SDK: 2
    modules, 40 packages, 4,943 exported names, and 19 import sites from its examples
    module resolving 53 names with none not found; a command-line tool with one module
    and nothing imported across libraries) and one index of book examples without one
    (124 package directories). The only real join across libraries is between two modules
    of one repository; a join between two separately built Go indexes is shown on tests'
    hand-written files only.
- **Rust exports are read from `pub`, the module tree and `pub use`, with these gaps**
  (since 2026-12-27) — a crate is a `Cargo.toml` package, a unit is a module reached through
  `pub mod` from `lib.rs`, and a `use` path is joined to the item it names.
  - **What a macro generates is not read.** An item written directly in the body of a macro
    call at module level (`some_macro! { pub enum X { ... } }`) is taken as the module's,
    and a derive macro is listed under the name its `#[proc_macro_derive(...)]` gives. A
    name that a macro definition emits is not: on the codebase measured, all 8 names "not
    found" (of 2,789 joined) are enums written inside a `macro_rules!` definition.
  - **`#[cfg]` is not evaluated**, except that `#[cfg(test)]` modules are left out: items of
    every platform and feature are listed together.
  - **Methods, associated items and trait implementations are not listed or joined.** A
    path that goes on past an item (`Enum::Variant`) is joined to the item.
  - **Another crate's re-export is followed only when that crate is among the libraries
    joined.** `pub use other::Thing` is listed as a re-export at the line that makes it;
    `pub use other::x::*` is noted on the module and its names are not listed under it.
    At join time both are followed into `other` if it is in the index or catalog.
  - **A `use` is joined only for a dependency the importing crate's `Cargo.toml` declares**
    (or the crate itself). Dependencies inherited some other way, and a dependency renamed
    in `Cargo.toml` (`alias = { package = "real" }`), are not joined. A path written out
    in full where it is used (`tauri::Builder::default()`, `#[tauri::command]`) is read
    like a `use`, and only under the same condition: with no `Cargo.toml` for the
    importing crate in the index, such paths are not read at all, and what the code uses
    of a library can be badly understated (one application names its framework in a
    `use` on 5 lines and in full on 743).
  - **An index with no `Cargo.toml`** lists each directory that holds `src/lib.rs` as a
    library named by that directory. A `use` is matched to it by the directory's name
    only, and only where the name is found there (`[matched by directory]`); a miss is
    not reported, because the path more likely means a published crate of that name. On
    the one index measured both ways this finds 140 names where the rebuilt index joins
    2,789, since most of its crates set a library name that differs from their directory.
  - **What it was measured on**: one workspace of 119 crates (2,013 files; 255 public
    modules, 3,951 exported names; 17,054 paths from one crate to another, 13,094 of them
    in `use` statements: 2,735 names resolved, 42 at module level, 4 restricted, 8 not
    found), all inside one repository; and one pair of separately built indexes, a
    single-crate application against the framework it is built on (751 paths, 19 names,
    all resolved, one of them through the framework's re-export of a second crate). Rust
    here is rustfmt-formatted code, and the reader depends on an item starting its line.
- **Swift and Scala imports and exports** (since 2026-12-28; before, neither language's
  imports were read, so `--census-imports` and `--bom` left their files out) — the gaps:
  - **Swift: an import names a module, so names are found by word.** A public top-level
    name of an imported module counts as used when it appears in the file as a word. A
    local declaration, or a name of another imported module, spelled the same is counted
    too. Members, nested types and extensions are not read, so a file that uses a module
    only through extension methods is reported at package level.
  - **Swift: a library is a `Package.swift` target.** An Xcode project's targets are not
    read for Swift (since 2026-12-29 project files are read for Objective-C frameworks
    only): its code is grouped by topmost directory, named
    by that directory, and an import seldom matches a directory name. Measured on one
    app: 14 targets from three `Package.swift` files, and 6 directories no target covers.
    `@_exported import` and a product named differently from its target are not read, and
    `Podfile` and `Cartfile` name no Swift library here (since 2026-12-29 `--bom` reads
    them for dependencies). `#if canImport` is not evaluated.
  - **Swift: the platform list is written by hand.** A module is `stdlib` in `--bom`
    when it is on a list of Swift toolchain and Apple SDK module names; an Apple framework
    the list lacks reads as `external`. A catalog cannot correct this without the SDK's
    Swift interface files, which are not source.
  - **Scala: types only, and public by default.** Every top-level type with no visibility
    word is listed, which is most of a codebase (7,757 names in Spark); nothing in Scala
    says which of them the authors mean as their API except annotations, which are shown
    and decide nothing. Members, nested types, package object values and methods,
    implicits, givens and `export` clauses are not read. A missing name in ALL_CAPS or
    lower case is taken to be a package object member and reported at package level, not
    as missing.
  - **Scala: a library is a `pom.xml`.** `build.sbt` is not read (sbt names modules in
    code) and neither is Gradle, so an sbt project's code is grouped by the directory
    above `src/`. An sbt project's dependencies are not known to `--bom`, so its
    third-party imports read as `external`.
  - **Scala imports from values are told from library imports by convention.** An import
    whose first part is declared in the file, capitalised, lowerCamel, or a value some
    Scala class of the index declares is taken as an import from a value. A library whose
    package name is also a value name somewhere in the index, and that no manifest or
    platform list names, would be misread as internal by a wildcard import.
  - **Scala and Java in one package.** Where both languages declare a package, a name
    that is in neither is not reported as missing by either join. A Scala import written
    relative to a package the file is in is not tried against Java libraries.
  - **Scala 3 was not measured.** Its forms (`enum`, `as`, `*`, `given`, indented
    bodies) are tested on hand-written files; the one Scala codebase at hand, Spark, has
    13 such import forms in 51,560.
  - **A `Package.swift` answers for Swift imports only.** Other manifests' dependencies go
    into one pool that every language's rows are checked against, so a Cargo or npm
    dependency that shares a name with an unrelated import of another language can make
    that import read as `third-party`. Seen while adding Swift, when a Swift package named
    `Testing` did it to a JavaScript import of a local `testing/` folder; kept out for
    Swift, not changed for the others.
- **`--help` for `--exports` has no Swift or Scala paragraph.** It has one for Go, Rust,
  C#, Objective-C and Windows binaries; for Swift and Scala see `--exports` in [`cli.md`](cli.md).
- **Objective-C imports and exports** (since 2026-12-29; before, `.m`, `.mm` and `.pch`
  files were not read for imports, and there was no export reader) — the gaps:
  - **Methods and properties are not rows, and macros are not read.** A file that only
    sends messages to a category's methods is reported at package level.
  - **An import names a header, so names are found by word.** A word in the file that is
    also a name of the header counts as a use of it. Names a header passes on from the
    headers it imports are not joined, and nothing reached only through a prefix header
    (`.pch`) is credited to the files it covers.
  - **Which headers are public comes from the build files.** With no podspec, Xcode
    project or module map, each directory of Objective-C headers is a library named by
    that directory; demo, example and test directories show up as such libraries (45 of
    the 54 libraries in the test corpus are directory-named).
  - **Not joined: imports made by files under `Pods/` or `Carthage/`.** A quoted import
    of a header name that two libraries share is not judged.
  - **CocoaPods and Carthage in `--bom`.** A pod whose module name differs from its pod
    name is not matched; a quoted include of a declared pod's header with no installed
    copy still reads `internal`; transitive pods listed in `Podfile.lock` count as
    declared. Not read: `.podspec.json`, `Pods/Manifest.lock`, a podspec's
    `s.frameworks`, Xcode project framework lists, `Package.resolved`. A pod declared and
    never imported is not listed (that join is npm and Python only), and `--why-depends`
    knows nothing of pods. `.build/checkouts`, `SourcePackages/checkouts`,
    `bower_components`, `vcpkg_installed` and CMake `_deps` still read as the project's
    own code if indexed.
  - **The Apple framework list is written by hand.** A framework not on it stays
    `external`.
  - **Measured on one small app.** Six open-source frameworks (54 libraries, 294 headers,
    544 names) and headers of iOS 8.1 generated from the binaries with RuntimeBrowser, joined from one app of 27 Objective-C
    files (2026-12-29). No larger Objective-C application has been tried.
- **Windows binaries: imports and exports** (since 2026-12-29; before, a binary was indexed
  as its strings only) — the gaps:
  - **Windows PE only.** ELF and Mach-O tables are not read. Nor are bound imports, the
    delay-load table in its old address form, or .NET metadata.
  - **What is loaded at run time is in no table.** `LoadLibrary` and `GetProcAddress` are not
    joined.
  - **An API set is not a DLL, and the schema that says which DLL stands behind one is not
    read.** An `api-ms-win-*` or `ext-ms-*` import is matched by function name, only when
    exactly one indexed binary exports it, and is otherwise left out. It can name the wrong
    DLL when the real provider is not indexed: with the 32-bit `kernelbase.dll` not indexed,
    a 32-bit program's API-set imports matched the 32-bit `kernel32.dll`.
  - **An export with no name stays a number.** Measured 2026-12-29 on every fourth `.dll`,
    `.exe` and `.sys` of one Windows 11 machine's System32 and SysWOW64 (1,707 of 1,710
    read): 4.9% of imported functions are by ordinal, and the exporter's own table named 62%
    of them where the exporter was present; 36% are exported by ordinal only.
  - **The version indexed is the one judged.** A name or ordinal that the indexed copy of a
    DLL does not export is `?`, often another version's.
  - **`--bom` and `--census-imports` do not count a binary's imports.**
  - **An index built before 2026-12-29 has no tables.** Rebuild it, with the binaries still
    available. The older per-symbol `.op` format made outside CodeExam
    ([`QUASI_SOURCE.md`](QUASI_SOURCE.md)) gives no imports or exports.
  - **The strings do not stand in for the tables.** Guessing a function's DLL from the order
    of strings in a strings-only `.op` was tried and dropped (2026-12-29, 759 binaries): right
    for 6.5% of named imports and wrong for 54%, because most DLL names do not survive into
    the strings.
- **C# exports are types only, and a `using` is joined by the words in the file** (since
  2026-12-27) — a library is a `.csproj`, a unit a namespace, an export a `public`
  top-level type.
  - **Members and nested types are not read.** A public method, property or nested class
    is not a row, and a `using` whose namespace is used only for extension methods is
    reported at package level: the join cannot say which members a file uses.
  - **The types a `using` brings in are found by name, not by binding.** After `using
    Acme.Shapes;`, a public type of `Acme.Shapes` counts as used when its name appears in
    the file as a word outside strings and comments. A local type or a type of another
    imported namespace with the same name is counted too. An internal type whose name
    merely appears is not reported; one named outright (`using static`, an alias,
    `Namespace.Type`) is, as private-or-internal, even where `InternalsVisibleTo` would
    allow it.
  - **A namespace is joined to every library that declares it.** Project references,
    package references and assembly identity are not read, so a `using` of a namespace
    that two projects both declare (25 of 86 namespaces in the codebase measured are
    declared in more than one directory) is credited by type name to whichever declares
    the type, and a project that adds a class to a framework namespace
    (`Microsoft.Extensions.Hosting`) is joined, at package level, to every `using` of that
    namespace.
  - **`global using` is read as a `using` of the file that holds it**, not of the whole
    project; implicit usings a project file switches on are not read.
  - **`#if` is not evaluated**: every branch is read. Type forwarding, and source
    generators' output that is not in the index, are not read.
  - **An index with no `.csproj`** lists each namespace as a library of its own, so "another
    library" then means another namespace of what may be one program. None of the indexes
    built before 2026-12-27 holds a `.csproj`.
  - **What it was measured on**: one repository with its project files (64 `.csproj`, 489
    files: 58 libraries, 100 namespaces, 557 public and 66 internal top-level types; 495
    sites from one project to another: 174 types resolved, 22 usings at package level,
    none private, restricted or not found) and three indexes without project files (157,
    71 and 26 namespaces). No pair of separately built C# indexes has been joined; that is
    shown on tests' hand-written files only. Not-found and private verdicts arise only from
    a type named outright, which is rare in this code (3 of 495 sites), so "0 not found"
    says little about what the reader misses.
- **A detector recognizes its own vocabulary** — every pattern-based catalog (the AI/ML and
  infrastructure detectors, breadcrumbs, referenced resources, the bill of materials'
  dynamic-loading scan, the copyright harvest) matches its own pattern strings, help text and
  test fixtures when run on CodeExam's tree, and the same happens on any tree that carries a
  scanner of the same kind: a security tool, a linter, a test suite with fixture strings, a
  page that documents the patterns. The rows are real text found, not false positives in the
  tool's terms, and there is no general suppression, by choice (a fixture string is evidence
  too). Read the `e.g.` sites and the "why" column before counting them. Worked cases: the
  `Cloud: aws` entry and the breadcrumb patterns on
  [`SOURCE_CODE_PROTECTIVE_ORDERS.md`](SOURCE_CODE_PROTECTIVE_ORDERS.md), the fixture
  "holders" and the help-text `require(expr)` site on
  [`CODEEXAM_MAPPING_DEPENDENCIES.md`](CODEEXAM_MAPPING_DEPENDENCIES.md).
- **Explainability detection is Python-only and import-anchored** (#163) — XAI used without a
  recognizable import (`shap` / `lime` / `captum`), and non-Python XAI, aren't detected.
- **GUI result caps** (#137) — some left-pane accordions cap the rows returned without always
  disclosing it, so a large result set can look complete when it isn't. Use `--filter` to
  narrow, or the CLI for full output; explicit "N of M shown" disclosure is planned.
- **GUI feature constraints** (#38, #125) — no multiple instances of the same pane type (beyond
  a limited side-by-side compare), no in-pane search yet, and save/copy only from the Analysis
  and Mermaid panes. A GUI redesign is planned (#38) — including the "dynamic GUI" of floating,
independently-operable panels that redesign is built toward.
- **GUI test automation** (#73) — not yet automated; the GUI is exercised by hand. See
  [`CODEEXAM_TESTING.md`](CODEEXAM_TESTING.md).
- **Indexing very large inputs / pathological files** (#88) — *large* is not the same as
  *pathological*: CodeExam indexes multi-gigabyte codebases fine (the largest built here is
  ~1.2 GB; Chromium at ~195K files / ~5 GB has been built and queried with
  `NODE_OPTIONS=--max-old-space-size=8192`). Two real limits remain, both on `--build-index`,
  because Node's default heap is ~4 GB and a V8 heap OOM is **uncatchable** (there is no way to
  print a nice message *after* it):
    - **One pathological single file** — a huge minified bundle can hang or OOM the tree-sitter
      parse. Remedy: more heap + `--split-bundle`.
    - **A huge corpus** (very high file count / total bytes) — the inverted-index build holds the
      whole corpus in memory. Remedy: more heap, or shard the build by subtree and query across
      shards with `--multi-index`.
  `--build-index` now prints a **pre-flight advisory** with the exact flags before the crash (it
  does not skip anything); see the FAQ.
- **Mermaid pipeline diagrams render only connected flows** — isolated detections and very long
  pipelines may not diagram cleanly.
- **Emitted PyTorch harnesses are scaffolds** — validated for structure, not guaranteed
  runnable; the load banners that it is mechanical. See
  [`DETECTING_AI_ML.md`](DETECTING_AI_ML.md).
- **Funcstring library identification is controlled-case** — matching bundled code back to a
  source-library equivalent works in curated cases; reliably identifying generic library code
  (`fopen` / `printf` in a stripped binary) is still in progress. See
  [`STRUCTURAL_SEARCH.md`](STRUCTURAL_SEARCH.md).
- **No file-date / timestamp handling** — CodeExam indexes code content, not file dates or
  modification times. In patent and trade-secret work, where *when* code existed can matter, track
  dates outside CodeExam (e.g. from version control or the produced materials).
- **Some commands are CLI-only** — e.g. `--multi-index` (running one command across several
  indexes) has no GUI equivalent, and a few commands render differently in the GUI than on the CLI.
- **The GUI can block on voluminous pane output** — a pane producing very large output can stall
  the interface, which is the reason several commands impose the result caps noted above; the
  planned GUI redesign (#38) is built toward non-blocking, independently-operable panels.
- **Function/method-end detection is imperfect** (#343) — the regex parser (`--regex-parser`
  builds, and the fallback for languages without a grammar) now masks strings, comments and regex
  literals before it scans, ends brace-less arrow functions and Python blocks on their own, and no
  longer takes prose inside a template literal for a definition; a tree-sitter build (the default)
  keeps one entry per definition and marks the regex-only ones (`"parser": "regex"` in
  `function_index.json`). What remains: languages with neither a
  brace, an indentation nor a grammar strategy (Ruby, Lua, VBScript, ...) still end at the next
  definition; a tree-sitter parse that recovers from a syntax error keeps whatever boundaries the
  recovery produced, except that a longer regex end for the same definition replaces a truncated
  one (`"parser": "regex-end"`), and the build summary names such files (a raw NUL byte inside a
  template literal is one known trigger); and any wrong end still credits trailing
  code to an ostensibly huge function and skews length-weighted rankings. Rebuild an existing
  index to get the new spans: a rebuild now parses with tree-sitter by default and gets grammar
  spans, the deduped merge and the macro names; a `--regex-parser` rebuild (or the Build Index
  dialog's "Regex parser only" box) gets the regex-side fixes only. An index records its
  `parse_method` but no CodeExam version, so nothing tells you an index predates this change.
- **Regex-parser definition detection** (#343) — the regex parser now finds the C shapes it
  used to skip: the pointer written on the name (`SSL_CTX *initialize_crypto_context(`, the
  shipped demo's star functions were never listed), the GNU layout with the return type on its
  own line and the name at column 0 (libxml, libpng, git, gcc, PostgreSQL style, which came out
  at 4 % recall; the entry starts at the type line, as tree-sitter's does, so `--extract` keeps
  the return type), one-line bodies (`{ return x; }`) in C, C++, Java, JavaScript and C#, Java
  parameter lists wrapped onto the next line, `typedef struct name {`, `) const override {`
  tails, `export const f = () =>` in JavaScript, and `TEST_F(Suite,` with the test name on the
  next line. It no longer takes a wrapped declaration (`extern int f(int a,` … `);`), a
  `return` / `throw` / `new` line, `synchronized (x) {` or `__asm__ volatile (` for a
  definition, and `--callers` no longer lists a `Type *name(...);` prototype as a call site.
  Measured against tree-sitter on 2026-10-13: the demo 84 → 100 % of definitions found, libxml
  4 → 100 %, libpng 7 → 99.5 %, zlib 92 → 97 %, Chromium `cc/` 76 → 90 %, CodeExam's own
  JavaScript 95 → 98 %. What remains for the regex parser: constructors with no return type
  (`Foo(int a) : a_(a) {`), `= default` / `= delete` and `operator` members, a macro that wraps
  the signature (`PNG_FUNCTION(void, PNGAPI`), old K&R parameter declarations, and a nested
  arrow assigned to an existing property (`console.log = () => {}`). Tree-sitter, the default
  build, is still the precise parser; these shapes matter for `--regex-parser` builds and for the
  languages without a grammar. Rebuild an existing index to get the new entries.
- **Which languages have a grammar and which rely on the regex parser**, and what each still
  misses — phantom definitions in R and
  other files with no pattern table of their own, and the constructs the Kotlin, Swift, Scala and
  Objective-C grammars (added 2026-11-13) recover from with error recovery (a Kotlin class header
  whose explicit constructor carries a modifier, a Scala brace lambda with a typed parameter, the
  C++ in Objective-C++), where the hybrid build's regex merge fills what the recovery lost — is on
  [`CODEEXAM_PROGRAMMING_LANGUAGES.md`](CODEEXAM_PROGRAMMING_LANGUAGES.md), per language, with
  the corpora each was measured on.
- **Macro-defined functions in C/C++** — a macro that *opens* a function (`BEGIN_FN(name) ...
  END_FN`, a common Chromium and kernel idiom) is invisible to both parsers: its body is credited to
  the previous function on a regex index and to file scope on a tree-sitter index. A macro *with*
  a body (`TEST_F(Suite, Name) { ... }`, `DEFINE_METHOD(Foo, bar) { ... }`) is found and named
  `Suite::Name` / `Foo::bar` by both parsers; tree-sitter also records the macro (`macro` in the
  entry). CodeExam does no preprocessing, so project-specific macro idioms beyond these shapes can
  still hide code.
- **Class-method navigation can resolve to the wrong handler** (#85, #148) — resolution is static,
  not dynamic, so clicking a method in the GUI can land on a same-named or otherwise wrong target
  where dynamic dispatch (a vtable, a registry) decides the real one only at run time.
- **A residual `npm audit` finding in a pinned dependency** — `node-llama-cpp`
  (pinned for local GGUF inference) depends on a `simple-git` version with
  unpatched command-execution advisories, and the only patched `simple-git` is
  a major bump `node-llama-cpp` does not yet support. So a fresh `npm install`
  shows 3 criticals from the `node-llama-cpp → simple-git` chain that can't be
  cleared without downgrading `node-llama-cpp` (which would break local models).
  Practical reachability is low: `simple-git` is used internally by
  `node-llama-cpp` with fixed arguments, and CodeExam never passes it untrusted
  input. Tracked upstream at
  [withcatai/node-llama-cpp#669](https://github.com/withcatai/node-llama-cpp/issues/669);
  it clears when `node-llama-cpp` bumps `simple-git`.
- **The GUI's memory is the server's, not the browser's** — closing the browser tab frees
  nothing; only Ctrl-C in the terminal that launched `ce --gui` ends the process. Load Index
  releases the previous index and returns its memory to the OS at the switch (the server's
  `[load-index]` console lines show `rssMB` falling at `released`). What is **not** released:
  a switched-away local model's context, which cannot be disposed for some model families
  (upstream `node-llama-cpp`, #248) and so is held until exit — restart to get it back. See the
  FAQ entry *I loaded a smaller index … but memory is still high*.
- **A machine id can still surface as a concept example** — the vocabulary withholds
  encoded payloads by shape (random-looking letters, an image signature, digits interleaved
  among letters at three or more points, each judged on the longest separator-free part of
  the token), measured 2026-11-01 on 131 indexes. An id whose payload has fewer than three
  interior digit runs and vowel-rich letters passes every test (one of 23 id-shaped tokens
  in the Bram index's top 200), so on a tree that indexes transcripts or fixtures an
  `id (prefix_…)` row can still appear under "Potentially important concepts". The
  withheld tokens are reported with a redacted fingerprint; the ones that pass are not.
- **Embedded image data is left out of the vocabulary only where it is 200 characters or more
  in one piece**: since 2026-11-24 (#351) a run of 200 or more base64 characters (letters,
  digits, `+`, `/`) in a file is not counted when the vocabulary is built, so the pieces of an
  image embedded in a notebook no longer rank as concepts (`dqxevfp`, `kqrq8p`). Before this,
  on one index of notebooks they were 142 of its 299 concepts and more than half of its
  vocabulary. The run is left out of the count only; the file is indexed and searched as
  before. What the rule does not reach: a payload shorter than 200 characters, such as a
  notebook cell id (`NtWBooYfVaS5`), a short key, or the body of a certificate, which is
  wrapped at 64 characters a line; those are left to the test of the token described in the
  entry above. Runs left out are not counted in the report of withheld tokens. An index built
  earlier rebuilds its `vocabulary.json` on first use. A notebook indexed since 2026-12-23
  carries no image data or cell ids at all (next entry but one); this rule still serves
  older indexes and other files with embedded data.
- **An index built before 2026-12-27 is missing twelve kinds of file** that a default build
  now takes in: `.hh`, `.inl`, `.ipp`, `.tcc`, `.ixx`, `.cppm` (C++), `.mts`, `.cts`
  (TypeScript), `.pyi`, `.pxd` (Python stubs, Cython declarations), `.def`, `.idl` (Windows
  module definitions and interface definitions, as text). Nothing in an older index says so
  unless it was built after #191, in which case its record of passed-over extensions lists
  them; `--index-extensions` shows what an index holds. Function, import and file counts of
  the same tree differ across that date. Still not read: a `.def` file's `EXPORTS` list as
  exports, an `.idl` interface as a declared surface, a C++20 `export` as an export, and a
  `.pyi` stub as a package's surface when the `.py` is also present. Only four of the twelve
  were seen in the indexes here (`.def`, `.idl`, `.pyi`, `.inl`); the other eight were tried
  on a small fixture and on no real tree.
- **A Jupyter notebook is indexed as its code, with limits** (since 2026-12-23): an index built
  earlier holds each notebook as JSON text, with no functions, until it is rebuilt. A notebook
  the build cannot follow line by line (format 3 and older, minified) is still converted, but
  its line numbers are then not the notebook file's; the build names each one. Every notebook
  is parsed as Python, so one written in R, Julia or Scala is searchable but its definitions
  are mostly not found. A notebook that defines one class again in cell after cell gives
  several definitions of the same name in one file. A file view shows the converted text,
  not the JSON: blank where the outputs were, with each run of five or more blank lines
  shown as one row and a comment where a cell's outputs began; the two or three blank lines
  of JSON scaffolding around each cell are still shown. A default build of a tree with many notebooks is
  larger than before, and the AI/ML detectors now read notebooks as code, so their counts on
  such a tree differ from those of an older index. See
  [`CODEEXAM_PROGRAMMING_LANGUAGES.md`](CODEEXAM_PROGRAMMING_LANGUAGES.md#jupyter-notebooks).
- **The vocabulary leaves out header lines by a rule that can miss, and can take a little too
  much**: since 2026-11-23 (#351 part a) the words of copyright and licence header lines are
  not counted, so a holder's name or a project handle no longer ranks as a concept. The rule
  reads the comment at the head of a file (a run of `//`, `#` or `--` lines, one block comment
  or docstring that starts in the first 60 lines), splits it into paragraphs at blank comment
  lines, and takes a paragraph that has a notice line (a Copyright line with a holder, a
  licence statement, the wording of the Apache, MIT and BSD notices, "All rights reserved")
  from that line to its end, plus any bare-URL comment line in those 60 lines. It misses a
  notice line further down a file, and a notice written in other words. It takes too much when
  a file's description is in the same paragraph as the notice, after it, with no blank comment
  line between: those words are not counted. The rest of #351 (words of
  comments such as `distinctive`, language built-ins, the key-files roll-up) is not done, and
  the index's own name still ranks (`exam`, from `CodeExam`).
- **Some functions cannot be returned by `--semantic-search`** — a search compares your text
  with one short text per function, and for some functions no text is embedded: on an index whose mechanisms file was built before 2026-12-23, a
  function of one to three lines (since then it is in its file's mechanism, with a text; run `--build-mechanisms` again); and, on an index whose mechanisms file was built before
  2026-11-23, a function with a generic name (`main`, `init`, `get`, `run`, a class
  constructor), which the grouper then left out of every mechanism (running
  `--build-mechanisms` again puts those of four lines or more in their file's mechanism, and
  renumbers the mechanisms). Until 2026-11-23 the second definition of a name within one
  file was a third kind; it is now reached. On CodeExam's own index (2026-11-22) the three
  kinds were 709, 62 and 32 of 2,797 functions outside tests. `--show-function-text` lists every
  function with its text and marks the ones not embedded
  ([`CODEEXAM_SEMANTIC_SEARCH.md`](CODEEXAM_SEMANTIC_SEARCH.md), "What your text is compared
  to"). The exact searches (`--search`, `--regex`, multisect) are not affected.
- **`--toc` and `--mechanisms` are flat lists** — a few hundred to several thousand rows,
  ordered by size or by directory, with no clustering into a shorter list of features. An
  experimental command, `--carve clusters|calls` (since 2026-11-23), prints the same
  mechanisms under sections and sub-sections; its groups are a suggestion and not a
  finding, and how far they are from a hand-made list of features is reported in
  [`CODEEXAM_CLUSTERING.md`](CODEEXAM_CLUSTERING.md). It has no GUI control and no MCP tool.
- **For other limitations, see the open issues** —
  [open CodeExam issues](https://github.com/aschulman42-cell/code-exam/issues?q=is%3Aissue+state%3Aopen),
  and the consolidated GUI/engine field-test triage in
  [#343](https://github.com/aschulman42-cell/code-exam/issues/343), which maps a
  first-time-user session's findings to the issues that track them.
