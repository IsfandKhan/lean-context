# Lean Context — Experiment-First Implementation Plan

## Objective

Lean Context is a local-first MCP service that helps AI coding agents discover the right repository context before reading source.

v0.1 exists to answer one question:

> Can Lean Context make Claude Code and Codex read substantially less repository source while maintaining roughly the same coding-task success rate?

This plan deliberately stops after proving or disproving that hypothesis. It does not build a general code-intelligence platform ahead of evidence.

## Product boundaries

### In scope for the experiment

- Local CLI, local SQLite, and local stdio MCP server.
- TypeScript and JavaScript indexing through the TypeScript Compiler API.
- Deterministic file/symbol/import/export/relationship extraction.
- SQLite FTS5 and graph-aware natural-language retrieval.
- Progressive disclosure: `overview → search → get → source`.
- Automatic Claude Code and Codex MCP connection, plus minimal project instructions.
- Retrieval-quality benchmarks and real-agent A/B experiments.
- Honest context-delivery metrics.

### Explicitly out of scope until validation succeeds

- Team sync, cloud service, accounts, logical clocks, tombstones, CRDTs, or sync outboxes.
- Watcher sophistication and continuous incremental indexing.
- Persistent agent/repository memory, source anchors, or hash invalidation.
- Embeddings, vector databases, hosted/local LLM summaries, and broad language support.
- VS Code UI, dashboard, billing, or claims of total token savings.

The schema uses ordinary stable primary keys and clear foreign keys so it can be extended later, but it contains no synchronization machinery.

## Revised architecture

```text
 Claude Code / Codex
          │ MCP (stdio)
          ▼
 Lean Context MCP server
          │
    Retrieval service
     ┌────┴─────┐
     ▼          ▼
 FTS search   Context graph
     │          │
     └────┬─────┘
          ▼
   Local SQLite database
          ▲
  TypeScript/JavaScript indexer
          ▲
       Git checkout

 CLI: init · reindex · status · connect · disconnect · benchmark
```

The server provides only four retrieval tools in the earliest vertical slice:

1. `context_overview`
2. `context_search`
3. `context_get`
4. `context_source`

`context_changes` and `context_record` are deferred until the core retrieval experiment is successful.

### Local configuration

Lean Context uses a machine-wide SQLite database. Its absolute location is supplied through a gitignored `.env` file:

```dotenv
LEAN_CONTEXT_DB_PATH=/absolute/path/to/lean-context.db
```

Ship `.env.example`, validate the path at startup, and keep source indexing/retrieval fully offline. The database is not committed to repositories.

## Reduced SQLite schema

Phases A–C create only the five tables required to index and evaluate retrieval. Add another table only when an implemented v0.1 requirement cannot be expressed cleanly with these.

| Table              | Purpose                                      | Essential fields                                                                  |
| ------------------ | -------------------------------------------- | --------------------------------------------------------------------------------- |
| `repositories`     | Registered Git repository/checkouts          | `id`, `identity_key`, `canonical_path`, `head_sha`, timestamps                    |
| `files`            | Current indexed source files                 | `id`, `repository_id`, `repo_path`, `language`, `content_hash`, `token_count`     |
| `symbols`          | Symbol-level index and source ranges         | `id`, `file_id`, `stable_key`, `name`, `kind`, line range, `signature`, `summary` |
| `relationships`    | Deterministic structural edges               | `id`, `repository_id`, `from_symbol_id`, `to_symbol_id`, `kind`, `confidence`     |
| `context_receipts` | Context-delivery and experiment measurements | `id`, `repository_id`, tool/request fields, token metrics, timestamp              |

`tasks`, `knowledge_items`, and `knowledge_anchors` are Phase D additions only; their roles are documented below but they are deliberately absent from initial migrations. Use SQLite FTS5 indexes over current file paths, symbol names, signatures, and deterministic summaries. No `file_revisions`, `index_runs`, sync tables, usage-telemetry tables, or summary tables are needed in the earliest slice.

## Deterministic indexing

The indexer uses the TypeScript Compiler API for TypeScript and JavaScript. It must work without a hosted model, embedding model, or network request.

For each supported source file, extract:

- path, language, content hash, and approximate token count;
- functions, classes, methods, interfaces, types, exports, and source ranges;
- imports and exports;
- resolved relationships where the compiler can establish them reliably: imports, extends, implements, and calls when practical. Export status is stored on the symbol itself in Phase A; export graph edges are deferred.

Generate compact structural summaries deterministically, for example a class name, constructor dependencies, exported methods, and signature information. Do not make natural-language claims that require semantic interpretation.

`init` performs the initial scan. `reindex` is explicit in Phases A–C. A background watcher and incremental invalidation are deferred to Phase D.

## Progressive-disclosure MCP contract

Each tool response is intentionally small, records a context receipt, and directs the agent to the next narrowest step.

