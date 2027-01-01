// argparse.js — declarative CLI flag table plus parser, deprecation and typo hints; sole source of --help text
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * argparse.js - Minimal argument parser for code-exam CLI.
 *
 * Zero dependencies. Mimics Python argparse behavior:
 *   --flag            -> args.flag = true
 *   --option VALUE    -> args.option = VALUE
 *   --option=VALUE    -> args.option = VALUE
 *   --multi VAL1 VAL2 -> args.multi = [VAL1, VAL2]  (for declared list args)
 *
 * Supports --help, --version, and optional-value arguments.
 */

import { readFileSync } from 'node:fs';
import { resolveProvider } from './core/providers.js';

// Version display (major.minor) sourced from package.json — single source of
// truth, so it auto-tracks bumps. Fallback covers a bundled/standalone build
// where package.json isn't on disk.
let VERSION = '0.5';
try {
  const _pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  VERSION = _pkg.version.split('.').slice(0, 2).join('.');
} catch { /* keep fallback */ }

// The product banner — shown on --help / --version / bare invocation / cmdline
// error (everywhere except real command output). Single source for the text.
const BANNER = `CodeExam -- GUI, CLI, and MCP tools for examining source-code and quasi-source, with AI features
Version: ${VERSION}
https://github.com/aschulman42-cell/code-exam`;

export function printBanner(stream = process.stdout) {
  stream.write(BANNER + '\n');
}

// Effective result cap for a scope. `--all-results` lifts the cap; an explicit
// `--max-results N` uses N (and an explicit 0 also means "no cap"); otherwise the
// command's own default applies. Mirrors the _explicit-aware "0 = unlimited"
// pattern already used in metrics.js / prompts.js. Returns Infinity for "no cap",
// which is safe for `.slice(0, n)` and for `length > n` truncation checks.
export function effectiveMaxResults(args, dflt) {
  if (args.all_results) return Infinity;
  if (args._explicit && args._explicit.has('max_results')) {
    const n = Number(args.max_results);
    return Number.isFinite(n) && n > 0 ? n : Infinity;
  }
  return dflt;
}

// Standard trailing notice for a capped list. Centralizes the wording so every
// capped command discloses truncation the same way AND names --all-results.
// `total` is the full count, `shown` is what was printed. Returns '' when nothing
// was withheld (shown >= total), e.g. under --all-results / --max-results 0.
export function capNotice(total, shown, noun = 'results', raiseWith = '--max-results <N>') {
  const more = total - shown;
  if (!(more > 0)) return '';
  return `  ... +${more} more ${noun} (use ${raiseWith} or --all-results to see all)`;
}

// Resolve a per-command top-N count (e.g. --hotspots N, --vocabulary N). These
// flags are `optional_value`, so `raw` is a numeric string when a count was
// given, or the boolean "present, no value" sentinel when run bare — in which
// case we fall back to `dflt` instead of erroring. `--all-results` (or
// `--max-results 0`) still means "all" (Infinity), which is safe for
// `.slice(0, n)` and `length > n` checks. An explicit count on the command
// itself takes precedence over everything but --all-results / --max-results 0.
export function effectiveCount(args, raw, dflt) {
  if (args.all_results) return Infinity;
  if (args._explicit && args._explicit.has('max_results') && Number(args.max_results) === 0) {
    return Infinity;
  }
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : dflt;
}


/**
 * Levenshtein edit distance, capped early once it exceeds `max` (returns
 * max+1 in that case). Small two-row implementation — adequate for the
 * short option strings we compare. #69.
 */
