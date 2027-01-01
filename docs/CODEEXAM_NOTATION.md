# CodeExam notation

CodeExam annotates its lists and digests with a few compact notations. They mean the same thing on
the **CLI** and in the **GUI**, and this page is the shared reference for both — what each notation
means, and a concrete example of each. A couple render a little differently on each surface (the
pre-dedup count is a badge in the GUI but a header number on the CLI; test/example code dims in the
GUI but carries a `[test]` tag on the CLI), and those differences are called out below. Most appear
in the AI/ML cells — see [`DETECTING_AI_ML.md`](DETECTING_AI_ML.md) — and the GUI's visual form is in
[`CODEEXAM_GUI.md`](CODEEXAM_GUI.md). The markers are here; the *words* the claim, pseudo-claim and
mechanism pages use (drafter, locator, anchor, sidecar, HOF) are on
[`CODEEXAM_JARGON.md`](CODEEXAM_JARGON.md).

## Contents

<!-- contents:start -->
- [At a glance](#at-a-glance)
- [`~` — a heuristic finding](#--a-heuristic-finding)
- [`[lib?]` — library, not consumer](#lib--library-not-consumer)
- [`×N` (and `N×`) — a count](#n-and-n--a-count)
- [The instance count vs. the row count](#the-instance-count-vs-the-row-count)
- [`?` — an unknown label](#--an-unknown-label)
- [`own code` — implemented here, not a framework's](#own-code--implemented-here-not-a-frameworks)
- [Test / example / demo code](#test--example--demo-code)
- [Unresolved identifiers](#unresolved-identifiers)
- [Call-graph markers](#call-graph-markers)
- [`ⓘ` — CodeExam's own notes under an AI answer](#--codeexams-own-notes-under-an-ai-answer)
- [`// … [cut at …]` — evidence-pack cut markers](#--cut-at---evidence-pack-cut-markers)
- [Related](#related)
<!-- contents:end -->

## At a glance

| Notation | Means | Example |
|---|---|---|
| `~` | a heuristic (pattern-matched) finding, not a mechanical one | `~langchain` |
| `[lib?]` | over-fire: likely an SDK's own source, not a consumer of it | `…completions.create [lib?]` |
| `×N` / `N×` | count of occurrences collapsed into one deduped row (or repeats) | `×3`, `12×  https://api…` |
| instances vs. rows | the pre-dedup **instance** count (a GUI badge / a CLI header number), shown above the smaller **row** count | badge `23` on 7 rows; `7 unique tools (23 sites)` |
| `?` | an unknown / unlabeled family or grouping key | `~?` |
| `Label  — id (kind)  → f  page.js:12  ⇒ /api/x (in g)  → h  server.js:40  [page.html:9]` | a GUI row of `--command-catalog` (since 2026-12-26): the control, `→` the page code that handles it, `⇒` the route that code sends (`(in g)` when the route string is in a function the handler calls), `→` what the route calls on the server, and in brackets where the control is defined. The `command_catalog` MCP tool writes `->` and `=>`. `used at` in place of the first `→` means a script reads the control and no listener was found | `Generate chart  — go (button)  → index.html:341  ⇒ /api/generate  → generate  server.mjs:65  [index.html:138]` |
| `⇒ /api/x (via api.listX)`, `(in f, via api.listX)` | in a GUI row of `--command-catalog` (since 2026-12-26): the path is not written out in the page but built by the named member of an object, `listX: (p) => api.get('x', p)`; `(in f)` as above | `Artifacts  — artifacts (section)  → public/app.js:311  ⇒ /api/list-artifacts (via api.listArtifacts)` |
| `⇒ /api/chat (in sendChatMessage)  → …  also ⇒ /api/chat-stream (in runChatStream)  → …`, `(+1 more)` | in a GUI row of `--command-catalog` (since 2026-12-26): the same code sends more than one route. After `also`, the other routes in the handler's own code and those of a function that the code holding the first route calls as a statement; two at most, then a count. Not counted: a function passed as a callback or declared inside another, which runs on a later event. Which route a run sends is not read | `Send message  — chat-send (button)  → sendChatMessage  public/app.js:1654  ⇒ /api/chat (in sendChatMessage, via api.post)  also ⇒ /api/chat-stream (in runChatStream)` |
| `⇒ one of 28 routes (in loadSectionData)` | in a GUI row of `--command-catalog`: the handler calls a function that sends several different routes; which one is not known from the code, and none is picked | `left-filter (input)  → public/layout.js:209  ⇒ one of 28 routes (in loadSectionData)` |
| `…` at the end of a description | in a `--command-catalog` row: the description was cut at 60 characters; `-v` prints it whole (the MCP tool writes `...`, and `verbose: true` prints it whole) | `capabilities  — What CodeExam can do and which tool to use for it: orientat…  → …` |
| `→ drilldownRoute('listArtifacts', …)` | at the server end of a GUI row or an API Routes row of `--command-catalog`: the route is made by a factory, and the call is shown as written with its first literal argument. The string is not looked up as a function | `/api/list-artifacts  → drilldownRoute('listArtifacts', …)  [src/server.js:3463]` |
| `(no handler found)`, `(no route found)`, `(no such route found in the index)` | in a GUI row of `--command-catalog`: a step of the chain that was not found and is not guessed. `(no route found)` says only that no route string was within two calls of the handler | `Copy  — copy (button)  → index.html:429  (no route found)` |
| `also [kind] label` | in a mechanisms row: the other records that are the same functions under another label, folded into this one (the GUI adds `×N`) | `also [file] ledger.py` |
| `file@name  (L12–48)` | a member of a mechanism entry under `-v` (`--mechanisms`, `--toc`, `--embed-distance`): the anchor in the `file@func` grammar, then the function's line range in the index, kept outside the anchor so the `file@func` part pastes into any anchor-taking flag | `common/frame.c@x264_frame_delete  (L312–340)` |
| `12. m5  …` | a row of `--toc`: the number is the row's place in this listing, which changes with `--sort-by`, a filter and `--include-tests`; `m5` after it is the mechanism's record id, the name `--mechanisms`, `--embed-distance`, `--semantic-search`, `list_mechanisms` and the GUI list show for the same row (since 2026-11-21; before that a `--toc` row carried the number alone, and the two agree only near the top of a largest-first listing). Ids are padded so every row's text starts in one column | `12. m5   [class] Ledger  (16 fns, 1 file)` |
| `id:m70` | given where `--embed-distance` or `--semantic-search` takes its text: measure or search from the mechanism with that record id, by its saved vectors, and not from words (since 2026-11-21). The output opens with `Measured from mechanism m70, as recorded in the mechanisms file built <date>` and the mechanism in full; a listing's first line reads `from mechanism: m70 <label>` where a text's reads `query: …` | `ce --ndx .CE --embed-distance id:m70` |
| `m499   [file] compute.py [11.5]`, `[7]`, `[alone]`, `[unplaced]` | the bracket at the end of a row of `--carve` (since 2026-11-23): the number of the section or sub-section the mechanism is listed under, so that a search of the output for a name shows where the row sits. `[11.5]` is sub-section 11.5; one number, `[7]`, is a section too small to have sub-sections; `[alone]` is a mechanism in a section of its own, listed at the end; `[unplaced]`, under `--carve clusters` only, is a mechanism with no embedded text. The numbers belong to one listing: they change with the technique, the settings and the index. Not to be confused with the kind tag that opens a label (`[file]`, `[cmd]`, `[class]`) | `ce --ndx .CE --carve calls` |
| `4. mechanisms (loadMechanismsIndex)  [13: 90%]  (10)`, `[7.2]`, `[spread]` | the bracket before the count on a row of `--concepts --carve calls` (since 2026-11-24; plain `--concepts` prints no bracket): where the mechanisms named for the concept sit in the sections of `--carve calls` (or of `--carve clusters` under `--concepts --carve clusters`). `[13: 90%]`: section 13 of that listing holds them best, and 90% of them are in it; the number is the listing's own. `[7.2]`: the concept has one mechanism, in sub-section 7.2. `[spread]`: no section holds them better than a random pick of as many mechanisms would (of 200 picks, more than 5% do as well). `[alone]`: its one mechanism is in a section of its own. No bracket: no mechanism is named for the concept, or the index has no mechanisms file. `--concepts <word> --carve calls` gives the counts: `Home: section 13 holds 9 of the 10 (90%), and they are 9 of its 12 mechanisms (75%).` A suggestion, like the sections themselves | `ce --ndx .CE --concepts --carve calls` |
| `src/core/air-gapped.js@assertLocalOnly  (L37-45; in m2 m7 m12 m185)` | the line over a text in `--show-function-text`: the function as `file@function`, its line range, and the record ids of the mechanisms that hold it, lowest first (since 2026-11-22). `in no mechanism, not embedded` in place of the ids: no mechanism holds the function, so `--semantic-search` and `--embed-distance --function-text` embed no text for it and cannot return it. `in m57, not embedded: a second definition of this name in the file`: a mechanism holds it, but the two commands reached a mechanism's functions by file and name and so embedded only the first definition of that name. Since 2026-11-23 they reach the second by its start line, and this marker appears only for a mechanisms file whose members carry no line ranges; the second definition is listed as `file@name@<line>`. No `in …` part at all: the index has no mechanisms file. |
| `(L6-10; a class declaration, not embedded: its methods are)` | in `--show-function-text` and the GUI's Function texts (since 2026-12-23): the entry is a class declaration that no mechanism holds as a member; its methods are functions of their own, each held and embedded, so no code is left out |
| `13 of 13 files; 130 of the functions are under 4 lines or classes with no methods, held by their file's row, with no row of their own; 58 class declarations counted through their methods` | on the first line of `--toc`, `--mechanisms`, the `list_mechanisms` tool and the GUI's full-width contents (since 2026-12-23): what the function count is made of. `functions under 4 lines are left out and not counted (built before 2026-12-23; …)` in its place: an older mechanisms file, whose 100% is of the longer functions only |
| `rank  cosine  id  entry` | the line over the rows of an `--embed-distance` listing, naming their columns once: the rank, the cosine to the query, the entry's mechanism record id (since 2026-11-21) and the entry (`rank  cosine  candidate`, with no id column, for a list given with `--against`: those rows are texts, not mechanisms). The distance, 1 − cosine, is not a column (it was until 2026-11-19, when every row read `cosine … distance …`); it prints only for one pair | `1.  0.5951  m164  [file] middle-pane.js / other  (7 fn)` |
| `rank   score   label  function  id  entry` … `via file@name` | the same line under `--embed-distance --function-text`, and a row under it: the entry was ranked by `score`, 0.3 of the cosine of its label text and 0.7 of the cosine of its best member function's text; the two cosines follow in the `label` and `function` columns (`none` under `function` when the entry has no function text and `score` is the label cosine), and `via` names the member function that scored, as the file's base name and the function (the folders are left off so the name stays on the line; `-v` lists every member with its full path). A row without the option has no `via` | `1.  0.6395  0.5900    0.6607  m70  multisect (parseMultisectTerms)  (13 fn)  via analyze.js@doMultisectAnalyze` |
| `1. 0.470  name   path:12-48` then `in m12 <group> (N fn); also in …` | a result of `--semantic-search`: the function that scored, its file (cut to its last three segments unless `-v`) and its line range in the index; the one number is the score the row was ranked by, 0.3 of its group's label cosine and 0.7 of the function's. The line under it names the groups (mechanism entries) holding the function, the smallest first, each by its record id and then its label (the id since 2026-11-21; a row that is a group with no single function leads with the group's id the same way); `next best in this group:` names the group's next functions for the same text; the last line, when present, is the smallest group's description | `2. 0.432  assertLocalOnly   src/core/air-gapped.js:37-45` |
| `HITS` / `NEAR HITS` | the two tiers of a `--semantic-search` listing: a hit scores within 15% of the way from the best row down to the typical (median) score for the text, a near hit within 35%. Relative to this index and this text; a hit is the closest code found, a place to read, not a finding that the code does what the text says. `nothing stands out` under a listing means more hits tie the best than a tier shows | `typical score 0.283, best 0.433; 3 hits, 8 near hits` |
| `3 of 8  # # . # . . . .` | a row of `ACROSS THE N ELEMENTS` under a `--semantic-search @claim` run: the place was within the first 25 results (fewer on a small index; the heading gives the number) for three of the eight elements, `#` under each element it was found for and `.` under the others | `2.  5 of 8  # # # . . # # .   assertLocalOnly   src/core/air-gapped.js:37-45` |
| `searched as: …` / `SEARCHED AS (…): …` | under an element's heading in a listing of `--embed-distance --toward-code` (lower case) or `--semantic-search --toward-code` (capitals, with the reminder that the results are for the rewording and the heading marked `as written`): the text the entries were ranked by, a model's rewording of the element toward this codebase's names. The line above it is the element as written. The rewording is a search query, not a reading of the claim; `searched as written: not reworded (…)` means the model call for that element failed and the element itself was ranked | `searched as: Switch the bitrate of the content data being sent to the receiver to the determined bitrate.` |
| `holds name` / `in file` / `purpose "…"` | on a filtered mechanisms row (`--mechanisms`, `--toc`, `list_mechanisms`, the GUI list): what the filter matched that the row does not print, a member beyond the names shown (`holds`, the word `--embed-distance --filter` uses), a file (counted on every row, never listed), or the harvested purpose a model's sentence replaced; absent when the id, label, text, a tag, a folded label or a printed name explains the match | `holds mask_quoted_spans`; `in src/guard_policy.rs` |
| `…text…  [line of N chars; M matches, the first shown; --full-lines shows it whole]` | a hit of `--search`, `--literal`, `--fast` or `--regex` on a line over 300 characters (a minified bundle's can be hundreds of thousands): what is printed is a window of about 100 characters each side of the first match, `…` marks each cut end, and the note gives the line's real length | `L421  …e.isTrusted&&n.x===t.x…  [line of 327,144 chars; 2 matches, the first shown; --full-lines shows it whole]` |
| `# --- cell 3 (code) ---` | in the text of an indexed Jupyter notebook (since 2026-12-23): the start of the notebook's third cell and its kind (`code`, `markdown`, `raw`), written by CodeExam on the line where the notebook file has that cell's `"cell_type"`. Cells are counted from 1 in file order; it is not the `In [n]` execution count. Lines beginning `# ` under a `markdown` marker are the cell's prose, and a commented `%magic` or `!shell` line under a `code` marker was a magic in the notebook. See [`CODEEXAM_PROGRAMMING_LANGUAGES.md`](CODEEXAM_PROGRAMMING_LANGUAGES.md#jupyter-notebooks) | `# --- cell 12 (markdown) ---` |
| `# (cell 3 output: 1,112 lines of the notebook file, not indexed)` | in the text of an indexed Jupyter notebook (since 2026-12-23): written by CodeExam on the line where that cell's outputs start in the notebook file. The lines it counts (printed results, embedded images) are blank in the index, so the code after them keeps the file's line numbers. A cell with no output has no such line | `# (cell 5 output: 9 lines of the notebook file, not indexed)` |
| `⋮ lines 15-23 blank (9)` | in a file's text (`--show-file`, the GUI file view, the MCP `show_file` tool; since 2026-12-23): a run of five or more blank lines shown as one row, with the lines it stands for and their count. The numbering after it is unchanged. `-v` prints every line on the CLI; a click opens the row in the GUI | `⋮ lines 413-1523 blank (1,111)` |
| `[test]` / dimmed | every site is test / example / demo code | CLI `[test]`; GUI dimmed |
| `<var>` / "unresolved" | an identifier passed as a variable, not a string literal | `<var>`; "(unresolved variable)" |
| `ⓘ` | a note in CodeExam's own voice under an AI answer: what it rests on, what CodeExam could or could not check | `ⓘ Based on 8 model tool calls: digest ×3, …` |
| `(file scope)` | a call site at module level, inside no function | Called By: `(file scope)`; `--call-tree`: `(file scope) (2x)` |
| `-> no definition in this index` | in `--imports`, `--imports-from`, `--exports` and the GUI's Exports rows (since 2026-12-26; before, `unresolved`): the library exports the name and no definition of it was found in the indexed source, looking through up to eight re-exporting files (compiled code, generated code, a name bound when the module loads). A resolved name, not a miss | `zeros -> no definition in this index (tier B)` |
| `R` / `restricted` / `[@Marker]` | Java/Kotlin, in `--exports`, `--imports`, `--imports-from` and the GUI's Exports rows (since 2026-12-26): a public type whose authors marked it as not their stable API. The marker follows in brackets. Listed, counted apart from the exports (`R:7`), and as an import verdict of its own beside resolved, `!` private-or-internal and `?` not found. `R` and not `~`, which means a heuristic finding | `R   RubySpan -> …/RubySpan.java:40  [@UnstableApi]` |
| `A` / `B` / `C` on a Python export | Python, in `--exports`, `--imports`, `--imports-from` and the GUI's Exports rows. How the name comes to be exported. `A` declared: the package's `__all__` names it, or an `@*_export` decorator does. `B` promoted: the package's `__init__` re-exports it from a module. `C` heuristic floor: public by its name and place only, with nothing in the code saying so. A package with no `__init__.py` in the index (`[no-init]`) can have only `C`. The listing's first lines say this (`tiers: A declared ...`) | `shapes  A:1 B:2 C:5` |
| `A:3 B:2 C:1 R:1` on a GUI Exports row | the GUI's Exports rows: how many of the package's names are in each tier. What a tier means depends on the row's language; the lines at the top of the Exports list say it for the languages the index holds (since 2026-12-28), in the words `--exports` prints | `A:34 R:5` |
| `⚠` on a GUI Exports row | the GUI's Exports rows: the package has a note (for Python: its exports are filled in at run time, it has no `__init__.py`, or its `__all__` is computed). The note is the row's hover text, and follows the heading when the row is opened | `torch.utils  C:12  ⚠` |
| `A` / `C` on a Java/Kotlin export | `A`: a public type the code's API markers leave as the API. `C`: public, in an index whose markers do not say (or that has none). There is no `B`. The listing's second line says which reading the index got | `A:24  R:34` |
| `java:<library>` | a Java/Kotlin library's key in an export catalog file; the library is a Gradle module or a package root | `java:androidx.media3.common [common]` |
| `P` / `package level` | JavaScript/TypeScript, in `--imports` and `--imports-from` (since 2026-12-27): the import is joined to a package and subpath and no name is judged. The whole module is bound (`import * as x`, `require`) and is used whole, never used, or the name is declared again in the file (the row says which); or a member used through it is not among the exports and may be a property of a value; or the name is a type, or cannot be checked. Not a finding about the name | `P  zod/v4  (bound whole, also used whole; members listed by name)`. The reason is a few words since 2026-12-31; each one's full text is in `docs/CODEEXAM_IMPORTS_EXPORTS_BOM.md`, "Reading the marks of --imports and --imports-from" |
| `(used as z.object)` | JavaScript/TypeScript, in `--imports` and `--imports-from` (since 2026-12-28): the row is an export the file reaches through a name bound to the whole module (`import * as z`, `const z = require()`), not one an import statement names. One site per file that uses it | `object  ->  zod/src/v4/classic/schemas.ts:1286 (tier B)  (from zod/v4)  (used as z.object)` |
| `z.object` as a name | JavaScript/TypeScript (since 2026-12-28): a name under an exported name that is itself a whole module (`export * as z from`, or the forms compilers write for it). `import { z } from "zod"`, then `z.object`. In `--exports --used-by` such uses are listed on the row of `z` | `z.object  ->  zod/v4/classic/schemas.cjs:77 (tier A)` |
| `U` / `not exposed` | JavaScript/TypeScript (since 2026-12-27): the import names a subpath that the package's `exports` map does not publish | `U  shapes/esm/secret.js  (not exposed by shapes's exports map; the file is in the index)` |
| `Marks: P package level, ...` and `In this run:` | The end of `--imports <catalog>` and of each listing of `--imports-from` (since 2026-12-31). `Marks:` names the marks that appear on the rows above it; the two lines after it say where each is explained, which is the same for every index. The lines under `In this run:` are counts from the index examined. |
| `N` / `entry not in the index` | JavaScript/TypeScript (since 2026-12-27): the package is declared in the index (its `package.json` is there) and the file it names as its entry is not, usually because the indexer leaves out `dist/`, `build/`, `vendor/` and `node_modules/`. Not "not found" | `N  hono  (entry not in this index: ./dist/index.js, +1)` |
| `A` / `B` / `C` on a JavaScript export | `A`: the package's entry file exports the name. `B`: the name reaches the entry through a re-export from another file. `C` (`--imports-from` only): a file reached by path in a package with no `exports` map | `A  circle -> esm/index.js:2` |
| `<name> [JS]`, `js:<name>` | a JavaScript package as a library heading in `--imports`, and its key in an export catalog file | `chalk [JS] 5.6.2`; `js:chalk` |
| `A` / `B` / `C` on a C/C++ header | C/C++, in `--exports`, `--imports`, `--imports-from` and the GUI's Exports rows (since 2026-12-27). Evidence that a header is public, never a declaration. `A`: a name in it carries an export marker (`__declspec(dllexport)`, a visibility attribute, or a macro that expands to one). `B`: it is published, under an `include/` directory or in a build file's header list or install rule. `C`: it is included from outside its own directory. The reason follows in parentheses. A header with none of the three is not listed | `A  zlib.h -> zlib-1.3.2/zlib.h (101 names carry an export marker (ZEXTERN))` |
| `M` / `ambiguous` | C/C++, in `--imports` and `--imports-from` (since 2026-12-27): several headers carry the included name, and none is chosen, because the include paths a build would use are not read. The count and the nearest candidates follow; `-v` lists the rest | `M  resource.h  (2 headers of that name: tools/resource.h, win/resource.h)` |
| `<directory>  [name]`, `<directory> [C]`, `c:<index>/<directory>` | a C/C++ library: a directory of headers, shown without the part of the path every such directory shares. `[name]` after it is what a build file calls it (a CMake target, a `.def` `LIBRARY` line), when exactly one does. `[C]` marks it as a library heading in `--imports`. The third form is its key in an export catalog file; the index is part of the key because a directory name alone (`include`, `src`) says nothing | `zlib-1.3.2  [zlib]`; `core [C] mylibcore`; `c:.zlib/zlib-1.3.2` |
| `[N use, M written out]` | on a Rust row of `--bom` (since 2026-12-28): N sites are `use` lines, M are lines that write a path of that crate out in full (`tauri::Builder::default()`). One site per line per crate; counted only where the crate is listed in the file's own indexed `Cargo.toml` | `744  third-party  tauri  ...  [10 use, 734 written out]` |
| `of which N site(s) are Rust paths written out in full` | in `--bom`'s classification block: how many of all the sites counted above are such lines and not `use` lines | `of which 3528 site(s) are Rust paths written out in full` |
| `[test-only]` on a `--bom` row | every site of that dependency is under a test path (`test/`, `tests/`, `*Test.java`). Example and demo folders are not test paths here. In `--imports` the same tag is per name and does count example folders | `56  external  pytest  ...  [test-only]` |
| `service` (a line of `--bom`'s classification block) | the bill of materials (since 2026-12-29): hosts the code reaches by URL, with no package. Inferred from the code's strings, not from a manifest, and not part of the other classes' counts. The rows are under *Services reached over the network* | `service  6 host(s) — reached by URL, no package; ...` |
| `called (<call>)` on a service row | `--bom` (since 2026-12-29): the URL is inside a request call on its line, and the call is named (`fetch`, `axios`, `requests`, `curl`, ...). In a shell script this is usually a download at install time | `called (curl)` |
| `configured` on a service row | `--bom` (since 2026-12-29): the URL begins a string that is assigned to a URL-like name (url, uri, endpoint, base, host, api, server, origin, registry, webhook) or sits beside an environment variable or a `\|\|` default | `7  configured  api.anthropic.com  /v1/messages` |
| `api-shaped` on a service row | `--bom` (since 2026-12-29): a string that begins with the URL, whose host begins `api.` or whose path has a `/v1/`-style, `/api/`, `/graphql` or `/rest` part. The weakest of the three | `api-shaped` |
| `No <manifest kind> in this index: N external <language> import site(s) were checked against no manifest` | at the end of `--bom` (since 2026-12-28): no file that could declare a dependency of that language is indexed, so `external` on those rows means only "not this index's own and not on a built-in list" | `No Gradle or Maven file in this index: 9038 external Java/Kotlin import site(s) were checked against no manifest ...` |
| `platform` (a class in `--bom`) | the bill of materials, only with `--catalog <file>` (`--platform-catalog`; since 2026-12-27): an import that no built-in list or indexed manifest places and that a library catalogued as a platform provides (a whole header tree, `--all-headers`; or marked at emit, `--as-platform`). Counted apart from `stdlib`. By the library's name | `platform  3931 site(s) — provided by a library catalogued as a platform in sdk.json (14 libraries, catalogued from .Win_SDK)` |
| `catalogued` (a class in `--bom`) | the same, for a library in the catalog that was not catalogued as a platform (since 2026-12-28; for one day such rows read `platform`). `platform` plus `catalogued` plus `external` is what `external` would be without the catalog. A count of 0 is printed when the catalog could have given the answer | `catalogued  874 site(s) — provided by a library in all.json (853 libraries, catalogued from 7 indexes)` |
| ``package `<name>`, catalogued from <index>`` (also `module`, `crate`, `namespace`) | the reason on a `platform` or `catalogued` row outside C/C++: what was matched, then `` of `<library>` `` when the library's name differs from it, then the index the library was catalogued from | ``package `torch`, catalogued from .Py314_site_pkg`` |
| `` `<header>` of `<library>`, catalogued from <index> `` | the reason on a `platform` or `catalogued` C/C++ row: the catalogued header, the library that holds it, and the index that library was catalogued from, which is where to look for which SDK and version answered | `` `um/objbase.h` of `um`, catalogued from .Win_SDK `` |
| `[N spellings]` | on a C/C++ row of `--bom` (since 2026-12-27): includes that differ only in letter case, counted as one row and shown in the spelling used most | `57  platform  MI.h  ...  [3 spellings]` |
| `tier B: the whole tree was catalogued as published (--all-headers)` | in `--imports` and `--used-by`, on a header from a catalog written with `--all-headers`: it carries no export marker and is listed because the person cataloguing said the whole tree is published (a platform SDK's include folder) | `rpc.h  ->  shared/rpc.h (tier B: the whole tree was catalogued as published (--all-headers))` |
| `N run-time loading sites ... are not part of this join` | under a C/C++ join (since 2026-12-27): the count of `LoadLibrary`, `GetProcAddress`, `dlopen`, `dlsym` and similar calls in the importing index's C/C++ code. What is loaded by name at run time is not an `#include`, so the join cannot see it; `--bom` lists the sites. When a literal target is a library the join lists, it is named | `75 run-time loading sites (...) in A's C/C++ code are not part of this join` |
| `pkg.Name` on a Go row | Go, in `--imports` and `--imports-from` (since 2026-12-27): a name as the importing file writes it, the package's own name and then the name selected from it. A Go import names a package and no names, so the names are read from the file's `pkg.Name` uses; a use inside a function where `pkg` is also a parameter or local variable is not counted. `-v` gives the full import path | `openai.NewClient  ->  client.go:101 (func)` |
| `R` / `restricted` / `[internal/ directory]` | Go (since 2026-12-27): the package is under a directory named `internal/`, which Go allows only the tree around that directory to import. Its names are listed and counted apart (`11 restricted (R)`), and an import of one from outside is the verdict `restricted` | `R  enc.Encode  ->  internal/enc/enc.go:3 (func)  [internal/ directory]` |
| `P` / `package level` on a Go row | Go (since 2026-12-27): the import is joined to a package and no name of it is judged, because the file selects none as `pkg.Name`: a blank import (`_ "path"`, for side effects), a dot import, or a package used through a local name the reader did not work out. Not a finding about any name | `P  option  (imported for its side effects (_))` |
| `[matched by directory]` | Go (since 2026-12-27): the index has no `go.mod`, so the import path was matched to a package by its last two directories, where exactly one package ends in them. A match on less than the full import path | `tweeter.New  ->  pkg/tweeter/tweeter.go:52 (func)  [matched by directory]` |
| `<module> [Go]`, `go:<module path>`, `go:<index>/<directory>` | a Go library as a heading in `--imports`, and its key in an export catalog file: the module path when a `go.mod` is in the index, which is the same in any index; otherwise the index and package directory. Who-uses keys are `<import path>.<Name>` | `github.com/openai/openai-go/v3 [Go]`; `go:github.com/openai/openai-go/v3` |
| `crate_name::a::b::Name` on a Rust row | Rust, in `--exports`, `--imports` and `--imports-from` (since 2026-12-27): a module is labelled by the name code uses for its crate (the `[lib] name`, else the package name with `-` as `_`) and its path; a joined name is the `use` path as written. The line it points to is where the item is declared, which for a re-exported item is in another module | `codex_utils_path::is_wsl  ->  utils/path-utils/src/env.rs:4 (fn)` |
| `R` / `[#[doc(hidden)]]` | Rust (since 2026-12-27): the item or its module is public and marked `#[doc(hidden)]`, the way a crate says "not part of the documented API". Listed with `R`, and an import of it is the verdict `restricted` | `R  codex_config::loader::load_requirements_toml  ->  loader/mod.rs:537  [#[doc(hidden)]]` |
| `!` / `(pub(crate))`, `(private module)` | Rust (since 2026-12-27), the verdict `private-or-internal`: the path names an item that exists and is `pub(crate)` (or `pub(super)`, `pub(in ...)`), or goes through a module that is not `pub`. Such names are kept in a catalog to say this and are not listed or counted as exports | `!  acme_kit::internal_only  (pub(crate))` |
| `P` / `package level` on a Rust row | Rust (since 2026-12-27): the `use` path stops at a module or the crate (`use a::b;`, `use a::b::{self}`), or ends in `*`. No item is named, so none is judged; items then used as `b::Name` are not followed | `P  codex_utils_path::*  (glob import: every public name of the module is brought in)` |
| `re-export` as a kind; `also re-exports x::* (not expanded)` | Rust (since 2026-12-27): `pub use other_crate::Thing` makes `Thing` a name of this module, listed at the `pub use` line with kind `re-export`; `pub use other_crate::x::*` is noted on the module's line and its names are not listed here. A join follows both into `other_crate` when it is among the libraries | `Serialize  re-export  ->  src/lib.rs:7` |
| `<crate> [Rust]`, `rust:<package>`, `rust:<index>/<directory>` | a Rust library as a heading in `--imports`, and its key in an export catalog file: the package name when its `Cargo.toml` is in the index, otherwise the index and the directory holding `src/lib.rs`. Who-uses keys are the full path, `crate_name::a::Name` | `codex-protocol [Rust]`; `rust:codex-protocol` |
| `Namespace.Type` on a C# row | C#, in `--exports`, `--imports` and `--imports-from` (since 2026-12-27): a public top-level type under the namespace that declares it. In a join it is a type of an imported namespace whose name appears in the importing file as a word; the join does not bind names, so a local type of the same name is counted too | `AutoGen.Core.IMessage  ->  src/AutoGen.Core/Message/IMessage.cs:39 (interface)` |
| `P` / `package level` on a C# row | C# (since 2026-12-27): a `using` of a namespace from which the file names no type. Usually the namespace is there for its extension methods, which are members and are not read. Reported for each library that declares the namespace | `P  AutoGen.OpenAI.Extension  (no type of the namespace is named in the file; ...)` |
| `!` / `(internal: not visible outside its assembly)` | C# (since 2026-12-27), the verdict `private-or-internal`: a type written `internal` or with no access modifier, named outright by another library (`using static Ns.Type;`, `using A = Ns.Type;`, `Ns.Type`). `InternalsVisibleTo` is not read, so a friend assembly's use reads the same. Internal types are kept in a catalog to say this and are not listed or counted | `!  Acme.Shapes.Helper  (internal: not visible outside its assembly)` |
| `R` / `[[EditorBrowsable(Never)]]` | C# (since 2026-12-27): a public type its authors hid from editor completion, the usual way to say "public for technical reasons, not for you" | `R  Acme.Shapes.Plumbing  ->  Circle.cs:18  [[EditorBrowsable(Never)]]` |
| `<project> [C#]`, `cs:<project>`, `cs:<index>/<namespace>`, `(global namespace)` | a C# library as a heading in `--imports`, and its key in an export catalog file: the project's `AssemblyName` or project file name when a `.csproj` is in the index, otherwise the index and the namespace. Who-uses keys are `Namespace.Type`. `(global namespace)` is the unit of types declared under no namespace | `AutoGen.Core [C#]`; `cs:AutoGen.Core` |
| `Module.Name` on a Swift row | Swift, in `--exports`, `--imports` and `--imports-from` (since 2026-12-28): a `public` or `open` top-level name of a module. In a join it is a name of an imported module that appears in the importing file as a word; the join does not bind names | `OpenClawKit.GatewayPush  ->  .../GatewayPush.swift:6 (enum)` |
| `P` / `package level` on a Swift row | Swift (since 2026-12-28): an `import` from which the file writes no top-level name of the module: it uses members or extensions only, or nothing | `P  OpenClawChatUI  (no top-level name of the module appears in the file; ...)` |
| `!` / `(internal: reached through @testable import)` | Swift (since 2026-12-28), the verdict `private-or-internal`: an internal name of a module, written in a file that imports the module with `@testable`. Without `@testable` a word matching an internal name is not reported | `!  ShapeCore.Internal  ->  Core.swift:10  (internal: reached through @testable import)` |
| `R` / `[@_spi(X)]` | Swift (since 2026-12-28): a public name its authors marked as a system programming interface, importable only by a client that asks for it by name | `R  ShapeCore.Probe  ->  Core.swift:17  [@_spi(Testing)]` |
| `<target> [Swift]`, `swift:<target>`, `swift:<index>/<directory>` | a Swift library as a heading in `--imports`, and its key in an export catalog file: the target's name when a `Package.swift` covers it, otherwise the index and the directory. Who-uses keys are `Module.Name` | `OpenClawKit [Swift]`; `swift:OpenClawKit` |
| `package.Type` on a Scala row, `package.Type.member`, `package.Type._`, `package._` | Scala, in `--exports`, `--imports` and `--imports-from` (since 2026-12-28): a top-level type under its package. With a member or `._` after it, the import went through the type to a member or to all of them, and the type is what is credited. `package._` is a wildcard import of the package | `org.apache.spark.sql.Row  ->  .../Row.scala:48 (object @Stable)` |
| `(class @DeveloperApi)`, `(object @Stable)` | Scala (since 2026-12-28): the kind, then the API annotations written on the type. Shown only: they do not decide whether a type is listed or how an import of it is judged | `(class @Stable)` |
| `R` / `[private[spark]]`, `[@Private]` | Scala (since 2026-12-28): a type hidden from Scala code outside the named package and public to Java code, or one annotated as internal | `R  org.apache.spark.util.Utils  ->  .../Utils.scala:97  [private[spark]]` |
| `!` / `(in the test source set)`, `(private: ...)` | Scala (since 2026-12-28), the verdict `private-or-internal`: an imported type declared under `src/test/`, or written `private` | `!  org.apache.spark.SparkFunSuite  ->  ...  (in the test source set)` |
| `<module> [Scala]`, `scala:<module>`, `scala:<index>/<directory>`, `(no package)` | a Scala library as a heading in `--imports`, and its key in an export catalog file: the `pom.xml`'s artifactId without its Scala version suffix, otherwise the index and the directory above `src/`. Who-uses keys are `package.Type` | `spark-core [Scala]`; `scala:spark-core` |
| a bare name, `Class (Category)` on an Objective-C row | Objective-C, in `--exports`, `--imports` and `--imports-from` (since 2026-12-29): a class, protocol, enum, typedef, extern constant or extern function that a public header declares; `Class (Category)` is a category, a row of the library that declares it, whoever's class it extends. In a join the name is one of an imported header's that the importing file writes as a word; a category is counted where its own header is imported | `UIImage (ForceDecode)` |
| `P` / `package level` on an Objective-C row | Objective-C (since 2026-12-29): an `#import` or `@import` from which the file writes no name of the header: it uses methods or macros only, or nothing | |
| `R` / `private header (Xcode project)`, `private header (podspec private_header_files)`, `private header (module map)`, `named as private` | Objective-C (since 2026-12-29): a header the build marks private. In a directory-named library, a header whose file name ends Private or Internal (`_Private`, `+Private`, `-Internal`), or one under `PrivateFrameworks` | |
| `!` / `(in a project header: not shipped with the framework)` | Objective-C (since 2026-12-29), the verdict `private-or-internal`: a name in a header that an Xcode target lists as neither Public nor Private. Such headers are not listed | |
| `?` / `no header H in Lib as indexed` | Objective-C (since 2026-12-29): an import of a header that a library named by a build file does not have, often another version's | |
| `[matched by directory]` on an Objective-C library | Objective-C (since 2026-12-29): no podspec, Xcode project or module map covers its headers, so the import was matched by the last part of the directory's name | |
| `<framework> [Objective-C]`, `objc:<name>`, `objc:<index>/<directory>` | an Objective-C library as a heading in `--imports`, and its key in an export catalog file: the framework's name when a build file names it, otherwise the index and the directory | |
| `function, ordinal N`, `forwarder to DLL.Name, ordinal N`, `ordinal only`, `#N` | Windows binaries, in `--exports`, `--imports` and `--imports-from` (since 2026-12-29): the kind of a name in a binary's export table. A forwarder passes to another DLL's function. An export with no name is listed as `#<ordinal>`, kind `ordinal only` | `forwarder to NTDLL.RtlFoo, ordinal 14` |
| `, C++ <declaration>` after a kind; `<mangled>  = <declaration>` in a `.op` | Windows binaries (since 2026-12-29): the readable form of a C++ name in an import or export table, present when the index was built with `--demangler`. The mangled name before it is what the table states and what is joined. |
| `[imported by ordinal N]` | Windows binaries (since 2026-12-29): the import table gives only an ordinal, and the name was taken from the exporter's table | |
| `[matched by name: <api set> is an API set, not a DLL]` | Windows binaries (since 2026-12-29): the import names an `api-ms-win-*` or `ext-ms-*` API set, and was matched by function name alone, to the one indexed binary that exports it. It can be the wrong DLL when the real provider is not indexed | |
| `?` / `<dll> as indexed exports no <name>: ...`, `<dll> as indexed has no export with ordinal N` | Windows binaries (since 2026-12-29): the DLL is indexed and does not export what is imported, often another version's | |
| `<name> [Windows binaries]`, `pe:<name>` | a Windows binary as a heading in `--imports`, and its key in an export catalog file: the file name, or the path when two indexed binaries share the file name | `kernel32.dll [Windows binaries]`; `pe:System32/kernel32.dll` |
| `// PE tables: <machine> ... // end PE tables` in a `.op` | the import, delay-load and export tables of a Windows binary, written into its `.op` at build time (since 2026-12-29). `#N` under imports is an import by ordinal; `-> DLL.Name` under exports is a forwarder; `// incomplete: <reason>` says a table was left out | `// imports KERNEL32.dll` |
| ``framework `<name>`, catalogued from <index>`` | the reason on a `platform` or `catalogued` row of `--bom` for an external `<Lib/Header.h>` or `@import Lib` (since 2026-12-29) | |
| `apple platform framework (angle include)`, `apple SDK system header (angle include)` | the reason on an Objective-C or C `stdlib` row of `--bom` (since 2026-12-29): a framework on a hand-written list of Apple framework names, or a system header such as `<objc/…>` or `<mach/…>` | |
| `installed by CocoaPods at <dir>/` | after `declared in an indexed <file>` on a `--bom` row (since 2026-12-29): the pod is also in the tree, under `Pods/` | |
| `a.json+b.json`, `@list.txt` (where a catalog file is named) | `--imports`, `--used-by`, `--bom --platform-catalog`, `--merge-catalogs`, the GUI's `--exports-catalog` (since 2026-12-28): several catalog files read as one. `+` joins file names; `@` names a text file with one catalog file per line. A name that exists as a file is that file | `--imports sdk.json+tauri.json` |
| `N catalog files read as one: ... Nothing was written.` | on stderr, when a command was given several catalog files: the libraries in the merge and how many each file held. Followed by a line for each library two files held differently, with the file kept and why | `[imports] 3 catalog files read as one: 503 libraries (tauri_exp.json 51, node_mod.json 327, codex_exp.json 125). Nothing was written.` |
| `<file>#N` | in `--merge-catalogs` output: the Nth catalog inside a file that is several catalogs joined end to end | `all.json#2` |
| `<index> :: <library>` in who-uses | a user that is another library of the same index (Go modules, Rust crates, C# projects; C/C++ uses the same form for directories). A library is never listed as its own user. When the index is the one being listed, this is own use: left out by default since 2026-12-31, shown with `--show-own-use` (the **Show own use** box in the GUI) | `← used by .openai-go :: github.com/openai/openai-go/examples(1)` |
| `<subpath>:<name>`, `*` | keys of a JavaScript package's who-uses data in a catalog: a name of a subpath other than `.`, and an import that binds the module whole | `./v4:z`; `*`; `./v4:*` |
| `imported whole` | in `--exports --used-by` on a JavaScript package: indexes that import the subpath without naming an export | `← imported whole (namespace, require or no entry to read) by .app(3)` |
| `<index> :: <library>` | in `--used-by` and a catalog's who-uses data: a use by another library of the same index. Printed once per index, its libraries after it | `← used by .media3 :: androidx.media3.ui(6), androidx.media3.session(2)` |
| `[unresolved]` / `unresolved` badge | a call with no definition reachable from its site | `push [unresolved] (13 definitions)` |
| `[ambiguous]` / `ambiguous` badge / dashed edge / `name ?` | several reachable definitions; the closest pick is shown, not expanded | `[ambiguous: 2 definitions]`; Mermaid `-.->` to `fmt ?` |
| `// … [cut at N chars; M more. Later in this function: …]` | a `--pseudo-claims` evidence-pack member cut to its head, with an outline of the rest from its own section comments | `L418 2) CLASS seeds…; L444 3) CATALOG seed…` |

The sections below explain each, with a concrete example on the CLI and in the GUI.

## `~` — a heuristic finding

A leading tilde marks a **heuristic-tier** finding (a pattern-matched guess) as opposed to a
mechanical or structural one, keeping the distinction visible rather than presenting every hit with
equal confidence. It's used throughout the AI/ML cells (models, LLM calls, kernels, training,
inference, …).

Both surfaces prepend the `~`. **CLI:** e.g. a heuristically-detected LangChain row prints as `~langchain`,
and the section legend spells it out — *"(~ = heuristic, gated on LLM/MCP context; …)"*. **GUI:** the
same row shows `~langchain` and is also dimmed.

## `[lib?]` — library, not consumer

An over-fire flag on an LLM-call site: the detector suspects it fired on an SDK's *own* source rather
than on code that *uses* the SDK. A `[lib?]` row is one to verify.

Both surfaces. **CLI/GUI:** a call renders as `openai.chat.completions.create [lib?]`; the GUI
tooltip reads *"(library-vs-consumer: over-fires on the SDK's own source)"*.

## `×N` (and `N×`) — a count

Many CodeExam lists are **deduped**: several occurrences of the same thing collapse into one row.
`×N` (or `N×`) is that count — how many occurrences collapsed into one row, how many identical
pipelines or duplicate bodies were grouped, or how many times a string occurs within one function.
Both the leading (`×N`) and trailing (`N×`) forms appear.

Both surfaces. Examples: a duplicate group as `×3`; a referenced URL as `12×  https://api.example.com`;
a repeated string in a digest as `×3 here`; a pipeline group badge `×5`; a Mechanisms row `×2`
when two records (a one-class file's `[class]` and `[file]`) are the same functions, the CLI
naming them on an `also` line instead.

**Seeing what's behind the count.** In the GUI, clicking a deduped row in the left pane drills into
its full list of sites in the upper-middle pane (clicking a site there jumps to it in the lower
pane). On the CLI, `-v` / `--verbose` reveals the full list — for the duplicate commands it implies
`--show-dupes` and lifts the default display cap.

## The instance count vs. the row count

Building on the `×N` count above: the two numbers worth seeing are the number of **rows** (after
dedup) and the larger number of **instances** (the occurrences behind them — an `openai` call made at
twelve places is one row, but twelve instances). CodeExam always shows both, so a cell that's "more
than meets the eye" is obvious.

- **GUI:** each accordion section's **badge** — the small count shown at the right of the section's
  header — shows the *instance* count (pre-dedup), not the smaller row count, so a section with many
  collapsed sites stands out at a glance. Example: a badge reading `23` on a section whose list has 7
  rows.
- **CLI:** the same two numbers appear together in the section header line. Example:
  `7 unique tools (23 sites)` — the 7 deduped rows and the 23 instances behind them.

## `?` — an unknown label

A fallback used when the detector couldn't assign a family, framework, or grouping key.

Both surfaces. Example: a heuristic hit with no family renders as `~?` (the heuristic tilde plus an
unknown family). A trailing `?` appended to a framework name additionally flags that the framework
attribution is ambiguous: the class extends a bare name (`Layer`, `Model`, `Module`) that more than
one framework uses, or (since 2026-12-23) a bare name whose framework no file in the index imports,
and in `--training` a `backward` / `zero_grad` / `optimizer.step` call in an index that neither
imports PyTorch nor defines that method (`PyTorch?`).

## `own code` — implemented here, not a framework's

In the Framework column of `--models` (and the GUI's Models section, and the digest's `Model:`
line) and the Family column of `--training`: the base class a model extends, or the method a
training loop calls, is defined in the index itself. The code implements the thing; it does not
use Keras or PyTorch for it. Both listings print a one-line legend when a row carries the label.
A `~` before it in `--models` (`~own code`, with `(tensor)`, `(optimizer)`, `(loss)`, `(layer)`,
`(autograd function)` or `(base class)` in the Extends column) marks a class read as a model from
its methods and not from what it extends: heuristic, like every other `~`.
See [`DETECTING_AI_ML.md`](DETECTING_AI_ML.md).

## Test / example / demo code

Sites in test, example, benchmark, or demo code can inflate counts and dilute the real-usage signal.
By default CodeExam **shows** them (marked, not hidden) and lets you drop them:

- **GUI:** a row whose every site is test/example code is **dimmed**, and its tooltip notes
  `[test/example code]`. There is no inline text badge in the GUI — the dimming is the signal.
- **CLI:** the same row carries an inline **`[test]`** tag, and CodeExam prints a tip, e.g.
  *"Tip: 4 of 12 tool sites are in test/example code and are listed; add --no-tests to leave them out."*
- **Drop them:** `--no-tests` or `--exclude-tests` (the same thing since 2026-11-19) removes
  AI/ML rows whose every site is test/example code, and leaves test files out of the text
  searches, `--multisect-search`, `--callers`, `--callees` and the listings that read it
  ([`cli.md`](cli.md), `--exclude-tests`). A site is test/example code by the one rule the file
  listings use (since 2026-11-23): a `test`, `tests`, `spec`, `bench`, `mock`, `fakes`, `stubs`,
  `example` or `samples` directory, or a name like `test_x.py`, `x_test.go`, `FooTest.java`,
  `bench_x`, `fake_machine.py` or `conftest.py`, plus, for these rows only, a `demo` or `demos`
  directory. The AI/ML detectors used a pattern of their own before that: it knew `demos/` and
  `conftest` and not `mocks/`, `bench/` or `FooTest.java`.
  (In the GUI, **View → Exclude Tests** hides the AI/ML rows only.)
- **The closing Tip:** whenever a command leaves test code out, whether you asked (`--exclude-tests`)
  or it does so unasked (`--mechanisms`, `--toc`, `--carve`, `--semantic-search`,
  `--show-function-text`), its last line says how many things and what lists them, for example
  *"Tip: 63 mechanisms of test, benchmark, mock and example code left out; --include-tests lists them."*
  or *"Tip: 19 call sites of test, benchmark, mock and example code left out (--exclude-tests); run
  without it to list them."* Nothing is printed when nothing was left out. The rule and the two
  families of command are in [`cli.md`](cli.md), "Test code: when it is listed and when it is left out".

- **`(test)` after a member** in `ce --mechanisms -v`: that function is a test, in a test
  file or under a test attribute in a source file (Rust `#[test]`). The record it is in may
  hold ordinary code too; a record made only of tests carries the tag `test` on its own line.

Of course, test, benchmark, or demo code may be exactly what you're after — in which case just
ignore the `[test]` tag or the dimming; it's a default hint, not a filter. (There's no flag to keep
such rows while suppressing only the marking — the two flags above **drop** the rows instead.)

## Unresolved identifiers

When a model (or other identifier) is passed as a **variable** rather than a string literal, CodeExam
can't resolve it to a concrete name — so it discloses it as unresolved rather than silently dropping
it.

- **GUI:** the row's tooltip notes *"(unresolved variable)"* and the label is styled as a warning.
- **CLI:** the placeholder token `<var>` stands in for the value, and a note reports the count, e.g.
  *"3 model references found, but no id resolved — each is a runtime-determined value"* or
  *"+2 unresolved <var> model ref(s) — excluded"*.

## Call-graph markers

Callers, callees, call trees and the GUI's Calls / Called By tables bind a call to a definition
only when the definition is **reachable** from the call site: the same file for a non-exported or
`static` function, an import path otherwise, never across languages (the rules are in
[`CODEEXAM_KNOWN_LIMITATIONS.md`](CODEEXAM_KNOWN_LIMITATIONS.md)). Three markers say what
happened when that bind was not clean:

- **`(file scope)`** — the call site is at module level, inside no function (a CLI dispatch line, a
  top-level statement). **CLI:** `--callers` groups such sites under `(file scope)`; `--call-tree`
  lists `(file scope) (2x)` among the callers. **GUI:** the Called By table names `(file scope)` as
  the caller, and the diagram draws a `(file scope)` node.
- **`[unresolved]`** — the call has no definition CodeExam can reach from that site: a method on
  some object (`out.push(`), a local of another function, a name from a module the caller does not
  import. The call is kept so it stays visible, but it is not linked and trees do not descend into
  it. **CLI:** `--callees` prints `push [unresolved] (13 definitions)`; `--call-tree` collects them
  once per node as `[unresolved: push, find (method call)]`; `--call-inventory` lists them as
  external with the reason. **GUI:** an `unresolved` badge on the Calls row (tooltip: *"No
  reachable definition in the index"*).
- **`[ambiguous]`** — several definitions are reachable and nothing (no import, no same-file
  definition) says which; the closest one is shown and marked. **CLI:** `--callees` appends
  `[ambiguous]`; `--call-tree` prints `[ambiguous: N definitions]` and does not expand the node;
  `--mermaid` output draws a dashed edge (`-.->`) to a node labelled `name ?`. **GUI:** an
  `ambiguous` badge (its tooltip gives the definition count) and the dashed edge in the diagram.

These are distinct from the `<var>` / "unresolved variable" marker above, which is about a model
*identifier* that is a run-time value, not about a call.

## `ⓘ` — CodeExam's own notes under an AI answer

Every **Overview by AI** (`--overview-by-ai`, and the GUI's button, on the cloud and the local
engines alike) ends with one or more lines beginning `ⓘ`. CodeExam writes them, not the model:
they are appended after the model has finished, never edited into its prose, and they say what
the answer rests on. Each is mechanical — a comparison between two things CodeExam already holds —
not a judgement of the answer. An `--ask-ai` answer carries the first of them, the footer, the
same way; the AI/ML notes are the overview's.

- **`ⓘ Based on N model tool calls: …`** — the evidentiary footer: which CodeExam tools the model
  chose to call, and how often. *"Based on 1 tool call: overview"* means a rewording of the
  deterministic `--overview`, not an independent second view. A parenthetical discloses anything
  CodeExam ran on the model's behalf (a prefetched overview, a substituted tool, a
  verification-only `models_used`).
- **`ⓘ AI/ML SENTENCE UNVERIFIED: the prose above names "X", "Y", …`** — the answer's AI/ML
  sentence named things that CodeExam's own `models_used` result for this index does not
  contain; that result is reproduced under the note. A name may be a vendor or a framework rather
  than a model: the note reports, it does not classify. Only sentences that carry an AI/ML cue are
  scanned, so *"the data model"* and *"a hub-and-spoke model"* are not, and a sentence that
  *denies* models is left to the converse check below.
- **`ⓘ CodeExam's own models_used found no literal model ids in this index; the AI/ML sentence
  above was not checked against it.`** — the zero-id case. When `models_used` found nothing there
  is nothing to compare an affirming sentence against, and CodeExam says so rather than listing
  every name in the sentence as unverified. An invented model id (`GPT-4` on a codebase that has
  none) is still flagged, with the tool's one-line result under it.
- **`ⓘ AI/ML CLAIM CONTRADICTED: the prose above says "…", but CodeExam's own models_used result
  for this index reports N models …`** — the converse: the answer denied models, model ids or
  literals, and the tool found some. A denial of *calling* models is not contradicted by rows
  that are all `declared` (a model-shaped literal in code with no call site found); when such rows
  exist the note says how many.
- **`ⓘ Questions regenerated (sampled, temperature 0.8); the overview above is unchanged.`** —
  written under the "Questions to start with" list when the GUI's **↻ New questions** control
  replaced it with a fresh set from a separate, sampled call. The overview's prose, the other
  notes and the footer are the original run's; this note is what tells the reader of a saved
  pane that the questions came from a second call at a temperature the overview did not use.
  One line, never accumulated across regenerations.

The `<models_used>` block under a note is the tool's own text, reproduced so the reader can judge
for themselves; nothing in a note was read out of the index.

## `// … [cut at …]` — evidence-pack cut markers

An evidence pack (the code a `--pseudo-claims` run hands the drafter for one group; see
[`CODEEXAM_PSEUDO_CLAIMS.md`](CODEEXAM_PSEUDO_CLAIMS.md), "The pack budget") marks every member it
could not show whole, inside the member's fenced body, as a comment line beginning `// …`:

| Marker | Means |
|---|---|
| `// … [cut at N chars; M more]` | the budget was evened across the group's members; this one shows its first N characters and M are not shown |
| `// … [truncated for evidence-pack budget]` | the member ran past the per-anchor cap, or past the budget under `--pack-fill first`, and shows its head |
| `// … [middle cut: N chars omitted; a constant keeps its head and its tail]` | a constant (a prompt, a table) keeps both ends, since a prompt's output section sits at its end |

Since 2026-10-31 a cut **code** member's marker goes on with an outline of the part not shown,
taken from the function's own section comments: `Later in this function:` then one entry per
comment block, `L<line> <the block's first line>`, clipped, at most eight, the whole within 400
characters and a third of the member's allowance, and paid for from the head so the pack stays
within budget. Only full-line comments at the body's own indentation count: a comment nested in
a block is not a heading, and a `// ----` rule has no words. The entries are shortened when more
blocks are waiting, so a tight allowance lists more parts with less of each. Line numbers are
the file's, counted from the first line of the packed text (which starts above the function's
recorded line by its doc comment). A function with no such comments beyond the cut keeps the
plain marker. The grouper's seed function evened to 960 characters, in the dry run of
2026-10-31:

```
// … [cut at 651 chars; 19447 more. Later in this function: L404 Rescue bookkeeping
// (--body-match-…; L418 2) CLASS seeds for the unassigned…; L444 3) CATALOG seed
// (OPT-IN --catalog…; L534 4) LITERAL seed (OPT-IN --literal…; L588 5) BODY-MATCH
// rescue (OPT-IN --bo…; L632 6) FILE seed (OPT-IN) — a SMALL f…; L684 RETURN STATS
// ALONGSIDE THE GROUPS…]
```

Measured on the 183-group candidates list of CodeExam's own code that day: 189 of the 416 cut
code members carry an outline.

## Related

- [`CODEEXAM_GUI.md`](CODEEXAM_GUI.md) — how this notation looks in the GUI.
- [`DETECTING_AI_ML.md`](DETECTING_AI_ML.md) — the AI/ML cells, where most of the notation appears.
- [`CODEEXAM_BROWSING.md`](CODEEXAM_BROWSING.md) — other catalogs and lists that use it too: e.g.
  **Referenced resources** shows `×N` reference counts, and the **duplicate** lists show `×N` per
  group.
