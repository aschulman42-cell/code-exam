# Imports, exports and the bill of materials: which report, and how to read it

> **A how-to, kept short.** Every option here has its full entry in [`cli.md`](cli.md); the
> reasons these reports exist, a worked example and what was measured are in
> [`CODEEXAM_MAPPING_DEPENDENCIES.md`](CODEEXAM_MAPPING_DEPENDENCIES.md); the marks are in
> [`CODEEXAM_NOTATION.md`](CODEEXAM_NOTATION.md); the limits in
> [`CODEEXAM_KNOWN_LIMITATIONS.md`](CODEEXAM_KNOWN_LIMITATIONS.md). Output shown below is
> from real runs on 2026-12-29, on the index named above each block, cut to a few lines.

## Contents

<!-- contents:start -->
- [The two directions](#the-two-directions)
- [Which report for which question](#which-report-for-which-question)
- [One dependency can be in four reports](#one-dependency-can-be-in-four-reports)
- [Reading a row](#reading-a-row)
- [Catalogs in four commands](#catalogs-in-four-commands)
- [Languages](#languages)
- [What these reports do not see](#what-these-reports-do-not-see)
<!-- contents:end -->

## The two directions

An index offers names (its exports) and takes names (its imports). Each can be read alone,
or set against the other side of other indexes. The options and the GUI lists mirror each
other (since 2026-12-31):

| | Exports: what this index offers | Imports: what this index takes |
|---|---|---|
| Alone | `--exports` · GUI **Exports** | `--imports` (the listing of `--census-imports`) · GUI **Imports** |
| Against other indexes | **who uses** it: `--exports --used-by <catalog>` · GUI **Exports against catalog** | **who provides** it: `--imports <catalog>` (or `--imports-from <index>`) · GUI **Imports against catalog** |
| Add this index to a catalog | `--exports --emit-catalog <file>` | `--imports --emit-catalog <file>` |

- **One file serves both directions.** A catalog holds, for each index it was written from,
  what that index exports (its libraries) and what it imports (recorded as uses of the
  libraries in the file). There is no separate "imports catalog" and "exports catalog".
- **The two `--emit-catalog` commands are the same writer.** Either adds the index to the
  file and does both things: writes its exports, and records its imports. The output says
  both, the side asked for first.
- **"Used by" knows only the indexes a catalog was written from.** To see that code B uses
  a name of library A, both must have been added to the file: A for its exports, B for its
  imports. If B is missing, every name of A reads "none".
- **A name can have more than one provider.** The join names the library it chose and the
  others (`also in ...`); for a C/C++ header that several libraries have, it chooses none
  and marks the row `M` (ambiguous).
- **Own use is left out, in both directions.** An index of many libraries (a
  `node_modules`, an SDK) is mostly its own user and its own provider. "Who uses" leaves
  out this index as a user of its own names, and "who provides" leaves out the libraries
  this index itself provides; each says how many it left out. `--show-own-use`, or the
  **Show own use** box in the GUI's catalog control, counts them.
- **A module imported whole credits no name.** `import chalk from 'chalk'` uses the package
  and names none of its exports, so no export of chalk gets a user from it.

To see who uses the packages of a `node_modules` index from the code of a project:

```
ce --ndx .node_modules --exports --emit-catalog cat.json   # the packages: what they offer
ce --ndx .project --imports --emit-catalog cat.json        # the project: what it takes
ce --ndx .node_modules --exports web-tree-sitter --used-by cat.json
    A   Parser      ->  web-tree-sitter/web-tree-sitter.js:3152
          ← used by .project(1)
```

In the GUI: `ce --gui --ndx .node_modules --exports-catalog cat.json`, then **Exports against
catalog**. The option is named for the first use it had; the file is the same catalog.

## Which report for which question

| Question | Command | GUI list | A row is |
|---|---|---|---|
| What does this code load from outside itself, and how do we know? | `--bom` | Bill of Materials (BOM) | a package or header, its class, and the reason for the class |
| Which imported names are used most? | `--imports` or `--census-imports` (with `--multi-index`: across indexes) | Imports | an imported name, ranked by sites |
| What does this library say it offers? | `--exports` | Exports | a name the library exports, with where it is defined |
| Which of a library's names does this project use, and are they public there? | `--imports-from <index>` or `--imports <catalog>` | Imports against catalog | an imported name and a verdict |
| Who uses this exported name? | `--exports --used-by <catalog>` | Exports against catalog | an exported name with its importers |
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

#### Reading the marks of `--imports` and `--imports-from`

Both reports end with the marks that appear on their rows and a pointer to this section,
then, under `In this run:`, the counts that belong to the index examined. What follows is
what each language's join reads and what its marks mean. It is the same for every index.
Until 2026-12-31 the reports printed it at their end, a paragraph for each language.

**Python**

A Python library is named as code imports it (since 2026-12-31): an index built from
`pytorch-with-gpu.zip` provides `torch`, not `pytorch-with-gpu`. A catalog written before that
names such libraries after their archives, and they show no user; reading it prints a note saying
which indexes to emit again. What is and is not taken off a path: [`cli.md`](cli.md), `--exports`.

```text
Python: static resolution against the catalog's baked tiered exports. Names reachable only via
live module-__all__/lazy-registry rescue (see --imports-from) read as not-found; lazy packages are
caveated, not mislabeled.

"no definition in this index" is a resolved name: the library exports it, and no definition of it
was found in the indexed source (compiled code, generated code, or a name bound when the module
loads).
```

**Java/Kotlin**

```text
Java/Kotlin: an import is judged by its type, from the annotations the library put on it.
"restricted" (R) is a public type its authors marked as not their stable API; the marker is named.

A type is judged from the annotations and javadoc directly above it; a nested type and a
statically imported member are looked for in the type's file, and their own markers and visibility
are not read. Against a catalog, a statically imported member is judged by its type alone: a
catalog holds no members (--imports-from checks them). A star import of a whole package is counted
and not judged.
```

**JavaScript/TypeScript**

```text
JavaScript/TypeScript: an import is taken to a package, then through the package's exports map to
a file, then to a name. "package level" (P) names no export, or one that cannot be checked: the
whole module was bound (import * as x, import x, require) and is used whole or was not followed,
or the name is a type, or the package exports one value. "not exposed" (U) is a subpath the
package's exports map does not publish.

"entry not in the index" (N): the package is declared and the file its package.json names is not
in that index. It is not "not found". The usual cause: the indexer leaves out dist/, build/,
vendor/ and node_modules/ directories, and published packages keep their code in dist/. No build
option includes them (--include-vendored is for --candidates only); to read that code, build an
index from inside the directory (--build-index <pkg>/dist).

A member is one site per file that uses it. A member that is not among the exports is listed at
package level: it may be a property of an exported value (chalk.red, program.option), and those
are not read. A name is followed within its file only.
```

A JavaScript/TypeScript row that is not resolved gives its reason in a few words (since
2026-12-31; before, the full text was on every row). What each stands for:

| On the row | In full |
|---|---|
| `pattern <pattern>: no names in a catalog` | exposed by a pattern of the exports map; a catalog holds no names for it (--imports-from reads the file) |
| `file path; the package has no exports map` | a file path into a package with no exports map; not catalogued (--imports-from reads the file) |
| `bound whole, also used whole; members listed by name` | the module is bound to a name that is also passed, called or re-exported whole; the members it uses are listed by name |
| `bound whole, only used whole` | the module is bound to a name that is only used whole: called, passed, constructed or re-exported |
| `bound whole, never used` | the module is bound to a name that the file never uses |
| `bound whole, name declared again; members not followed` | the module is bound to a name that the file declares again, takes as a parameter or assigns; its members are not followed |
| `not an export of <package>; may be a property of one` | not among the exports of the package; it may be a property of an exported value, and those are not read |
| `not an exported value; may be a type` | not among the exported values; in TypeScript it may be a type, and declarations (.d.ts) are not read |
| `not judged: the entry re-exports what is not in the index` | not judged: the entry re-exports files or packages that are not in the index |
| `not judged: <package> exports one value` | not judged: the package exports one value, and its properties are not read |

The first two are rows of `--imports <catalog>` only. That report counts them once, under
`In this run:`, and names `--imports-from` there.

**C/C++**

```text
C/C++: an #include is joined to a header, by the file whose path ends with the included name;
which functions of the header are used is not followed. Tiers are evidence, not declarations: A a
name in the header carries an export marker, B the header is published (an include/ directory, a
build file's header list), C it is included from outside its own directory. "ambiguous" (M):
several headers carry that name and include paths from build files are not read, so none is
chosen. An angle-bracket include of a system header name is left to the system.

Against a catalog, an include that names no directory is matched only to a header that is marked
or published (tier A or B); a tier C header needs its directory in the include.
```

**Go**

```text
Go: an import names a package; the names are the ones the importing file selects from it
(pkg.Name). "package level" (P) is an import from which no name is selected that way: a blank or
dot import, or a package used only through a differently spelled local name. "restricted" (R) is a
package under an internal/ directory. Methods, build constraints and files that are not in the
index are not read, so "not found" (?) can be a name that a generated or platform-specific file
declares.
```

**Rust**

```text
Rust: a use path names the item, and is joined by that path; so is a path written out in full
where it is used (tauri::Builder::default()), when the importing crate's Cargo.toml is in the
index to say what its dependencies are. "package level" (P) is a path that stops at a module or
the crate, or ends in *: no item is named. "restricted" (R) is #[doc(hidden)].
"private-or-internal" (!) is an item or module that is there and is pub(crate) or private. Items
made by macros, #[cfg] conditions, methods and dependencies renamed in Cargo.toml are not read, so
"not found" (?) can be a name a macro declares or another crate's module re-exported whole.
```

**C#**

```text
C#: a using directive names a namespace, so the types are the ones of that namespace whose names
appear in the file as words; a file's own namespace and its parents are read as if imported.
"package level" (P) is a using from which no type is named (extension methods, or nothing).
"private-or-internal" (!) is an internal type named outright (using static, an alias,
Namespace.Type); InternalsVisibleTo is not read. A namespace is joined to every library that
declares it, whether or not the project references that library: project and package references
are not read. Members, nested types and #if conditions are not read.
```

**Swift**

```text
Swift: an import names a module, so the names are the ones of that module that appear in the file
as words; `import struct M.Name` names one outright. "package level" (P) is an import from which
no top-level name is written (members and extensions only, or nothing). "restricted" (R) is @_spi.
"private-or-internal" (!) is an internal name reached through @testable import, or one named
outright. A word in the file that is also a name of the module is counted as a use of it, whatever
else of that name is in scope. Members, extensions, @_exported re-exports and #if conditions are
not read.
```

**Scala**

```text
Scala: an import path names a type (or a member through it), and is joined by that path, tried as
written and then under each package the file is in. The imports of Java and Kotlin files are read
too: a Java file that imports a Scala type is a user of it. "package level" (P) is a wildcard
import of a package from which no type is named, or an import of a package or of a package object
member. "restricted" (R) is private[pkg] or @Private. "private-or-internal" (!) is a private type
or one in a test source set. A wildcard import and the file's own packages are joined by the type
names the file writes as words. In a package that Java files also declare, a name that is not a
Scala type is left to the Java join and not reported as missing. Members, implicits, givens,
export clauses and build.sbt are not read.
```

**Objective-C**

```text
Objective-C: #import <Lib/Header.h> names a library and a header, a quoted import a header
(matched by file name when exactly one library has it), @import Lib; a library. None names a
declaration, so the names are the ones of that header that the importing file writes as words; an
umbrella header (one that declares nothing itself and imports the library's other headers) and
@import stand for all of the library's public headers. A category has no name a file writes: it is
counted where its own header is imported directly. "package level" (P) is an import from which no
class, protocol or other name is written (methods and macros only, or nothing). "restricted" (R)
is a private header. "private-or-internal" (!) is a project header an Xcode target does not ship.
"not found" (?) is a header the library as indexed does not have: often another version's. A word
in the file that is also a name of the header is counted as a use of it. The imports of files
under Pods/ and Carthage/ are a dependency's own and are left out. Methods, properties, macros,
prefix headers (.pch) and names a header passes on from the headers it imports are not read.
```

**Windows binaries**

```text
Windows binaries: an import table names a DLL and, for each function, a name or an ordinal;
delay-load imports are counted with the rest. A DLL is matched by file name, and only a copy built
for the importer's machine (x64, x86, arm64); of several such copies, the one in the importer's
directory, else none. An import by ordinal takes its name from the exporter's table and is marked
[imported by ordinal N]. An api-ms-win-* or ext-ms-* name is an API set, not a DLL: such an import
is matched by function name alone, only when exactly one indexed binary exports that name itself,
and is marked [matched by name]; otherwise it is left out. "not found" (?) is a name or ordinal
the DLL as indexed does not export: often another version's. What a program loads at run time
(LoadLibrary, GetProcAddress) is in no table and is not joined.
```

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

A catalog is a file of what indexes export and import, made from one or more indexes, so
that one index's imports or exports can be set against the others' without their indexes at
hand. See [The two directions](#the-two-directions).

```
ce --build-index <library source> --index-path .lib        # 1. index the library
ce --ndx .lib --exports --emit-catalog cat.json            # 2. add the library to the catalog
ce --ndx .app --imports cat.json                           # 3. who provides the app's imports
ce --ndx .app --imports --emit-catalog cat.json            #    add the app to the catalog
ce --ndx .lib --exports --used-by cat.json                 # 4. who uses each name of the library
```

- `ce` is `node src/index.js`.
- Adding an index (steps 2 and the second line of 3) writes its exports and records its
  imports, whichever of `--exports` and `--imports` it is given with. Several at once:
  `--multi-index both.txt --exports --emit-catalog cat.json`, where `both.txt` lists index
  folders, one per line. Every emit also writes `cat.json.uses.jsonl` beside the catalog: each
  index's imports, kept so that the multi-index command run again (after a stopped run, or with
  indexes added to the list) reads only the indexes that are new or have changed, and so that a
  library added later is credited with the indexes emitted before it.
- **"Used by" needs the users in the catalog, not the provider** (since 2026-12-31).
  `ce --ndx .pytorch --exports --used-by manning_cat.json` works when `manning_cat.json` was
  written from `.Manning_books` alone: the index's libraries are joined, for that run, to the
  imports the file has on record, and nothing is written. Emitting both into one file (in either
  order, or with `--multi-index`) gives the same rows and keeps them. A catalog written before
  that date has no imports on record and says so.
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
