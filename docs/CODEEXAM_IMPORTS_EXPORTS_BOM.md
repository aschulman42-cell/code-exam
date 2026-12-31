# Imports, exports and the bill of materials: which report, and how to read it

> **A how-to, kept short.** Every option here has its full entry in [`cli.md`](cli.md); the
> reasons these reports exist, a worked example and what was measured are in
> [`CODEEXAM_MAPPING_DEPENDENCIES.md`](CODEEXAM_MAPPING_DEPENDENCIES.md); the marks are in
> [`CODEEXAM_NOTATION.md`](CODEEXAM_NOTATION.md); the limits in
> [`CODEEXAM_KNOWN_LIMITATIONS.md`](CODEEXAM_KNOWN_LIMITATIONS.md). Output shown below is
> from real runs on 2026-12-29, on the index named above each block, cut to a few lines.

## Contents

<!-- contents:start -->
- [Which report for which question](#which-report-for-which-question)
- [One dependency can be in four reports](#one-dependency-can-be-in-four-reports)
- [Reading a row](#reading-a-row)
- [Catalogs in four commands](#catalogs-in-four-commands)
- [Languages](#languages)
- [What these reports do not see](#what-these-reports-do-not-see)
<!-- contents:end -->

## Which report for which question

| Question | Command | GUI list | A row is |
|---|---|---|---|
| What does this code load from outside itself, and how do we know? | `--bom` | Bill of Materials (BOM) | a package or header, its class, and the reason for the class |
| Which imported names are used most? | `--census-imports` | Imports | an imported name, ranked by sites |
| What does this library say it offers? | `--exports` | Exports | a name the library exports, with where it is defined |
| Which of a library's names does this project use, and are they public there? | `--imports-from <index>` or `--imports <catalog>` | | an imported name and a verdict |
| Who uses this exported name? | `--exports --used-by <catalog>` | | an exported name with its importers |
| What does the code reach by URL, host, environment variable or command? | `--referenced-resources` | Referenced Resources | a string the code points to |
| Which models does it name or call? | `--models-used` | Models Used | a model and how it is reached |
| Which HTTP routes does it declare, and which does it call? | `--client-server` | Client / Server | a route or a call |
| Whose code is in the tree? | `--copyrights` | Copyrights | a holder named in file headers |
| Why is this package in the lockfile? | `--why-depends <package>` | | a chain from the package to the code that needs it |
| Which calls go to something not in the index? | `--call-inventory` | | a called name with no definition here |
| Which files of the index depend on which? | `--file-map`, `--file-tree` | | an edge between two files |

`--bom` and `--census-imports` read the same import statements. The census ranks them by
imported name and leaves out imports of the code's own files; the bill of materials groups
them by package, counts the code's own files as *internal*, and says why each row has its
class. If you want one of the two, it is `--bom`.

## One dependency can be in four reports

A package is one way to depend on something. A service reached over the network has no
package and no import; `--bom` lists its host in a section of its own, not as a package. On
CodeExam's own source (`.CE`):

| The dependency | `--bom` | `--referenced-resources` | `--models-used` |
|---|---|---|---|
| Anthropic's API | `@anthropic-ai/sdk`, external, 1 site | `https://api.anthropic.com/v1/messages` (7), `ANTHROPIC_API_KEY` (8) | `claude-sonnet-4-6` (22) |
| OpenAI's API | no package row, because the code imports no package for it; `api.openai.com` under *Services reached over the network* | `https://api.openai.com/v1/chat/completions` (2), `OPENAI_API_KEY` (5) | `gpt-5.1` (9) |
| Models run locally | `node-llama-cpp`, external, 7 sites | the `huggingface.co` URLs the model files come from | the `.gguf` files |

Nothing ties a package row to a host row: `@anthropic-ai/sdk` and `api.anthropic.com` are
both in `--bom`, and neither names the other. Nor does a report tie its rows to another
report's. To answer "what does this code depend on", run `--bom`, then
`--referenced-resources`, then `--models-used` if the code uses models.

## Reading a row

### `--bom`

`.MWPhoto` (an Objective-C application with its CocoaPods dependencies):

```
  internal        275 site(s) — this corpus's own code
  stdlib          104 site(s) — language standard library / platform SDK
  third-party      14 site(s) — declared by an indexed package manifest
  vendored          0 site(s) — resolve into a carried-in-tree subtree
  external          0 site(s) — outside this index and the stated lists

  sites  class        target                          why
      2  third-party  SDImageCache.h                  declared in an indexed MWPhotoBrowser.podspec (`SDWebImage`); installed by CocoaPods ...
      1  third-party  Expecta/Expecta.h               declared in an indexed Podfile (`Expecta`); installed by CocoaPods ...
```

- **A site** is one import, include or `use` statement.
- **The class** is decided from evidence, and **why** names it: a manifest that declares
  the package, a standard-library list, a file of the index the path resolves to.
- **external** is what is left: nothing in the index or the stated lists accounts for it.
  It is not a finding that the code is someone else's.
- `[test-only]` on a row means every site is in test code.
- A *Services reached over the network* section lists the hosts the code reaches by URL,
  when there are any. From `.CE_122526`:

  ```
  sites  evidence           host                                  paths                             e.g.
      7  configured         api.anthropic.com                     /v1/messages                      src/server.js:306
      3  configured         api.openai.com                        /v1 /v1/chat/completions          src/server.js:373
  ```

  `called (fetch)` and the like: the URL is in a request call. `configured`: it begins a
  string assigned to a URL-like name or beside an environment variable. `api-shaped`: only
  the URL's shape says so, the weakest. These rows are not packages and are in none of the counts
  above. Hosts seen only in comments, documents or other strings are counted and not listed.
  In the GUI, the Bill of Materials (BOM) list shows the same rows.
- A *Dynamic loading* section follows, for what is loaded by name at run time
  (`dlopen`, `LoadLibrary`, `Class.forName`, `import(expr)`), and a short list of copyright
  holders.
- `--bom --catalog <file>` asks a catalog about the external rows and counts what it
  recognises apart, as *platform* or *catalogued*.

#### What `--bom` reads

`--bom` ends with a three-line *Coverage* note that names this section; it is the same for
every index. Lines about the index itself follow it under *In this index:*, when there are
any (HTML that was not indexed, a language with no manifest to check against). In the GUI,
the Coverage part of the Bill of Materials (BOM) list opens this section in the upper
middle pane. In full:

- **Import statements**: `import`, `include`, `use`, `require` and their kin in Python,
  JS/TS, C/C++, Objective-C, Java/Kotlin, C#, Go, Rust, Swift and Scala.
- **Tags in HTML**: script, stylesheet and importmap tags in indexed HTML and page
  templates. HTML and most template types are not indexed by default and need
  `--add-extensions .html,.htm` when the index is built; the note says so when the index
  has JavaScript and no HTML.
- **A library under a vendored directory** (`vendor/`, `third_party/`, ...): the directory
  is skipped at build, so a library loaded from one is reported from the tag alone, and its
  version from the file name or URL.
- **Manifests, lockfiles and build files** are indexed by name in every default build. Of
  the lockfiles, `package-lock.json`, `Pipfile.lock`, `composer.lock`, `go.sum`,
  `Cargo.lock` and `poetry.lock` are read; `yarn.lock` and `pnpm-lock.yaml` are not yet.
- **Rust**: a path written out in full (`tauri::Builder::default()`) is counted as a site
  of the crate it names where that crate is listed in the file's own indexed `Cargo.toml`,
  one site per line; without the `Cargo.toml` only `use` lines are counted.
- **Run-time loads** (`dlopen`, `LoadLibrary`, `Class.forName`, `importlib`,
  `require(expr)`), and since 2026-12-29 the URLs that make a host a service.
- **Not read**: a binary's import table (see `--imports`), and what a package does once
  loaded. More under [What these reports do not see](#what-these-reports-do-not-see).

### `--census-imports`

`.CE`:

```
rank  count  import
   1     95  node:test.describe
   4     81  node:fs.default
  20      7  node-llama-cpp
```

The import is `module.name`: `describe` taken from `node:test`. `.default` is the module's
default export. A module imported whole has no name after it. `node:fs` and `fs` are
counted as written, so one module can have two rows.

#### What `--census-imports` reads

The census ends with the same kind of three-line *Coverage* note, and its own *In this
index:* lines. In full:

- **Import statements** in Python, JS/TS, C/C++, Objective-C, Java/Kotlin, C#, Go, Rust,
  Swift and Scala, counted as written.
- **Tags in HTML**: script, stylesheet and importmap tags in indexed HTML and page
  templates. HTML and most template types need `--add-extensions .html,.htm` when the
  index is built. A library loaded from a vendored directory is counted from the tag alone.
- **Not classified.** The census does not say whose code a target is, and reads no
  manifest or lockfile; `--bom` does both.
- **Not counted**: run-time loads (`dlopen`, `LoadLibrary`, `require(expr)`). The census
  says how many there are, and `--bom` lists them.

### `--exports`

`.winbins` (35 Windows system binaries), `--exports version.dll`:

```
library version.dll   (export table in System32)   1 export table, 17 name(s)
        GetFileVersionInfoA                function, ordinal 1 ->  System32/version.dll.op:107
        VerLanguageNameA                   forwarder to KERNEL32.VerLanguageNameA, ordinal 14 ->  System32/version.dll.op:120
```

- A **library** is what can be imported by name: a package, a module, a crate, a
  framework, a binary. Beside it is what makes it one (`package.json`, `go.mod`, a podspec,
  an export table).
- Each name has a kind and, after `->`, where it is defined.
- With no library named, the listing is a summary: a line per library and no names.
- For Python, Java/Kotlin and C/C++ a letter in front of a name (`A`, `B`, `C`, `R`) says
  how strong the evidence is that the name is public; see the notation page.

### `--imports-from <index>` and `--imports <catalog>`

`.MWPhoto` joined to `.ios81_headers` (headers of iOS 8.1 frameworks):

```
  A import sites targeting B: 20 (28 distinct names)
  verdicts: 25 resolved, 3 package level, 0 restricted, 0 private-or-internal, 0 not found

     NSString                             ->  Frameworks/Foundation/NSString.h:13 (class)  [matched by directory]  | 3 site(s)
```

- **A** is the index being examined; **B** is the library's index, or the catalog.
- **resolved**: the name is exported by the library, at the place shown.
- **package level** (`P`): the import reaches the library and no single name can be
  judged, for example an umbrella header or a module imported whole.
- **restricted** (`R`): exported, and marked by the library as not its stable API.
- **private-or-internal** (`!`): the name exists in the library and is not exported.
- **not found** (`?`): the library is there and has no such name. Often a different
  version of the library than the one the code was written against.
- A note in square brackets says the match was made on weaker evidence than a declared
  name (`[matched by directory]`, `[matched by name: ...]`, `[imported by ordinal 6]`).
- An import of a library that is not in B gets no row. The join does not say "not found"
  about a library it does not have.

### `--exports --used-by <catalog>`

A catalog of `.MWPhoto` and its frameworks, `--exports MBProgressHUD.h --used-by`:

```
        MBProgressHUD                      class     ->  MBProgressHUD.zip!MBProgressHUD-master/MBProgressHUD.h:88
            ← used by .MWPhoto(1)
        MBProgressHUDAnimation             enum      ->  MBProgressHUD.zip!MBProgressHUD-master/MBProgressHUD.h:54
```

A name with a `← used by` line is imported by the index named, at that many sites. A name
with none is imported by no index of the catalog.

### `--referenced-resources`

`.CE`:

```
Network (URLs) (28):
  7×  https://api.anthropic.com/v1/messages  [api.anthropic.com]  — const apiUrl = opts.apiUrl || ...
Environment variables (22):
  8×  ANTHROPIC_API_KEY  — cloudKey = args.api_key || process.env.ANTHROPIC_API_KEY || '';  (src/index.js:684)
```

The count, the string, its host in brackets, and one line of code that holds it. A string
in a comment or a test counts like any other.

### `--copyrights`

`.CE`:

```
  files  presumption   holder                                      e.g.
    263  first-party   Andrew Schulman                             src/archive.js:2
```

The holder is what a header notice says. *first-party* and *third-party* are presumed
from the counts: the holder of most files is taken to be the owner. It is not a finding
about who owns anything.

## Catalogs in four commands

A catalog is a file of what libraries export, made from one or more indexes, so that
another index's imports can be judged without the libraries' indexes at hand.

```
ce --build-index <library source> --index-path .lib        # 1. index the library
ce --ndx .lib --exports --emit-catalog lib_cat.json        # 2. write what it exports
ce --ndx .app --imports lib_cat.json                       # 3. judge the app's imports
ce --multi-index both.txt --exports --emit-catalog all.json
ce --ndx .lib --exports --used-by all.json                 # 4. who uses each name
```

- `ce` is `node src/index.js`. `both.txt` lists index folders, one per line.
- Step 2 writes every name of every library of the index, whatever a listing shows.
- With both indexes on disk, `--imports-from .lib` does step 3 with no file.
- A catalog can describe a platform: `--as-platform` marks its libraries as the
  platform's own, and `--bom --catalog` then counts them apart.
- For C/C++ headers with no sign of being public, `--all-headers` puts them in the catalog.

## Languages

✓ read; ◐ read in part; blank, not read. The sentence behind each mark is in the
*Which language has what* table under `--exports` in [`cli.md`](cli.md).

| | Imports counted (`--bom`, census) | Exports listed | Imports joined to exports | `--used-by` |
|---|:-:|:-:|:-:|:-:|
| Python | ✓ | ✓ | ✓ | ✓ |
| Java, Kotlin | ✓ | ◐ types | ◐ types | ◐ types |
| JavaScript, TypeScript | ✓ | ✓ | ✓ | ✓ |
| C, C++ | ✓ | ◐ headers; names where marked | ◐ to a header | ◐ |
| Go | ✓ | ✓ | ✓ | ✓ |
| Rust | ✓ | ✓ | ✓ | ✓ |
| C# | ✓ | ◐ types | ◐ types | ◐ types |
| Swift | ✓ | ✓ | ✓ | ✓ |
| Scala | ✓ | ◐ types | ◐ types | ◐ types |
| Objective-C | ✓ | ✓ | ✓ | ✓ |
| Windows binaries (`.op`) | | ✓ | ✓ binary to binary | ✓ |

## What these reports do not see

- **Some services reached by URL.** `--bom` lists a host in its services section when the
  URL is where a request is made or configured, or looks like an API. It does not see a host
  built at run time or read only from configuration, or a service reached through a package
  that keeps its URL to itself. See also `--referenced-resources` and `--client-server`.
  The other reports do not list services at all. `--census-imports`, `--imports` and
  `--imports-from` end with a line, `Reached with no import: N hosts ...`, that gives the
  count and points to `--bom`.
- **Routes the code serves.** An HTTP route is offered to other code with no export.
  `--exports` ends with `Offered with no export: N HTTP routes ...` and points to
  `--client-server`, which lists them.
- **What is loaded at run time by a computed name.** `--bom` counts the sites and cannot
  name the target.
- **What a call uses.** An import says a name was brought in, not that it was called, and
  a call in source code is not joined to the library that provides it.
- **Properties and members.** `chalk.red`, a method of an exported class: the export
  catalog stops at the exported name.
- **Code left out when the index was built.** A dependency folder that was not indexed
  (`node_modules`, `Pods`, a vendored directory skipped by extension) cannot be joined;
  its imports show as *package level* or *entry not in the index*.
- **A binary's imports in `--bom`.** They are joined by `--imports` and `--imports-from`
  and are not counted by `--bom` or the census.
- **An index built before a feature existed.** A catalog language added later, or a
  binary's tables, appear only after the index is rebuilt.

The full list, with dates and measurements, is in
[`CODEEXAM_KNOWN_LIMITATIONS.md`](CODEEXAM_KNOWN_LIMITATIONS.md).
