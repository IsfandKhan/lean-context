# Phase C A/B run ledger — frozen v1

Primary metric: median reduction in native source reads/searches. Success threshold: **at least 30% for both clients**. Do not alter this threshold after runs begin.

| Task | Category         | Acceptance                                            | Claude baseline | Claude Lean Context | Codex baseline | Codex Lean Context |
| ---- | ---------------- | ----------------------------------------------------- | --------------- | ------------------- | -------------- | ------------------ |
| T1   | Bug fix          | refresh-token expired path test passes                | pending         | pending             | pending        | pending            |
| T2   | Bug fix          | tenant mismatch rejection test passes                 | pending         | pending             | pending        | pending            |
| T3   | Endpoint/service | add login controller validation; test passes          | pending         | pending             | pending        | pending            |
| T4   | Endpoint/service | invoice approval returns capture result               | pending         | pending             | pending        | pending            |
| T5   | Test             | add focused token-rotation test                       | pending         | pending             | pending        | pending            |
| T6   | Cross-module     | propagate invoice approval through controller/service | pending         | pending             | pending        | pending            |
| T7   | Authorization    | enforce tenant guard before user write                | pending         | pending             | pending        | pending            |
| T8   | Configuration    | change database driver configuration with test        | pending         | pending             | pending        | pending            |

For each pending run, record clean checkout SHA, client/model/configuration, success, acceptance result, native reads, whole-file reads, grep/search/glob calls, Lean Context calls, receipt totals, fallback reason, exploration classification (A–E), duration, and directly reported usage only.
