import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { detectRepository } from '../git/repository.js';
import { indexRepository } from '../indexer/index-repository.js';
import { openDatabase } from '../storage/database.js';
import {
  createAliasFixtureRepository,
  createFixtureRepository,
  createPipelineFixtureRepository,
  createScopedVariableFixtureRepository,
  removeFixtureRepository,
} from './fixtures.js';

test('indexes TypeScript symbols, imports, inheritance, and calls', () => {
  const repositoryRoot = createFixtureRepository();
  const databaseDirectory = mkdtempSync(join(tmpdir(), 'lean-context-index-'));
  try {
    const db = openDatabase(join(databaseDirectory, 'index.db'));
    const result = indexRepository(db, detectRepository(repositoryRoot));
    assert.equal(result.files, 4);
    assert.ok(result.symbols >= 7);
    assert.ok(result.relationships >= 3);

    const symbols = db.prepare('SELECT stable_key, exported FROM symbols ORDER BY stable_key').all() as Array<{
      stable_key: string;
      exported: number;
    }>;
    assert.ok(symbols.some((symbol) => symbol.stable_key === 'src/payment.service.ts::PaymentService.capture'));
    assert.ok(
      symbols.some((symbol) => symbol.stable_key === 'src/invoice.service.ts::InvoiceService' && symbol.exported === 1),
    );

    const edges = db
      .prepare(
        `
      SELECT r.kind, source.stable_key AS source, target.stable_key AS target
      FROM relationships r
      JOIN symbols source ON source.id = r.from_symbol_id
      JOIN symbols target ON target.id = r.to_symbol_id
    `,
      )
      .all() as Array<{ kind: string; source: string; target: string }>;
    assert.ok(
      edges.some(
        (edge) =>
          edge.kind === 'calls' &&
          edge.source.endsWith('InvoiceService.approve') &&
          edge.target.endsWith('PaymentService.capture'),
      ),
    );
    assert.ok(
      edges.some(
        (edge) =>
          edge.kind === 'implements' && edge.source.endsWith('InvoiceService') && edge.target.endsWith('Approver'),
      ),
    );
    assert.ok(edges.some((edge) => edge.kind === 'imports' && edge.target.endsWith('PaymentService')));

    const ftsResults = db
      .prepare('SELECT stable_key FROM symbol_search WHERE symbol_search MATCH ?')
      .all('capture') as Array<{
      stable_key: string;
    }>;
    assert.ok(ftsResults.some((row) => row.stable_key === 'src/payment.service.ts::PaymentService.capture'));
    db.close();
  } finally {
    removeFixtureRepository(repositoryRoot);
    rmSync(databaseDirectory, { recursive: true, force: true });
  }
});

test('reindex replaces current repository state instead of duplicating it', () => {
  const repositoryRoot = createFixtureRepository();
  const databaseDirectory = mkdtempSync(join(tmpdir(), 'lean-context-reindex-'));
  try {
    const db = openDatabase(join(databaseDirectory, 'index.db'));
    const repository = detectRepository(repositoryRoot);
    const first = indexRepository(db, repository);
    const second = indexRepository(db, repository);
    assert.equal(first.files, second.files);
    const counts = db.prepare('SELECT COUNT(*) AS files FROM files').get() as { files: number };
    assert.equal(counts.files, 4);
    db.close();
  } finally {
    removeFixtureRepository(repositoryRoot);
    rmSync(databaseDirectory, { recursive: true, force: true });
  }
});

test('reindex removes deleted files, their symbols, and dependent relationships', () => {
  const repositoryRoot = createFixtureRepository();
  const databaseDirectory = mkdtempSync(join(tmpdir(), 'lean-context-deleted-file-'));
  try {
    const db = openDatabase(join(databaseDirectory, 'index.db'));
    indexRepository(db, detectRepository(repositoryRoot));
    const deletedSymbolIds = (
      db.prepare('SELECT id FROM symbols WHERE stable_key LIKE ?').all('src/payment.service.ts::%') as Array<{
        id: string;
      }>
    ).map((row) => row.id);

    rmSync(join(repositoryRoot, 'src/payment.service.ts'));
    const result = indexRepository(db, detectRepository(repositoryRoot));

    assert.equal(result.files, 3);
    assert.equal(
      db.prepare('SELECT COUNT(*) AS count FROM files WHERE repo_path = ?').get('src/payment.service.ts')?.count,
      0,
    );
    assert.equal(
      db.prepare('SELECT COUNT(*) AS count FROM symbols WHERE stable_key LIKE ?').get('src/payment.service.ts::%')
        ?.count,
      0,
    );
    assert.equal(
      db.prepare('SELECT COUNT(*) AS count FROM symbol_search WHERE repo_path = ?').get('src/payment.service.ts')
        ?.count,
      0,
    );
    assert.equal(
      db
        .prepare(
          'SELECT COUNT(*) AS count FROM relationships WHERE from_symbol_id IN (SELECT value FROM json_each(?)) OR to_symbol_id IN (SELECT value FROM json_each(?))',
        )
        .get(JSON.stringify(deletedSymbolIds), JSON.stringify(deletedSymbolIds))?.count,
      0,
    );
    assert.equal(
      db
        .prepare('SELECT COUNT(*) AS count FROM symbols WHERE stable_key = ?')
        .get('src/invoice.service.ts::InvoiceService')?.count,
      1,
    );

    const firstKeys = stableKeys(db);
    indexRepository(db, detectRepository(repositoryRoot));
    assert.deepEqual(stableKeys(db), firstKeys);
    db.close();
  } finally {
    removeFixtureRepository(repositoryRoot);
    rmSync(databaseDirectory, { recursive: true, force: true });
  }
});

