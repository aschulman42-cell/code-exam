# The CodeExam MCP server

`node src/mcp-server.js` exposes an indexed codebase as **Model Context Protocol** tools, so an AI
client — driven by Claude, ChatGPT, Gemini, or a local model (see below) — can search, extract,
and analyze the code directly rather than being told about it. The server
speaks **STDIO**: the host launches it as a local child process and talks to it over
stdin/stdout, with **no network socket** — the same local-only posture as the rest of CodeExam.
Point it at an index the way you would the CLI (`--index-path`), or switch indexes at runtime with
the `load_index` tool.

## One tool table, three menus, three paths to it

The `TOOLS` table in `src/mcp-server.js` is the only registration. Every surface that lets a model
call CodeExam draws its names, descriptions and input schemas from that table, and every call,
whatever the path, runs through the same `handleTool` router: same arguments, same answer. So
"does the local model use MCP?" has two true answers. It uses the MCP server's tools; it does not
speak the MCP protocol to reach them.

| Surface | Menu | Path to `handleTool` |
|---|---|---|
| External MCP clients (Claude Code, Claude Desktop, …) | every registered tool | MCP over STDIO to `src/mcp-server.js` as a child process |
| Overview by AI, cloud engine | the overview menu: `AI_OVERVIEW_TOOL_NAMES` in `src/core/ai-overview.js`, sixteen orientation tools | the cloud engine spawns `src/mcp-server.js` itself and calls over STDIO |
| Overview by AI, local model (CLI and GUI) | the same overview menu | in-process node-llama-cpp function calling: no subprocess, no stdio, no JSON-RPC |
| GUI Chat and `--ask-ai`, cloud engine | every registered tool | the provider's own tool-use API, each call answered in-process by `handleTool` |
| GUI Chat and `--ask-ai`, local model | the curated core: `CURATED_LOCAL_CHAT_TOOLS` in `src/core/local-chat-tools.js`, ten tools (`list_mechanisms` joined the measured eight on 2026-11-03 and `concepts` on 2026-11-25, both unmeasured); `CE_LOCAL_CHAT_TOOLS` changes it for one launch | in-process node-llama-cpp function calling |

The counts are the live ones at this writing; the table in the next section is the authoritative
list, and no total is written here because it changes with every tool added. `CE_LOCAL_CHAT_TOOLS`
touches only the local Chat menu, never the overview's.

What the local path adds, each measured against a failure in
[`cloud-gpu-chat-testing.md`](cloud-gpu-chat-testing.md): a call and character budget scaled to the
context size, a refusal of identical repeat calls (which waste context), a 4,000-character cap on
each tool result, tool descriptions trimmed to 280 characters in the menu the model sees, and
neutralization of chat-template control tokens inside tool results, so retrieved text cannot end a
turn. The GUI's local Overview by AI shares the model the server already loaded rather than loading
its own, because a second copy beside the first measured out of memory on a 24 GB GPU.

## The tools

The tools CodeExam registers, grouped below by purpose. The descriptions are condensed from the
server's own registrations, so **this table can drift as tools change — `src/mcp-server.js` is
the authoritative list.**

