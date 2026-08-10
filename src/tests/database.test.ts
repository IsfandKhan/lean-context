import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { openDatabase } from '../storage/database.js';

test('initial migration creates only the Phase A-C tables', () => {
  const directory = mkdtempSync(join(tmpdir(), 'lean-context-db-'));
  try {
    const db = openDatabase(join(directory, 'lean-context.db'));
    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('repositories', 'files', 'symbols', 'relationships', 'context_receipts') ORDER BY name",
      )
      .all() as Array<{ name: string }>;
    const names = tables.map((table) => table.name);
    assert.deepEqual(names, ['context_receipts', 'files', 'repositories', 'symbols', 'relationships'].sort());
    assert.equal(
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'knowledge_items'").get(),
      undefined,
    );
    assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tasks'").get(), undefined);
    db.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
