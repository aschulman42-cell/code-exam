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

This is a recipe over CodeExam's existing MCP tools: `search`, `regex_search`,
`digest`, `callers`, `callees`, `extract` and `show_file`. There is no single
tool that runs the loop for you.

## Inputs

- **Seeds**: one to three strings or symbol names known to belong to the
  feature. A pattern can be a seed (`You are` for system prompts).
- **Concept**: a few words naming what is being collected ("permission
  prompts"). You need it to decide what is a member; the tools cannot. If you
  were given only a question, write the concept yourself and put it first in
  the report.
- **Budget**: how many rounds to run after the last new member (default 2), and
  a ceiling on functions read (default 40).

A **round** is one pass over the frontier as it stood when the round began:
read every function on it, harvest, re-seed. What that turns up is the next
round's frontier.

## The loop

Keep three lists as you go: **members** (with how each was reached),
**frontier** (functions still to read), **held back** (what you chose not to
follow, and why).

1. **Locate.** `search` each seed (`regex_search` for a pattern). Each hit names
   its containing function, shown as `(in name)`. A seed with no hit is
   reported, not dropped. A hit with no `(in name)`, or one inside a single
   huge enclosing function, is read with `show_file` around its line.
2. **Harvest strings.** `digest` each containing function. Read "STRINGS IN
   BODY": the lines marked `unique globally` or `2 global occurrences` are the
   feature's own markers. Strings with hundreds of occurrences are plumbing.
   Record the rare ones as members.
3. **Harvest names.** Read the code and collect the names a digest does not
   list: types, enum variants, fields and property names, constants, `type:`
   and `kind:` tags. `extract` gives the function; on ordinary source the
   names that matter often sit beside it (the enum it returns, the module it
   calls into), so `digest` the file or read it with `show_file`. These names
   often carry the walk further than strings do, in minified code as well: one
   property name can reach everything that stores or reads a setting.
4. **Walk.** From the digest take CALLERS and CALLEES. A caller is often a
   dispatcher that also reaches the sibling members; a callee is often a helper
   the siblings share. Add them to the frontier.
5. **Re-seed.** `search` each rare string or name from steps 2 and 3 that could
   occur elsewhere. New containing functions join the frontier.
6. **Stop.** When the budgeted rounds add no member, at the ceiling, or when a
   limit set from outside (a cap on calls or time) is reached. Say which.

Under a cap on calls you will not finish a round. Read first the frontier
functions that hold a rare string or a name fitting the concept, then callers,
then callees; say that the rounds you report are approximate.

## Reading what the tools print

- **`search` and `regex_search` ignore case unless you pass `case_sensitive:
  true`.** In minified code `Tg7`, `TG7` and `tg7` are three different symbols.
  Pass it for every minified name. A default search says how many of its hits
  differ from the query only in case.
- **A digest may head a function `Tg7_KW_BLUE_SHIMMER (raw: Tg7)`.** The part
  after `_KW_` is a hint made from words in the body; it is not in the source.
  Caller and callee lists print the hinted form alone: the raw name is
  everything before `_KW_`, a trailing underscore included (`oY__KW_…` is
  `oY_`). Pass the raw name to the tools and search the raw name. Use the hint
  to guess what a function is for, then confirm by reading.
- **Rarity is counted for the whole string.** `"onboarding"` marked `unique
  globally` means that exact string occurs once; the word can still sit inside
  many others. Compare `2 global occurrences` with `×2 here`: when they are
  equal, both are in this function and there is no second place to look.
- **A string listed with no rarity note was not counted.** Usually it is
  shorter than 8 characters. It sorts to the top of "most distinctive" anyway
  and is not evidence of rarity.
- **Multi-line strings are listed only for JavaScript and TypeScript backtick
  strings**, and on an index built before 2026-12-24 they carry no count. A
  Python triple-quoted string or a Rust or Go raw string over several lines is
  not listed. When a long function lists few strings, `extract` it.
- **`digest` shows 10 callers, 10 callees and 15 strings unless you raise
  `max_results`.** The search tools and `callers` call the same setting `max`.
- **`digest` also takes a file path**, and returns the file's declarations and
  rare strings in one call. Pass paths as the search hits print them, a split
  bundle's `cli.js::part.js` form included.
- **`search`, `regex_search`, `callers` and `callees` take `exclude_tests`.**
  `digest` does not, so its caller list mixes test and product code. The
  option works by file path: tests written inside a product file (a Rust
  `mod tests`) stay in the list, so read the names before counting.
- **`callers` on a name whose digest shows no callers returns nothing too.** Do
  not spend the call.

## Rules that keep the result honest

- **Rarity decides what to follow.** Promote a string or name to a seed only if
  it is rare across the index. As a rule of thumb from a handful of runs, not a
  measured threshold: up to about five occurrences, follow it; hundreds, never.
  In between, read the hit list first. A `type:` or `kind:` tag with a few
  dozen hits is worth following when each hit is another emitter or handler of
  the same event, and not when the hits are unrelated uses of a common word.
- **Refuse a wide edge whole.** If a helper or component is used from more than
  about twenty places in product code, do not follow it, and do not pick a few
  of its users. Put it in "held back" with its count. Count with `callers` and
  `exclude_tests`: a function with three product callers and eighteen test
  callers is not wide. A method name shared by many types is wide by
  construction (see below).
- **A long callee list is not a wide edge.** A function that calls fifty others
  is a hub, and some of those are the feature's own. Follow the callees whose
  names or hints fit the concept, and list the rest as "not examined", which is
  a different statement from "refused as wide".
- **An empty CALLERS list is not "unused".** A function passed as a value (a UI
  component, a callback, a table entry) has no call site. `search` its name. If
  the hit is an entry in an export or command table (`call: () => name`),
  search that table's own variable name next; what loads the table is the
  dispatcher. The variable is usually a few lines above the hit: read them
  with `show_file`.
- **A method many types share has no caller edge of its own.** When a hit reads
  `(in Trait::method)` and dozens of types have that method, pass
  `file@Trait::method` to `digest` and `extract` to get the right one. Its
  CALLERS are still every call of that method name on any type. Do not follow
  them; `search` the type's own name, which is the edge.
- **Read the call sites the tool shows.** A "caller" can be a local variable
  with the same name, or a call of a different function that has that name.
  The digest prints the line; check it.
- **A short name needs context.** In minified code, search `IEH,` or `(IEH`,
  not `IEH`, with `case_sensitive: true`: a bare three-letter name also
  matches unrelated text, long encoded constants, and binary files if the
  index holds any.
- **Count with a pattern you have checked.** A pattern written from the first
  few hits misses the odd one out. Read one full instance with `show_file`, then
  write the pattern.
- **"PARTIAL result" means partial.** Raise `max` or narrow the query before
  concluding anything from a capped list.
- **A test is evidence, not a member.** A test that asserts a member's string
  is recorded beside that member. It does not join the frontier.
- **A second seed is normal.** If the walk from one seed stops inside a small
  family, the feature may have a second family joined to the first only by its
  purpose. Start again from a seed in that family and report the two walks
  separately.
- **Connection is not membership.** Everything the walk reaches is connected to
  the seed. Whether it belongs to the concept is your judgment; state it as
  such.

## What to report

1. **Concept**, and whether it was given to you or written by you.
2. **Members**: each with file, function and line, and how it was reached
   (which seed, which round, and the string or call that led there).
3. **Held back**: wide edges refused with their counts, rare tokens not
   followed, callees not examined, and why.
4. **How it ended**: ran dry after N rounds, stopped at the ceiling, or stopped
   at an outside limit; with the frontier that was left.
5. **Not checked**: anything the walk could not see (see the limits below).

Do not present the list as complete. "Ran dry" means these edges found nothing
more, not that nothing more exists.

## Limits

- Call edges in minified or bundled code are thin: many functions are passed as
  values, not called. Expect to lean on `search` of names.
- Strings assembled at run time, and members reached only through data files or
  configuration, are not on any edge the tools follow.
- A seed string that is unique finds one wording. The same message worded
  differently elsewhere is not found by this walk.
- The loop costs many tool calls: twenty or more for a feature of a dozen
  members.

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

Seed: the type name `AskForApproval`. `digest ApprovalOverlay::build_options`
listed four callees, one per kind of approval, and `digest` of each gave its
option labels, most of them unique in the index. The same digest listed a
second "caller" in another crate; its line showed a local variable named
`build_options`, not a call.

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