**A caution on result caps.** Like the CLI and GUI, several tools **cap their results by default**
(a search or listing returns the top N). A capped result is *not* evidence that the codebase lacks
something — the missing item may simply be past the cap. When absence matters, raise the tool's
limit and re-run; this is the MCP face of the result-cap limitation in
[`CODEEXAM_KNOWN_LIMITATIONS.md`](CODEEXAM_KNOWN_LIMITATIONS.md) (#137).

[[Open Q5: confirm whether the tool *output* carries the `~` / `[lib?]` / `×N` notation the CLI and
GUI use, and document it here if so.]]

| Tool | What it does |
|---|---|
| **Orientation** | |
| `overview` | **Start here.** One-shot orientation to an unfamiliar index — size, languages, top-level structure, top domain vocabulary, key files by density, entry points, and "watch" notes — ending with a suggested `Next:` step. |
| `capabilities` | What CodeExam can do and which tool to use for it — orientation, search, reading code, cross-reference, detection, and the patent-claim-to-code workflow. For a model unsure which tool fits. |
| `stats` | Index statistics: file, function, and line counts. |
| `concepts` | What to look for after `overview`: the words the code seems to be about (pieces of its names, found with no model), more of them than the dozen `overview` prints and in the same order; each with an example name, up to three files, and the number of mechanisms named for it when the index has a mechanisms file. `concept` shows one in full, with its files and its mechanisms by id and label; `max`; `include_tests`. The same rows as `ce --concepts`, from the same code, without the bracket that says which section of `--carve` holds a concept's mechanisms: the command prints that when given `--carve`, and the tool does not. A suggestion, not a finding: see [`CODEEXAM_CONCEPTS.md`](CODEEXAM_CONCEPTS.md) for how often it is right. In the local Chat's curated menu since 2026-11-25 (not measured on a local model at that menu size); not in the Overview by AI's, whose run receives the first concepts inside `overview`. |
| `vocabulary` | The codebase's distinctive domain terms, ranked by importance. `filter` keeps the tokens containing a substring or matching `/regex/`; `in` takes the vocabulary only from files whose path contains a substring. These are the command line's `--filter` and `--in`. Until 2026-12-24 the schema described `filter` as a path filter while the tool applied it to tokens, and there was no path filter. A filter that matches nothing says so, and the concepts line is marked as the whole index's when the list is narrowed. |
| `list_files` | List indexed files (optional path-substring filter). |
| `list_functions` | List functions — name, file, line count (optional name/path filter). |
| `list_classes` | List classes/structs with method counts. |
| `list_mechanisms` | The mechanisms of the index, one entry per function set, from the records `ce --build-mechanisms` wrote beside the index — one record per file, class, command or shared name token, every function in at least one; records that are the same functions under two labels (a one-class file as `[class]` and `[file]`) are one entry, the other label after `also` — with member and file counts, tags, and a purpose read from the code's doc text (or a model's description). With a `filter`, an entry whose match is not on its line says what matched (`holds <member>` for a member past the eight names printed, `in <file>`, `purpose "…"` for a purpose a description replaced), as the CLI listings do. Entries that are wholly test code are left out unless `include_tests` is true (by the one rule for test code: every member is test by path, name or attribute), and the last line, a Tip, says how many; `sort_by` is `size` (the default: largest first, the order of the mechanisms file) or `path` (grouped by source directory under heading lines, entries spread over several directories last) or `similarity` (entries whose text is alike next to each other, in the order the command-line step `--carve clusters` saved in the index; the tool reads that order and never makes one, and says how to get one when none is saved; since 2026-11-23), as `--sort-by` on the CLI (since 2026-11-20). Answers "not built" with the command to run when the index has no `mechanisms.json`, and with a second sentence saying that the model descriptions are a separate step, `--describe` with a model (since 2026-12-23); never builds. |
| `data_structures` | Structs/enums/unions/typedefs/traits/interfaces/records, ranked so the central types surface first. |
| **Search** | |
| `search` | Literal-string search; matching lines with file, line, and function context. `exclude_tests` (boolean, default false, since 2026-11-23) leaves out matches in test, benchmark, mock and example files, as `--exclude-tests` does on the command line; the result ends with a Tip line saying how many matches were left out (`Tip: 3 matches of test, benchmark, mock and example code left out (exclude_tests); run without it to list them.`). The same argument, and the same last line, on `regex_search`, `multisect_search`, `callers`, `callees`, `most_called`, `hotspots`, `entry_points`, `list_files`, `list_functions`, `list_classes` and `data_structures`, the tools whose command-line forms read `--exclude-tests`. |
| `regex_search` | Regular-expression search, with context. Takes `exclude_tests`, as `search` does. Letter case is ignored unless `case_sensitive` is true (since 2026-12-24); `search` takes the same option. In minified code `Tg7`, `TG7` and `tg7` are three symbols, so use it for a minified name. A default search that returns hits differing from the query only in case says how many, and a case-sensitive search that finds nothing says when ignoring case would have found something. |
| `multisect_search` | Functions containing several terms together — code implementing a multi-keyword concept. `min_terms` is a **percentage** of the terms (default 80, rounded up to a whole number of terms, so every term when there are four or fewer; 100 always requires every term). The command line's `--min-terms` is a **count** and defaults to every term, as the GUI's is, so the same terms can return more through this tool than on the command line; the first line of the result says how many terms a match needed. Takes `exclude_tests`: test, benchmark, mock and example files are not searched, and the last line, a Tip, says how many of the index's files that is. |
| **Read source** | |
| `extract` | The complete source of a function (`file@func` to disambiguate). |
| `show_file` | The complete source of a file, or a line range. A run of five or more blank lines comes back as one row, `⋮ lines 15-23 blank (9)`, with the file's line numbers kept; without `end_line` the tool returns 200 rows, counted after folding (since 2026-12-23; before, 200 file lines). A Jupyter notebook comes back as its code at the notebook file's own line numbers. |
| `digest` | The "tell me about X" summary of a function/class/file — identity, callers, callees, distinctive strings, structure. |
| **Cross-reference** | |
| `callers` | Call sites of a function — who calls it, and from where (`file@func` to pick one of several same-named definitions; a module-level site reads `(file scope)`). |
| `callees` | Functions a given function calls (`file@func` as for `callers`; `[unresolved]` marks a call with no reachable definition). |
| `call_tree` | Transitive call tree — multi-hop callees down, plus the caller chains that reach it. |
| `most_called` | Most frequently called functions (`defined_only` to exclude external/library calls). |
| `hotspots` | Large and frequently-called functions (score = calls × log₂(lines)). |
| `entry_points` | Defined-but-rarely-called functions — likely entry points, handlers, or dead code. |
| **Patent claims** | |
| `claim_elements` | Split a claim (or any requirement text) into its preamble and numbered limitations, as CodeExam charts it. The first step of the claim workflow. |
| `claim_candidates` | For each element, the real functions and classes most likely to implement it, ranked from code words the *model* predicts (`words` as `2: init, crypto, context` lines): name match weighted by rarity, plus a search of function bodies; opposite-direction names and vocabulary sponges flagged; tests and binary pseudo-source held back unless asked for (on an index that is nearly all test or sample code the test gate turns itself off and the result says so). Deterministic — the same retrieval `--claim-locate` runs after its vocabulary step, with no model inside the tool. |
| **Catalogs & detection** | |
| `command_catalog` | The target's own user-facing commands (CLI flags, slash-commands, routes, GUI actions), each linked to its handler. Heuristic. GUI actions are the controls declared in markup (a label, a code name, the script line that handles or uses each) and need the HTML in the index; the output ends with a note when it was not. Since 2026-12-26 a GUI row continues `=> route  -> what the route calls on the server`, a route row names what it calls, and a step that was not found is said (`(no route found)` means no route was within two calls of the handler, not that the control stays in the page). A route built from a short name by an object (`api.get('stats')`) is followed and marked `(via api.x)`; a handler that calls a function sending several routes shows `=> one of N routes`; a second route the same code sends follows `also =>`; a function shared by four or more controls is not named as the handler of any. `filter` keeps the rows that hold its text anywhere in the row (a name, a description, a handler function, a route, a file), the same match as `--command-catalog --filter`; until 2026-12-26 it matched names only. A description or option help longer than 60 characters is cut and marked `...`; `verbose: true` prints it whole. |
| `models_used` | AI/ML models the code loads or calls, tagged api / local, plus ids declared in code as defaults or fallbacks (`declared` cell: not necessarily called). Heuristic, recall-favoring. When it finds no id, it adds which model classes the code defines and constructs itself, with site counts (since 2026-12-23). |
| `client_server` | The HTTP surface — server routes, client calls, and client calls with no matching route. Heuristic. `filter` keeps a row whose path, URL or API holds the text, or whose file does (the file was not matched for routes and client calls before 2026-12-26); it is the same match as `--client-server --filter`. |
| `referenced_resources` | The external surface — URLs/hosts, env vars, paths, external commands, cloud config, model IDs — ranked with `file:line` sites. |
| **Structural** | |
| `struct_dupes` | Structurally similar functions (same control flow, different names) — copy-pasted or templated code. |
| **Index management** | |
| `list_indexes` | Available index directories under a path — name, size, date, components. |
| `load_index` | Load a different index at runtime, replacing the current one. |