test('uses tsconfig path aliases for imports, inheritance, and calls', () => {
  const repositoryRoot = createAliasFixtureRepository();
  const databaseDirectory = mkdtempSync(join(tmpdir(), 'lean-context-alias-index-'));
  try {
    const db = openDatabase(join(databaseDirectory, 'index.db'));
    indexRepository(db, detectRepository(repositoryRoot));
    const edges = db
      .prepare(
        `
      SELECT r.kind, source.stable_key AS source, target.stable_key AS target
      FROM relationships r
      JOIN symbols source ON source.id = r.from_symbol_id
      JOIN symbols target ON target.id = r.to_symbol_id
    `,
      )
      .all() as Array<{ kind: string; source: string; target: string }>;
    assert.ok(
      edges.some(
        (edge) => edge.kind === 'imports' && edge.source.endsWith('::<module>') && edge.target.endsWith('BaseService'),
      ),
    );
    assert.ok(
      !edges.some(
        (edge) => edge.kind === 'imports' && edge.source.endsWith('AuthService') && edge.target.endsWith('BaseService'),
      ),
    );
    assert.ok(
      edges.some(
        (edge) => edge.kind === 'extends' && edge.source.endsWith('AuthService') && edge.target.endsWith('BaseService'),
      ),
    );
    assert.ok(
      edges.some(
        (edge) =>
          edge.kind === 'calls' &&
          edge.source.endsWith('AuthService.login') &&
          edge.target.endsWith('PaymentService.capture'),
      ),
    );
    db.close();
  } finally {
    removeFixtureRepository(repositoryRoot);
    rmSync(databaseDirectory, { recursive: true, force: true });
  }
});

test('attributes initializer calls to enclosing executable symbol', () => {
  const root = createPipelineFixtureRepository();
  const directory = mkdtempSync(join(tmpdir(), 'lean-context-call-owner-'));
  try {
    const db = openDatabase(join(directory, 'index.db'));
    indexRepository(db, detectRepository(root));
    const calls = db
      .prepare(
        `
      SELECT source.stable_key source, target.stable_key target
      FROM relationships relationship
      JOIN symbols source ON source.id = relationship.from_symbol_id
      JOIN symbols target ON target.id = relationship.to_symbol_id
      WHERE relationship.kind = 'calls' AND target.stable_key = 'src/pipeline.ts::extractProject'
    `,
      )
      .all() as Array<{ source: string; target: string }>;
    assert.deepEqual(
      calls.map(({ source, target }) => ({ source, target })),
      [{ source: 'src/pipeline.ts::runPipeline', target: 'src/pipeline.ts::extractProject' }],
    );
    assert.ok(!calls.some((call) => call.source === 'src/pipeline.ts::runPipeline.extracted'));
    db.close();
  } finally {
    removeFixtureRepository(root);
    rmSync(directory, { recursive: true, force: true });
  }
});

test('stable keys survive line shifts and distinguish same names in different files', () => {
  const repositoryRoot = createAliasFixtureRepository();
  const databaseDirectory = mkdtempSync(join(tmpdir(), 'lean-context-stable-index-'));
  try {
    const db = openDatabase(join(databaseDirectory, 'index.db'));
    const repository = detectRepository(repositoryRoot);
    indexRepository(db, repository);
    const before = stableKeys(db);
    assert.ok(before.includes('src/one/token.ts::generateToken'));
    assert.ok(before.includes('src/two/token.ts::generateToken'));
    assert.notEqual(
      before.indexOf('src/one/token.ts::generateToken'),
      before.indexOf('src/two/token.ts::generateToken'),
    );

    const paymentPath = join(repositoryRoot, 'src/modules/payment.service.ts');
    writeFileSync(
      paymentPath,
      `\n\nexport class PaymentService {\n  pending(): boolean { return false; }\n  capture(): boolean { return true; }\n}\n`,
    );
    indexRepository(db, detectRepository(repositoryRoot));
    const afterShift = stableKeys(db);
    assert.ok(afterShift.includes('src/modules/payment.service.ts::PaymentService.capture'));
    indexRepository(db, detectRepository(repositoryRoot));
    assert.deepEqual(stableKeys(db), afterShift);
    db.close();
  } finally {
    removeFixtureRepository(repositoryRoot);
    rmSync(databaseDirectory, { recursive: true, force: true });
  }
});

function stableKeys(db: ReturnType<typeof openDatabase>): string[] {
  return (db.prepare('SELECT stable_key FROM symbols ORDER BY stable_key').all() as Array<{ stable_key: string }>).map(
    (row) => row.stable_key,
  );
}

test('distinct lexical variables receive stable scoped keys without duplicates', () => {
  const root = createScopedVariableFixtureRepository();
  const directory = mkdtempSync(join(tmpdir(), 'lean-context-scoped-'));
  try {
    const db = openDatabase(join(directory, 'index.db'));
    indexRepository(db, detectRepository(root));
    const keys = stableKeys(db);
    assert.ok(keys.includes('src/scopes.ts::first.repository'));
    assert.ok(keys.includes('src/scopes.ts::second.repository'));
    assert.ok(keys.includes('src/scopes.ts::third.repository'));
    assert.ok(keys.includes('src/scopes.ts::callback(one).service'));
    assert.ok(keys.includes('src/scopes.ts::callback(two).service'));
    assert.ok(keys.includes('src/scopes.ts::overloaded'));
    assert.ok(keys.includes('src/scopes.ts::Worker.parse'));
    assert.ok(keys.includes('src/scopes.ts::Parser.parse'));
    assert.equal(new Set(keys).size, keys.length);
    db.close();
  } finally {
    removeFixtureRepository(root);
    rmSync(directory, { recursive: true, force: true });
  }
});