function _levenshtein(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  let cur = new Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

/**
 * Find the alias closest to an unknown token (edit distance <= 2), for a
 * "Did you mean '--files'?" hint. Returns the closest alias string or null.
 * #69.
 */
function suggestClosest(token, aliasMap) {
  let best = null;
  let bestDist = 3; // only suggest within distance 2
  for (const alias of aliasMap.keys()) {
    const d = _levenshtein(token, alias, 2);
    if (d < bestDist) { bestDist = d; best = alias; }
  }
  return best;
}


/**
 * The options that take no value and whose listing --filter narrows, by arg
 * name. A bare word typed after one of these is refused with the command that
 * does what was meant ("--tools --filter adaptive"). Found by running each
 * no-value command on an index with and without --filter (2026-11-29): the
 * ones whose output changed. --classes is not here because it takes the word.
 * That run left out five listings wrongly: the index it used had no data
 * structures, models, kernels or datasets, so --data-structs, --models,
 * --kernels and --datasets printed "none found" both times and were recorded
 * as ignoring --filter, which all four honoured. Measured again on indexes
 * that have rows and added on 2026-12-26, with --client-server (which did
 * ignore --filter until that date) and --command-catalog (likewise).
 * An option added to this list must be seen to honour --filter first, on an
 * index where the listing has rows.
 */
export const NO_VALUE_LISTINGS_WITH_FILTER = new Set([
  'census_imports', 'bom', 'copyrights', 'infrastructure', 'list_artifacts',
  'list_multimodal', 'list_training', 'list_post_training', 'list_reasoning',
  'list_inference', 'list_llm_calls', 'list_tools', 'list_chains',
  'list_embeddings', 'list_structured_output', 'list_models_used',
  'list_pipelines', 'list_explainability', 'breadcrumbs', 'prompt_catalog',
  'command_catalog', 'data_structs', 'client_server', 'list_models',
  'list_kernels', 'list_datasets',
]);

/**
 * The line (or two) that refuses a bare word. `after` is the option it was
 * typed straight after when that option takes no value ({ token, name }), or
 * null for a word with no such option before it.
 */
export function strayWordMessage(word, after) {
  if (!after) return `Unexpected argument '${word}'.`;
  const first = `Unexpected argument '${word}': ${after.token} takes no value.`;
  if (!NO_VALUE_LISTINGS_WITH_FILTER.has(after.name)) return first;
  const quoted = /\s/.test(word) ? `"${word}"` : word;
  return `${first}\nTo narrow its list: ${after.token} --filter ${quoted}`;
}

/**
 * Parse process.argv and return a normalized args object.
 * @returns {object}
 */
export function parseArgs() {
  const argv = process.argv.slice(2);
  const args = {
    // Index management
    build_index: null,
    rebuild_functions: false,
    build_rename_map: false,
    // mechanisms-index-prebuild-cli-gui: --build-mechanisms [--describe] writes
    // <index>/mechanisms.json; --mechanisms [filter] lists it; --toc [filter]
    // is its table of contents (mechanisms-toc-one-row-per-mechanism, #296).
    build_mechanisms: false,
    describe: false,
    redescribe: false,
    not_by: null,            // --redescribe --not-by <engine>: rewrite only the descriptions another engine wrote
    mechanisms: null,
    toc: null,
    // issue-364-concepts-cli: --concepts [filter] lists the concepts the Overview prints, on their own
    concepts: null,
    show_function_text: null,   // --show-function-text [filter | id:mNNN]: list the per-function text --semantic-search embeds
    text_has: null,             // --show-function-text: keep the functions whose text matches (substring, or /regex/)
    // mechanisms-listing-order-and-test-rows: the order of --toc and
    // --mechanisms; null is the default, `path`. The other is `size`.
    sort_by: null,
    // carve-command-clusters-and-calls (2026-11-23): --carve clusters|calls lists the
    // mechanisms under sections and sub-sections. The numbers are null until given, so
    // the command's own defaults apply (and it can say which options were not used).
    carve: null,
    sections: null,          // --carve clusters: how many sections
    sub: null,               // --carve clusters: how many sub-sections
    resolution: null,        // --carve calls: Louvain's resolution
    seed: null,              // --carve calls: the seed of the run
    brief: false,            // --carve: headings only
    description: false,      // --carve: each mechanism's model-written sentence under its row
    purpose: false,          // --carve: each mechanism's harvested purpose under its row
    rename_min_lines: 0,
    file_bookends: null,
    bundle_seams: null,
    seam_verbose: false,
    digest: null,
    index_path: '.code_search_index',
    port: null,
    multi_index: null,
    skip_semantic: true,
    embed_distance: null,    // embed-distance-cli: the text to measure from
    semantic_search: null,   // semantic-search-cli: the text (or @claim file) to search the index for by meaning
    build_embeddings: false, // semantic-search-cli: build the embeddings --semantic-search reads
    against: null,           // one text, or @file with one candidate per line; none = the index's mechanism entries
    embed_model: null,       // nomic (default) | jina | coderank | qwen06 | qwen4 | gemma | gemma-search | gemma2 | <path.gguf> | list
    no_prefix: false,        // embed the texts without the model's retrieval prefixes
    summary_top: null,       // --embed-distance @claim: how many nearest entries the closing table shows per element (1 when not given)
    function_text: false,   // --embed-distance on an index: score each entry by its label and its best member function's text together
    toward_code: null,       // --embed-distance on an index: restate | label (a model rewords each element toward the index's names) | @file (saved rewrites)
    spec: null,              // --toward-code: a file holding the patent's specification, given to the rewriting model
    use_tree_sitter: true,     // tree-sitter wherever a grammar ships; --regex-parser opts out
    regex_parser: false,
    extensions: null,
    exclude_extensions: null,
    add_extensions: null,
    demangler: null,

    // Search
    search: null,
    literal: null,
    fast: null,
    regex: null,
    files_search: null,
    folders_search: null,

    // Browse
    stats: false,
    list_files: null,
    show_file: null,
    list_functions: null,
    list_functions_alpha: false,
    list_functions_size: false,
    extract: null,
    scan_extensions: null,
    index_extensions: false,
    overview: false,
    overview_by_ai: false,
    ask_ai: null,            // --ask-ai "<question>": one question through the Chat loops (cli-ask-ai)
    cpu: false,           // --overview-by-ai: force local GGUF onto CPU (skip GPU)
    gpu: null,            // auto (default) | cuda | vulkan | metal | off; no value = report what this machine has
    grounding: null,      // --overview-by-ai: grounded (default) | augmented | attributed
    cost: false,          // --overview-by-ai: explicit "show cost" (default; affirmation only)
    no_cost: false,       // --overview-by-ai: suppress the cost/usage line (default: shown)
    max_budget_usd: null, // --overview-by-ai (claude engine): hard spend cap; also CE_OVERVIEW_MAX_BUDGET env
    context_size: null,   // --overview-by-ai (local engine): preferred GGUF context (#276); same name as server.js's flag
    local_reasoning: null, // --local-reasoning <on|off>: front-door for CE_DISABLE_LOCAL_REASONING (thinking models, e.g. Gemma 4)
    flash_attention: false, // local GGUF: createContext({flashAttention}); OFF by default (experimental in node-llama-cpp 3.18.1)
    live_today_date: false, // local GGUF: let node-llama-cpp inject the live date; OFF by default (F58 — a code index has no 'today')
    list_indexes: null,

    // Callers / Callees
    callers: null,
    callees: null,
    most_called: null,
    depth: null,
    min_name_length: 1,
    include_macros: false,
    defined_only: false,
    exclude_tests: false,

    // Graph
    call_tree: null,
    class_tree: null,
    file_map: null,
    file_tree: null,
    mermaid: false,

    // Display modifiers
    max_results: 20,
    all_results: false,
    timeout: null,        // minutes; currently consumed by --overview-by-ai
    context: 3,
    verbose: false,
    full_path: false,
    full_lines: false,       // --full-lines: print a matched line whole (search, literal, fast, regex)
    bare: false,
    provenance: false,
    filter: null,
    no_tests: false,
    emit_harness: null,
    harness_template: null,
    harness_out: null,
    synthetic_loader: false,
    list_harnessable: false,
    census_imports: false,
    bom: false,
    exports: null,
    imports_from: null,
    imports: null,
    infrastructure: false,
    emit_catalog: null,
    all_headers: false,
    platform_catalog: null,
    as_platform: false,
    catalog_replace: false,
    catalog_forget: null,
    merge_catalogs: null,
    used_by: null,
    include_path: null,
    top_n: null,
    neighbourhood: null,
    exclude_path: null,
    dedup: 'exact',
    min_terms: '0',
    match_renames: false,
    sort: null,           // sort mode for --functions / --files etc. ('alpha' | 'size' | null)

    // Interactive
    interactive: false,

    // Phase 2: Callers/callees/graph
    callers: null,
    callees: null,
    most_called: null,
    call_tree: null,
    class_tree: null,
    call_inventory: null,
    file_map: null,
    file_tree: null,
    depth: null,
    mermaid: false,
    min_name_length: 1,
    include_macros: false,
    defined_only: false,
    exclude_tests: false,

    // Phase 3: Metrics/discovery
    hotspots: null,
    hot_folders: null,
    entry_points: null,
    max_calls: 0,
    gaps: null,
    domain_fns: null,
    list_classes: false,
    data_structs: false,
    client_server: false,
    referenced_resources: null,
    list_models: false,
    list_artifacts: false,
    list_kernels: false,
    list_multimodal: false,
    list_post_training: false,
    list_reasoning: false,
    list_datasets: false,
    list_training: false,
    list_inference: false,
    list_llm_calls: false,
    list_tools: false,
    list_chains: false,
    list_embeddings: false,
    list_structured_output: false,
    list_models_used: false,
    list_pipelines: false,
    list_explainability: false,
    class_hotspots: null,
    discover_vocabulary: null,
    multisect_search: null,
    vocab_in: null,
    show_dupes: false,
    full_path: false,
    bare: false,
    provenance: false,
    dedup: 'exact',

    // Phase 8a: Claim search (LLM-based term extraction)
    claim_search: null,
    claim_file: null,
    claim_number: null,      // --claim-number <n>: which claim of a multi-claim input --claim-search / --claim-analyze use (#311 step 3)
    use_claude: false,
    air_gapped: false,      // #223: block all cloud AI calls this run
    allow_connected: false, // #223: keep the block active on a connected machine
    llm: null,            // canonical: --llm <provider>; provider name ('claude', etc.)
    api_key: null,
    claim_model: null,
    model: null,          // canonical: --model <path>; unifies --claim-model + --analyze-model
    claude_model: null,   // Claude API model id (e.g. claude-sonnet-4-6); distinct from --model (GGUF)
    temperature: 0.0,
    show_prompt: false,
    vocab_tight: false,
    no_claim_filter: false,
    no_vocabulary: false,

    // Phase 8b: LLM analysis
    analyze: null,
    claim_analyze: null,
    claim_chart: null,
    targets: null,
    elements: null,
    granularity: 'fine',     // --granularity coarse|fine: how --claim-* commands split a claim into rows (A14)
    claim_class: 'method',   // --claim-class method|system|apparatus|crm|auto|both|all (pseudo-claims-statutory-class; apparatus, crm and all added 2026-10-25)
    no_callees: false,
    scope_note: null,
    targets_note: null,
    targets_out: null,
    targets_per_element: null,
    max_retrieved_targets: null,
    claim_locate: null,
    no_refine: false,
    no_navigate: false,
    blind: false,
    include_tests: false,
    include_op: false,       // --include-op: admit .op pseudo-source (binstrings dumps) as retrieval candidates
    propose_from_priors: false,
    hunt: false,
    no_hunt: false,
    synonymize: null,        // HOF-b: rewrite a claim's wording away from code vocabulary
    synonymize_out: null,
    // hof-cli-command (2026-11-09): the self-test as a command
    hof: false,              // --hof: draft every candidate group, locate each draft, score the round trip
    hof_out: null,           // --hof-out <dir>: the run's files (default <index>/hof/<yymmdd-HHMM>)
    synonymize_with: null,   // --hof: rewrite each draft with a second engine before locating it
    limit: null,             // --hof: the first N candidate groups
    hof_claims: null,        // --hof --claims <file>: locate an existing claims file, no drafting
    claims_per_line: false,  // force the corpus reading; --single-claim forces the other
    single_claim: false,
    claims_only: null,       // --pseudo-claims: machine-readable claims + anchors sidecar
    per_element_select: false,
    embed_candidates: null,  // --claim-locate --embed-candidates [n]: add the embedding's nearest functions per element (experimental)
    runs: null,              // --claim-locate: repeat discovery+selection N times, union targets
    verdicts_out: null,      // --claim-chart: dump per-target verdicts for offline merge replay
    no_per_element: false,   // --claim-analyze: skip the per-element search arm
    per_element_n: null,     // --claim-analyze: per-element budget (default 1/element)
    hunt_rounds: null,
    hunt_calls: null,
    claims_loop: null,
    loop_k: null,
    sponge_t: null,
    loop_save_analyses: false,
    loop_redraft: false,
    multisect_analyze: null,
    file_analyze: null,
    analyze_model: null,
    analyze_context: null,
    mask_all: false,
    line_numbers: false,
    no_line_numbers: false,
    force: false,         // --analyze/--file-analyze: bypass the projected-cost guard
    claim_text: null,
    with_digest: false,

    // Phase 9: Extended extraction
    follow_calls: false,
    deep: null,
    comments_only: false,

    // Phase 4: Dedup
    dupefiles: null,
    func_dupes: null,
    near_dupes: null,
    struct_dupes: null,
    show_funcstring: null,
    struct_diff: null,
    struct_diff_all: null,
    show_sources: false,
    cross_source_only: false,
    string_call_dupes: null,
    string_call_diff_all: null,
    cmp_string_call_dupes: null,
    notable_funcstr_matches: null,
    nf_min_lines: null,
    nf_min_surprise: null,
    nf_sort: null,
    nf_tight: false,
    funcstr_hashes: null,
    funcstr_corpus: null,
    exclude_corpus: null,
    fc_common_df: null,
    fc_rare_df: null,
    fh_tight: false,
    fingerprint_min_tokens: null,
    fingerprint_work: null,
    fingerprint_ref: null,
    show_tokens: false,
    build_fp_renames: null,
    dry_run: false,
    candidates: null,
    ground_truth: null,
    group_by: null,
    group_max: null,     // --group-max: split candidate groups larger than this (0 = never)
    include_vendored: false, // --include-vendored: keep detected third-party subtrees as candidates
    file_seed: false,        // --file-seed: per-file groups for ALL files under the size cap (the pre-2026-08-29 opt-in behaviour)
    no_file_seed: false,     // --no-file-seed: no per-file groups at all. Absent both: files with a doc header seed a group (default)
    use_docs: false,      // --candidates: include TEXT_EXTENSIONS docs in the gather vocabulary (#284 signal-rich gather)
    catalog_seed: false,
    no_catalog_seed: false,  // --no-catalog-seed: opt OUT of the command-catalog seed (now default ON)
    catalog_max: null,       // --catalog-max <n>: cap [cmd] groups (0 = uncapped)  // --candidates: seed groups from command-catalog handler joins (#284 signal-rich gather)
    literal_seed: false,  // --candidates: seed groups from rare shared string literals (#289)
    body_match_seed: false, // --candidates: body-containment rescue for name-match-failed cutoff tokens (#289)
    min_rank: null,       // --pseudo-claims: draft-time floor over [P..] rank tags (default P2 when tags present)
    pack_fill: 'even',    // --pack-fill even|first: how an evidence pack spends its budget when the anchors do not fit (pack-budget-command-groups)
    pack_budget: null,    // --pack-budget <chars>: the per-group evidence-pack total; null = PACK_TOTAL_CHARS, 24,000 (pseudo-claims-pack-budget-flag)
    pack_anchor: null,    // --pack-anchor <chars>: the per-anchor cap; null = PACK_PER_ANCHOR_CHARS, 8,000; validated together in packBudgetFromArgs
    no_pack_constants: false, // --no-pack-constants: leave the module-level constants a group's functions name out of its evidence pack (pseudo-claims-pack-constants-components-anchors)
    no_anchors_reask: false, // --no-anchors-reask: do not ask the drafter once more for the ANCHORS block when a complete reply has none (pseudo-claims-anchors-reask)
    shape_profile: 'litigated', // --pseudo-claims: which claim population the draft should resemble (litigated|ai-ml|randpat)
    form_rules: 'current', // --pseudo-claims: which drafting rules the prompt carries; 2026-10 = before the purpose-preamble and whereby rules of 2026-11-01 (hof-one-command)
    claim_schema: false,  // --pseudo-claims: draft a claim OBJECT under a schema whose frame comes from the litigated population; CE renders the text (#322, experimental)
    doc_anchors: false,   // --candidates: attach best-matching doc sections as path@L anchors (#289 enrichment)
    rank: false,
    include_evidence_pack: false,
    pseudo_claims_chart: false,
    fp_classes: false,
    save_fingerprints: null,
    load_fingerprints: null,  // populated as array by 'list' parser
    clean_fp: false,

    // Content analysis
    command_catalog: false,
    string_table: null,
    breadcrumbs: false,
    prompt_catalog: false,
    no_rename: false,

    // Binary-bundled-JS extraction (#74)
    extract_js_from_binary: null,
    output_dir: null,

    // Binary inspection (#77)
    inspect_binary: null,

    // Bundle-seam splitting at index time (#20)
    split_bundle: false,

    // Track which flags were explicitly set (for dispatch logic)
    _explicit: new Set(),

    // Unknown -prefixed tokens (typos). The dispatcher uses this to avoid
    // silently dropping into the REPL on a mistyped flag. #69.
    _unknownFlags: [],
    // Unexpected bare positionals (e.g. `ce foobar`). Same treatment as unknown
    // flags — reported + exit 2 before the index load. #69.
    _unknownPositionals: [],
    // The same words in the same order, each with the no-value option it was
    // typed straight after ({ token, name }) or null: `--tools adaptive` is a
    // reader expecting --tools to take a pattern, and the refusal says so.
    _strayWords: [],
  };

  // Definitions: [argName, type, aliases]
  // type: 'flag', 'value', 'optional_value', 'list'
  //
  // An option needs three things, and two tests hold the last two to this table:
  //   1. a row here;
  //   2. an entry of its own in the help text below (test/test_help_flags.js), or a line in
  //      HIDDEN_OPTIONS in test/helpers/option-table.js saying why it has none;
  //   3. an entry in docs/cli.md, named in a heading there (test/test_cli_md_options.js).
  // Both tests read this table as text, so keep one row per line in the shape below.
  const defs = [
    ['build_index',          'value',          ['--build-index']],
    ['rebuild_functions',    'flag',           ['--rebuild-functions']],
    ['build_rename_map',     'flag',           ['--build-rename-map']],
    ['build_mechanisms',     'flag',           ['--build-mechanisms']],
    ['describe',             'flag',           ['--describe']],
    ['redescribe',           'flag',           ['--redescribe']],
    ['not_by',               'value',          ['--not-by']],
    // #247/#249: recognized so the pre-parse GUI launch path can validate flags
    // and distinguish `--tour` used as a flag from `--tour` used as a value.
    ['gui',                  'flag',           ['--gui']],
    ['tour',                 'flag',           ['--tour']],
    ['rename_min_lines',     'int',            ['--rename-min-lines']],
    ['file_bookends',        'optional_value', ['--file-bookends']],
    ['bundle_seams',         'optional_value', ['--bundle-seams']],
    ['seam_verbose',         'flag',           ['--seam-verbose']],
    ['digest',               'value',          ['--digest']],
    ['index_path',           'value',          ['--index-path', '--ndx', '--load-index']],   // --ndx: the short form (Andrew, 2026-11-05; -i is --interactive)
    ['port',                 'value',          ['--port']],
    ['multi_index',          'value',          ['--multi-index']],
    // Vestigial (#322): the Python-era semantic index was removed; the flag is
    // still accepted so old scripts don't break, gates nothing, and is
    // deliberately absent from --help.
    ['skip_semantic',        'flag',           ['--skip-semantic']],
    // tree-sitter-default-parser: the grammar parser is the default, so
    // --use-tree-sitter names the default and is kept, silently, for the
    // recipes in the wild; --regex-parser is the opt-out (regex only, every
    // file). Both together is an error (see the post-parse checks).
    ['use_tree_sitter',      'flag',           ['--use-tree-sitter']],
    ['regex_parser',         'flag',           ['--regex-parser']],
    ['extensions',           'value',          ['--extensions']],
    ['exclude_extensions',   'value',          ['--exclude-extensions']],
    ['add_extensions',       'value',          ['--add-extensions']],
    ['demangler',            'value',          ['--demangler']],

    ['search',               'value',          ['--search']],
    ['literal',              'value',          ['--literal']],
    ['fast',                 'value',          ['--fast']],
    ['regex',                'value',          ['--regex']],
    ['files_search',         'value',          ['--files-search']],
    ['folders_search',       'value',          ['--folders-search']],

    ['stats',                'flag',           ['--stats']],
    ['list_files',           'optional_value', ['--files'], ['--list-files']],
    ['show_file',            'value',          ['--show-file']],
    ['list_functions',       'optional_value', ['--functions'], ['--list-functions']],
    ['list_functions_alpha', 'flag',           [], ['--list-functions-alpha']],
    ['list_functions_size',  'flag',           [], ['--list-functions-size']],
    ['extract',              'value',          ['--extract']],
    ['scan_extensions',      'value',          ['--scan-extensions']],
    ['index_extensions',     'flag',           ['--index-extensions']],
    ['overview',             'flag',           ['--overview']],
    ['overview_by_ai',       'flag',           ['--overview-by-ai', '--overview-by-AI']],
    ['ask_ai',               'value',          ['--ask-ai', '--ask-AI']],
    ['context_size',         'int',            ['--context-size']],
    ['flash_attention',      'flag',           ['--flash-attention']],
    ['live_today_date',      'flag',           ['--live-today-date']],
    ['cpu',                  'flag',           ['--cpu']],
    ['gpu',                  'optional_value', ['--gpu']],
    ['grounding',            'value',          ['--grounding']],
    ['cost',                 'flag',           ['--cost']],
    ['no_cost',              'flag',           ['--no-cost']],
    ['max_budget_usd',       'value',          ['--max-budget-usd']],
    ['list_indexes',         'optional_value', ['--indexes'], ['--list-indexes']],
    ['clean_zip_cache',      'flag',           ['--clean-zip-cache']],

    ['max_results',          'int',            ['--max-results', '--max', '-n']],
    ['all_results',          'flag',           ['--all-results']],
    ['timeout',              'int',            ['--timeout']],
    ['context',              'int',            ['--context']],
    ['verbose',              'flag',           ['--verbose', '-v']],
    ['full_path',            'flag',           ['--full-path']],
    ['full_lines',           'flag',           ['--full-lines']],
    ['filter',               'value',          ['--filter']],
    ['include_path',         'list',           ['--include-path']],
    ['top_n',                'value',          ['--top-n']],
    ['neighbourhood',        'value',          ['--neighbourhood', '--neighborhood']],
    ['exclude_path',         'list',           ['--exclude-path']],
    ['dedup',                'value',          ['--dedup']],
    ['min_terms',            'value',          ['--min-terms']],
    ['match_renames',        'flag',           ['--match-renames']],
    ['sort',                 'value',          ['--sort']],

    ['interactive',          'flag',           ['--interactive', '-i']],

    // Phase 2: callers/callees/graph
    ['callers',              'value',          ['--callers']],
    ['callees',              'value',          ['--callees']],
    ['most_called',          'optional_value', ['--most-called']],
    ['depth',                'int',            ['--depth']],
    ['min_name_length',      'int',            ['--min-name-length']],
    ['include_macros',       'flag',           ['--include-macros']],
    ['defined_only',         'flag',           ['--defined-only']],
    ['exclude_tests',        'flag',           ['--exclude-tests']],
    ['no_tests',             'flag',           ['--no-tests']],
    ['emit_harness',         'value',          ['--emit-harness']],
    ['harness_template',     'value',          ['--harness-template']],
    ['harness_out',          'value',          ['--out', '--harness-out']],
    ['synthetic_loader',     'flag',           ['--synthetic-loader']],
    ['list_harnessable',     'flag',           ['--list-harnessable']],
    ['census_imports',       'flag',           ['--census-imports']],
    // imports-bill-of-materials (#312, #315 A3): four-way dependency report.
    ['bom',                  'flag',           ['--bom']],
    // bom-why-package: from a lockfile package back to the code and the operation.
    ['why_depends',          'value',          ['--why-depends']],
    // copyright-notices-first-vs-third: the in-tree half of the dependency story.
    ['copyrights',           'flag',           ['--copyrights']],
    ['exports',              'optional_value', ['--exports']],
    ['imports_from',         'value',          ['--imports-from']],
    // optional_value since 2026-12-31: bare --imports lists the index's imports, as bare --exports lists its exports.
    ['imports',              'optional_value', ['--imports']],
    ['infrastructure',       'flag',           ['--infrastructure', '--infra']],
    ['emit_catalog',         'value',          ['--emit-catalog']],
    ['catalog_replace',      'flag',           ['--catalog-replace']],
    ['show_own_use',         'flag',           ['--show-own-use']],
    // bom-classify-from-platform-catalog: catalogue a whole header tree; class --bom's externals from a catalog.
    ['all_headers',          'flag',           ['--all-headers']],
    ['platform_catalog',     'value',          ['--platform-catalog', '--catalog']],
    ['as_platform',          'flag',           ['--as-platform']],
    ['catalog_forget',       'value',          ['--catalog-forget']],
    // catalog-merge-files: one catalog from several files; loads no index.
    ['merge_catalogs',       'value',          ['--merge-catalogs']],
    ['used_by',              'value',          ['--used-by']],
    ['call_tree',            'value',          ['--call-tree']],
    ['class_tree',           'optional_value', ['--class-tree']],
    ['call_inventory',       'optional_value', ['--call-inventory']],
    ['file_map',             'optional_value', ['--file-map']],
    ['file_tree',            'value',          ['--file-tree']],
    ['mermaid',              'flag',           ['--mermaid']],

    // Phase 3: metrics/discovery
    ['hotspots',             'optional_value', ['--hotspots']],
    ['hot_folders',          'optional_value', ['--hot-folders']],
    ['entry_points',         'optional_value', ['--entry-points']],
    ['max_calls',            'int',            ['--max-calls']],
    ['gaps',                 'optional_value', ['--gaps']],
    ['domain_fns',           'optional_value', ['--domain-fns']],
    ['list_classes',         'optional_value', ['--classes'], ['--list-classes']],   // a pattern, as --functions and --files take (2026-11-29)
    ['mechanisms',           'optional_value', ['--mechanisms']],
    ['toc',                  'optional_value', ['--toc']],
    ['concepts',             'optional_value', ['--concepts']],   // issue-364-concepts-cli
    // show-function-text-option (2026-11-22): the text the embedding commands embed per function
    ['show_function_text',   'optional_value', ['--show-function-text']],
    ['text_has',             'value',          ['--text-has']],
    ['sort_by',              'value',          ['--sort-by']],
    // carve-command-clusters-and-calls (2026-11-23)
    ['carve',                'optional_value', ['--carve']],
    ['sections',             'int',            ['--sections']],
    ['sub',                  'int',            ['--sub']],
    ['resolution',           'float',          ['--resolution']],
    ['seed',                 'int',            ['--seed']],
    ['brief',                'flag',           ['--brief']],
    ['description',          'flag',           ['--description', '--descriptions']],
    ['purpose',              'flag',           ['--purpose']],
    ['data_structs',         'flag',           ['--data-structs'], ['--structs']],
    ['client_server',        'flag',           ['--client-server'], ['--routes']],
    ['referenced_resources', 'optional_value', ['--referenced-resources', '--resources']],
    ['list_models',          'flag',           ['--models'], ['--list-models']],
    ['list_artifacts',       'flag',           ['--artifacts'], ['--list-artifacts']],
    ['list_kernels',         'flag',           ['--kernels'], ['--list-kernels']],
    ['list_multimodal',      'flag',           ['--multimodal', '--vision'], ['--list-multimodal']],
    ['list_datasets',        'flag',           ['--datasets'], ['--list-datasets']],
    ['list_training',        'flag',           ['--training'], ['--list-training']],
    ['list_post_training',   'flag',           ['--post-training', '--finetuning'], ['--list-post-training']],
    ['list_reasoning',       'flag',           ['--reasoning'], ['--list-reasoning']],
    ['list_inference',       'flag',           ['--inference'], ['--list-inference']],
    ['list_llm_calls',       'flag',           ['--llm-calls'], ['--list-llm-calls']],
    ['list_tools',           'flag',           ['--tools'], ['--list-tools']],
    ['list_chains',          'flag',           ['--chains'], ['--list-chains', '--agents']],
    ['list_embeddings',      'flag',           ['--embeddings'], ['--list-embeddings', '--vectors']],
    ['list_structured_output', 'flag',         ['--structured-output'], ['--schemas', '--list-structured-output']],
    ['list_models_used',     'flag',           ['--models-used'], ['--list-models-used']],
    ['list_pipelines',       'flag',           ['--pipelines'], ['--list-pipelines', '--workflows']],
    ['list_explainability',  'flag',           ['--explainability'], ['--list-explainability', '--analysis']],
    ['class_hotspots',       'optional_value', ['--class-hotspots']],
    ['discover_vocabulary',  'optional_value', ['--vocabulary', '--vocab'], ['--discover-vocabulary']],
    ['multisect_search',     'value',          ['--multisect-search', '--multisect']],
    ['vocab_in',             'value',          ['--in']],
    ['bare',                 'flag',           ['--bare']],
    ['provenance',           'flag',           ['--provenance']],
    ['show_dupes',           'flag',           ['--show-dupes']],

    // Phase 8a: claim search
    ['claim_search',         'value',          ['--claim-search']],
    ['claim_file',           'value',          ['--claim-file']],
    ['claim_number',         'value',          ['--claim-number']],
    // issue-311-dep-claim-chart: chart claim 1 and every dependent beneath it.
    ['claim_family',         'flag',           ['--claim-family']],
    ['chart_html',           'value',          ['--chart-html']],
    // claim-chart-md-output: the chart as a Markdown file, one section per element.
    ['chart_md',             'value',          ['--chart-md']],
    // The file's layout: stacked (default, wrapped) or table (what stdout prints).
    ['chart_md_layout',      'value',          ['--chart-md-layout']],
    // chart-html-notes-appendix: analyst commentary appended as a labeled section.
    ['chart_notes',          'value',          ['--chart-notes']],
    // chart-html-replay: re-render the printable page from a verdicts sidecar.
    ['chart_html_from',      'value',          ['--chart-html-from']],
    ['chart_format',         'value',          ['--chart-format']],
    // chart-html-provenance-header: the page's named title/subtitle.
    ['chart_title',          'value',          ['--chart-title']],
    ['chart_subtitle',       'value',          ['--chart-subtitle']],
    // #281: pseudo-claim generation (v1: explicit anchors)
    ['pseudo_claims',        'optional_value', ['--pseudo-claims']],
    ['pseudo_out',           'value',          ['--pseudo-out']],
    // #284 B1: --pseudo-claims --candidates <path> emits an UNRANKED mechanism
    // candidate anchors.lst (mechanism-grouper) instead of drafting.
    ['candidates',           'value',          ['--candidates']],
    ['ground_truth',         'value',          ['--ground-truth']],
    ['group_by',             'value',          ['--group-by']],
    ['group_max',            'int',            ['--group-max']],
    ['include_vendored',     'flag',           ['--include-vendored']],
    ['file_seed',            'flag',           ['--file-seed']],
    ['no_file_seed',         'flag',           ['--no-file-seed']],
    ['use_docs',             'flag',           ['--use-docs']],
    ['catalog_seed',         'flag',           ['--catalog-seed']],
    ['no_catalog_seed',      'flag',           ['--no-catalog-seed']],
    ['catalog_max',          'int',            ['--catalog-max']],
    ['literal_seed',         'flag',           ['--literal-seed']],
    ['body_match_seed',      'flag',           ['--body-match-seed']],
    ['min_rank',             'value',          ['--min-rank']],
    ['pack_fill',            'value',          ['--pack-fill']],
    ['pack_budget',          'int',            ['--pack-budget']],
    ['pack_anchor',          'int',            ['--pack-anchor']],
    ['no_pack_constants',    'flag',           ['--no-pack-constants']],
    ['no_anchors_reask',     'flag',           ['--no-anchors-reask']],
    ['shape_profile',        'value',          ['--shape-profile']],
    ['form_rules',           'value',          ['--form-rules']],
    ['doc_anchors',          'flag',           ['--doc-anchors']],
    ['rank',                 'flag',           ['--rank']],
    ['include_evidence_pack', 'flag',          ['--include-evidence-pack']],
    ['pseudo_claims_chart',  'flag',           ['--pseudo-claims-chart']],
    // HOF: the machine-readable sibling of the human artifact. One claim per
    // line plus an anchors sidecar, so the claims feed straight into
    // --synonymize and the grounded anchors survive as a scoreable answer key.
    ['claims_only',          'value',          ['--claims-only']],
    // pseudo-claim-triage: deterministic first cut over a claims sidecar; needs
    // no index, no model. Writes <base>_triage.md and <base>_keep.txt.
    ['triage',               'value',          ['--triage']],
    ['dry_run',              'flag',           ['--dry-run']],
    ['use_claude',           'flag',           [], ['--use-claude']],
    ['llm',                  'value',          ['--llm']],
    ['openai_key',           'value',          ['--openai-key']],
    ['openai_model',         'value',          ['--openai-model']],
    ['gemini_key',           'value',          ['--gemini-key']],   // #246
    ['gemini_model',         'value',          ['--gemini-model']],
    ['air_gapped',           'flag',           ['--air-gapped']],
    ['allow_connected',      'flag',           ['--allow-connected']],
    ['api_key',              'value',          ['--api-key']],
    ['model',                'value',          ['--model']],
    ['local_reasoning',      'value',          ['--local-reasoning']],
    ['claude_model',         'value',          ['--claude-model']],
    ['claim_model',          'value',          [], ['--claim-model', '--term-extract-model']],
    ['temperature',          'float',          ['--temperature']],
    ['show_prompt',          'flag',           ['--show-prompt']],
    ['vocab_tight',          'flag',           ['--vocab-tight']],
    ['no_claim_filter',      'flag',           ['--no-claim-filter']],
    ['no_vocabulary',        'flag',           ['--no-vocabulary', '--no-vocab']],

    // Phase 8b: LLM analysis
    ['analyze',              'value',          ['--analyze']],
    ['claim_analyze',        'value',          ['--claim-analyze']],
    ['claim_chart',          'value',          ['--claim-chart']],
    ['targets',              'value',          ['--targets']],
    ['elements',             'value',          ['--elements']],
    ['granularity',          'value',          ['--granularity']],
    ['claim_class',          'value',          ['--claim-class']],
    ['claim_schema',         'flag',           ['--claim-schema']],
    ['no_callees',           'flag',           ['--no-callees']],
    ['scope_note',           'value',          ['--scope-note']],
    ['targets_note',         'value',          ['--targets-note']],
    ['targets_out',          'value',          ['--targets-out']],
    ['targets_per_element',  'value',          ['--targets-per-element']],
    // chart-retrieval-whole-claim-arm: targets from the claim's own words, on
    // top of the per-element budget; 0 disables.
    ['whole_claim_targets',  'int',            ['--whole-claim-targets']],
    ['no_dep_synonyms',      'flag',           ['--no-dep-synonyms']],
    ['dep_synonyms',         'flag',           ['--dep-synonyms']],
    // chart-retrieval-content-arm-and-budget: targets added when 2+ elements'
    // top candidates share a file that contributed none; 0 disables.
    ['concentration_targets', 'int',           ['--concentration-targets']],
    ['max_retrieved_targets', 'value',         ['--max-retrieved-targets']],
    ['claim_locate',         'value',          ['--claim-locate']],
    ['no_refine',            'flag',           ['--no-refine']],
    ['no_navigate',          'flag',           ['--no-navigate']],
    ['blind',                'flag',           ['--blind']],
    ['include_tests',        'flag',           ['--include-tests']],
    ['include_op',           'flag',           ['--include-op']],
    ['propose_from_priors',  'flag',           ['--propose-from-priors']],
    ['hunt',                 'flag',           ['--hunt']],
    ['no_hunt',              'flag',           ['--no-hunt']],
    ['synonymize',           'value',          ['--synonymize']],
    ['synonymize_out',       'value',          ['--synonymize-out']],
    // hof-cli-command (2026-11-09): the HOF self-test as a command
    ['hof',                  'flag',           ['--hof']],
    ['hof_out',              'value',          ['--hof-out']],
    ['synonymize_with',      'value',          ['--synonymize-with']],
    ['limit',                'int',            ['--limit']],
    ['hof_claims',           'value',          ['--claims']],
    // embed-distance-cli (2026-11-07): the cosine instrument of docs/describe-reach.md as a command
    // semantic-search-cli (2026-11-17): the --embed-distance --function-text ranking as a search, and its build step
    ['semantic_search',      'value',          ['--semantic-search']],
    ['build_embeddings',     'flag',           ['--build-embeddings']],
    ['embed_distance',       'value',          ['--embed-distance']],
    ['against',              'value',          ['--against']],
    ['embed_model',          'value',          ['--embed-model']],
    ['no_prefix',            'flag',           ['--no-prefix']],
    // embed-distance-output-notes (2026-11-19): the closing table's nearest n per element
    ['summary_top',          'int',            ['--summary-top']],
    // embed-distance-function-text-option (2026-11-15): rank entries by label and best member function together
    ['function_text',        'flag',           ['--function-text']],
    // vocab-rewrite-to-embed-distance (2026-11-16): reword each element toward the index's names, rank by the rewording
    ['toward_code',          'value',          ['--toward-code']],
    ['spec',                 'value',          ['--spec']],
    // Force the one-claim-per-line reading on a file that carries no format
    // marker (hand-made corpora). --single-claim forces the other way, for a
    // one-line claim that would otherwise be auto-detected as a corpus of one.
    ['claims_per_line',      'flag',           ['--claims-per-line']],
    ['single_claim',         'flag',           ['--single-claim']],
    ['per_element_select',   'flag',           ['--per-element-select']],
    ['embed_candidates',     'optional_value', ['--embed-candidates']],   // claim-locate-embedding-candidates (experimental)
    ['runs',                 'int',            ['--runs']],
    ['verdicts_out',         'value',          ['--verdicts-out']],
    ['no_per_element',       'flag',           ['--no-per-element']],
    ['per_element_n',        'int',            ['--per-element-n']],
    ['hunt_rounds',          'int',            ['--hunt-rounds']],
    ['hunt_calls',           'int',            ['--hunt-calls']],
    ['claims_loop',          'value',          ['--claims-loop']],
    ['loop_k',               'value',          ['--loop-k']],
    ['sponge_t',             'value',          ['--sponge-t']],
    ['loop_save_analyses',   'flag',           ['--loop-save-analyses']],
    ['loop_redraft',         'flag',           ['--loop-redraft']],
    ['multisect_analyze',    'value',          ['--multisect-analyze']],
    ['file_analyze',         'value',          ['--file-analyze']],
    ['analyze_model',        'value',          [], ['--analyze-model']],
    ['analyze_context',      'value',          ['--with', '--context-text']],
    ['mask_all',             'flag',           ['--mask-all']],
    ['line_numbers',         'flag',           ['--line-numbers']],
    ['no_line_numbers',      'flag',           ['--no-line-numbers']],
    ['force',                'flag',           ['--force']],
    ['claim_text',           'value',          ['--claim-text']],
    ['with_digest',          'flag',           ['--with-digest']],

    // Phase 9: Extended extraction
    ['follow_calls',         'flag',           [], ['--follow-calls']],
    ['deep',                 'optional_value', ['--deep']],
    ['comments_only',        'optional_value', ['--comments-only']],

    // Phase 4: dedup
    ['dupefiles',            'int',            ['--dupefiles']],
    ['func_dupes',           'int',            ['--func-dupes']],
    ['near_dupes',           'int',            ['--near-dupes']],
    ['struct_dupes',         'int',            ['--struct-dupes']],
    ['show_funcstring',      'optional_value', ['--show-funcstring']],
    ['struct_diff',          'value',          ['--struct-diff']],
    ['struct_diff_all',      'int',            ['--struct-diff-all']],
    ['show_sources',         'flag',           ['--show-sources']],
    ['cross_source_only',    'flag',           ['--cross-source-only']],
    ['string_call_dupes',    'int',            ['--string-call-dupes']],
    ['string_call_diff_all', 'int',            ['--string-call-diff-all']],
    ['cmp_string_call_dupes','value',          ['--cmp-string-call-dupes']],
    ['notable_funcstr_matches','int',          ['--notable-funcstr-matches']],
    ['nf_min_lines',         'int',            ['--nf-min-lines']],
    ['nf_min_surprise',      'value',          ['--nf-min-surprise']],
    ['nf_sort',              'value',          ['--nf-sort']],
    ['nf_tight',             'flag',           ['--nf-tight']],
    ['funcstr_hashes',       'int',            ['--funcstr-hashes']],
    ['funcstr_corpus',       'value',          ['--funcstr-corpus']],
    ['exclude_corpus',       'value',          ['--exclude-corpus']],
    ['fc_common_df',         'int',            ['--fc-common-df']],
    ['fc_rare_df',           'int',            ['--fc-rare-df']],
    ['fh_tight',             'flag',           ['--fh-tight']],
    ['fingerprint_min_tokens','int',           ['--fingerprint-min-tokens']],
    ['fingerprint_work',     'value',          ['--fingerprint-work']],
    ['fingerprint_ref',      'value',          ['--fingerprint-ref']],
    ['show_tokens',          'flag',           ['--show-tokens']],
    ['build_fp_renames',     'optional_value', ['--build-fp-renames', '--build-fingerprint-renames']],
    ['dry_run',              'flag',           ['--dry-run']],
    ['fp_classes',           'flag',           ['--fp-classes']],
    ['save_fingerprints',    'value',          ['--save-fingerprints']],
    ['load_fingerprints',    'list',           ['--load-fingerprints']],
    ['clean_fp',             'flag',           ['--clean-fp']],

    // New: content analysis
    ['command_catalog',      'flag',           ['--command-catalog']],
    ['string_table',         'optional_value', ['--string-table', '--strings']],
    ['breadcrumbs',          'flag',           ['--breadcrumbs']],
    ['prompt_catalog',       'flag',           ['--prompt-catalog', '--prompts']],
    ['no_rename',            'flag',           ['--no-rename']],

    // Binary-bundled-JS extraction (#74)
    ['extract_js_from_binary','value',          ['--extract-js-from-binary']],
    ['output_dir',           'value',          ['--output-dir']],

    // Binary inspection (#77) — list type so shell-expanded globs work:
    //   --inspect-binary /usr/bin/*.exe   (bash expands, all values captured)
    //   --inspect-binary "/usr/bin/*.exe" (quoted; CE expands internally)
    //   --inspect-binary @list.txt        (filelist; processed per-item)
    ['inspect_binary',       'list',           ['--inspect-binary']],

    // Bundle-seam splitting at index time (#20)
    ['split_bundle',         'flag',           ['--split-bundle']],
  ];

  // Build alias lookup.
  //
  // Each def is [name, type, canonicalAliases, deprecatedAliases?].
  // Canonical aliases resolve silently; deprecated aliases also resolve but
  // emit a one-time stderr warning recommending the canonical form (first
  // entry of canonicalAliases). If a flag has no canonical aliases (an empty
  // canonicalAliases array), the deprecated form still resolves but the
  // warning message names the canonical command pattern that replaces it
  // (case-specific message dispatched below).
  const aliasMap = new Map(); // alias -> { name, type, deprecated, canonical }
  for (const [name, type, aliases, deprecatedAliases = []] of defs) {
    const canonical = aliases[0] || null;  // null when the only forms are deprecated (e.g. --follow-calls)
    for (const alias of aliases) {
      aliasMap.set(alias, { name, type, deprecated: false, canonical });
    }
    for (const alias of deprecatedAliases) {
      aliasMap.set(alias, { name, type, deprecated: true, canonical });
    }
  }

  // Per-process deduplication of deprecation warnings.
  const warnedDeprecated = new Set();
  const deprecationMessage = (token, canonical) => {
    // Special-cased migration hints for cases where the replacement is not a
    // single canonical alias (e.g. --follow-calls -> --deep 1).
    const special = {
      '--follow-calls':           '--deep 1',
      '--list-functions-alpha':   '--functions --sort alpha',
      '--list-functions-size':    '--functions --sort size',
      '--claim-model':            '--model',
      '--analyze-model':          '--model',
      '--term-extract-model':     '--model',
      '--use-claude':             '--llm claude',
    };
    const target = special[token] || canonical || '(no direct replacement; see docs/cli.md)';
    return `Warning: ${token} is deprecated; use ${target} instead.`;
  };

  let i = 0;
  let noValueJustBefore = null;   // { token, name } when the previous token was an option that takes no value
  while (i < argv.length) {
    let token = argv[i];
    const strayAfter = noValueJustBefore;
    noValueJustBefore = null;

    // Handle --help (optional filter: --help cpu  or  --help=cpu)
    if (token === '--help' || token === '-h' || token === '--usage' ||
        token.startsWith('--help=') || token.startsWith('--usage=') || token.startsWith('-h=')) {
      let helpFilter = null;
      if (token.includes('=')) helpFilter = token.slice(token.indexOf('=') + 1);
      else if (argv[i + 1] && !argv[i + 1].startsWith('-')) helpFilter = argv[i + 1];
      printUsage(helpFilter);
      process.exit(0);
    }
    if (token === '--version') {
      console.log(`CodeExam ${VERSION}`);
      process.exit(0);
    }

    // Handle --arg=value
    let eqValue = null;
    const eqIdx = token.indexOf('=');
    if (eqIdx > 0 && token.startsWith('--')) {
      eqValue = token.slice(eqIdx + 1);
      token = token.slice(0, eqIdx);
    }

    let def = aliasMap.get(token);
    // #239: accept the underscore spelling of a hyphenated flag (the form used by
    // the MCP tools, internal arg keys, REPL, and docs) — e.g. `--command_catalog`
    // resolves to `--command-catalog`. Flag-shaped tokens only; genuine unknowns
    // still fall through to the error path below.
    if (!def && token.startsWith('-') && token.includes('_')) {
      def = aliasMap.get(token.replace(/_/g, '-'));
    }
    if (!def) {
      // Unknown token: a mistyped flag, or an unexpected positional. Collect it;
      // the dispatcher reports + exits (before the index load) so the error is
      // not masked by "No index found". #69.
      if (token.startsWith('-')) {
        const suggestion = suggestClosest(token, aliasMap);
        args._unknownFlags.push({ token, suggestion });
      } else {
        args._unknownPositionals.push(token);
        args._strayWords.push({ word: token, after: strayAfter });
      }
      i++;
      continue;
    }

    if (def.deprecated && !warnedDeprecated.has(token)) {
      console.error(deprecationMessage(token, def.canonical));
      warnedDeprecated.add(token);
    }

    args._explicit.add(def.name);

    switch (def.type) {
      case 'flag':
        args[def.name] = true;
        if (eqValue === null) noValueJustBefore = { token, name: def.name };
        i++;
        break;

      case 'value':
        if (eqValue !== null) {
          args[def.name] = eqValue;
          i++;
        } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
          args[def.name] = argv[i + 1];
          i += 2;
        } else {
          console.error(`Error: ${token} requires a value`);
          process.exit(1);
        }
        break;

      case 'int': {
        let val;
        if (eqValue !== null) {
          val = eqValue;
          i++;
        } else if (i + 1 < argv.length) {
          val = argv[i + 1];
          i += 2;
        } else {
          console.error(`Error: ${token} requires a number`);
          process.exit(1);
        }
        const n = parseInt(val, 10);
        if (isNaN(n)) {
          console.error(`Error: ${token} requires a number, got '${val}'`);
          process.exit(1);
        }
        args[def.name] = n;
        break;
      }

      case 'float': {
        let val;
        if (eqValue !== null) {
          val = eqValue;
          i++;
        } else if (i + 1 < argv.length) {
          val = argv[i + 1];
          i += 2;
        } else {
          console.error(`Error: ${token} requires a number`);
          process.exit(1);
        }
        const f = parseFloat(val);
        if (isNaN(f)) {
          console.error(`Error: ${token} requires a number, got '${val}'`);
          process.exit(1);
        }
        args[def.name] = f;
        break;
      }

      case 'optional_value':
        if (eqValue !== null) {
          args[def.name] = eqValue;
          i++;
        } else if (i + 1 < argv.length && !argv[i + 1].startsWith('-')) {
          // Guard on a single '-' (not '--'): the optional value is a name /
          // filter / pattern that never starts with a dash, so a following
          // flag like `-v` or `--filter` must NOT be swallowed as the value.
          // (`--class-tree -v` was reading "-v" as the class filter.) Required
          // 'value' args keep the looser '--' guard since a regex/search term
          // can legitimately begin with a single '-'.
          args[def.name] = argv[i + 1];
          i += 2;
        } else {
          // Flag-only, no value: mark "present, no value" with a boolean
          // sentinel. This was the literal '.', which filter-consuming commands
          // then matched as a regex/substring — printing `matching "."` /
          // `Filtered to: .`, and for --pseudo-claims feeding '.' in as the sole
          // anchor so the command silently no-opped. A boolean can't be mistaken
          // for a user-supplied filter; consumers check `typeof === 'string'`
          // (or `=== true`) to tell "no value" from an explicit value. An
          // explicitly typed `.` still arrives as the string '.' and is honored.
          args[def.name] = true;
          i++;
        }
        break;

      case 'list':
        if (!args[def.name]) args[def.name] = [];
        if (eqValue !== null) {
          args[def.name].push(eqValue);
          i++;
        } else {
          i++;
          // Consume all following non-flag tokens. #252: stop on a single '-'
          // too, not just '--' — list values are paths/patterns that never
          // start with a dash (same reasoning as the optional_value guard
          // above), and `--inspect-binary app.exe -v` was eating the `-v`.
          while (i < argv.length && !argv[i].startsWith('-')) {
            args[def.name].push(argv[i]);
            i++;
          }
        }
        if (args[def.name].length === 0) args[def.name] = null;
        break;
    }
  }

  // Post-parse fan-out: keep canonical and legacy fields in sync in both
  // directions, so consumers reading either name see the same effective
  // value regardless of which CLI form the user typed.
  if (args.list_functions_alpha && !args.sort) args.sort = 'alpha';
  if (args.list_functions_size && !args.sort) args.sort = 'size';
  if (args.sort === 'alpha' && !args.list_functions_alpha) args.list_functions_alpha = true;
  if (args.sort === 'size' && !args.list_functions_size) args.list_functions_size = true;
  if (args.use_claude && !args.llm) args.llm = 'claude';
  // #246: normalize + validate --llm through the ONE provider registry
  // (src/core/providers.js), so the alias/rejection list can't drift from the
  // GUI server's copy. Unknown value → fail loud (never coerce to Claude, the
  // old else-branch behavior). --llm selects a CLOUD provider only; a local
  // GGUF is chosen with --model <gguf>, so --llm local / *.gguf are refused
  // with a local-specific hint.
  if (typeof args.llm === 'string' && args.llm) {
    const norm = args.llm.toLowerCase().trim();
    const { provider, error } = resolveProvider(norm, { allowDefault: false });
    if (provider) {
      args.llm = provider.id;   // canonical id: claude | openai | gemini
    } else {
      if (norm === 'local' || norm.endsWith('.gguf')) {
        const ex = norm.endsWith('.gguf') ? ` (e.g. --model ${args.llm})` : '';
        process.stderr.write(`ERROR: --llm selects a CLOUD provider, not a local model. For a local GGUF model, use --model <gguf>${ex} instead.\n`);
      } else {
        process.stderr.write(`ERROR: ${error}\n`);
      }
      process.exit(1);
    }
  }
  // Back-compat booleans for the paths not yet migrated to the resolver; the
  // canonical selector downstream is args.llm (the provider id). gemini has no
  // boolean — those sites read args.llm via resolveProvider.
  if (args.llm === 'claude') args.use_claude = true;
  if (args.llm === 'openai') args.use_openai = true;
  if (args.claim_model && !args.model) args.model = args.claim_model;
  if (args.analyze_model && !args.model) args.model = args.analyze_model;
  if (args.model && !args.claim_model) args.claim_model = args.model;
  if (args.model && !args.analyze_model) args.analyze_model = args.model;
  if (args.follow_calls && args.deep === null) args.deep = '1';

  // tree-sitter-default-parser: --regex-parser opts out of the default grammar
  // parse. With --use-tree-sitter (the old opt-in, still accepted because it
  // names the default) it is a contradiction, not a precedence question.
  if (args.regex_parser) {
    if (args._explicit.has('use_tree_sitter')) {
      console.error('--regex-parser and --use-tree-sitter contradict each other; give one of them.');
      process.exit(2);
    }
    args.use_tree_sitter = false;
  }

  // --granularity is an enumeration, and a typo must not silently become the
  // default: a chart's row structure is the one thing two charts are compared on.
  if (!['method', 'system', 'apparatus', 'crm', 'auto', 'both', 'all'].includes(args.claim_class)) {
    console.error(`--claim-class must be method, system, apparatus, crm, auto, both, or all (got "${args.claim_class}").`);
    process.exit(2);
  }
  if (!['even', 'first'].includes(args.pack_fill)) {
    console.error(`--pack-fill must be even or first (got "${args.pack_fill}").`);
    process.exit(2);
  }
  if (args.granularity !== 'fine' && args.granularity !== 'coarse') {
    console.error(`--granularity must be "fine" or "coarse", got "${args.granularity}".`);
    process.exit(2);
  }
  if (args.claim_number != null && !/^[1-9][0-9]*$/.test(String(args.claim_number).trim())) {
    console.error(`--claim-number must be a positive claim number, got "${args.claim_number}".`);
    process.exit(2);
  }
  // --shape-profile is an enumeration; a typo must not silently become the default population.
  if (!['litigated', 'ai-ml', 'randpat'].includes(String(args.shape_profile))) {
    console.error(`--shape-profile must be "litigated", "ai-ml" or "randpat", got "${args.shape_profile}".`);
    process.exit(2);
  }
  // --form-rules is an enumeration too; a typo must not silently draft on today's rules.
  if (!['current', '2026-10'].includes(String(args.form_rules))) {
    console.error(`--form-rules must be "current" or "2026-10", got "${args.form_rules}".`);
    process.exit(2);
  }
  // --local-reasoning <on|off> is the CLI front-door for the local thinking-model
  // reasoning control. The mechanism is the CE_DISABLE_LOCAL_REASONING env var
  // read in llm-runner.js's chatSessionOptions; the flag SETS/CLEARS that var so
  // all of chatSessionOptions' call sites stay untouched. Precedence: an explicit
  // flag WINS over a pre-set env var (matching --max-budget-usd over
  // CE_OVERVIEW_MAX_BUDGET). Unset (the default) leaves the env var as-is =
  // reasoning on for current engines (no behavior change). A child process (e.g.
  // `ce --gui` spawning the server) inherits the set env var.
  if (args.local_reasoning != null) {
    if (args.local_reasoning !== 'on' && args.local_reasoning !== 'off') {
      console.error(`--local-reasoning must be "on" or "off", got "${args.local_reasoning}".`);
      process.exit(2);
    }
    if (args.local_reasoning === 'off') process.env.CE_DISABLE_LOCAL_REASONING = '1';
    else delete process.env.CE_DISABLE_LOCAL_REASONING;
  }
  return args;
}