## An AI using the tools

Here is a real session — Qwen3.5-27B (the 24 GB champion) driving the tools to answer a question
about an unfamiliar codebase. CodeExam's chat surfaces each **tool call** (so you can see what the
model chose to look at) and then the model's answer; it does not echo the raw tool *responses*.

```
> What does "multisect" do?

🔧 search({"query":"multisect","max":25})
🔧 show_file({"filepath":"src/core/multisect.js","start_line":1,"end_line":150})
🔧 extract({"function_name":"multisect.js@multisect"})
🔧 show_file({"filepath":"src/commands/multisect.js","start_line":1,"end_line":100})

Based on the code, multisect is a multi-term intersection search feature that finds the
smallest code scope — function → class → file → folder — containing substantially all of
N search terms simultaneously…
```

The model searched, opened the implementation, and extracted the function *before* answering —
grounding its explanation in code it actually read rather than guessing. That is the tool surface
doing its job.

## Fewer tools, used well

The surface is deliberately compact — it maps to CodeExam's own CLI features rather than exposing
every internal knob. "Less is more" holds for LLM tool-use: a focused, well-described set is
easier for a model to choose among and chain than a sprawling one, and the descriptions are
written to steer the model toward *reading real code* (`extract`, `show_file`, `digest`) instead
of guessing.