| Tool               | Input                                            | Required behavior                                                                                                                                                                 |
| ------------------ | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `context_overview` | optional repository/task                         | Return compact repository architecture, detected stack, indexed roots, branch/HEAD, and index health. No source.                                                                  |
| `context_search`   | natural-language query, optional scope, limit    | Search FTS plus structural signals; return compact ranked symbol/file cards, identifiers, and an explanation label. No source.                                                    |
| `context_get`      | symbol/file target ID or stable key              | Return deterministic summary, declaration location, direct dependencies/dependents, and available tests/relationships. No full source.                                            |
| `context_source`   | symbol target, optional cursor, max token budget | Return only the exact symbol slice. Enforce a server maximum and return an opaque `next_cursor` when more source is required. Never substitute an entire file for a symbol slice. |

### Retrieval and ranking

Natural-language retrieval is deterministic in v0.1:

1. Normalize query text and preserve identifier-like tokens.
2. Search FTS over symbols, signatures, paths, exports, and summaries.
3. Boost exact name/signature matches, import/export relationships, graph proximity, test relationships, and current checkout paths.
4. Return the top result cards with reasons such as `exact symbol match`, `imports matched module`, or `caller of selected symbol`.
5. Expand context through `context_get`, then expose exact code only through `context_source`.

The benchmark, not intuition, determines whether this is sufficient before embeddings are considered.

## Integration behavior

`lean-context connect claude` and `lean-context connect codex` automatically locate the appropriate supported MCP configuration, add/update the local server registration idempotently, and print exactly which files changed. `disconnect` reverses only the Lean Context entry.

Connection also creates or minimally updates project guidance:

```text
For unfamiliar work, use Lean Context in order:
overview → search → get → source.
Use native repository exploration only when Lean Context lacks the needed context.
Retrieve source only for symbols you need to inspect or modify.
```

The integration must not overwrite unrelated user configuration. Its purpose is to test whether instructions plus a low-friction tool flow actually change agent behavior.

## Metrics: define what is and is not measured

For every context response record:

```text
delivered_tokens
source_equivalent_tokens
context_compression_ratio = 1 - delivered_tokens / source_equivalent_tokens
```

`source_equivalent_tokens` is the approximate source-token size of the exact symbol/file representation the response stands in for. This supports objective context-delivery comparison.

It is **not** a claim about total Claude Code or Codex session-token savings. Only separately captured native/provider/client telemetry may support that claim, and its collection method and coverage must be reported.

## Retrieval benchmark suite (Phase C)

Build fixture repositories with known ground truth. Include at least one NestJS-style application because it exercises controllers, services, repositories, guards, tests, and cross-module flow. Add smaller plain TypeScript fixtures to prevent framework-specific overfitting.

Each benchmark case contains:

- a natural-language question/task;
- expected relevant symbols and/or files, ordered where order matters;
- acceptable alternates;
- repository revision/fixture identifier;
- query scope and notes explaining the ground truth.

Create at least 20 cases, including these categories:

| Category                | Example question                                  |
| ----------------------- | ------------------------------------------------- |
| Authentication          | Where is authentication performed?                |
| Token lifecycle         | Where is refresh-token rotation implemented?      |
| Data ownership          | Which service writes users to the database?       |
| Test discovery          | Which tests cover login?                          |
| Authorization           | Where is tenant isolation enforced?               |
| Callers                 | What calls `PaymentService.capture()`?            |
| Workflow tracing        | What happens after an invoice is approved?        |
| Configuration           | Where is the database client configured?          |
| Cross-module dependency | Which module depends on the notification service? |
| Error/edge path         | Where is an expired refresh token rejected?       |

For each query, evaluate the `context_search` ranking against ground truth:

- **Recall@5:** proportion of relevant ground-truth targets retrieved among the top five.
- **Precision@5:** proportion of the top five that are relevant.
- **MRR:** reciprocal rank of the first relevant target, averaged across cases.
- **Relevant symbol/file hit rate:** percent of cases with at least one required symbol or file in the top five.

For the same cases, capture an explicitly labelled **native-search baseline** where practical. Use the repository’s normal deterministic discovery paths—identifier/path search and grep-style content search—and rank/limit their results using a documented repeatable procedure. Report the same Recall@5, Precision@5, MRR, and hit-rate metrics beside Lean Context's results. This identifies whether the product improves context efficiency without materially degrading discoverability; it is not a comparison against a semantic code-search product.

Report results per fixture and per category, not only as one aggregate. Keep the query set stable once the first baseline has been recorded; add a held-out set before tuning ranking weights.

## Real-agent A/B validation (Phase C)

Run the same representative coding tasks in both Claude Code and Codex, once without Lean Context and once with it. Use clean, equivalent checkout states and tasks that require real multi-step repository understanding, such as a bug fix, a guarded endpoint change, a focused test addition, and a cross-module behavior change.

For each run capture, where observable:

- task and repository revision;
- agent/client and model configuration;
- task completion and human/automated acceptance result;
- native file reads and full-file reads;
- grep/search/glob calls;
- Lean Context MCP calls by tool;
- source-equivalent tokens and delivered tokens from receipts;
- incorrect/missed context;
- unnecessary exploration (for example, unrelated source reads);
- concise run notes describing deviations from progressive disclosure.

Define a consistent observation method before running the experiment. If native tool invocation logs cannot be collected automatically, use recorded sessions or a structured observer checklist and label that data as manually observed. Do not infer native reads from token counts.

The central qualitative check is explicit: did the agent call the MCP tools and then read the entire repository anyway? If so, record why—insufficient retrieval quality, missing source detail, poor instructions, client behavior, or task-specific necessity.

## Implementation phases

### Phase A — Bootstrap and deterministic index

- Initialize TypeScript workspace, tests, linting, `.env.example`, and SQLite migrations.
- Implement machine-wide database configuration and Git repository detection.
- Implement TypeScript/JavaScript indexing for files, symbols, imports, exports, and relationships.
- Implement `init`, `reindex`, and `status`.

**Exit condition:** fixture repositories index deterministically and expose symbols/relationships through storage queries.

### Phase B — Retrieval MCP prototype

- Implement `context_overview`, `context_search`, `context_get`, and budgeted/paginated `context_source`.
- Add FTS5 and explainable structural ranking.
- Implement context receipts.
- Ship local stdio MCP server.
- Implement automatic Claude Code and Codex connection plus minimal `CLAUDE.md`/`AGENTS.md` guidance.

**Stop here. Do not add memory, watcher work, dashboards, embeddings, extra languages, or a UI.**

**Exit condition:** both agent clients can use the four tools against an indexed local repository, and `context_source` never exceeds its stated budget or returns a whole file for a symbol request.

### Phase C — Validate retrieval and agent behavior

- Build fixture repositories and 20+ annotated benchmark questions/tasks.
- Measure Recall@5, Precision@5, MRR, and relevant target hit rate.
- Run Claude Code and Codex A/B coding-task experiments with and without Lean Context.
- Analyze source reads/searches, MCP usage, context receipts, task success, and retrieval failures.
- Publish a validation report with raw measurement definitions and limitations.

**Exit condition:** explicit go/no-go review against the criteria below.

### Phase D — Only after a “go” decision

- Add persistent task and repository memory using `tasks`, `knowledge_items`, and `knowledge_anchors`.
- Enforce conservative invalidation: a source-attested knowledge item becomes stale when any direct source anchor changes or disappears.
- Add watcher-driven incremental indexing and restart reconciliation.
- Add `context_changes`, `context_record`, and richer context receipts.

Derived structural facts remain trusted only while their indexed source is current. Agent-authored architectural statements require source anchors; unanchored handoff/failure/test notes are task-scoped and cannot masquerade as verified repository facts.

## Go/no-go criteria

The project proceeds to Phase D only if the validation report shows all of the following, or documents an agreed reason to revise and repeat the experiment:

| Criterion             | Initial target                                                                                           | Decision interpretation                                                                                                      |
| --------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Retrieval relevance   | A correct relevant symbol/file appears in top five for at least 90% of benchmark questions               | Below target: improve indexing/ranking/benchmark before platform expansion                                                   |
| Coding-task quality   | No significant reduction versus normal exploration                                                       | Any material regression is a no-go until explained and corrected                                                             |
| Native exploration    | At least a **30% median reduction** in native source reads/searches in both agent flows where observable | Below 30% is a no-go until the workflow/tool usefulness is improved; report 50%+ reductions separately as a stronger outcome |
| Disclosure discipline | Symbol-level source retrieval replaces unnecessary whole-file reads in the observed runs                 | Frequent whole-repository/file fallback requires diagnosis before Phase D                                                    |
| Local-first operation | Indexing and retrieval require no hosted network dependency                                              | Any dependency violates the v0.1 boundary                                                                                    |
| Measurement integrity | Results distinguish context compression from actual session-token use                                    | Misleading aggregate “token savings” claims are disallowed                                                                   |

The 30% median native-exploration threshold is fixed before A/B runs and must not be changed after results are observed. If client instrumentation prevents a valid measurement, report that as an experiment limitation rather than substituting another threshold.

## First vertical slice

Implement only this path before the validation phase:

1. Configure local SQLite using `LEAN_CONTEXT_DB_PATH`.
2. Run `lean-context init` for a TypeScript fixture repository.
3. Index files, symbols, imports, exports, and relationships.
4. Connect one MCP client, then both Claude Code and Codex.
5. Run `overview → search → get → source` with budgeted symbol retrieval.
6. Record a context receipt for each response.
7. Stop and execute the benchmark/A-B validation plan.

This retains the strong local-first, deterministic, source-bounded design while making evidence—not platform breadth—the next decision point.