/**
 * Filter the usage text to the option entries (and their parent section header)
 * matching `filter` (case-insensitive). An entry is a 2-space-indented line plus
 * its more-indented continuation lines; section headers are column-0 lines ending
 * in ':'. Backs `--help <filter>` (e.g. `--help cpu`).
 */
export function filterHelp(text, filter) {
  const f = String(filter).toLowerCase();
  const lines = String(text).split('\n');
  const isHeader = (l) => /^\S.*:\s*$/.test(l);
  const isEntry = (l) => /^ {2}\S/.test(l);
  const out = [];
  let section = null, sectionEmitted = false, block = null;
  const flush = () => {
    if (block && block.join('\n').toLowerCase().includes(f)) {
      if (section && !sectionEmitted) { out.push('', section); sectionEmitted = true; }
      out.push(...block);
    }
    block = null;
  };
  for (const line of lines) {
    if (isHeader(line)) { flush(); section = line; sectionEmitted = false; }
    else if (isEntry(line)) { flush(); block = [line]; }
    else if (block && /^\s+\S/.test(line)) { block.push(line); }
    else { flush(); }
  }
  flush();
  const body = out.join('\n').replace(/^\n+/, '');
  return body
    ? `code-exam — help entries matching "${filter}":\n\n${body}`
    : `No help entries match "${filter}". Run --help with no filter for the full list.`;
}