The claim tools earn their slots because without them the in-app Chat, asked how to chart a
claim, invented a by-hand procedure and never reached CodeExam's own retrieval (#343). They add
only the deterministic half of the pipeline: the model predicts the code words and judges what it
reads; CodeExam splits the claim and ranks real symbols. The audited chart with per-element
verdicts stays a CLI command (`--claim-chart`), because a tool that runs a model from inside a
model's tool call is the recursion this design avoids.

## A recipe over the tools: seed search

Some questions take a loop of tool calls, not one. "Find all the permission prompts" is one: you
know a single label, and the others share no words with it. **Seed search** is the loop for that.
Start from a known string or name, `digest` the function that holds it, collect the strings that
are rare across the index, follow its callers and callees, search the rare strings again, and
repeat until a round finds nothing new. Members are found because they sit beside a seed or behind
the same dispatcher, not because they resemble it.

The recipe, its rules and three worked examples are in
[`skills/seed-search/SKILL.md`](skills/seed-search/SKILL.md). It is written as a Claude Code skill
and reads as plain instructions for any agent:

- **Claude Code**: copy the folder `docs/skills/seed-search/` to `.claude/skills/seed-search/` in
  the project you are examining (or to `~/.claude/skills/seed-search/` for every project). Then
  ask for a "seed search" from a string, or name the skill.
- **Any other agent**: give it the file's text as instructions.

It is a recipe, not a tool: there is no `seed_search` tool, and the agent makes every call and
every judgment about what belongs. A mechanical version is proposed in issue #185. The loop takes
many calls, and a small local model driving the tools has not been tried with it.

## Driving a local model through the tools

A local GGUF model can drive the tool surface too. CodeExam's own **GUI Chat** was measured on
Gemma3-12B (Q4_K_M) as **DEGRADED** (four scripted rounds, zero fabrication): it answers
navigation/orientation questions well and calls tools *correctly* — but has a **tool-*selection*
limit, not a comprehension one**. Asked "what does this function do," it may call `digest`
(location, callers) and stop without chaining to `extract` (the body), then honestly report it
lacks the information; told to use `extract`, it answers correctly. Smaller models (Qwen3-4B,
Qwen2.5-Coder-7B) have also discovered, loaded, and chained the tools to answer free-form
questions about an unseen codebase. The full per-model, per-feature evaluation — including this
GUI-Chat row — is in [`docs/model-support.md`](model-support.md).

