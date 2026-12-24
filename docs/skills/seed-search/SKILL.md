---
name: seed-search
description: >-
  Use with CodeExam's MCP tools to find the members of a feature when you know
  only one or two of them: start from a known string or symbol (the seed), read
  the function that holds it, collect its rare strings and names, follow its
  callers and callees, and repeat until a round finds nothing new. Finds members
  that share no words with the seed. Triggers: "seed search", "find the rest of
  these", "what else belongs with this string", "catalog all the X prompts /
  dialogs / handlers / messages", "walk outward from this function".
---

# Seed search

Start from a few **known** strings or symbol names and walk the code outward
from where they live, to find the related members you did not know to look for.

The walk is structural. It is not "find similar text". A member is found because
it sits in the same function as a seed, is called by the same dispatcher, or
calls the same helper. Two members can share no words at all.

This is a recipe over CodeExam's existing MCP tools. Any agent that can call
`search`, `regex_search`, `digest`, `callers`, `callees`, `extract` and
`show_file` can follow it; nothing here depends on one agent product. There is
no single tool that runs the loop for you.

## Inputs

- **Seeds**: one to three strings or symbol names known to belong to the
  feature. A pattern can be a seed (`You are` for system prompts).
- **Concept**: a few words naming what is being collected ("permission
  prompts"). You need it to decide what is a member; the tools cannot.
- **Budget**: how many rounds to run after the last new member (default 2), and
  a ceiling on functions read (default 40).

## The loop

Keep three lists as you go: **members** (with how each was reached),
**frontier** (functions still to read), **held back** (what you chose not to
follow, and why).

1. **Locate.** `search` each seed (`regex_search` for a pattern). Each hit names
   its containing function, shown as `(in name)`. A seed with no hit is
   reported, not dropped.
2. **Harvest.** `digest` each containing function. Read "STRINGS IN BODY": the
   lines marked `unique globally` or `2 global occurrences` are the feature's
   own markers. Strings with hundreds of occurrences are plumbing. Record the
   rare ones as members.
3. **Walk.** From the same digest take CALLERS and CALLEES. A caller is often a
   dispatcher that also reaches the sibling members; a callee is often a helper
   the siblings share. Add them to the frontier. Use `extract` when you need to
   see how the function uses a name.
4. **Re-seed.** `search` each rare string or name harvested in step 2 that could
   occur elsewhere (a value token, a `kind:` tag, a constant name). New
   containing functions join the frontier.
5. **Stop.** When the budgeted rounds add no member, or at the ceiling. Say
   which of the two it was.

## Rules that keep the result honest

- **Rarity decides what to follow.** Promote a string or name to a seed only if
  it is rare across the index. A common token floods the frontier.
- **Refuse a wide edge whole.** If a helper or component is used from dozens of
  places, do not follow it, and do not pick a few of its users. Put it in "held
  back" with its count.
- **An empty CALLERS list is not "unused".** A function passed as a value (a UI
  component, a callback, a table entry) has no call site. `search` its name.
- **Read the call sites the tool shows.** A "caller" can be a local variable
  with the same name. The digest prints the line; check it.
- **A short name needs context.** In minified code, search `IEH,` or `(IEH`,
  not `IEH`: a bare three-letter name also matches unrelated text, and binary
  files if the index holds any. `regex_search` ignores case.
- **Count with a pattern you have checked.** A pattern written from the first
  few hits misses the odd one out. Read one full instance with `show_file`, then
  write the pattern.
- **"PARTIAL result" means partial.** Raise `max` or narrow the query before
  concluding anything from a capped list.
- **A second seed is normal.** If the walk from one seed stops inside a small
  family, the feature may have a second family joined to the first only by its
  purpose. Start again from a seed in that family and report the two walks
  separately.
- **Connection is not membership.** Everything the walk reaches is connected to
  the seed. Whether it belongs to the concept is your judgment; state it as
  such.

## What to report

1. **Members**: each with file, function and line, and how it was reached
   (which seed, which round, and the string or call that led there).
2. **Held back**: wide edges refused, rare tokens not followed, and why.
3. **How it ended**: ran dry after N rounds, or stopped at the ceiling with the
   frontier that was left.
4. **Not checked**: anything the walk could not see (see the limits below).

Do not present the list as complete. "Ran dry" means these edges found nothing
more, not that nothing more exists.

## Limits

- Call edges in minified or bundled code are thin: many functions are passed as
  values, not called. Expect to lean on `search` of names.
- Strings assembled at run time, and members reached only through data files or
  configuration, are not on any edge the tools follow.
- The loop costs many tool calls. A small local model driving the tools has not
  been tried with this recipe.

## Worked examples

Re-run on 2026-12-24 against the tools as they were that day. Function names
are from the indexes examined; in a minified bundle they change with every
build.

### 1. Permission prompts in a minified JavaScript bundle

Seed: the label `Yes, and don't ask again`.

- **Locate**: one hit, in function `$$K`.
- **Harvest** (`digest $$K`): four strings unique in the index (the dialog's
  title `Network request outside of sandbox`, its question, two option labels)
  and the value token `yes-dont-ask-again`, found twice, both in `$$K`.
- **Walk**: CALLERS was empty. `search $$K` found two places that render it,
  under `"sandbox-permission"` and `"worker-sandbox-permission"`. `search` of
  the first tag led to the function that chooses which dialog to show: fourteen
  dialog kinds, two of them permission prompts.
- **Held back**: `$$K` renders a shared option-list component. A search found
  42 places that render it, every menu in the program. Refused whole.
- **Ended**: dry. The walk had found the network prompt, its twin, and the
  dialog chooser, and no prompt for a tool's permission.
- **Second seed**: `regex_search` for `kind:\s*"permission_` found a table of
  permission kinds. The first pattern counted ten; reading the table with
  `show_file` showed eleven (one kind's name ends in `_v2`, which the pattern's
  `[a-z_]+` did not match). Searching one entry's variable name in context
  reached the function that dispatches tool-permission dialogs.

What it shows: the empty CALLERS list, the refused wide edge, the pattern that
miscounted, and a feature in two families that no edge joins.

### 2. Approval prompts in Rust source

Seed: the type name `AskForApproval`.

- **Locate**: `regex_search` for the `enum` definitions found the policy type
  and, in the terminal interface, an `ApprovalRequest` enum in
  `approval_overlay.rs`.
- **Walk**: `digest ApprovalOverlay::build_options` listed four callees:
  `exec_options`, `patch_options`, `permissions_options`,
  `elicitation_options`. Its own strings were the five questions the overlay
  asks, three of them unique in the index.
- **Harvest**: `digest exec_options` gave the option labels, most unique or
  found twice (`Yes, just this once`, `No, and block this host in the future`).
- **Read the call sites**: the same digest listed a second "caller" in another
  crate. Its line showed a local variable named `build_options`, not a call.

What it shows: on clean source, call edges alone carry the walk from the
dispatcher to every sibling.

### 3. System prompts in the same Rust source

Seed: the pattern `^\W*You are (a|an|the|Codex)\b`.

- **Locate**: 18 hits, nearly all in Markdown template files, not in functions.
- **Walk**: files have no callers, so the edge is the file name. `regex_search`
  for `include_str!("…\.md")` found 20 places that load a template.
- **Result**: the loaders named prompts the seed could not match, because they
  do not begin with "You are": a review prompt, a summarization prompt, eight
  permission and sandbox instructions, an init prompt.

What it shows: when members live in data files, follow whatever loads them; the
loader is the dispatcher.