function printUsage(filter) {
  const usage = `
${BANNER}

USAGE:
  node src/index.js [options]
  --help [filter]            Show this help; with a filter, show only matching
                             option entries (e.g. --help cpu)

  Several report options on one line (--bom --imports cat.json) each print
  their own report, one after another, against the one loaded index, in the
  program's order and not the order typed. No report reads another's result:
  for a bill of materials that reads a catalog, use --bom --catalog <file>.

INDEX MANAGEMENT:
  --build-index <path>       Build index from directory, file, glob, @filelist,
                             archive (.zip/.tar/.gz), or .har network capture
                             (DevTools "Save all as HAR" — indexes the JS/CSS/
                             HTML the page actually loaded; no network access)
                             A Jupyter notebook (.ipynb) is indexed as its
                             code, at the notebook file's own line numbers:
                             markdown cells as comments, outputs left out.
  --split-bundle             With --build-index: detect esbuild-style bundle
                             seams in large JS files (>=10K lines) and split
                             each detected bundled file into N virtual files
                             named <orig>::<wrapper-name>.js. Each module
                             becomes its own searchable / cross-referenceable
                             unit. Restores meaningful multi-document
                             vocabulary / TF-IDF / file-map on bundled apps
                             (claude.exe's extracted cli.js, mermaid.min.js,
                             etc.). Opt-in: when not set, bundled files are
                             indexed as today (single entry per file).
  --rebuild-functions        Rebuild function index from loaded file contents
  --build-rename-map         (Re)infer descriptive names for an existing index;
                             writes rename_map.json + import_map.json without
                             rebuilding the index itself
  --rename-min-lines <n>     When (re)building rename map, skip functions with
                             lineCount <= n. 0 = no threshold (default), useful
                             for tuning rename coverage vs noise on short
                             functions. Pair with --build-rename-map.
  --build-mechanisms         Group every function of an existing index into
                             mechanism records (file, class, command and
                             name-token seeds; every function in at least one
                             record; records may overlap) and write
                             <index>/mechanisms.json. Minutes on a large index;
                             run once, then --mechanisms, the GUI's Mechanisms
                             list and the list_mechanisms tool read the file.
  --describe                 One model sentence per mechanism (--llm
                             <provider> or --model <gguf>), under the claims
                             cost guard: with --build-mechanisms, every record
                             just built; with --mechanisms <filter> or --toc
                             <filter> (or --filter), only the matching
                             mechanisms of the existing file, which is the
                             cheap way; alone, every mechanism of the
                             existing file. One call per function set, the
                             sentence written to every record that holds it.
                             Records that already carry a description are
                             skipped, and a rebuild carries descriptions over
                             when a record's label and members are unchanged,
                             so a paid sentence is never paid for twice. The
                             file is saved every 100 sentences, so a run that
                             is interrupted keeps what it wrote; Ctrl-C
                             finishes the call in flight, saves and stops, and
                             the same command resumes. A run also stops after
                             five failures in a row, by error or by a reply
                             with no usable text. Each record names the engine
                             that wrote its sentence, and the header says so
                             when a file holds two engines' sentences. A local
                             thinking model (Gemma 4) needs --local-reasoning
                             off.
  --redescribe               With --describe: rewrite records that already
                             carry a description too.
  --not-by <engine>          With --describe --redescribe: rewrite only the
                             descriptions the file does not attribute to
                             <engine> (part of its name is enough, e.g.
                             gemini), and describe the undescribed. Finishes a
                             --redescribe that stopped part-way without paying
                             again for what it already rewrote.
  --no-rename                Disable display-time renames for this run
                             (output uses raw obfuscated names)
  --index-path <path>        Load an existing index (short form: --ndx; also
                             --load-index). Default .code_search_index. Also
                             accepts a .zip of an index (e.g. a shipped sample)
                             — extracted to a temp cache on first load.
  --multi-index @filelist    Alternative to --index-path: fan the rest of the
                             command across many indexes. @filelist holds one
                             index directory path per line; CodeExam runs the
                             command against each and concatenates the output
                             (per-index header, no aggregation). A run uses
                             either --index-path or --multi-index, not both.
  --regex-parser             Build with the regex parser only, every file
                             (faster, coarser). The default parses with the
                             shipped tree-sitter grammars where a language has
                             one and falls back to regex per file otherwise;
                             use this for a bundle that exhausts memory under
                             the grammar parse.
  --extensions <exts>        Comma-separated file extensions to index
                             (replaces the default set, and turns off the
                             by-name indexing of dependency/build files)
  --add-extensions <exts>    Comma-separated extensions to ADD to the default
                             set (e.g. --add-extensions .xmlui,.xs,.md). Quote the
                             list if your shell treats a character specially:
                             --add-extensions ".jinja2,.tmpl"
                             The default set gained .hh .inl .ipp .tcc .ixx
                             .cppm .mts .cts .pyi .pxd .def .idl on
                             2026-12-27; an index built before that has none
                             of them (--index-extensions shows what an index
                             holds).
                             Dependency and build files (package.json and
                             lockfiles, pyproject/Cargo/go.mod, Makefile,
                             CMakeLists.txt, Dockerfile, .csproj, ...) are
                             indexed by NAME in every build; only an explicit
                             --extensions list turns that off.
  --exclude-extensions <exts> Comma-separated extensions to exclude from index
  --demangler <path>         Path to C++ name demangler (e.g., vc++filt.exe, c++filt),
                             used when building an index from binaries: for
                             their strings, and for the C++ names in a Windows
                             binary's import and export tables (shown beside
                             the mangled name, which is kept)

SEARCH:
  --search <query>           Search the index (literal, with subtoken and
                             vocabulary expansion). The text matches anywhere,
                             inside longer words too: rust also finds trust and
                             isTrusted. For the whole word, --regex "\\brust\\b".
  --literal <query>          Literal/exact text search
  --fast <query>             Fast inverted-index search
  --regex <pattern>          Regex pattern search
  --semantic-search <text|@file>
                             Search the index for text by meaning, under a local
                             embedding model (no network call). Results are places in
                             the code: the function that scored, its file and lines,
                             the groups of functions (mechanisms) holding it, each by
                             its id (m12) and label, and, when
                             the index has descriptions, the group's sentence. HITS are
                             the closest code found, NEAR HITS the next; both are
                             relative to this index and this text, places to read and
                             not findings. @file reads a claim and searches for every
                             element (--elements @list gives them verbatim): a list per
                             element, then the places found for the most elements.
                             id:<mechanism> in place of the text (id:m70) searches
                             from that mechanism of the index and not from a text:
                             its full entry is printed first, it is left out of the
                             results, and the tiers are untested for this use.
                             Needs --build-embeddings once per index; a search builds
                             nothing and says what to run. The model is the index's own:
                             gemma when it has gemma embeddings, else what it has;
                             --embed-model <name> chooses. Test code is left out
                             (--include-tests). --filter <s> keeps the results whose
                             function, path or group contains <s>; --max-results N per
                             tier (default 10, 0 = all); --verbose shows full paths,
                             every group and the score's parts. --toward-code
                             restate|label has a model reword the text toward the
                             codebase's names first (its own entry below; needs --llm
                             or --model). Ends with any steps that use a language model
                             and might help, and names any option given that does
                             nothing here. --embed-distance is the same ranking as raw
                             cosines, for measuring.
  --build-embeddings         Build what --semantic-search reads: one vector per group
                             of functions (its name and member names) and one per
                             function (its name, vocabulary and comments), saved under
                             <index>/embeddings. Local model, no network call; needs
                             mechanisms.json (--build-mechanisms). Uses gemma when its
                             file is installed, else nomic; --embed-model <name> to
                             choose. Says how many texts before it starts, reports
                             about once a minute, and continues where a stopped run
                             left off. Seconds on a small index; about 45 minutes for
                             45,000 functions on a laptop CPU (2026-11-16).
  --show-function-text [filter]
                             List the text --semantic-search and --embed-distance
                             --function-text embed for each function, as embedded:
                             the name as words, the body's ranked identifiers, its
                             comments and the words of its string literals. No model
                             runs. Each entry is file@function, its lines and the
                             ids of the mechanisms holding it (m12, as --mechanisms
                             shows it), then the text. A filter matches file@function
                             (substring, or /regex/); id:m70 in its place lists the
                             functions of that mechanism. --text-has <text> keeps
                             the functions whose text holds it. -v shows the text's
                             pieces apart with their lengths. Test functions are left
                             out unless --include-tests; 50 entries unless
                             --max-results or --all-results.
  --text-has <text>          With --show-function-text: list only the functions whose
                             embedded text holds <text> (substring, any case, or a
                             /regex/), each under its file@function line. Unlike a
                             grep of the listing, which gives the matching line
                             without the function it belongs to. Combines with the
                             file@function filter and with id:m70.
  --embed-distance <text|@file>
                             Cosine distance under a local embedding model: from <text>
                             to --against "<text>" (one pair), to --against @file (one
                             candidate per line), or with no --against to every mechanism
                             entry of the index (label + member names in chunks of 8,
                             best chunk; vectors cached beside mechanisms.json). A first
                             run under a model says on stderr how many texts it will
                             embed and where they are saved, then reports about once a
                             minute; a later run reads them and says nothing. Rows are
                             rank, cosine, the entry's mechanism id (m12, as --mechanisms
                             shows it; no id for candidates given with --against) and the
                             entry, under one line naming the columns (distance is
                             1 - cosine and is printed only for one pair); the median
                             says what
                             an unrelated candidate scores; a top row under 0.12 above
                             it is reported as no clear match, 0.12 to 0.16 as borderline
                             (nomic only, the model the band was calibrated on; under
                             100 entries the note says the band under-calls).
                             @file reads a claim and measures every element in one
                             process (CodeExam's split; --elements @list supplies the
                             elements verbatim, one per line), one listing per element
                             and a closing table: nearest, margin, note, and under
                             --filter <s> a column with the rank of the first entry
                             matching <s>. --summary-top <n> shows the nearest n per
                             element in that table, not one.
                             id:<mechanism> in place of the text (id:m70, an id as
                             --mechanisms and --toc show it) measures from that
                             mechanism of the index to every other one, by the vectors
                             already saved for it. Its full entry is printed first, so
                             you can check it is the one you meant; it is left out of
                             the rows; the no-match band is not read. With
                             --function-text its function part is the mean of its
                             functions' vectors. Not with --against or --toward-code.
                             --max-results N (0 = all); --filter <s> keeps ranks and names
                             the member that matched; --verbose shows the chunk that scored.
                             Its own options, each below: --against, --embed-model,
                             --no-prefix, --summary-top,
                             --function-text, --toward-code, --spec.
  --against <text|@file>     With --embed-distance: what to measure to. One text, or
                             @file with one candidate per line ('#' lines skipped).
                             Without it, the candidates are the index's mechanism entries.
  --embed-model <name|path|list>
                             The local embedding model, for --embed-distance,
                             --semantic-search, --build-embeddings, --carve
                             clusters and --claim-locate --embed-candidates.
                             With --embed-distance:
                             nomic (its default; --build-embeddings and
                             --semantic-search prefer gemma, see their entries) |
                             jina | coderank | qwen06 | qwen4 |
                             gemma | gemma-search (EmbeddingGemma with its code-retrieval
                             or its general search prompt) | <path.gguf>, a comma list,
                             or installed (every model under models/ that the bundled
                             runtime can load): the models run in turn, one at a time, and
                             the table gets a margin column per model (a rank column
                             under --filter) and one line per model. The no-match band is
                             calibrated on nomic only.
                             --embed-model list prints the models CodeExam knows by
                             name, which are installed, the prefixes each is run with
                             and where to download it; it needs no index.
  --no-prefix                With --embed-distance: embed the texts without the model's
                             retrieval prefixes (nomic's search_query: / search_document:,
                             the instruction line of coderank and qwen).
  --summary-top <n>          With --embed-distance @<claim file> under one model: the
                             closing table shows the nearest <n> entries per element,
                             each on its own line with its margin over the median, and
                             not only the nearest (default 1). For when the entry wanted
                             is second or third. To see where one named entry ranks for
                             each element, --filter <s> adds a rank column instead.
  --function-text            With --embed-distance on an index (not with --against), for
                             testing: score each mechanism entry by two texts together,
                             0.3 on its label and member names and 0.7 on the best of its
                             member functions' own texts (name, ranked vocabulary and
                             comments, built from the code with no model). Rows are
                             rank, score, the label's cosine, the function's cosine
                             ("none" for an entry with no function text), the entry's
                             mechanism id, the entry,
                             and "via file@function", the function that scored. The first run embeds one text per
                             function and saves them beside mechanisms.json (about a
                             minute for CodeExam's own 2,100 functions and about 45
                             for ExoPlayer 3's 45,000 functions on a laptop's
                             integrated GPU; the count and an estimate go to stderr,
                             and a second run reads them). The no-match band is not read
                             under this score. Off by default: on CodeExam's self-test
                             claims it put the right entry first far more often, on
                             litigants' chart rows it gained nothing
                             (docs/CODEEXAM_MECHANISMS_TESTS.md).
  --toward-code <restate|label|@file>
                             With --semantic-search, or with --embed-distance on an index
                             (not with --against): a model rewords each claim element (or
                             the one text) toward the names
                             this codebase uses, one call per element, and the entries
                             are ranked by the rewording. A claim says things in a
                             patent's words and code in an engineer's, and the embedding
                             does not cross between them on its own. Needs a model
                             (--llm <provider> or --model <gguf>; a cloud model prints
                             its projected cost first, stops above $2 unless --force, and
                             is refused under --air-gapped). The model is shown the
                             element, the whole claim, 150 words from the index's names
                             (80 for a local model; from the index's vocabulary.json, which
                             --vocabulary writes) and --spec's file; no source code.
                               restate   one sentence saying what the element requires,
                                         in an implementing engineer's words
                               label     a mechanism label and function names as the
                                         model expects the code to be named, the shape of
                                         the entries ranked; the model is also shown 40
                                         of the index's entries, taken at even steps
                               @file     rewrites an earlier run saved; no model call
                             Each listing prints the element as written, then "searched
                             as:" and the rewording. With @claim the rewrites are saved
                             beside the claim file, the path named on stderr.
                             --show-prompt prints what would be sent and calls no model.
                             A rewording is a model's search query, not a reading of the
                             claim, and the no-match band is not read under it. A model
                             told a codebase's words uses them whether or not the code
                             is there: a good rank under this option has not been shown
                             to tell code that practises an element from code that does
                             not. Off by default.
  --spec <file>              With --toward-code restate|label (--semantic-search or
                             --embed-distance): the
                             patent's specification as text, given to the rewriting
                             model with every element as the source for what the
                             claim's terms mean. A long specification is sent once per
                             element and is most of the cost; the projection says how
                             much.
  --files-search <query>     Show files containing a term, sorted by hit count
  --folders-search <query>   Show folders containing a term, sorted by hit count
  --multisect-search <terms> Multi-term intersection search (semicolon-separated terms)
                             Finds smallest scope (function/class/file/folder) containing
                             "substantially all" terms. Default requires ALL positive terms;
                             use --min-terms N to require only N of them (partial matching).
                             Terms in /.../ are regex. Prefix with NOT or ! to negate.
  --min-terms <n>            With --multisect-search, --multisect-analyze,
                             --claim-search and --claim-analyze: report a scope
                             that holds <n> of the positive terms, not all of them.
  --match-renames            With --multisect-search: match the terms against the
                             source as shown with the index's inferred names (its
                             rename map), not as written. A line in the output
                             says it is on.
  --in <pattern>             Universal path filter — restrict search, multisect &
                             vocabulary output to files whose path contains <pattern>
  --show-dupes               Show file duplicate paths in output

BROWSE:
  --stats                    Show index statistics
  --files [pattern]          List indexed files (optional filter)
                             (deprecated alias: --list-files)
  --show-file <pattern>      Display entire file contents. A run of five or
                             more blank lines prints as one row; -v prints
                             every line.
  --functions [pattern]      List functions (optional filter). Use --sort
                             alpha|size to change ordering.
                             (deprecated alias: --list-functions)
  --sort <mode>              Sort mode for --functions / --files (alpha|size)
                             Replaces --list-functions-alpha / -size.
  --extract <spec>           Extract function source: FUNCTION or FILE@FUNCTION
  --deep [N]                 With --extract: also dump callees, N levels deep
                             (default: 1). Replaces --follow-calls.
  --comments-only [target]   Standalone: print just the comments inside the
                             named target (function / class / file), organized
                             as a map. Without a target, acts as a legacy
                             modifier flag for --extract (shows only comments
                             in the extracted function's body).
  --scan-extensions <path>   Count file extensions in a directory
  --index-extensions         Count file extensions in current index
  --overview                 One-shot orientation: size, languages, structure,
                             concepts and key files (from the top vocabulary),
                             entry points (run first). --concepts lists the
                             concepts on their own.
  --ask-ai "<question>"      One question to an engine over the index, through
                             the same tool loops the GUI Chat runs (every tool
                             on a cloud engine; the curated core on a local
                             model). Engine: --llm claude|openai|gemini, or
                             --model <file.gguf> for the air-gapped local
                             engine; honours --grounding, --cpu,
                             --context-size, --reproducible, -v (prints each
                             tool call). stdout: provenance header, the
                             answer, then the "Based on N model tool calls"
                             footer. Exit 1: no index, no key, or a cloud
                             engine under --air-gapped. (alias: --ask-AI)
  --overview-by-ai           Prose 1-2 page orientation written by running an
                             LLM AGENTICALLY over CE's own MCP tools against this
                             index (overview -> shape-appropriate tools ->
                             synthesis); prints prose to stdout. Two engines:
                             by default calls the Anthropic API (NON-AIR-GAPPED;
                             needs ANTHROPIC_API_KEY) — --claude-model <id> picks
                             the API model. Pass --model <model.gguf> to run a
                             LOCAL model in-process via node-llama-cpp instead
                             (AIR-GAPPED; no network). Pairs with --multi-index
                             @list for overnight batch.
                             --timeout <minutes> caps the run (default 20); reads
                             CE_AI_OVERVIEW_MODEL / CE_AI_OVERVIEW_TIMEOUT_MS as
                             fallbacks.
  --timeout <minutes>        With --overview-by-ai: stop the run after <minutes>
                             (default 20).
  --cpu                      Run local models (a GGUF given with --model, and the
                             embedding models) on the CPU, in system RAM, instead of
                             the GPU. The same as --gpu off. The default recovers
                             from GPU out-of-memory by retrying on the CPU, but NOT
                             from other GPU failures (a driver or backend crash);
                             --cpu is the answer to those.
  --gpu [backend]            Which GPU backend local models use: auto (default) |
                             cuda | vulkan | metal | off. auto takes the first of
                             CUDA, Vulkan, CPU that loads on the machine. A named
                             backend is used or the run stops with the reason: it
                             is never swapped for another, and a failed load is not
                             retried on the CPU. Only a backend whose prebuilt
                             binary is installed can be chosen; nothing is
                             downloaded or built. With no value, --gpu prints what
                             this machine has (backend in use, device, memory,
                             installed backends) and exits; it needs no index.
                             See docs/CODEEXAM_GPU.md.
  --local-reasoning <on|off> For a local THINKING model (e.g. Gemma 4): "on"
                             (default) lets the model reason; "off" suppresses
                             reasoning so the answer fits CE's output budgets (a
                             thinking model can otherwise spend its whole budget
                             on thought tokens and emit no answer). Front-door for
                             the CE_DISABLE_LOCAL_REASONING env var; the flag wins.
  --grounding <mode>         With --overview-by-ai: how freely the model may use
                             knowledge beyond the codebase. grounded (default) =
                             code only, says "not determinable" instead of
                             guessing; augmented = + general knowledge; attributed
                             = + general knowledge with provenance flagged. Same
                             modes as the GUI chat's Grounding selector.
  --cost / --no-cost         With --overview-by-ai: the cost/usage line on stderr
                             after the run is shown by default, so --cost only
                             states the default; --no-cost hides it. For the
                             cloud engine: estimated $ + token counts; for a local
                             --model GGUF: output token count only (air-gapped, no
                             API cost). stderr-only, so --multi-index stdout
                             capture stays pure prose.
  --max-budget-usd <amount>  With --overview-by-ai (cloud engine): hard spend cap;
                             the agentic run aborts once the summed per-turn cost
                             would exceed <amount>. Default $5; also settable via
                             the CE_OVERVIEW_MAX_BUDGET env var (this flag wins).
                             Local --model GGUF is air-gapped — no cap.
  --air-gapped               Block ALL cloud AI calls this run (claim/analyze LLM,
                             chat, Overview by AI); the Anthropic, OpenAI and
                             Gemini API keys are ignored. Use a local --model GGUF
                             (or a localhost LLM endpoint) to still get AI. Refuses
                             to start if api.anthropic.com:443 can be reached (the
                             only connectivity check) — pass --allow-connected to
                             override. Does NOT isolate your environment (see
                             AIR_GAPPED.md). For litigation / protective-order use.
  --allow-connected          With --air-gapped: proceed even if the internet is
                             reachable (the block stays active). For deliberately
                             running air-gapped CE on a connected machine.
  --indexes [path]           List available index directories
                             (deprecated alias: --list-indexes)
  --clean-zip-cache          Remove every cached extraction of a zipped index
                             (<tmp>/codeexam-zip-index; CodeExam names the
                             directory when it extracts). Nothing else is
                             touched. For a close-of-case destruction step.

DISPLAY / FILTERING (query-time, does not affect index build):
  --max-results <n>          Maximum results to display (alias: --max) (default: 20;
                             --max-results 0 means no cap)
  --all-results              Show every result (lift the per-scope cap entirely)
  --context <n>              Context lines around matches (default: 3)
  -v, --verbose              Show extra detail
  --full-path                Show full file paths in output
  --full-lines               With --search, --literal, --fast and --regex: print a
                             matched line whole however long it is. By default a
                             line over 300 characters (a minified bundle's can be
                             hundreds of thousands) is shown as a window around
                             its first match, with the line's length.
  --provenance               Print a provenance header at the top of stdout:
                             CE version + generation time, tool source URL,
                             index, and the invoking command (secrets masked).
                             For output you redirect to a file and share —
                             default OFF so piped output stays clean. AI
                             engine/model flags are echoed when given.
  --filter <text>            Substring filter for most listings — functions, files,
                             classes, the AI/ML detector cells, and --prompt-catalog.
                             --prompt-catalog also accepts a /regex/ form, e.g.
                             --filter "/step.?by.?step|chain.of.thought/"
  --include-path <patterns>  Only include paths containing pattern(s)
  --exclude-path <patterns>  Exclude paths containing pattern(s)
  --exclude-tests            Leave test code out of a search or a listing: files under
                             a test, benchmark, mock or example directory, or named
                             like one (test_*, *.test.*, FooTest, bench_*, mock_*).
                             For commands that find exactly what was typed: they
                             list everything unless this option is given, because
                             a hit dropped silently from a literal search is the
                             worse error. Read by --search, --regex, --literal,
                             --fast, --files-search, --folders-search,
                             --multisect-search, --multisect-analyze,
                             --claim-search, --claim-analyze, --claims-loop,
                             --callers, --callees, --list-files, --list-functions,
                             --list-classes, --most-called, --hotspots,
                             --entry-points, --gaps, --domain-fns,
                             --class-hotspots, --data-structs and the AI/ML
                             listings. Off by default. A function is test code by
                             its file's path, its name or a test attribute above
                             it. Not read by
                             --call-tree (a tree with branches left out would look
                             complete when it is not). Given to a command that does
                             not read it, a line on
                             stderr says it did nothing. A command that left
                             something out ends with a line "Tip: N ... left out
                             (--exclude-tests); run without it to list them." The
                             MCP tools take exclude_tests. The other family ranks or
                             summarises (--mechanisms, --toc, --carve, --concepts,
                             --show-function-text, --semantic-search,
                             --claim-locate, --claim-chart, --hof): it leaves test
                             code out unless --include-tests is given.
  --no-tests                 The same as --exclude-tests, in every command that reads
                             it: the commands that find exactly what was typed.
  --emit-harness <Class>     Emit a runnable PyTorch forward-hook activation
                             harness .py for a detected model class (file@Class
                             to disambiguate). CE never runs it — you do.
                             Never overwrites: an existing file gets _2/_3.
                             --harness-template NAME — only activation-hook
                             exists today (SHAP/LIME/UMAP lanes are #95
                             follow-ups); --out PATH (default
                             <Class>_harness.py). "Seam" here = a model
                             instrumentation point — unrelated to
                             --bundle-seams (JS bundle boundaries).
  --harness-template <name>  With --emit-harness: which harness to write. Only
                             activation-hook exists, and it is the default.
  --out <path>               With --emit-harness: the file to write (default
                             <Class>_harness.py; also spelled --harness-out).
  --synthetic-loader         With --emit-harness: opt-in, mechanically fill
                             load_model() with a shrunk-config + random-weight
                             loader (STRUCTURE-validation only; activation
                             values are noise). Best-effort — leaves # FIXME at
                             shapes it can't resolve; falls back to the stub
                             when it can't instantiate.
  --list-harnessable         Sweep the index's PyTorch models and report which
                             --emit-harness --synthetic-loader can auto-fill
                             (vs need a hand-written loader). Honors --filter.
  (--census-imports, --bom, --copyrights, --exports, --imports, --imports-from,
   --used-by: which report answers which question, and how to read a row of
   each, is in docs/CODEEXAM_IMPORTS_EXPORTS_BOM.md)
  --census-imports           Ranked import census: what the code actually
                             imports across the indexed languages (Python,
                             JS/TS, C/C++, Objective-C, Java/Kotlin, C#, Go,
                             Rust, Swift, Scala), plus what indexed HTML and page templates load by
                             script/link/importmap tags; --bom classifies
                             them. With
                             --multi-index <list> it reduces ACROSS indexes —
                             ranked by how many indexes import each target —
                             the corpus's de facto API map. Honors --filter;
                             -v drills per-index counts / example sites.
  --bom                      Bill of materials: every import/include across
                             the indexed languages (Python, JS/TS, C/C++,
                             Objective-C, Java/Kotlin, C#, Go, Rust, Swift,
                             Scala), plus
                             script/link/importmap tags in indexed HTML and page
                             templates (--add-extensions .html,.htm,... at
                             build), and run-time dynamic loads (dlopen,
                             LoadLibrary, Class.forName, importlib,
                             require(expr), ...), classified four ways — internal
                             / stdlib-or-platform / third-party (manifest-
                             declared) / vendored — each with its stated
                             source; unconfirmable targets report themselves
                             as external (or, with --catalog <file>, as
                             platform or catalogued when a catalogued
                             library provides them; --imports <file> on the
                             same line is a separate report and does not do
                             this). C/C++ includes differing only
                             in letter case are one row. Objective-C (since
                             2026-12-29): .m, .mm and .pch files are read;
                             <UIKit/UIKit.h> and @import UIKit are platform
                             by a stated list of Apple frameworks; a library
                             under Pods/ or Carthage/ is not the project's
                             own code (third-party when a podspec, Podfile,
                             Podfile.lock or Cartfile declares it, else
                             vendored). Rust paths written
                             out in full (tauri::Builder::default()) count
                             as sites where the crate's Cargo.toml is
                             indexed, shown as [N use, M written out]. A
                             row whose sites are all under test paths is
                             marked [test-only].
                             Ranked external surface, vendored
                             subtrees, indexed manifests (package manifests
                             and build files: .vcxproj, CMake, Makefile,
                             .podspec, Podfile, Cartfile);
                             lockfiles when
                             indexed (package-lock, Pipfile.lock,
                             composer.lock, go.sum, Cargo.lock, poetry.lock):
                             resolved counts, sources, pinned versions, and
                             the declared/imported/locked joins. Services
                             reached over the network (since 2026-12-29): a
                             section of its own, one row per host, where the
                             URL is inside a request call (called), assigned
                             to a URL-like name or beside an environment
                             variable (configured), or an API-shaped string
                             (api-shaped); never part of the package counts.
                             Hosts only in comments, documents or other
                             strings are counted there and listed by
                             --referenced-resources. Honors
                             --filter, --max-results; -v shows example sites.
  --why-depends <package>    EXPERIMENTAL. From a package in an indexed lockfile
                             back to the code and the operation that needs it;
                             best with a lockfile, weaker without. A summary
                             first (standing, heads, where it reaches the
                             code, the operations above that), then: every
                             chain from the lockfile's root to the package,
                             walked from the lockfile's own edges (no
                             node_modules needed; package-lock v1-v3,
                             Cargo.lock, poetry.lock, composer.lock; go.sum
                             and Pipfile.lock carry no edges and say so); the
                             direct dependency at the head of each chain, its
                             import sites and the functions that use the
                             binding (a head no file imports falls back to
                             the places that NAME it: a grammar table, a build
                             script, a notice); then the callers above each
                             to --depth (default 3) joined to the command
                             catalog, CLI commands apart from flags read
                             inside a handler. Prints on every run that
                             installed-and-importable is not shown-to-execute.
                             -v lifts the per-head site cap.
  --copyrights               Copyright holders from file headers and /*!
                             banners, normalized and counted: the holder with
                             the most files is PRESUMPTIVELY first-party,
                             every other presumptively third-party (vendored
                             directories noted) — the in-tree half of the
                             dependency story; a library copied into lib/
                             shows here when --bom cannot see it. Then license
                             identifiers per file, license documents apart,
                             bundle files carrying several holders' banners.
                             Honors --filter (holder or path), --max-results;
                             -v shows sites and spellings.
  --exports [pkg]            Declared-exports catalog (Python, Java/Kotlin,
                             JavaScript/TypeScript, C/C++, Go, Rust, C#,
                             Swift, Scala, Objective-C, Windows binaries):
                             what each package SAYS its public API is,
                             tier-marked and resolved to definition sites.
                             Python: A __all__/@*_export, B __init__
                             re-exports, C heuristic floor. Java/Kotlin: read
                             per type from the code's own API markers
                             (@UnstableApi, @RestrictTo, javadoc @hide,
                             @Stable ...): A a public type the markers leave
                             as the API, C public where the code marks
                             nothing, R restricted (public, marked as not the
                             stable API; the marker is named and the type is
                             not counted as an export). Grouped by library: a
                             Gradle module, or a package root. A nested
                             type's own marker and a member's are not read.
                             Bare --exports = per-package summary;
                             --exports <pkg> lists that package's names
                             (segment-matched: 'decomposition' does not pull
                             in 'cross_decomposition'). Honors --filter; -v
                             adds idiom + declaration sites.
                             JavaScript/TypeScript: a library is a
                             package.json with a name; names are listed per
                             subpath of its "exports" map (or for its main
                             file): A the entry file exports it, B it
                             reaches the entry through a re-export. Read from
                             export statements, ESM and CommonJS. Not read:
                             the properties of a single exported value
                             (module.exports = fn), types (.d.ts), and an
                             entry under dist/ or build/, which the indexer
                             leaves out.
                             C/C++: nothing is declared, so a library is a
                             directory of headers ([name] where a CMake
                             target or a .def LIBRARY line names it) and a
                             header is the export, by evidence: A a name in
                             it carries an export marker
                             (__declspec(dllexport), a visibility attribute,
                             or a macro that expands to one, such as
                             LLAMA_API), B it is published (under include/,
                             or in a Makefile HEADERS list or a CMake install
                             rule), C it is included from outside its own
                             directory. A header with none of these is not
                             listed. --exports <directory> lists the headers
                             and the marked names, and a .def file's EXPORTS.
                             A prototype with no marker is not listed;
                             include paths (-I) and linker version scripts
                             are not read.
                             Go: a library is a module (go.mod), a package a
                             directory, an exported name one that starts
                             with a capital letter. --exports lists modules,
                             --exports <module> its packages, --exports
                             <package> the names. A package under internal/
                             is R (restricted). Imports are joined to the
                             names a file selects (pkg.Name); methods are
                             not followed. With no go.mod in the index each
                             package directory is its own library, and the
                             listing says so.
                             Rust: a library is a crate (Cargo.toml), a unit
                             a module reached through pub mod from lib.rs
                             (crate_name::a::b). Listed: its pub items and
                             what it re-exports with pub use, each at its
                             declaration. #[doc(hidden)] is R. --exports
                             <crate> lists modules, --exports <module> the
                             names. A use path is joined to the item it
                             names; pub(crate) and private modules get "!".
                             Items a macro generates, #[cfg] and methods are
                             not read. With no Cargo.toml in the index a
                             directory holding src/lib.rs is its own library.
                             C#: a library is a project (.csproj), a unit a
                             namespace, an export a public top-level type
                             (internal and unmodified types are not listed;
                             members and nested types are not read).
                             --exports <project> lists namespaces, --exports
                             <namespace> the types. A using names a
                             namespace, so it is joined to the types of that
                             namespace whose names appear in the file, in
                             every library that declares it; project and
                             package references are not read. With no
                             .csproj in the index each namespace is its own
                             library.
                             Objective-C: a library is a framework: a
                             podspec, an Xcode framework or library target,
                             or a module map. A unit is a header, an export
                             a class, protocol, category, enum, typedef,
                             extern constant or extern function a public
                             header declares (methods and properties are
                             not rows). A category is a row of the library
                             that declares it, written Class (Category). A
                             header the build marks Private is R; a class
                             extension is not listed. --exports <framework>
                             lists headers, --exports <header> the names.
                             #import <Lib/Header.h> is joined to the names
                             of that header the importing file writes; an
                             umbrella header or @import to the names of the
                             whole library. With no podspec, Xcode project
                             or module map in the index, each directory of
                             Objective-C headers is its own library, matched
                             by its directory name, and the listing says so.
                             Windows binaries (since 2026-12-29): a DLL or
                             EXE is a library of what its export table
                             states: names with ordinals; a forwarder names
                             its target; an export with no name is #<n>.
                             The import, delay-load and export tables are
                             read when the index is built and written into
                             the binary's .op as comments, so an older
                             index lists none until rebuilt. An import is
                             joined by DLL file name (a copy built for the
                             same machine) and function name; one by ordinal
                             takes its name from the exporter's table; an
                             api-ms-win-* name is an API set, not a DLL, and
                             is matched by function name only when exactly
                             one indexed binary exports it. --bom and
                             --census-imports do not count these imports.
                             ELF and Mach-O are not read.
  --emit-catalog <file>      With --exports or --imports (the same writer
                             from either side; esp. --multi-index): add the
                             index to the catalog file. It does two things:
                             writes the index's exports as libraries, and
                             records the index's imports as uses of the
                             libraries in the file (what "used by" shows).
                             It also keeps each index's imports in
                             <file>.uses.jsonl: a library added later is
                             credited with the indexes emitted before it, in
                             whatever order, and --multi-index run again
                             reads only indexes that are new or changed (a
                             stopped run goes on where it stopped).
                             The
                             export catalog is a reusable JSON file, written instead of
                             the console — library-keyed and de-duped (one
                             entry per importable library; overlapping indexes
                             keep the richest copy, others noted in
                             alsoProvidedBy). The library entries merge into
                             an existing file by index identity
                             (--catalog-replace overwrites). Consumed by
                             --imports (#162). A Java/Kotlin library is keyed
                             "java:<library>", a JavaScript package
                             "js:<name>". Every emit also records
                             who-uses provenance (#162b) for the indexes it
                             ran, and keeps what the file holds from other
                             indexes: one codebase can be added or refreshed
                             without loading the rest. The file records when
                             each index's data was taken; an emit, and
                             --used-by, name any index that has changed on
                             disk since. An index's data is as of its own
                             last emit: emit it again when it has changed.
  --show-own-use             With --imports <catalog> and --exports --used-by:
                             also count the index's use of itself. Left out
                             by default (since 2026-12-31): --imports
                             <catalog> leaves out the libraries this index
                             itself provides, and --used-by leaves out this
                             index as a user of its own names. An index of
                             many libraries (a node_modules, an SDK) is
                             otherwise mostly its own user and provider.
  --catalog-replace          With --emit-catalog: overwrite an existing catalog
                             file, where the default merges into it.
  --all-headers              With --exports --emit-catalog, C/C++: catalogue
                             every header of the index, not only those with
                             an export marker or a published location. For
                             an index of a platform's own headers (a Windows
                             SDK Include folder), where the whole tree is
                             the published surface. Each such header is
                             recorded as published on your say-so, and the
                             entry as a whole tree: only a whole tree
                             answers for a system name such as windows.h.
  --catalog <file>           With --bom (also --platform-catalog): ask a
                             catalog about each import that would be classed
                             external. One that a catalogued library
                             provides (a C/C++ header; a Java/Kotlin
                             package, Python package, JavaScript package, Go
                             module, Rust crate or C# namespace) is classed
                             "platform" when the library was catalogued as
                             a platform (--all-headers or --as-platform at
                             emit) and "catalogued" otherwise, counted
                             apart and listed with the library and its
                             index. By library name only: not checked
                             against the build, the version, or whether the
                             name used is in the library (--imports <file>
                             answers that, as a separate report). Without
                             it, --bom says how many external sites a
                             catalog could be asked about. <file> may be
                             a.json+b.json or @list.txt.
  --as-platform              With --exports --emit-catalog: record the
                             libraries of this emit as a platform's own (an
                             SDK, a runtime's sources), on your say-so.
                             --bom --catalog then classes what they provide
                             as "platform" and not "catalogued".
  --catalog-forget <index>   With --emit-catalog <file>, and no --exports: take
                             one index's who-uses data out of the file (a
                             codebase no longer in the corpus). Name the index
                             as it was emitted. Loads no index; the library
                             entries are left.
  --merge-catalogs <files>   With --emit-catalog <out>: write one catalog from
                             several catalog files. <files> is a.json+b.json
                             (joined with +), or @list.txt with one file per
                             line. Loads no index. An existing <out> is
                             merged into (--catalog-replace starts afresh).
                             A library two files hold: the later emit of the
                             same index wins, or the richer entry of two
                             indexes; the report names each and which file
                             was kept. A file made by joining catalogs end
                             to end (copy a+b, cat a b) is taken apart and
                             merged. A merge adds no who-uses data that no
                             file recorded.
                             Wherever a catalog is read (--imports,
                             --used-by, --bom --platform-catalog, the GUI's
                             --exports-catalog), a.json+b.json or @list.txt
                             reads several as one without writing a file.
  --used-by <catalog>        With --exports: annotate each export with the
                             corpus codebases that import it (the de facto
                             API), read from a who-uses catalog (--exports
                             --emit-catalog). The catalog must hold the users;
                             the index listed need not be in it (it is joined
                             to the imports the catalog has on record, and
                             nothing is written). -v adds the date each index's
                             data was recorded. Surfaces declared-but-unused
                             exports (public surface nobody imports). Needs a
                             v2 catalog. Java/Kotlin: a use is an import
                             statement of the type (a nested type or a static
                             member counts for its type); restricted types are
                             credited too; "<index> :: <library>" is another
                             library of the same index. JavaScript: a named
                             import counts for its name; an import that binds
                             the whole module (import * as x, const x =
                             require()) counts for the names the file uses
                             through it (x.name), and for the subpath where
                             the bound name is passed or called whole.
  --imports-from <index>     Cross-index join (#154): resolve THIS index's
                             imports of a library against that library
                             index's export catalog. Verdicts: resolved
                             (tier + def site), private-or-internal (exists
                             in B but not publicly exported — fragile
                             coupling), not-found-in-B (version skew).
                             Java/Kotlin adds a fourth, restricted: a public
                             type its authors marked as not their stable API,
                             with the marker; and a table by importing
                             library of this index. Naming this index itself
                             joins its libraries to each other.
                             JavaScript/TypeScript is joined by package name,
                             then the subpath through the package's exports
                             map, then the name, with three verdicts of its
                             own: package level (P: the whole module is
                             bound and used whole, or the name is a type or
                             cannot be checked), not
                             exposed (U: a subpath the exports map does not
                             publish), entry not in the index (N: declared,
                             its entry file not indexed). A name bound to a
                             whole module (import * as z, const z =
                             require()) is followed within its file: z.object
                             is a row for the export "object", one site per
                             file. A member that is not an export may be a
                             property of an exported value (chalk.red); those
                             are not read, and it is listed at package level,
                             never as not found.
                             C/C++: an #include is joined to a header (the
                             file whose path ends with the included name),
                             with the header's tier; which of its functions
                             are called is not followed. One verdict of its
                             own: ambiguous (M: several headers carry that
                             name; include paths are not read, so none is
                             chosen; -v lists them). <name.h> with no
                             directory is joined only to a marked or
                             published header, and a system header name is
                             left to the system. Run-time loading
                             (LoadLibrary, GetProcAddress, dlopen, dlsym) is
                             not part of the join; it says how many such
                             sites there are, and --bom lists them.
                             Honors --filter; -v adds use sites + the
                             unused-exports reverse view.
  --imports                  With no value: list this index's imports, as
                             --exports with no value lists its exports (the
                             listing of --census-imports). With
                             --emit-catalog <file>: add this index to the
                             catalog, as --exports --emit-catalog does.
  --imports <catalog.json>   Discovery join (#162): resolve THIS index's
                             imports against a pre-built multi-library catalog
                             (--exports --emit-catalog). Each import is
                             attributed to whichever catalogued library
                             provides it — no need to name the library. Same
                             verdicts as --imports-from, plus the providing
                             library. Resolves named imports AND qualified
                             attribute access (import shap; shap.Explainer()).
                             A definition is followed through re-exports, up
                             to eight files on (-v says how many). "-> no
                             definition in this index" is a resolved name
                             whose definition is outside the indexed source
                             (compiled code). A catalog written before
                             2026-12-26 is short of names or of definition
                             sites and is named as such: emit it again.
                             Java/Kotlin imports are judged by type, with the
                             restricted verdict of --imports-from; a catalog
                             holds no members, so a statically imported
                             member is judged by its type alone.
                             JavaScript/TypeScript imports get the verdicts
                             of --imports-from (P, U, N); a pattern subpath
                             and a file path into a package with no exports
                             map are package level here, since a catalog
                             holds no file to read.
                             C/C++ includes are joined to a catalogued
                             header (c:<index>/<directory>). An include that
                             names no directory is matched only to a header
                             of tier A or B; one that this index satisfies
                             from its own files is left out; one that several
                             catalogued libraries could satisfy is ambiguous.
                             Honors --filter; -v adds use sites.
  --infrastructure, --infra  Non-AI/ML operational stack (#168): Containers,
                             Kubernetes, IaC (Terraform/CloudFormation/Pulumi/
                             Ansible), and CI/CD (GitHub Actions/GitLab/CircleCI)
                             by file shape (Containers: docker-compose, Dockerfile
                             and *.dockerfile; a Jenkinsfile is not indexed), and
                             a Cloud cell for code that uses a
                             cloud provider's SDK. Mechanical findings unmarked,
                             heuristic (content-sniffed) marked ~. Skips vendored
                             and build folders (node_modules, vendor, dist, ...).
                             Honors --filter; -v lists all rows per cell.
  --dedup <mode>             Dedup mode: none, exact, structural

MODE:
  -i, --interactive          Start interactive REPL mode (needs a loaded index —
                             pass --index-path / --load-index)
  --gui                      Launch the browser GUI (starts a local server and
                             opens your browser). Also accepts --index-path /
                             --port and the --model / --api-key flags.
                             Ctrl-C in that terminal stops it; closing the
                             browser tab leaves the server (and its memory)
                             running.
  --tour [name]              Launch the GUI and start a guided tour once the page
                             loads: first-run (the default) or ce-source. Needs
                             no --gui.
  --port <n>                 GUI server port (default 8080)
  --exports-catalog <file>   GUI server: a catalog written by --exports
                             --emit-catalog. With it the Exports list has a
                             "Used by" column and the Bill of Materials has the
                             platform and catalogued classes. One catalog for
                             the server, given at start. With --gui, --catalog
                             <file> is the same option.
  --host <addr>              GUI server started directly (node src/server.js
                             --host <addr>): the address to listen on (default
                             127.0.0.1). Not taken with --gui, which listens on
                             127.0.0.1 only.
  --model-path <gguf>        GUI server: the same as --model.
  --local-model <gguf>       GUI server: the same as --model.
  --key <key>                GUI server: the same as --api-key.
  --index <path>             GUI server: the same as --index-path; may be given
                             more than once.
  --ndx <path>               The short form of --index-path, on the command line
                             and for the GUI server.
                             --gui takes every option of the GUI server except
                             --host, and passes it on.
  --context-size <n>         Preferred local-model context size, for the GUI
                             server, --overview-by-ai, --ask-ai and --analyze
                             (put first on the 16384/8192/4096/2048 ladder;
                             falls back on OOM, so safe to over-ask). Agentic
                             chat wants 16384+ when VRAM allows.
  --flash-attention          Local GGUF only: enable flash attention on the
                             model context. Frees VRAM for the KV cache —
                             measured 0.5 GB (Gemma-3-12B) to 2.3 GB
                             (gpt-oss-20b) at ctx 16384, which is the
                             difference between a 20B model fitting on a 16 GB
                             card and not fitting at all. OFF by default:
                             node-llama-cpp 3.18.1 flags it experimental and it
                             may change numerics, so it is opt-in and belongs
                             in any run you intend to compare.
  --live-today-date          Local GGUF only: let node-llama-cpp inject the live
                             date into the system prompt. OFF by default, which
                             pins it. node-llama-cpp's Llama 3.1/3.2 wrappers
                             default that field to a clock, so the same command
                             on the same index produced different output on
                             different days. A code index has no "today", and
                             --reproducible does NOT cover this — that pins
                             sampling, this is prompt text. Other families
                             (Gemma, Mistral, Qwen) inject nothing and are
                             unaffected either way.
  --reproducible             GUI server: pin local-model sampling (temperature
                             0, fixed seed) so the same question over the same
                             index/model/config repeats the same answer on this
                             machine. Default: sampling on (answers vary).
  --openai-key <key>         OpenAI API key for --llm openai and the GUI's ChatGPT
                             engine (or set OPENAI_API_KEY / create openai.txt).
  --openai-model <id>        OpenAI / ChatGPT model id (default gpt-5.1; or set
                             CE_OPENAI_MODEL). Used by --llm openai on the command
                             line, and by the ChatGPT engine in the GUI's Chat,
                             Analyze, and Overview by AI.
  --gemini-key <key>         Gemini API key for --llm gemini (or set
                             GEMINI_API_KEY / create gemini.txt). #246
  --gemini-model <id>        Gemini model id (default gemini-2.5-flash).

CALLERS / CALLEES:
  --callers <spec>           Find callers of a function (FUNC or FILE@FUNC);
                             --exclude-tests leaves out call sites in test files
  --callees <spec>           Find functions called by a function (FUNC or FILE@FUNC);
                             --exclude-tests leaves out callees defined in test files
  --call-inventory [spec]    Show call targets partitioned into in-index vs external
                             No argument: scan entire codebase (bill of materials)
                             With function name: single function inventory
                             Use --filter to search externals, --verbose for in-index list
  --most-called [n]          Show top N most frequently called functions (default 20)
  --depth <n>                Depth for transitive callers (default when used
                             with --callers: 1) or for tree views (default
                             when used with --call-tree / --file-tree: 3).
                             The default is consumer-specific; check the
                             help text of the command you are pairing with.
  --min-name-length <n>      Filter out short names in --most-called (default: 1)
  --include-macros           Include ALL_CAPS names in --most-called
  --defined-only             Only show functions defined in the index

GRAPH:
  --call-tree <spec>         Show call tree (callers up + callees down); shows test
                             code too, --exclude-tests is not read
  --class-tree [filter]      Show class inheritance hierarchy
  --file-map [filter]        Show file-level dependency map
  --file-tree <file>         Show file dependency tree
  --mermaid                  Output Mermaid diagram instead of text

METRICS / DISCOVERY:
  --classes [pattern]        List classes with method counts/sizes; with a
                             pattern, the classes whose name matches it
                             (the same as --classes --filter <pattern>);
                             with a pattern and -v, each class's methods too
                             (deprecated alias: --list-classes)
  --mechanisms [filter]      List the mechanisms --build-mechanisms wrote, one
                             per function set: records that are the same
                             functions under two labels (a one-class file as
                             [class] and [file]) fold into one row, the other
                             label after "also". Per row: label, members,
                             files, purpose or description, tags. The filter
                             matches label, purpose, member and file names;
                             --max-results caps the list (default 100, 0 =
                             all); -v lists every member as file@name.
                             Rows that are wholly test code are left out
                             unless --include-tests is given; the last line
                             says how many. Order: --sort-by.
  --sort-by <order>          The order of --mechanisms and --toc. size (the
                             default): largest row first, the order of the
                             mechanisms file. path: grouped by source
                             directory under a heading line, then by file; a
                             row no one directory holds more than half of is
                             under "across directories", after them.
                             similarity: rows whose text is alike next to
                             each other, in the order --carve clusters saved
                             in the index (run that once first; a listing
                             reads the order and never makes it). A
                             suggestion, not a finding.
  --toc [filter]             Table of contents of the same mechanisms, one
                             numbered line each in the same order: the row's
                             number in this list, the mechanism's id (m12, as
                             --mechanisms shows it), then the model's sentence
                             when --describe wrote one, else
                             the label and a short quote of the purpose; same
                             filter, cap and fold as --mechanisms; -v adds
                             each row's block with its members.
  --carve <clusters|calls>   Experimental. Carves an indexed codebase along
                             its joints: it divides the codebase's mechanisms
                             (the rows --toc and --mechanisms list) into
                             numbered sections and sub-sections, and prints
                             them as a list to run an eye down. Good for
                             seeing a codebase's major pieces, and for
                             finding what the codebase calls a piece you
                             are looking for. The value says where to cut.
                             clusters: mechanisms whose text is alike go
                             together (the vectors --build-embeddings saved;
                             Ward's method; --embed-model chooses the model).
                             calls: mechanisms that call each other go
                             together (Louvain community detection; needs no
                             embeddings). No language model is used and
                             headings are words from the mechanisms' labels.
                             Each row is the mechanism's id, its label and
                             its section number in brackets ([11.5]), so a
                             search of the output shows where a row sits.
                             Rows that are wholly test code are left out
                             unless --include-tests. The groups are a
                             suggestion, not a finding; the two techniques
                             give different groups (CODEEXAM_CLUSTERING.md).
                             Bare --carve explains the two and picks neither.
                             With --concepts, --carve prints no listing: it
                             has --concepts say where each concept's
                             mechanisms sit in that technique's sections
                             (see --concepts).
  --sections <N>             With --carve clusters: how many sections
                             (default 0.65 x the square root of the number
                             of mechanisms, at least 6).
  --sub <N>                  With --carve clusters: how many sub-sections
                             (default the number of mechanisms / 8).
  --resolution <X>           With --carve calls: higher gives more, smaller
                             sections (default 2; a large index may read
                             better at 4 to 6).
  --seed <N>                 With --carve calls: another run. Community
                             detection visits mechanisms in a random order;
                             one seed always gives one listing (default 5).
  --brief                    With --carve: section and sub-section headings
                             only, no mechanism rows.
  --description              With --carve: under each row, the sentence a
                             language model wrote for the mechanism
                             (--describe), where the index has one.
  --purpose                  With --carve: under each row, on a line starting
                             "purpose:", the text harvested from comments,
                             strings and call names with no model; often
                             noisy, cut at 240 characters.
  --data-structs             List data structures (struct/enum/union/typedef/
                             trait/interface/record) ranked by number of files,
                             then by reference count (alias: --structs).
                             --filter TEXT keeps the names that hold TEXT.
  --client-server            Map the HTTP surface: server routes declared,
                             client calls made, and client calls with no
                             matching server route; then socket/TLS, RPC and IPC
                             uses, by client or server side (alias: --routes).
                             --filter TEXT keeps the rows whose path, URL or API
                             holds TEXT, or whose file does.
  --referenced-resources [subsections]
                             Map the codebase's EXTERNAL surface — the things it
                             points to but doesn't contain: URLs/hosts,
                             environment variables, filesystem paths, embedded
                             SQL, external commands (spawn/exec/subprocess),
                             cloud/infra config, and model IDs — each ranked by
                             reference count with file:line sites.
                             (alias: --resources). Honors --filter, --max-results.
                             Optional comma-separated subsections to show only
                             those — QUOTE them: --referenced-resources "sql,env"
                             (unquoted, some shells e.g. PowerShell split on the
                             comma and only the first is read). Names:
                               network  (URLs/hosts; aliases: urls)
                               env      (environment variables; aliases: envvars)
                               files    (filesystem files with extensions)
                               paths    (filesystem dirs/route paths; alias: routes)
                               sql      (embedded SQL; alias: embed-sql)
                               commands (external commands; aliases: cmds, exec)
                               cloud    (cloud/infra config; alias: infra)
                               models   (model IDs)
  --concepts [filter]        The concepts the Overview prints, on their own: the
                             words the codebase's top vocabulary is made of,
                             each with an example identifier, found by counting
                             names with no model (default 30; --max-results N,
                             --all-results). Per concept: its top files where it
                             is one of the top vocabulary terms (no other row
                             has files), and, when --build-mechanisms has run,
                             how many mechanisms are named for it (the number
                             in brackets at the end of its row): a label or
                             a member function name carries the word. --toc
                             <word> and --mechanisms <word> also match file
                             paths, purposes and descriptions, so may list more.
                             A suggestion of what to
                             look for, not a finding. A filter (substring or
                             /regex/) keeps matching concepts; one match is
                             shown in full, with its mechanisms. Mechanisms that
                             are wholly test code are left out unless
                             --include-tests is given.
                             With --carve calls (or --carve clusters, which
                             needs --build-embeddings) it also says where
                             the mechanisms sit: in square brackets before
                             the count, the section of that carve that holds
                             them best and the share of them there
                             ([3.3: 43%]), or [spread] when no section holds
                             them better than a random pick would. One
                             concept in full then says how many are there
                             and where the others are. The numbers are that
                             listing's own, and are a suggestion. Not done
                             unless asked for: it carves the codebase first,
                             which takes seconds on a large index.
  --vocabulary [n]           Top N domain-specific tokens by TF-IDF score (default 50)
                             (short alias: --vocab; deprecated alias:
                             --discover-vocabulary). --concepts lists the
                             concepts these tokens are made of.
  --bare                     With --vocabulary: print only the tokens, one per
                             line, with no header, scores or statistics, for
                             piping into another command.
  --hotspots [n]             Top N structurally important functions (calls x log2(lines), default 20)
  --hot-folders [n]          Top N directories by aggregated hotspot score (default 20)
  --class-hotspots [n]       Top N classes by aggregated method hotspot score (default 20)
  --entry-points [n]         Top N uncalled functions (sorted by size, default 20)
  --max-calls <n>            Max call count for entry-points (default: 0 = never called)
  --gaps [n]                 Find suspicious dead code (defined, no callers, not entry-point)
  --domain-fns [n]           Top N domain-specific functions (score / sqrt(name defs), default 20)

AI/ML DETECTORS (list AI/ML constructs; each has a --list-<name> alias):
  --pipelines                Connected AI/ML pipelines (RAG, low-level,
                             fine-tuning, training, agent, inference, reasoning,
                             LLM-app) by cell co-occurrence
  --explainability           Analysis, interpretability and dim-reduction usage
                             (SHAP, LIME, Captum, SAE, PCA, t-SNE, UMAP and others;
                             PyTorch hooks). Mostly import-gated: a Tier-A library
                             import in the file anchors its Tier-B calls, so
                             prose/tokenizer-JSON don't false-positive (--analysis
                             is the old spelling: it runs and warns)
  --prompt-catalog           Detect and display LLM prompts in the codebase:
                             system prompts ("You are..."), getSystemPrompt methods,
                             systemPrompt: properties, role:"system" messages, and
                             build*Prompt functions. Full text, no truncation — pipe
                             to a file and grep for keywords. (alias: --prompts)
  --llm-calls                LLM API calls (messages.create, ChatOpenAI, LlamaChatSession,
                             hosted and Ollama endpoints)
  --reasoning                Reasoning-prompt language (CoT "think step by step", reflection/reflexion,
                             scratchpad) — HEURISTIC (prompt prose, not constructs); misses Tree-of-Thoughts
  --tools                    Tool defs / function-calling (@tool, input_schema, MCP, tool_use)
  --chains                   Chains/agents (LangChain, LangGraph, DSPy, CrewAI,
                             AutoGen, LlamaIndex, smolagents; plus a heuristic
                             hand-rolled agent row)
  --embeddings               Embedding & vector-search use in the examined code (cloud SDKs,
                             local runtimes, named embedding models, FAISS/Chroma,
                             similarity_search, distance). Not CodeExam's own embedding
                             models: for those, --embed-model list.
  --structured-output        Structured output / schemas (with_structured_output, response_format, parsers)
  --inference                Local inference/generation (generate, no_grad, .predict)
  --training                 Training sites (training loops and step methods,
                             Trainer, .fit, experiment tracking such as MLflow/W&B)
  --post-training            Post-training/fine-tuning (LoRA/PEFT, SFT/DPO/PPO/GRPO, distillation) [alias: --finetuning]
  --datasets                 Datasets (Dataset/IterableDataset, tf.data, ML loaders)
  --artifacts                Model load/save sites (from_pretrained,
                             torch.save/load, GGUF, safetensors, weight files),
                             quantization and model-registry/serving calls
  --models                   ML model classes (PyTorch, TensorFlow, Keras,
                             scikit-learn and other base classes; ~ marks one told
                             by what its methods do)
  --models-used              Models USED — named models loaded/called across the cells, plus
                             ids declared as defaults/fallbacks, deduped (api/local)
  --kernels                  GPU kernels (CUDA __global__, Triton @triton.jit, numba)
  --multimodal               Vision, detection, image-generation and audio (CLIP,
                             ViT, ResNet, YOLO, diffusion, VLM, Whisper) [alias:
                             --vision]

CLAIM SEARCH (LLM-based patent claim analysis):
  --claim-search <text>      Extract search terms from patent claim text
                             (use @file.txt to read from file).
  --claim-file <path>        Read patent claim text from file (alternative
                             to --claim-search @file.txt; specific to the
                             claim-search code path).
  --claim-number <n>         --claim-search / --claim-analyze / --claim-chart /
                             --claim-file: which claim of a
                             multi-claim input to use (default: the first).
                             A dependent claim is used with every limitation
                             it inherits up its chain, and the output names
                             the claims it inherited from; the other claims
                             are not used, and the note counts how many were
                             dependent and how many independent.
  --llm <provider>           Select cloud LLM provider: 'claude', 'openai'
                             (alias 'chatgpt'/'gpt'), or 'gemini' (alias
                             'google'). Requires that provider's API key. An
                             unrecognized value is rejected — never silently
                             routed to Claude (#246). A local GGUF is --model
                             <gguf>, not --llm.
                             (deprecated alias: --use-claude → --llm claude)
  --api-key <key>            API key for the selected provider (overrides env var)
  --model <path.gguf>        Local GGUF model path for term extraction and
                             analysis. Replaces both --claim-model and
                             --analyze-model. If you genuinely need different
                             models for term-extraction vs. analysis, the
                             two old flags are still accepted.
  --claude-model <id>        Claude API model id for term extraction / analysis
                             (e.g. claude-sonnet-4-6). Distinct from --model
                             (which is a local GGUF path). Overrides the
                             CLAIM_SEARCH_MODEL env var; default claude-sonnet-4-6.
                             --ask-ai and --overview-by-ai read
                             CE_AI_OVERVIEW_MODEL instead of CLAIM_SEARCH_MODEL.
  --temperature <float>      LLM temperature (default: 0.0)
  --show-prompt              Display the LLM prompt and exit (no API call). Works on
                             every LLM command — analyze, claim-search / -chart /
                             -locate, synonymize, pseudo-claims, claims-loop — with
                             or without --llm / --model.
  --vocab-tight              Also use codebase vocabulary for TIGHT term generation
                              (default: vocabulary only influences BROAD terms)
  --no-vocabulary            Disable codebase vocabulary in term extraction prompts
                              (alias: --no-vocab) For A/B testing vocabulary guidance.
  --no-claim-filter          With --claim-search and --claim-analyze: show the
                              model the codebase's vocabulary as it is. By default
                              only the part that shares a word with the claim is
                              shown, which can leave out the code's own word for
                              a thing the claim names differently.

PSEUDO-CLAIMS (illustrative patent-style claim drafting — NOT legal analysis):
  --pseudo-claims <anchors>  Draft illustrative "pseudo patent claims" from
                             evidence packs of explicit anchor functions. One
                             anchor GROUP = one pseudo-claim. Anchors are
                             "file@func;file@func" (a single claim) or
                             @anchors.lst (one file@func per line; a "# Label"
                             line starts a new claim, so one file yields many
                             claims). Each anchor must resolve to one function in
                             the index, or be a line range (path@L10-20);
                             unresolved/ambiguous anchors are dropped with a
                             message. Anchors may be supplied
                             explicitly OR identified with --candidates (below).
                             --rank annotates candidates with a priority and a
                             signal; --min-rank (default P2) selects at draft
                             time; the one-command --auto form is not built.
                             Output carries a non-removable PSEUDO /
                             non-admission caveat: it is NOT legal advice and NOT
                             an admission that any code practices any claim.
                             Drafts one claim per group via --llm
                             claude|openai|gemini (keys from ANTHROPIC_API_KEY /
                             OPENAI_API_KEY / GEMINI_API_KEY, same as the analyze
                             commands) or a local GGUF (--model <gguf>, --cpu
                             forces CPU); air-gap honored. Each cited anchor is
                             grounded (must resolve to a real function) or
                             dropped. With no model (or --dry-run) it drafts NO
                             claims — it prints the evidence packs only, and says
                             so. (CE_OPENAI_API_URL still points the openai-compat
                             wire at a localhost gateway.) Full guide, with the
                             candidates arc and the one-command --filter … --llm
                             form: docs/CODEEXAM_PSEUDO_CLAIMS.md.
  --pseudo-out <file>        Write the pseudo-claims artifact to <file> (UTF-8)
                             instead of stdout.
  --dry-run                  With --pseudo-claims: emit the caveat + evidence
                             packs only, skipping the model draft even when one
                             is configured.
  --candidates <file>        Identify candidate mechanisms as unranked groups
                             (deterministic, no LLM) and write them to <file>.
                             <file> is an OUTPUT FILENAME, not a count. The
                             written file IS an anchors list: hand-prune it, then
                             draft with --pseudo-claims @<file> --llm claude (or
                             --model <gguf>). Works alone or with
                             --pseudo-claims; with --llm or --model also given it
                             goes on to DRAFT claims from the same groups, which
                             costs money on a cloud engine. Add --filter <text> to
                             keep only candidate groups whose header matches
                             (substring, or /regex/); with a model,
                             --pseudo-claims --filter <text> --llm claude drafts
                             straight from the filtered set with no interim file.
                             Under --claims-loop it names that command's input
                             list instead.
  --group-by <mode>          With --candidates: 'multi' (default: name tokens,
                             classes, commands, file headers) | 'concept' (name
                             tokens only, a baseline). Any other value is refused.
  --include-vendored         With --candidates: KEEP third-party subtrees that
                             would otherwise be excluded from candidate
                             discovery. A subtree is called third-party when it
                             is a NESTED package root (setup.py / pyproject.toml
                             / package.json / Cargo.toml / go.mod) AND its files
                             carry a dominant copyright holder. Every exclusion
                             is named in the candidates file header. Vendored
                             code is the client's LEAST claim-worthy material —
                             not their invention, most likely to be prior art —
                             so it is out by default. The index is untouched;
                             search/digest still see it.
  --group-max <n>            With --candidates: split any group larger than <n>
                             functions by re-grouping over its own members
                             (default 15; 0 disables). Command ([cmd]) groups are
                             never split. MEASURED: a group over 15
                             functions gets only ~34% of its functions cited by
                             the claim drafted from it, against ~85% for smaller
                             groups. A group that will not divide is emitted
                             intact and named in the file header. This is a
                             COVERAGE control, not a claim-length control.
  --file-seed                With --candidates: per-file groups for EVERY file
                             of at most 20 candidate functions, at least half of
                             them still ungrouped (noisy on large C/C++ trees).
                             Default without it: a file seeds a group only when
                             it opens with a doc comment that says what the
                             module is for (any size; license-only headers do
                             not count) -- on CE and sr_gh that is the seed
                             that found the mechanisms the name-token seeds
                             missed (air-gapping, GGUF, binstrings; one script
                             per experiment). The candidates header counts what
                             it seeded and what it skipped.
  --no-file-seed             With --candidates: no per-file groups at all.
  --use-docs                 With --candidates: EXPERIMENTAL — include doc files
                             (.md/.txt/...) in the gather vocabulary so doc-borne
                             feature terms can seed groups (opt-in; code-only
                             stays default; measured to dilute as well as promote).
  --no-catalog-seed          With --candidates: opt OUT of the command-catalog
                             seed, which is ON by default. That seed groups by
                             COMMAND (option → handler + its callees), which is
                             how a CLI codebase is actually organized — MEASURED
                             on CE: files represented 43% → 60%, and the top
                             file's share of grouped functions falls 28% → 20%.
                             It is an exact no-op on a codebase with no command
                             surface. Use this flag to reproduce pre-default
                             candidate files.
  --catalog-max <n>          With --candidates: cap how many [cmd] groups the
                             command-catalog seed may form (default 24; 0 =
                             uncapped). Commands are tried biggest-mechanism-
                             first; when the cap is reached the candidates file
                             header says how many further commands were NOT
                             EVALUATED. A number you can see but not change is
                             barely better than one you cannot see.
  --catalog-seed             Accepted and inert — the seed it used to enable is
                             now the default. Kept so existing scripts run.
  --literal-seed             With --candidates: seed groups from rare SHARED
                             string literals (cross-file features joined by
                             their error strings/banners; language-agnostic;
                             opt-in).
  --body-match-seed          With --candidates: rescue concept tokens whose
                             name-match failed by matching function BODIES
                             (identifiers, call sites, strings; opt-in).
  --pack-fill <even|first>   With --pseudo-claims: how a group's evidence pack
                             spends its budget (24,000 characters unless
                             --pack-budget says otherwise) when the anchors do
                             not fit at full length. even (default): every
                             anchor gets the same share, the budget divided by
                             the member count and never under 600 characters,
                             so a 40-function command group shows the drafter
                             all 40 openings. first: the anchors in group order
                             at up to 8,000 each (--pack-anchor) until the
                             budget is spent, the rest omitted -- the better
                             rule when the mechanism lives in one long
                             function's body. A pack that fits is the same
                             under both; the pack line under each draft says
                             which applied.
  --pack-budget <chars>      With --pseudo-claims: the per-group evidence-pack
                             budget --pack-fill spends (default 24,000). The
                             default is sized for a local model; a cloud engine
                             with a large context can be given more. Under 8,000
                             is refused unless --pack-anchor is lowered too.
  --pack-anchor <chars>      With --pseudo-claims: the most one anchor may take
                             of the pack (default 8,000; at most the budget).
                             The 600-character floor of even fill is fixed.
  --no-pack-constants        With --pseudo-claims: leave out of each evidence
                             pack the module-level constants its functions
                             name (prompts, rule lists, tool menus, stop lists,
                             regex tables). By default those join the pack as
                             file@L<start>-<end> anchors after the code, so
                             the drafter sees the data that is the mechanism;
                             the pack line under each draft names them.
  --no-anchors-reask         With --pseudo-claims: when a reply comes back
                             complete but without its ANCHORS block, do NOT
                             ask the drafter once more for the block alone.
                             By default CodeExam does, resending the pack and
                             the draft (one short extra call per such draft),
                             and the run header counts the drafts that lacked
                             a block beside those the second call recovered.
  --min-rank <0-3|P0-P3>     With --pseudo-claims @ranked.lst: draft only groups
                             at or above this floor. Default P2 when the list
                             carries [P..] tags; unranked lists draft all
                             groups, and untagged groups always draft. 0 =
                             draft everything.
  --shape-profile <name>     --pseudo-claims: which claim population the draft
                             should resemble -- litigated (default: 385
                             litigated software claim 1s), ai-ml (841 AI/ML
                             claim 1s, 2013-2017) or randpat (5,395 all-art
                             independents). Renders the prompt's numeric bands
                             and scores every draft's shape against the
                             profile (words, rows, mechanism elements,
                             dependents and their kind) in the artifact and
                             the sidecar. Length is a report, not a goal.
  --form-rules <mode>        --pseudo-claims: which drafting rules the prompt
                             carries. current (default): antecedent basis, the
                             purpose preamble, no example inside an element,
                             and the optional closing "whereby" clause.
                             2026-10: the prompt as it stood before 2026-11-01,
                             antecedent basis and no-example only, so the same
                             groups can be drafted before and after the two
                             newer rules (--hof passes it through).
                             The artifact still reports the result-clause
                             rate; it reads the drafts.
  --doc-anchors              With --candidates: attach each group's best-
                             matching documentation sections as path@L<a>-<b>
                             anchors (docs cited as evidence in packs and
                             charts; opt-in).
  --rank                     With --candidates (alone or with --pseudo-claims):
                             score each candidate's exploration PRIORITY via
                             --llm/--model, emit sorted + tagged (observe-only; a
                             surface heuristic to order where to look first, NOT a
                             novelty/worth judgment). Drafts nothing.
  --ground-truth <file>      With --candidates (it also runs without it): score
                             candidate recall/precision vs a hand-authored
                             anchors.lst (dev/eval) instead of writing candidates.
  --include-evidence-pack    With --pseudo-claims: append each claim's evidence
                             pack to the drafted output (absent by default;
                             --dry-run always shows it). The model receives the
                             pack as input regardless.
  --pseudo-claims-chart      With --pseudo-claims: render each claim as a CLAIM
                             CHART — one row per claim element/step, with the
                             grounded cite(s) for that element — instead of a
                             flat anchor list.
  --triage <sidecar>         Deterministic FIRST CUT over a pseudo-claims run: reads
                             the .anchors.json sidecar --claims-only wrote, ranks
                             its claims KEEP / REVIEW / DROP with named reasons
                             (near-duplicate of a sibling, echo of a bigger group
                             over the same file, split residue, shape without
                             mechanism, no grounded anchor, vocabulary generic
                             within the run, weak dependents), and writes
                             <base>_triage.md (the ranked table) plus
                             <base>_keep.txt + .anchors.json (the KEEP tier, in
                             the one-claim-per-line form --synonymize and
                             --claim-chart read). Needs no index and no model.
                             Thresholds are pinned from the drafted-claim
                             population, never from anyone's picks. NOT a
                             judgment of novelty or worth: DROP means "look at
                             the others first". --shape-profile applies.
  --claims-only <file>       With --pseudo-claims: ALSO write a machine-readable
                             claims file — one claim per line under a "#" comment
                             header (which carries the NOT legal analysis lines),
                             no anchor tables — plus '<file>.anchors.json'
                             carrying each claim's GROUNDED anchors. The claims
                             file feeds straight into --synonymize; the sidecar
                             is the answer key a later recall comparison scores
                             against. Not available with --dry-run (no claims
                             have been drafted yet).

LLM ANALYSIS:
  --analyze <function>       Analyze a function with LLM ("what does this do?")
  --with <text>              Context text for --analyze (patent claim,
                             description, etc.) Analyze will explain the
                             code in relation to this text. Supports
                             @file.txt syntax to read from file.
  --claim-text <text>        Patent claim text for --claim-analyze (or
                             @file.txt). Distinct code path from --with;
                             --claim-text feeds the claim-analyze pipeline,
                             --with feeds the general analyze pipeline.
  --claim-chart <claim>      Build ONE claim chart: a row per claim element,
                              merged across --targets, with the best finding and
                              its citation per element. CE owns the table, the
                              caveats and the coverage summary, so charts from
                              different engines are directly comparable. Depth-1
                              callee BODIES are included by default so the crux
                              element is not judged on an inference. Takes
                              @file.txt or inline text.
  --claim-class <c>          --pseudo-claims: statutory class of the drafts.
                             method (default); system ("a system comprising:
                             a memory ...; a processor configured to ...");
                             apparatus (a thing by its parts: "an apparatus
                             comprising: a receiving unit configured to ...;
                             a controller coupled to ..."); crm (a computer-
                             readable medium storing instructions); auto (a
                             stated deterministic rule keyed on the
                             mechanism's shape in the code picks method,
                             system or apparatus, reason recorded per claim);
                             both (method and system, labelled -- the
                             measurement mode); all (the mirror set real
                             software patents carry: method, the machine form
                             auto would choose, and crm, labelled). The run
                             footer prints the class mix beside the litigated
                             population's.
  --claim-schema             --pseudo-claims (EXPERIMENTAL): the drafter fills
                             a claim OBJECT under a schema and CodeExam renders
                             the text. The preamble forms, dependent kinds and
                             element / dependent counts are the litigated
                             population's (claim-frame-tables.json, shape
                             bands); each element carries its anchors. Local
                             GGUF: a grammar compiled from the schema; Claude:
                             a forced tool call; OpenAI-style endpoints:
                             response_format. Post-checks (gerund steps,
                             parent numbers) resample a failed draft.
  --chart-html <file>        --claim-chart: also write a self-contained
                             printable HTML page (record-per-limitation,
                             verdict rail, FULL finding notes untruncated,
                             print CSS; no external assets — air-gap safe)
  --chart-md <file>          --claim-chart: also write the chart as a Markdown
                             file: a section per claim element with the FULL
                             finding (stdout's table cuts a finding at 160
                             characters), prose wrapped at 100 columns, so it
                             reads in any viewer, diffs, and prints. Same
                             verdicts and disclosures as stdout
  --chart-md-layout <l>      layout of the --chart-md file: "stacked" (default,
                             the wrapped form above, the one that prints) or
                             "table" (the table --claim-chart prints to stdout,
                             one row per element, its claim block wrapped at
                             100 columns; rows wrap only where the viewer
                             wraps table cells)
  --chart-notes <file>       --claim-chart: append the file's text as an
                             "Examiner's notes" appendix — labeled analyst
                             commentary, visually distinct, never interleaved
                             with chart rows. Verdicts and coverage unchanged
  --chart-html-from <sidecar>  re-render the printable page from a --verdicts-out
                             sidecar: no model calls, no index, no re-rolled
                             verdicts. Needs --chart-html <out.html>, --chart-md
                             <out.md>, or both; composes with --chart-notes for
                             post-hoc commentary. The output carries a
                             RE-RENDERED marker and states what the sidecar did
                             not record
  --chart-format <fmt>       page layout for --chart-html / --chart-html-from:
                             "full" (default — the evidentiary page above) or
                             "brief" (traditional two-column claim chart,
                             landscape: claim language | evidence, one row per
                             limitation; same verdicts, same disclosures,
                             agreement detail folded away)
  --chart-title <text>       title of the written chart: --chart-html,
                             --chart-md and --chart-html-from
                             (e.g. "US 8,752,101, claim 1 — read against
                             ExoPlayer"); default derives from the index name.
                             --chart-subtitle <text> sets the subtitle.
  --chart-subtitle <text>    subtitle of the written chart: --chart-html,
                             --chart-md and --chart-html-from. Default on the
                             HTML page: the claim's first line; the Markdown file
                             has none.
  --claim-family             --claim-chart: chart an independent claim AND every
                             dependent claim beneath it (a claims file with
                             numbered claims). The root is the first claim, or the
                             independent claim --claim-number names. It is charted
                             as always; each dependent's rows are its parent's
                             rows plus what it contributes: an ADDITION adds a
                             row, a MODIFICATION re-evaluates the one inherited
                             row it narrows (against the dependent's language, on
                             the code the parent row cited), inherited rows carry
                             the parent's verdict. Costs the root claim plus the
                             deltas. Without it, a numbered claims file charts its
                             FIRST claim only (--claim-number <n> picks another;
                             a dependent charts its chain).
  --targets <list>           --claim-chart: "file@fn;file@fn" or @targets.txt.
                             Omit it to let CE retrieve evidence PER ELEMENT
                             instead (see --elements); supplying it keeps the
                             chart's behaviour exactly as before.
  --elements @file.txt       --claim-chart, --synonymize (one claim only),
                             --semantic-search @file and --embed-distance @file:
                             take the claim's element list from a file, one
                             limitation per line ('#' lines are comments carried
                             into the provenance header), instead of splitting the
                             claim heuristically. No
                             regex reaches a practitioner's construction of a
                             claim, and letting a MODEL choose rows would make
                             two engines' charts undiffable — a file gives
                             practitioner granularity AND a skeleton identical
                             across every engine.
  --granularity <tier>       How --claim-chart / --claim-analyze / --claim-locate /
                             --synonymize split a claim into rows when no
                             --elements file is supplied. fine (default): the
                             litigator's rows -- every embedded "wherein", ", and"
                             and "which is" clause is its own separately-arguable
                             row. coarse: the drafter's rows -- sub-element
                             markers, lines, preamble-colon and semicolons only;
                             agrees with the drafting attorney's own element
                             count on 72% of 380 litigated claims. Recorded in
                             the chart header so two charts of one claim at
                             different tiers are never confused.
  --concentration-targets <n> --claim-chart, per-element retrieval only: when two
                             or more elements' top candidates share a file that
                             contributed no target, add that file's best hit ON
                             TOP of the budget (default 3, attributed as
                             "concentration"). The signal the per-element
                             round-robin cannot see: each element's slice of the
                             file can sit below its own depth cut while the file
                             is the strongest cross-element candidate. 0 disables.
  --verdicts-out <file>      --claim-chart: write the raw per-target verdicts
                             (analysis order, nominations, drops) as JSON; facts
                             worked out after the merge are added to it. With
                             --claim-family, a "family" block is appended.
                             --chart-html-from, merge-rule replays and the loop
                             scorer read the file.
  --dep-synonyms             --claim-chart: let MODIFICATION dependents donate
                             species vocabulary to the parent rows they narrow
                             (claim differentiation). OFF by default: measured
                             to dilute the parent's decisive words (#311
                             RUN19/20/21 + the 414-word population read). The
                             family pass's own delta rows are unaffected and
                             remain the useful half of dependent language.
  --no-dep-synonyms          --claim-chart: explicit off (the default)
  --whole-claim-targets <n>  --claim-chart, per-element retrieval only: ALSO add up
                             to <n> targets found by the CLAIM'S OWN words over the
                             whole symbol table and function bodies (default 5), on
                             top of the per-element budget. The per-element words
                             are what a model predicts per element; this arm is the
                             claim's literal vocabulary, rarity-ranked, and finds
                             code the per-element words miss. Attributed on the
                             chart as "whole claim" / "(whole-claim arm)". 0
                             disables it.
  --targets-per-element <n>  --claim-chart, per-element retrieval only: how many
                             ranked candidates to analyse per claim element
                             (default 3). Charting is where cost trades against
                             depth, so both halves of that trade are flags.
  --max-retrieved-targets <n>
                             --claim-chart: COST ceiling on the targets picked
                             element by element (default 30). That number is
                             normally --targets-per-element x elements; this caps
                             it, because every target is a model call — on a 24B
                             local model ~27 targets is roughly half an hour.
                             Lower it for casual use. When the ceiling binds,
                             the chart's provenance says BUDGET-LIMITED and
                             names the depth it could not reach. Whole-claim,
                             concentration and drill-down targets are added on
                             top and do not count against it.
  --include-op               --claim-chart / --claim-locate / --claim-analyze:
                             admit CE's own .op pseudo-source (binstrings
                             string-dumps of binaries) as retrieval
                             candidates. Held back by default: a dump is one
                             bin_<name> pseudo-function holding every string
                             in the binary, and it ranks like a function that
                             mentions everything. The chart's retrieval
                             section counts what was held back; an explicit
                             --targets list is always honoured as given.
  --no-callees               --claim-chart: omit depth-1 callee bodies (smaller
                              prompt; the analysis may then infer what a callee
                              does rather than read it).
  --scope-note <text>        --claim-chart: a structural fact stated ONCE above
                              the chart (e.g. that the index is one component of
                              a larger claimed system) instead of the model
                              re-deriving it on every element. Does not change
                              any verdict. A --chart-html-from re-render does not
                              carry it.
  --targets-note <text>      --claim-chart: a line of your own added under
                              "Target provenance" in the chart's record of the
                              run, saying where the targets came from. Does not
                              change any verdict.
  --claim-locate <claim>     Locate the code implementing a claim, one element at
                              a time. The model, shown the claim and nothing of
                              the codebase, predicts code words for each element;
                              CodeExam searches the index's function and class
                              names (and function bodies) for them; the model
                              then PICKS implementers among those real names.
                              Each pick is VERIFIED against the index and its
                              callees are NAVIGATED, promoted up to two hops
                              down (bounded). Every pick is reported verified
                              (with file@symbol and line range) or NOT FOUND.
                              The words come from the model; the names,
                              existence and location come from the index. Takes
                              @file.txt or inline text. One cloud run is one
                              sample (--runs); --targets-out writes the file
                              --claim-chart --targets reads.
  --no-navigate              --claim-locate: do not promote the callees of
                              verified picks to rows of their own.
  --no-refine                --claim-locate: skip the one refine round that feeds
                              real nearby symbol names back for NOT FOUND guesses.
  --blind                    --claim-locate: hide file paths and codebase identity
                              from the model, so a run demonstrates DISCOVERY
                              rather than recall of a codebase it memorized.
  --propose-from-priors      --claim-locate: legacy path — the model names symbols
                              from its own knowledge instead of searching the
                              index. Only sound for codebases the model has seen;
                              useless on confidential code.
  --hunt                     --claim-locate: let the model drive its own search of
                              the symbol table (SEARCH / MEMBERS / CALLERS /
                              CALLEES / EXTRACT) over several rounds, instead of
                              the single fixed word search. Opt-in while its
                              measurement gate is open; the report states the tool
                              call count and warns if the model searched nothing.
  --no-hunt                  --claim-locate: force the single-search path off even
                              if --hunt is present.
  --embed-candidates [n]     --claim-locate: EXPERIMENTAL, off by default. Also offer
                             the model's pick, for each claim element, the n
                             functions (default 8, at most 25) that
                             --semantic-search lists first for the element as
                             written: from each of its rows the function shown
                             and then the next ones printed under it, three a
                             row at most. They are added to the candidates found by
                             name, not in place of them, and the report and the
                             targets file say which search surfaced each target.
                             Local embedding model, no extra model call; needs
                             --build-mechanisms and --build-embeddings, and says
                             so if they are missing. --embed-model picks the model.
                             Measured 2026-12-04: it reaches more on claims drafted
                             from the code (72% against 65%); on real claims the
                             evidence is thin and mixed.
  --per-element-select       --claim-locate: choose implementers with one model call
                             PER ELEMENT instead of one pooled call for all of them.
                             Measured trade: fewer, denser targets (on-crux 25% ->
                             53%) but worse recall on the crux symbol
                             (shouldStartPlayback 5/5 -> 3/6), so pooled is the
                             default. Kept for measurement, and for local runs where
                             a shorter target list is worth more than recall.
  --runs <n>                 --claim-locate: repeat the discovery+selection cycle n
                             times and keep every target ANY run proposed, tallied
                             as "Runs-found: N/n" in --targets-out. Each run votes;
                             a target n of n runs proposed is firmer evidence than
                             one proposed once. Identical --per-element-select
                             invocations lost an element group in 3 of 7 runs, so a
                             single run's target list is ONE SAMPLE. Cost is LINEAR
                             in n. Above one run the 24-target cap binds: the
                             least-voted targets are cut and the run reports how
                             many, so a cut result is a floor on what more runs
                             would find, not the whole of it. Discovery path only --
                             refused with --hunt and --propose-from-priors.
  --synonymize <claim>       HOF-b. Rewrite a claim's WORDING away from the vocabulary
                             a programmer would use, preserving the requirement and the
                             element split, so a corpus whose answers are already known
                             becomes a real test of retrieval. Takes inline text or
                             @file; one model call per limitation. Needs NO index and
                             cannot read one -- withholding the code is the mechanism.
                             Reports how much of the original vocabulary survived, and
                             warns when a rewrite changed too little to test anything.
                             NOT the reverse tool: it moves wording AWAY from code, not
                             toward it (--embed-distance --toward-code does that).
                             A CORPUS of claims — one claim per line, as written by
                             --pseudo-claims --claims-only — is rewritten claim by
                             claim, IN ORDER, each with its own re-split verdict.
                             Note the '@': a bare argument that does not look like
                             claim text is rejected, not synonymized as a claim.
  --synonymize-out <file>    --synonymize: write the result to <file> with a '#'
                             provenance block (engine, source, overlap). One limitation
                             per line for a single claim, so it feeds back in via
                             --elements; one CLAIM per line for a corpus, so it feeds
                             back into --synonymize or a retrieval run unchanged.
  --hof                      The self-test, "huffing our own fumes": draft a pseudo-claim
                             from every candidate group of the index (--pseudo-claims
                             --candidates, then --claims-only with --min-rank 0), locate
                             each draft with --claim-locate, and score the drafter's
                             anchors against the located targets: function, class, file
                             or miss per anchor; exact, near or elsewhere per target.
                             Needs --llm <provider> or --model <gguf>. A preflight runs
                             the grouper (no model), counts the model calls to come and
                             projects their cost through the $2 claims guard before the
                             first call (--force proceeds; --limit N and --filter narrow;
                             CE_CLAIMS_COST_GUARD raises); --dry-run prints the plan and
                             calls nothing. Output under <index>/hof/<yymmdd-HHMM>/
                             (--hof-out <dir> elsewhere; required for a .zip index): the
                             candidates, the claims and their anchors sidecar, each claim,
                             each targets file, every step's log, hof_report.md and
                             .json, ending with a "How to read this" footer. Takes
                             --rank, --form-rules, --claim-class, --filter, --blind,
                             --runs and --include-tests as the steps do.
  --synonymize-with <engine> --hof: rewrite every draft away from the code's vocabulary
                             with a second engine (claude|chatgpt|gemini, or a .gguf
                             path) before locating it, anchors withheld, one call per
                             limitation (counted in the preflight); the report names
                             drafter, synonymizer and locator. Without it the claims are
                             located in the drafter's own words, the easier case, and
                             the report says so.
  --limit <n>                --hof: draft and locate only the first n candidate groups.
  --claims <claims.txt>      --hof: skip drafting; locate an existing claims file (its
                             .anchors.json sidecar beside it), so the same drafts can be
                             located by a second model and the two reports compared.
  --hof-out <dir>            --hof: where the run's files go (default beside the index).
  --claims-per-line          --synonymize: read the input as a CORPUS, one claim per
                             line, even when it carries no format marker. Use for a
                             hand-made claims file.
  --single-claim             --synonymize: read the input as ONE claim even if it
                             looks like a corpus. Use for a claim that happens to
                             occupy a single line. It also skips the check that
                             refuses a --pseudo-claims report as input.
  --no-per-element           --claim-analyze: skip the per-element search arm and
                             use whole-claim retrieval alone (pre-arm behaviour).
  --per-element-n <n>        --claim-analyze: how many per-element candidates to add
                             beyond the whole-claim top-N. Default one per claim
                             element, capped at 12. Selection is round-robin by rank,
                             so the budget is spent on DISTINCT elements first — an
                             element with no implementer analyzed is an element
                             reported ABSENT. 0 disables the arm.
  --targets-out <file>       --claim-locate: write the located targets to <file>, with a
                             '#' provenance block (engine, model, index, claim and a
                             checksum of its text, hunt caps, command, targets
                             checksum) that --claim-chart reports, saying whether
                             the file came from this run's index and claim.
  --hunt-rounds <n>          --claim-locate: max model turns in the hunt (default 8).
  --hunt-calls <n>           --claim-locate: max tool calls in the hunt (default 24).
  --include-tests            For commands that rank or summarise, which leave test code
                              out unless this is given (the other family, --exclude-tests,
                              lists everything unless asked): they end with a line
                              "Tip: N ... left out; --include-tests lists them."
                              --claim-locate: allow test, mock, benchmark and example
                              symbols as candidates, by directory, file name,
                              symbol name, or a test attribute above the function
                              (Rust #[test]) (excluded by default; a test exercising
                              an element is not the code implementing it). On an
                              index that is nearly all such code, a samples
                              corpus, the gate turns itself off and says so.
                              --mechanisms, --toc: also list the rows that are
                              wholly test code, which they leave out by default.
                              --show-function-text: also list test functions.
                              --concepts: also count the mechanisms that are
                              wholly test code, which it leaves out by default.
  --claim-analyze <claim>    End-to-end patent claim analysis: extract terms, search,
                              analyze top matches. Takes @file.txt or inline text.
                              Direct-target mode: pass a FUNCTION (or FILE@FUNCTION)
                              plus --claim-text to element-map the claim against
                              that function, skipping retrieval.
  --top-n <n>                With --claim-analyze and --multisect-analyze: how
                              many of the top-ranked functions the model analyzes
                              (default 6).
  --neighbourhood <n>        With --claim-analyze: after the first search, the <n>
                              top-ranked files are searched again for functions
                              with fewer of the terms required (default 10; 0
                              turns this off). Also spelled --neighborhood.
  --claims-loop <chart.md>   #290 harness: fill empty chart cells + measure
                              draft<->retrieve agreement. Needs --candidates
                              <cand.lst> (the list the chart was drafted from)
                              and a model. Writes <chart>_looped.md. Anchored
                              element mapping fills cells (loop: provenance);
                              retrieval runs second with vocabulary-sponge
                              suppression; ABSENT-heavy + retrieval-silent
                              claims land in a "Needs redraft" section.
  --loop-k <n>               --claims-loop: group functions analyzed per claim,
                             namesake first (default 3). A whole number, 1 or more.
  --sponge-t <n>             --claims-loop: a function hitting more than N claims'
                             searches is suppressed as a vocabulary sponge
                             (default 2). A whole number, 1 or more.
  --loop-save-analyses       --claims-loop: save every raw per-anchor analysis
                              to <chart>_looped_analyses/ so fills can be
                              audited against the model's justification.
  --loop-redraft             --claims-loop: feed the analysis back to the
                              drafter (#290 convergence). Claims with an
                              ABSENT element (or the needs-redraft flag) get
                              ONE redraft cycle — PRESENT/PARTIAL element
                              language preserved verbatim, ABSENT elements
                              rewritten to describe the anchored code — then
                              re-analyzed; the redraft is kept only if
                              element coverage improves. Original prose is
                              preserved in the output for audit.

  Cost guard (cloud models)  Applies to --rank, --pseudo-claims drafting and
                              --claims-loop: each prints a projected cost up front
                              and STOPS if it exceeds $2. --force proceeds anyway;
                              the CE_CLAIMS_COST_GUARD env var (USD) sets the
                              threshold. An actual-cost line prints at the end.
                              Local GGUF runs are free and never gated.
  --multisect-analyze <terms> Search for functions matching terms, analyze top hits.
                              Same term syntax as --multisect-search.
                              --exclude-tests / --no-tests leave test files out.
  --file-analyze <filepath>  Analyze an entire source file with LLM
  --mask-all                 Strip comments and mask string contents before sending to LLM
  --line-numbers             Include source line numbers in LLM prompt. Now the
                              DEFAULT for --claim-analyze, --multisect-analyze and
                              --analyze --with, whose prompts ask the model to cite
                              line numbers as evidence; supplying none made it
                              invent them. Still opt-in for plain --analyze and
                              --file-analyze, whose prompts don't ask.
  --no-line-numbers          Suppress source line numbers even on the paths where
                              they now default on (saves prompt tokens; the model
                              will then cite quotes, or fabricate line numbers).
  --force                    Send a cloud-model run even when its projected cost
                             is over the guard: for --analyze and --file-analyze,
                             ~$0.50 (CE_ANALYZE_COST_GUARD); for the claim
                             commands, --describe, --synonymize and
                             --toward-code, $2 (CE_CLAIMS_COST_GUARD). The
                             blocked run shows the estimate. Claude, OpenAI and
                             Gemini alike. Local (air-gapped) models have no
                             cost guard.
  --with-digest              Prepend the --digest output (static-analysis facts:
                             identity, callers/callees, strings, breadcrumbs,
                             comments, dupes) to the --analyze prompt. Use to
                             A/B the effect of CodeExam-provided context on
                             local-LLM analysis quality. Composable with
                             --with <claim-text> and --mask-all.

DEDUP / DUPLICATES:
  --dupefiles <n>            Top N duplicate file groups by SHA1 hash
  --func-dupes <n>           Top N exact duplicate function groups (SHA1 body hash)
  --near-dupes <n>           Top N near-duplicate function groups (same name+size, different body)
  --struct-dupes <n>         Top N structural dupe groups (same structure, different names/values)
  --show-funcstring [name|hash]
                             Show the structural funcstring for a function,
                             found by name (substring) or by a struct/body
                             hash — 8+ hex chars, full or prefix, pairs with
                             --funcstr-hashes. Bare flag falls back to
                             struct-dupes results.
  --struct-diff <name>       Show word-hole differences between structural dupe variants
  --struct-diff-all <n>      One-line diff summaries for top N structural dupe groups
  --show-sources             (with --struct-diff-all / --string-call-diff-all) list each
                             variant's filepath:line so cross-codebase matches are visible
  --cross-source-only        (with *-diff-all) filter to clusters whose members span 2+
                             distinct sources — hides within-project duplicates
  --string-call-dupes <n>    Top N groups of functions sharing an EXACT string-call
                             fingerprint (distinctive string literals + called-name tokens).
                             Complements --struct-dupes: finds functions whose SEMANTIC
                             signature matches even when STRUCTURE has been reshaped
                             (e.g. by a bundler/minifier)
  --string-call-diff-all <n> Detailed string-call dupe output. Combines with --show-sources
                             and --cross-source-only.
  --cmp-string-call-dupes <s>  Jaccard SIMILARITY comparison (fuzzy). Find cross-source
                             function pairs whose fingerprints overlap by score ≥ s.
                             For deobfuscating bundled code against its source libraries.
                             Use --fingerprint-work / --fingerprint-ref to scope the two
                             sides; --fingerprint-min-tokens to reject tiny-fingerprint
                             functions; --show-tokens to display the shared tokens.
  --fingerprint-min-tokens <n>
                             With --cmp-string-call-dupes and --build-fp-renames:
                             leave out functions whose fingerprint has fewer than
                             <n> tokens (default 6).
  --show-tokens              With --cmp-string-call-dupes: list the tokens each
                             pair shares.
  --notable-funcstr-matches <n>
                             Top N "notable funcstring matches": groups of
                             functions sharing a structural funcstring whose
                             members are surprising (different names and/or
                             distant file paths) — the CLI form of the GUI's
                             Notable Funcstring Matches, using the same engine.
                             Options: --nf-min-lines <n> (default 3),
                             --nf-min-surprise <f> (peak threshold, default
                             0.5), --nf-sort <peak|mean|lines> (default peak),
                             --nf-tight (stricter structural hashing). Honors
                             --filter; -v lists each group's instances.
  --nf-min-lines <n>         With --notable-funcstr-matches: shortest function
                             counted (default 3, which is also the least).
  --nf-min-surprise <f>      With --notable-funcstr-matches: least peak surprise
                             for a group to be listed (default 0.5).
  --nf-sort <peak|mean|lines>
                             With --notable-funcstr-matches: order of the groups
                             (default peak).
  --nf-tight                 With --notable-funcstr-matches: the stricter
                             structural hash.
  --funcstr-hashes <min-lines>
                             Dump one tab-separated row per function at least
                             <min-lines> long: struct_hash, body_hash, lines,
                             name, filepath. Quiet, header-less output meant
                             for piping (awk/sort/join) — the primitive for
                             cross-index funcstring intersection. The
                             min-lines value is required. --fh-tight uses the
                             stricter structural hash. Summary goes to stderr;
                             stdout stays pure data.
  --fh-tight                 With --funcstr-hashes: the stricter structural hash.
  --funcstr-corpus <files>   Consume external funcstr-hashes file(s)
                             (comma-separated) as a reference corpus and
                             classify THIS index's functions by cross-product
                             document-frequency: COMMON (boilerplate seen across
                             many products), RARE-SHARED (rare structure shared
                             with a specific product — significant overlap),
                             NOVEL (not in the corpus). Handles both shapes:
                             "=== .index ===" sections (each a product) and
                             headerless files (whole file = one product). Tune
                             with --fc-common-df / --fc-rare-df. The first 25
                             COMMON and RARE-SHARED are listed; -v lists all.
  --fc-common-df <n>         With --funcstr-corpus: a function is COMMON when its
                             structure is in at least <n> other products
                             (default 5).
  --fc-rare-df <n>           With --funcstr-corpus: a function is RARE-SHARED
                             when its structure is in at most <n> other products
                             (default 2).
  --exclude-corpus <s>       With --funcstr-corpus: drop every corpus product
                             whose name contains <s> (case-sensitive) before
                             building the DF table. Use to exclude the target's
                             own family (e.g. --exclude-corpus openclaw) for an
                             honest cross-product comparison.
  --build-fp-renames [s]     Generate _FP_ rename-map entries for cross-source
                             fingerprint matches above score s (default 0.8). Same as
                             --build-fingerprint-renames. Accumulates with existing
                             _KW_/_CMD_/_NAME_/_IMPORT_ tiers (doesn't overwrite);
                             enforces bare-name-uniqueness safety; skips matches where
                             the work side already has a descriptive name. Writes
                             directly to <index>/rename_map.json. Use --dry-run to
                             preview without writing.
  --dry-run                  (with --build-fp-renames) show what would be written, don't
                             actually modify rename_map.json.
  --fp-classes               (with --build-fp-renames) also propose CLASS renames by
                             aggregating method-level matches. Class X gets renamed to
                             X_FP_RefClass when ≥2 methods of X match methods of RefClass
                             with avg score ≥ 0.8 AND coverage ≥ 50% of the smaller
                             class. Note: can mis-label subclasses (which inherit the
                             parent's methods) as the parent class — see source-code
                             comment for details. Easy to disable.
  --save-fingerprints <path> Compute fingerprints on the current index and write them
                             to a portable JSON file. No source code is saved — only
                             the fingerprint tokens + filepath/line metadata. The
                             saved file can later be passed to --load-fingerprints
                             against any other index, so reference libraries don't
                             need to be re-indexed alongside every working corpus.
  --load-fingerprints <path> Load a previously-saved fingerprints file. Loaded
                             functions augment the candidate pool for
                             --cmp-string-call-dupes / --build-fp-renames. May be
                             repeated to load multiple files. When combined with
                             --build-fp-renames, each loaded file is COPIED into
                             <indexPath>/fingerprints/ so the index becomes
                             self-contained; manifest.json there records the
                             applied_at + min_score for each application.
  --fingerprint-ref <patt>   (with --build-fp-renames or --cmp-string-call-dupes)
                             Restrict the REF side to sources whose label contains
                             any of the (comma-separated) patterns. Use to exclude
                             noisy reference sources — e.g., pass "zod,ajv" to match
                             against ONLY library-source fingerprints and ignore a
                             bundled cli.js-side entry that happened to be saved in
                             the same .fp.json file.
  --fingerprint-work <patt>  Same, but scoping the WORK side.
  --clean-fp                 (with --build-fp-renames) strip existing _FP_ suffixes
                             from rename_map.json BEFORE emitting new ones. Use to
                             back out a noisy _FP_ pass without hand-editing the
                             map. Non-_FP_ tiers (_KW_, _CMD_, _NAME_, _IMPORT_)
                             are preserved.

CONTENT ANALYSIS:
  --command-catalog          List CLI options, commands, switch/case branches, API
                             routes, and GUI actions discovered in the codebase.
                             A GUI row reads: label, id (kind), -> the page code
                             that handles it, => the route it sends, -> what the
                             route calls on the server. A step not found is said.
                             --filter TEXT keeps the rows that hold TEXT anywhere
                             (a route finds the controls that send it). A long
                             description is cut and marked …; -v prints it whole.
  --string-table [filter]    Show frequently-occurring string literals (alias: --strings)
                             Optional filter: substring or /regex/flags
  --breadcrumbs              Show telemetry/trace markers and event categories
                             (execution flow phases inferred from log/trace calls).
                             Combine with --verbose to expand each event
                             category into its full event list AND a per-
                             function rollup ("which functions emit which
                             events"). Combine with --filter PATTERN to
                             narrow to events whose name contains PATTERN.
  --file-bookends [N]        Show the first N and last N lines of each file
                             (default N=20). Entry points in minified bundles
                             are almost always at the top or tail of the file;
                             this gives a raw head+tail view with renames
                             applied. Combine with --filter PATTERN or
                             --include-path to narrow to specific files.
  --bundle-seams [FILE]      For minified/bundled JS files, detect the esbuild
                             module wrapper pattern and list each original-
                             source module's line range, kind (ESM/CJS), and
                             a content preview. Default: all large JS files
                             in the index. With FILE: only that pattern.
                             Honors --filter, --include-path, --exclude-path.
  --seam-verbose             With --bundle-seams: also scan each module body
                             for leaked source paths (node_modules/..., .js
                             files) and license headers. Slower but surfaces
                             module-to-original-package hints.
  --digest <funcspec>        Print a structured digest of a single function
                             that aggregates every mechanical signal CodeExam
                             can compute: identity, caller/callee counts,
                             distinctive + repeated strings, breadcrumbs,
                             comments, command-catalog cross-reference,
                             exact/near/structural dupes. Useful both as
                             human orientation and as LLM-analysis preamble.
                             Takes FUNCNAME or FILE@FUNCNAME.

BINARY ANALYSIS (Quasi-Source — see issue #76):
  --inspect-binary <target...>
                             Fast "what is this and where might I find related
                             source" report for native binaries. Detects file
                             format (PE/ELF/Mach-O), framework/bundler signatures
                             (Bun, Tauri, Electron, PyInstaller, pkg, nexe, Node
                             SEA, pure Rust), embedded source-locating hints (.obj/
                             SDK paths, git SHAs, GitHub URLs, MSVC/rustc versions),
                             PE imports/exports, code-signing, and PDB presence.
                             Symlinks are followed (realpathSync). <target> is one
                             or more paths, a quoted glob ("/usr/bin/*.exe", or
                             "**/*.so" for recursive), or @filelist. Pair with -v
                             to expand stdlib imports and show all hint matches.
  --extract-js-from-binary <path>
                             Detect the bundler used to produce a native
                             install binary (claude.exe, codex.exe, etc.)
                             and extract the embedded JavaScript to a
                             directory CodeExam can then index. Currently
                             supports: Bun standalone executables (bun
                             build --compile), including PE-signed
                             Windows builds where the bun trailer sits
                             before the Authenticode certificate. Future:
                             pkg, nexe, Node SEA, Tauri asset table,
                             Electron .asar.
  --output-dir <dir>         With --extract-js-from-binary: target
                             directory for extracted files. Default:
                             <binary-basename>.extracted/

EXAMPLES:
  node src/index.js --build-index ./my-project
  node src/index.js --extract-js-from-binary path/to/claude.exe
  node src/index.js --stats
  node src/index.js --fast "TODO"
  node src/index.js --functions "main"
  node src/index.js --functions --sort size
  node src/index.js --extract "build_index"
  node src/index.js --files-search "import" --max-results 50
  node src/index.js --callers "search_literal"
  node src/index.js --callees "main"
  node src/index.js --call-inventory                      # all external deps
  node src/index.js --call-inventory "send_data"          # single function
  node src/index.js --call-inventory --filter "SSL" -v    # filter + verbose
  node src/index.js --most-called 20 --defined-only --min-name-length 4
  node src/index.js --call-tree "build_index" --depth 3
  node src/index.js --call-tree "build_index" --mermaid
  node src/index.js --file-map --max-results 10
  node src/index.js --file-tree "main.py" --depth 3
  node src/index.js --hotspots 20
  node src/index.js --hot-folders 15
  node src/index.js --entry-points 20 --max-calls 1
  node src/index.js --gaps
  node src/index.js --domain-fns 20
  node src/index.js --classes
  node src/index.js --class-hotspots 15
  node src/index.js --index-path path/to/index --overview  # load an index, run a command
  node src/index.js -i --index-path path/to/index          # load an index, interactive REPL
  node src/index.js --gui                                  # browser GUI
  node src/index.js --analyze tls_connect --llm claude
  node src/index.js --analyze tls_connect --with @patent.txt --llm claude
  node src/index.js --claim-analyze @patent.txt --llm claude
  node src/index.js --multisect-analyze "encrypt;key;cipher" --llm claude
  node src/index.js --file-analyze crypto.c --llm claude --mask-all
`;
  console.log(filter ? filterHelp(usage, filter) : usage);
}
