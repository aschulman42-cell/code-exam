# Air-Gapped Operation

CodeExam can run as a **hard no-cloud tool** for source-code review on isolated
machines — e.g. under a source-code protective order in litigation, where the
review computer must have no internet access (what those orders say, including
the 2025–2026 AI provisions, is in
[`SOURCE_CODE_PROTECTIVE_ORDERS.md`](SOURCE_CODE_PROTECTIVE_ORDERS.md)).

## What `--air-gapped` does

Pass `--air-gapped` (CLI) or `ce --gui --air-gapped` (GUI), and CodeExam makes
**no cloud AI call** for the entire run:

- Every cloud-AI feature — the claim/analyze LLM, the chat (the GUI's and `--ask-ai`), and the Overview by AI,
  on any cloud engine (**Claude, ChatGPT, or Gemini**) — is **blocked** before it
  touches the network; you get a clear message pointing at the local alternative.
- The cloud **API keys are scrubbed** from the environment — `ANTHROPIC_API_KEY`,
  `OPENAI_API_KEY`, and `GEMINI_API_KEY` — so no provider SDK or call site can
  silently read one even if a guard is ever missed.
- At startup CodeExam **probes for connectivity**. If the internet is reachable
  it **refuses to run** (an air-gapped session should be on an isolated machine).
  To run deliberately on a connected machine with cloud calls still blocked, add
  `--allow-connected`.

Enforcement, in the order the promise rests on it:

1. **Every cloud-AI call site is guarded immediately before it reaches the
   network.** This is the layer that keeps a call from leaving. A request to a
   cloud engine is refused there whatever key is present.
2. **Under `--air-gapped` the key lookups load no cloud key**: the command
   line's model runner, `--analyze` and the GUI server skip `--api-key`, the
   environment and the key files (`claude.txt`, `openai.txt`, `gemini.txt`), so
   those engines read as unavailable. Not every lookup does this
   (`--claim-search` still resolves a key and is stopped by its guard).
3. **The environment variables are deleted at startup**, so a provider SDK
   cannot pick one up by itself.

What the scrub does not do: it removes the three environment variables from
CodeExam's own process only. A key file on disk stays on disk, a key typed as
`--api-key` stays in the shell's history and the process list, and the variable
is still set in the shell that launched CodeExam. (In the provenance header of
saved output the command line is recorded with the value of every key option
replaced by `***`: `--api-key`, `--key`, `--openai-key` and, since 2026-12-25,
`--gemini-key`.) Layers 2 and 3 are there so a
missed guard has no key to use; they are not what blocks the call.

## You still get AI — locally

`--air-gapped` doesn't disable AI; it disables **cloud** AI. Use a **local model** instead — on the
CLI pass `--model <gguf>`, and in the GUI set the engine to **Local** in the Workspace pane's LLM
controls:

```
ce --overview-by-ai --model path/to/model.gguf --index-path .my_index --air-gapped
```

The local engine (`node-llama-cpp`, GGUF) reads no API key, and inference makes no
network request. One exception, at setup rather than at inference: node-llama-cpp
chooses its prebuilt llama.cpp binary at `npm install` and again the first time a
local model is used, and when no prebuilt binary loads on the machine its default is
to download the llama.cpp source from GitHub and build it. CodeExam turns that
default off at every engine load (`build: "never"`, #231): with no binary to load,
the local-model feature stops with a message naming the fix instead of fetching. So
install, then run one local-model operation on the connected machine before the
network is cut; if that run reports no binary, build one while still online
(`npx --yes node-llama-cpp source download --gpu <type>`, the recipe in
[`cloud-gpu-chat-testing.md`](cloud-gpu-chat-testing.md)) and run it again.
`ce --gpu`, with no value, prints which backend the machine will use and which
prebuilt binaries are installed, without loading a model; it is a quick check to make
before the network is cut. CodeExam's own `--gpu <backend>` only chooses among binaries
already installed and fetches nothing ([`CODEEXAM_GPU.md`](CODEEXAM_GPU.md)).

A localhost LLM endpoint (`CLAIM_SEARCH_API_URL=http://localhost:...`)
is also treated as local and allowed — loopback only, judged on the real parsed
hostname (a lookalike like `localhost.evil.example` does not count).

**A caveat on local models.** A local GGUF is not as capable as a frontier cloud model, and the gap
is widest on **claim-related commands**: a local model is a weak *independent* claim→code navigator,
so on that work the managed claim pipeline (retrieval + `--synonymize`) does the heavy lifting rather
than the model's own reasoning. Which local models work, per feature, and where their limits bite,
is in [`LOCAL_LLM.md`](LOCAL_LLM.md).

## What it does NOT guarantee — read this

`--air-gapped` controls **the one thing CodeExam controls: its own outbound AI
calls.** It does **not** and **cannot** isolate your environment. You remain
responsible for:

- **Where you save.** Saving an overview, catalog, or export to a **network
  drive** or a **cloud-synced folder** (OneDrive, Dropbox, …) moves data off the
  machine — CodeExam can't see or stop that.
- **Reconnection.** A machine that is offline now but **reconnects later** can
  sync anything written in the meantime.
- **The connectivity probe is not authoritative.** A clean result does **not**
  prove the machine is isolated; it only catches the obvious case of a live
  network. The probe is one TCP connection to `api.anthropic.com` on port 443,
  with a 1.5-second timeout. A network that reaches the internet only through
  a proxy, or that blocks that one host and nothing else, passes it.
- **The MCP server's clients.** `src/mcp-server.js`, started by an agent or
  another MCP client, has no air-gap code: it makes no model call of its own,
  and it hands the index's contents to whatever client attached. If that client
  is a cloud agent, the code goes to its provider. `--air-gapped` on `ce` does
  not reach it.
- **A link in a model's answer is still a link.** Rendering an answer contacts
  no address but the GUI's own server: the Chat and README panes show a
  Markdown image with a remote address as a link, marked "remote image, not
  loaded", and the page is served with a Content-Security-Policy that confines
  the browser to this server (plus `data:` and `blob:` images, which Mermaid's
  export uses). Before 2026-12-25 the browser fetched such an image, outside
  CodeExam's guards (issue #357). What remains is yours: clicking a link in an
  answer opens that address in your browser. The policy is checked by a test at
  the server; that the GUI's views all run under it was not confirmed in a
  browser's console when it shipped.
- **A direct server launch is checked, and still worth a look.**
  `node src/server.js` reads its own options. It accepts either spelling
  (`--air_gapped`, `--allow_connected`) and refuses to start on an option it
  does not know, with the hint the command line gives
  (`Unknown option '--air-gaped'. Did you mean '--air-gapped'?`). Before
  2026-12-25 it dropped an option it did not know without a word, so a
  misspelling started the server unprotected (issue #357). Check
  for the air-gapped notice in the server's startup lines.

In a protective-order setting the producing party is responsible for the
isolated environment; `--air-gapped` is CodeExam doing *its* part (and flagging a
reachable network), not a substitute for that isolation. To see CodeExam's own
outbound surface rather than take it on trust, run its catalogs on an index of
its source; the recipe and a dated run are in
[`SOURCE_CODE_PROTECTIVE_ORDERS.md`](SOURCE_CODE_PROTECTIVE_ORDERS.md) under
"Examining the examiner".

## Saving results

CodeExam has several ways to save what it produces — the GUI's pane / overview
**Save** (disk) buttons, chat saves, and CLI redirection (`> out.txt`, or writing
a catalog / extract to a path). **`--air-gapped` does not constrain where those
go.** A save target that is a network drive, a OneDrive / Dropbox-synced folder,
or any path that later syncs will move the data off the machine. Save to a known
**local, non-synced** directory, and treat the destination as your
responsibility — not CodeExam's.

One more thing CodeExam writes without being asked: an index loaded from a
`.zip` is unpacked into `codeexam-zip-index/<name-size-mtime>` under the system
temporary directory, named on the terminal when it happens, and kept so the
next load is fast. Nothing removes it by itself. `ce --clean-zip-cache` removes
every cached extraction and says what it removed; the protective-orders page's
inventory lists it among the artifacts a destruction clause must reach.

## Planned improvements

A **provable** mode — an attestation record (*"air-gapped active; 0 cloud calls;
connectivity check = no route"*) for the court / opposing counsel — is a natural next step. The
related piece already in progress is the **provenance header** on CE-generated outputs (version,
source, and AI-engine details), #215.

## Related

- [`LOCAL_LLM.md`](LOCAL_LLM.md) — running the local GGUF models that make air-gapped AI possible.
- [`CODEEXAM_SEMANTIC_SEARCH.md`](CODEEXAM_SEMANTIC_SEARCH.md) — a search by meaning that makes no network call at all: every embedding model is local, so `--air-gapped` changes nothing about it except to refuse a cloud model for the optional `--toward-code` rewording.
- [`AI_ASSISTED_CODE_EXAM.md`](AI_ASSISTED_CODE_EXAM.md) — the optional AI features `--air-gapped` gates.
- [`REPRODUCIBILITY.md`](REPRODUCIBILITY.md) — `--reproducible` and the provenance header.
- [`CODEEXAM_PATENT_CLAIMS.md`](CODEEXAM_PATENT_CLAIMS.md) — claim work under a protective order.
- [`SOURCE_CODE_PROTECTIVE_ORDERS.md`](SOURCE_CODE_PROTECTIVE_ORDERS.md) — the orders themselves: the basics, the 2025–2026 AI provisions, where CodeExam fits.
- [`GETTING_STARTED.md`](GETTING_STARTED.md) — installing and running CodeExam.
