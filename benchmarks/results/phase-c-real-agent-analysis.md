# Phase C consolidated real-agent analysis — frozen v1

## Scope and measurement status

This report consolidates every paired task in the frozen Phase C ledger as it exists at review time. It adds no experiment task and changes no product, ranking, contract, or benchmark.

**Observed paired runs: 0 of 8 planned tasks.** Every Claude and Codex baseline/Lean Context cell remains `pending` in `benchmarks/phase-c-run-ledger.md`. There are consequently no recorded client sessions, observer checklists, clean-checkout SHAs, acceptance results, or native-operation logs attributable to a paired task.

The experiment kit fixes the primary measure as the median reduction in native source reads/searches with a 30% threshold. Its required observations are native file reads, full-file reads, and grep/search/glob calls. This report does not substitute token counts or repository-level receipt rows for those observations, and therefore does not invent a different counting method or calculate reductions from unpaired data.

## Paired-task ledger

`—` means unobserved, not zero. `Pending` means no recorded run in either condition. No A/B/C/D/E definitions or task assignments are recorded in the ledger, so a classification cannot honestly be inferred.

| Task                                                 | Baseline native search/read ops | Lean native search/read ops | Lean MCP calls | Baseline success | Lean success | Whole-file reads (baseline / Lean) | Files inspected (baseline / Lean) | Files modified (baseline / Lean) | Progressive-disclosure class | Native fallback reason |
| ---------------------------------------------------- | ------------------------------- | --------------------------- | -------------- | ---------------- | ------------ | ---------------------------------- | --------------------------------- | -------------------------------- | ---------------------------- | ---------------------- |
| T1 — refresh-token expired path test                 | —                               | —                           | —              | Pending          | Pending      | — / —                              | — / —                             | — / —                            | Unobserved                   | —                      |
| T2 — tenant mismatch rejection test                  | —                               | —                           | —              | Pending          | Pending      | — / —                              | — / —                             | — / —                            | Unobserved                   | —                      |
| T3 — login controller validation                     | —                               | —                           | —              | Pending          | Pending      | — / —                              | — / —                             | — / —                            | Unobserved                   | —                      |
| T4 — invoice approval capture result                 | —                               | —                           | —              | Pending          | Pending      | — / —                              | — / —                             | — / —                            | Unobserved                   | —                      |
| T5 — focused token-rotation test                     | —                               | —                           | —              | Pending          | Pending      | — / —                              | — / —                             | — / —                            | Unobserved                   | —                      |
| T6 — invoice approval controller/service propagation | —                               | —                           | —              | Pending          | Pending      | — / —                              | — / —                             | — / —                            | Unobserved                   | —                      |
| T7 — tenant guard before user write                  | —                               | —                           | —              | Pending          | Pending      | — / —                              | — / —                             | — / —                            | Unobserved                   | —                      |
| T8 — database driver configuration with test         | —                               | —                           | —              | Pending          | Pending      | — / —                              | — / —                             | — / —                            | Unobserved                   | —                      |

## Required calculations

| Measure                                     | Result                                             |
| ------------------------------------------- | -------------------------------------------------- |
| Per-task native-exploration reduction       | Not calculable: no paired native-operation counts. |
| Median native-exploration reduction         | Not calculable (0 paired observations).            |
| Mean native-exploration reduction           | Not calculable (0 paired observations).            |
| Codex success rate, baseline                | Not calculable (0 Codex baseline runs).            |
| Codex success rate, Lean Context            | Not calculable (0 Codex Lean Context runs).        |
| Whole-file-read reduction                   | Not observable (no whole-file-read logs).          |
| A/B/C/D/E distribution                      | Not observable; no classifications were recorded.  |
| Lean Context runs requiring native fallback | Not calculable (0 Lean Context runs).              |
| Common fallback reasons                     | None observed.                                     |

## MCP context receipts

The local `context_receipts` table does contain rows, but they are not linked to Phase C task IDs, condition, client, or session. They cannot be assigned to the paired ledger and are reported separately only as unattributed local receipt activity.

| Receipt measure                         | Value |
| --------------------------------------- | ----: |
| `context_search` calls                  |     5 |
| `context_get` calls                     |     4 |
| `context_source` calls                  |     2 |
| Delivered tokens, those three tools     | 6,014 |
| Source-equivalent tokens, where defined | 2,498 |

There were also 4 `context_overview` rows delivering 368 tokens. They are not included in the requested three-tool subtotal. Source-equivalent tokens are defined for `context_get` and `context_source` rows only. These numbers measure context delivered by MCP responses; they are **not** total session-token savings and must not be used to infer native operations or agent quality.

## Frozen-criteria review

| Criterion                                                | Evidence                                                                                                  | Result                 |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------- |
| Median native-exploration reduction >=30%                | No paired agent measurements.                                                                             | Unmet / not measurable |
| No material task-success regression                      | No paired acceptance results.                                                                             | Unmet / not measurable |
| Top-5 retrieval hit rate >=90%                           | Frozen deterministic result: 90.0%.                                                                       | Met exactly            |
| Replacement of unnecessary whole-file/native exploration | No whole-file or native-operation observations.                                                           | Unmet / not measurable |
| Local-first operation                                    | Frozen implementation uses local SQLite indexing/retrieval; no hosted dependency is documented.           | Met                    |
| Honest measurement                                       | This report separates unattributed receipts from task telemetry and makes no session-token-savings claim. | Met                    |

## Decision

**ITERATE**

Phase D must not begin. No recurring product problem can be identified from multiple observed paired runs, because there are no observed paired runs. Accordingly, no implementation change is recommended from this evidence; the smallest justified next action, when experimentation is authorized again, is to complete the existing frozen ledger with task-linked native-operation logs, acceptance outcomes, classifications, and receipts.
