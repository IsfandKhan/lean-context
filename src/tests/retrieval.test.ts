import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openDatabase } from "../storage/database.js";
import { detectRepository } from "../git/repository.js";
import { indexRepository } from "../indexer/index-repository.js";
import { RetrievalService } from "../retrieval/service.js";
import { createFixtureRepository, removeFixtureRepository } from "./fixtures.js";

test("retrieval searches, expands shallowly, and slices exact symbol source", () => {
  const root = createFixtureRepository(); const directory = mkdtempSync(join(tmpdir(), "lean-context-retrieval-"));
  try {
    const db = openDatabase(join(directory, "index.db")); const result = indexRepository(db, detectRepository(root));
    const repo = db.prepare("SELECT id, canonical_path, identity_key, head_sha FROM repositories WHERE id=?").get(result.repositoryId) as { id: string; canonical_path: string; identity_key: string; head_sha: string | null };
    const service = new RetrievalService(db, repo);
    const search = service.search("capture") as { results: Array<{ target: string }> };
    const target = "src/payment.service.ts::PaymentService.capture";
    assert.ok(search.results.some((item) => item.target === target));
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
