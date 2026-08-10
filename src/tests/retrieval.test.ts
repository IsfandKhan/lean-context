import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openDatabase } from "../storage/database.js";
import { detectRepository } from "../git/repository.js";
import { indexRepository } from "../indexer/index-repository.js";
import { RetrievalService } from "../retrieval/service.js";
import { createFixtureRepository, createScopedVariableFixtureRepository, removeFixtureRepository } from "./fixtures.js";

test("retrieval searches, expands shallowly, and slices exact symbol source", () => {
  const root = createFixtureRepository(); const directory = mkdtempSync(join(tmpdir(), "lean-context-retrieval-"));
  try {
    const db = openDatabase(join(directory, "index.db")); const result = indexRepository(db, detectRepository(root));
    const repo = db.prepare("SELECT id, canonical_path, identity_key, head_sha FROM repositories WHERE id=?").get(result.repositoryId) as { id: string; canonical_path: string; identity_key: string; head_sha: string | null };
    const service = new RetrievalService(db, repo);
    const search = service.search("capture") as { results: Array<{ target: string }> };
    const target = "src/payment.service.ts::PaymentService.capture";
    assert.ok(search.results.some((item) => item.target === target));
    const approvalSearch = service.search("approve") as { results: Array<{ target: string; relationship_counts: { incoming: number; outgoing: number } }> };
    const approval = approvalSearch.results.find((item) => item.target === "src/invoice.service.ts::InvoiceService.approve");
    assert.ok(approval);
    assert.ok(approval.relationship_counts.incoming > 0);
    assert.ok(approval.relationship_counts.outgoing > 0);
    const detail = service.get(target) as { relationships: Array<{ kind: string; target: string }> };
    assert.ok(detail.relationships.some((edge) => edge.kind === "calls" && edge.target.endsWith("InvoiceService.approve")));
    const source = service.source(target, 2) as { source: string; next_cursor?: string };
    assert.ok(source.source.length <= 8); assert.ok(source.next_cursor);
    const continuation = service.source(target, 2, source.next_cursor) as { source: string };
    assert.ok(continuation.source.length > 0);
    assert.throws(() => service.source("missing"));
    db.close();
  } finally { removeFixtureRepository(root); rmSync(directory, { recursive: true, force: true }); }
});

test("retrieves overload implementations as one logical symbol", () => {
  const root = createScopedVariableFixtureRepository(); const directory = mkdtempSync(join(tmpdir(), "lean-context-overloads-"));
  try {
    const db = openDatabase(join(directory, "index.db")); const repository = detectRepository(root);
    const first = indexRepository(db, repository);
    const keys = ["src/scopes.ts::overloaded", "src/scopes.ts::Worker.parse"];
    for (const key of keys) assert.equal(db.prepare("SELECT COUNT(*) AS count FROM symbols WHERE stable_key = ?").get(key)?.count, 1);
    const repo = db.prepare("SELECT id, canonical_path, identity_key, head_sha FROM repositories WHERE id=?").get(first.repositoryId) as { id: string; canonical_path: string; identity_key: string; head_sha: string | null };
    const service = new RetrievalService(db, repo);
    for (const key of keys) {
      const source = service.source(key, 100) as { source: string };
      assert.match(source.source, /return String\(value\);/);
      assert.match(source.source, /string \| number/);
    }
    const before = db.prepare("SELECT stable_key, start_line, end_line FROM symbols WHERE stable_key IN (?, ?) ORDER BY stable_key").all(...keys);
    indexRepository(db, repository);
    const after = db.prepare("SELECT stable_key, start_line, end_line FROM symbols WHERE stable_key IN (?, ?) ORDER BY stable_key").all(...keys);
    assert.deepEqual(after, before);
    db.close();
  } finally { removeFixtureRepository(root); rmSync(directory, { recursive: true, force: true }); }
});
