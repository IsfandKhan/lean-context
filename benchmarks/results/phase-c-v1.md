# Phase C v1 report

## Frozen implementation

- Commit: `8782ddb00280990e6cd1e3660046475a9b4ffc9d`
- Benchmark: `retrieval-v1`; fixture revision `phase-c-fixtures-v1`
- Retrieval limits: search default/max `5/10`; overview `500`; get `900`; source default/max `400/800` tokens.
- Ranking signals: exact name/qualified-match reason, SQLite FTS lexical order, and fallback identifier/path matching. No embeddings, LLM, or per-case tuning.

## Deterministic benchmark

20 annotated cases cover NestJS-style and plain TypeScript fixtures. The exact questions and ground truth are in `benchmarks/retrieval-v1.json`.

| System                        | Recall@5 | Precision@5 |   MRR | Top-5 target hit rate | Top-1 hit rate |
| ----------------------------- | -------: | ----------: | ----: | --------------------: | -------------: |
| Lean Context                  |    0.825 |       0.250 | 0.597 |                 0.900 |          0.450 |
| Native deterministic baseline |    0.750 |       0.220 | 0.485 |                 0.800 |          0.300 |

The native baseline is identifier/path/signature lexical ranking, not an agent session or semantic-search baseline.

## A/B coding experiment status

The pre-registered eight-task paired Claude Code/Codex plan is in `benchmarks/phase-c-run-ledger.md`. No actual Claude Code or Codex VS Code client session/telemetry is available in this environment, so all A/B fields remain pending. Native file-read/search reduction, whole-file reads, agent progressive-disclosure classifications, task success comparison, provider token usage, and elapsed time are therefore **not observed**.

## Decision

**ITERATE / not eligible for Phase D.** Retrieval meets the 90% top-5 hit-rate threshold exactly on this small frozen fixture set, but the required paired agent evidence for the 30% median exploration reduction and no task-quality regression does not exist. No rank tuning was performed after this run.

Likely retrieval failure categories visible in the frozen results are workflow/callee questions where lexical retrieval returns the initiating controller/service but misses a transitive callee, and test-discovery queries whose wording shares more terms with production symbols than test names.