Caveats from that testing: a small model needs **forceful system-prompt grounding** ("the source
IS available via these tools; never guess") or it may skip a tool and answer from memory;
tool-calling reliability and exploration quality scale with model size; retrieved content can
itself contain prompts that nudge a small model (treat tool output as data); and a 7B is
impractically slow on a 16 GB / no-GPU machine (prefer ~4B there). A built-in, air-gapped chat
mode is planned. This is the flip side of #325's finding — a local model is a weak *independent*
navigator (see [`CODEEXAM_KNOWN_LIMITATIONS.md`](CODEEXAM_KNOWN_LIMITATIONS.md)).

The local GUI Chat, and `--ask-ai` on a local model, drive a **curated subset** of the tools
(`LOCAL_CHAT_TOOLS`, resolved in `src/core/chat-runner.js` from the core in
`src/core/local-chat-tools.js`, eight names; the menus and paths are laid out side by side in
"One tool table, three menus" above), because the measurements in
[`cloud-gpu-chat-testing.md`](cloud-gpu-chat-testing.md) showed 8B–14B models collapsing at the
full menu. The claim tools are **not** on that list: they reach Claude Desktop, other MCP clients
and the cloud Chat, and a local model reaches them only once an eleven-tool menu has been measured
to work. That is a choice with a measured cost, not an oversight. To try them on a local model
anyway, start the GUI with `CE_LOCAL_CHAT_TOOLS=+claim_elements,claim_candidates,capabilities`
(see [`LOCAL_LLM.md`](LOCAL_LLM.md)); the server says at startup that the resulting menu is
unmeasured.

## Adding a tool

A tool exists when it is registered; it is *used* when a model reaches for it. This is the
checklist the claim tools went through (2026-10-12); run it for the next one.

**Reach.** Two registration points, not one: the `TOOLS` table and the `handleToolRaw` switch in
`src/mcp-server.js` reach Claude Desktop, external MCP clients and the cloud in-app Chat. The local
GGUF Chat does not see a new tool until it is added to the curated core in
`src/core/local-chat-tools.js` (or, for one launch, via `CE_LOCAL_CHAT_TOOLS`), and adding one
to the core invalidates the "curated menu works" measurement above — decide explicitly, and re-run
the measurement if the answer is yes. Nothing points a model at a new tool by itself: existing
outputs steer through `Next:` lines (`overview`) and through `capabilities`; add the hint where a
model will be reading at the moment it needs it.

**Small models.** The local Chat truncates each description to 280 characters, so the "when to
reach for this" sentence comes first. Prefer string parameters, defaults and server-side clamping,
flat schemas (the `inputSchema` is handed straight to the local model), and the `target` alias.
Each local result is capped at 4,000 characters against a shared budget: rank hard, keep the
default cap modest, and put the remaining-count footer at the bottom, where the model is reading
when it decides what to do next.

**House conventions.** Dispatch is synchronous and the in-app Chat calls it that way: no `await`
inside a tool, and no model inside a tool. Route through `handleTool`, the credential-masking
wrapper, never `handleToolRaw`. Return a builder the CLI also uses rather than capturing stdout, so
parity holds by construction. Output rules, all tested in `test/test_mcp_tools.js`: a zero-result
message names the literal/semantic distinction and the escape hatches; a not-found message offers
`search`; a ranked tool states its population when truncated and adds no footer otherwise; never
report an absence that was not measured. No example tailoring in static text — descriptions reach
a model. Test fixtures use synthetic claim text; the real claim files are gitignored.

**Companion surfaces, in the same change.** The tool table above, and a sentence under "Fewer
tools, used well" saying why the tool earns its slot; the `src/mcp-server.js` line in
`docs/source-map.md`; a row in `docs/model-support.md`, "UNTESTED" if so;
`docs/CODEEXAM_KNOWN_LIMITATIONS.md` if local reach changes; the registration test. Do not state a
tool count in prose, and do not edit a number that records a past measurement.

## Related

- [`GETTING_STARTED.md`](GETTING_STARTED.md) — launching the server and the other ways to run CodeExam.
- The tools mirror CLI features documented across [`UNCOVER_KEY_CODE.md`](UNCOVER_KEY_CODE.md),
  [`STRUCTURAL_SEARCH.md`](STRUCTURAL_SEARCH.md), [`DETECTING_AI_ML.md`](DETECTING_AI_ML.md), and
  [`CODEEXAM_KEY_FEATURES.md`](CODEEXAM_KEY_FEATURES.md).
