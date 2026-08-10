import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { detectRepository } from '../git/repository.js';
import { indexRepository } from '../indexer/index-repository.js';
import { RetrievalService } from '../retrieval/service.js';
import { openDatabase } from '../storage/database.js';
import {
  createFixtureRepository,
  createPipelineFixtureRepository,
  createScopedVariableFixtureRepository,
  removeFixtureRepository,
} from './fixtures.js';

test('retrieval searches, expands shallowly, and slices exact symbol source', () => {
  const root = createFixtureRepository();
  const directory = mkdtempSync(join(tmpdir(), 'lean-context-retrieval-'));
  try {
    const db = openDatabase(join(directory, 'index.db'));
    const result = indexRepository(db, detectRepository(root));
    const repo = db
      .prepare('SELECT id, canonical_path, identity_key, head_sha FROM repositories WHERE id=?')
      .get(result.repositoryId) as {
      id: string;
      canonical_path: string;
      identity_key: string;
      head_sha: string | null;
    };
    const service = new RetrievalService(db, repo);
    const search = service.search('capture') as { results: Array<{ target: string }> };
    const target = 'src/payment.service.ts::PaymentService.capture';
    assert.ok(search.results.some((item) => item.target === target));
    const approvalSearch = service.search('approve') as {
      results: Array<{ target: string; relationship_counts: { incoming: number; outgoing: number } }>;
    };
    const approval = approvalSearch.results.find(
      (item) => item.target === 'src/invoice.service.ts::InvoiceService.approve',
    );
    assert.ok(approval);
    assert.ok(approval.relationship_counts.incoming > 0);
    assert.ok(approval.relationship_counts.outgoing > 0);
    const detail = service.get(target) as { relationships: Array<{ kind: string; target: string }> };
    assert.ok(
      detail.relationships.some((edge) => edge.kind === 'calls' && edge.target.endsWith('InvoiceService.approve')),
    );
    const source = service.source(target, 2) as { source: string; next_cursor?: string };
    assert.ok(source.source.length <= 8);
    assert.ok(source.next_cursor);
    const continuation = service.source(target, 2, source.next_cursor) as { source: string };
    assert.ok(continuation.source.length > 0);
    assert.throws(() => service.source('missing'));
    db.close();
  } finally {
    removeFixtureRepository(root);
    rmSync(directory, { recursive: true, force: true });
  }
});

test('retrieves overload implementations as one logical symbol', () => {
  const root = createScopedVariableFixtureRepository();
  const directory = mkdtempSync(join(tmpdir(), 'lean-context-overloads-'));
  try {
    const db = openDatabase(join(directory, 'index.db'));
    const repository = detectRepository(root);
    const first = indexRepository(db, repository);
    const keys = ['src/scopes.ts::overloaded', 'src/scopes.ts::Worker.parse'];
    for (const key of keys)
      assert.equal(db.prepare('SELECT COUNT(*) AS count FROM symbols WHERE stable_key = ?').get(key)?.count, 1);
    const repo = db
      .prepare('SELECT id, canonical_path, identity_key, head_sha FROM repositories WHERE id=?')
      .get(first.repositoryId) as { id: string; canonical_path: string; identity_key: string; head_sha: string | null };
    const service = new RetrievalService(db, repo);
    for (const key of keys) {
      const source = service.source(key, 100) as { source: string };
      assert.match(source.source, /return String\(value\);/);
      assert.match(source.source, /string \| number/);
    }
    const before = db
      .prepare('SELECT stable_key, start_line, end_line FROM symbols WHERE stable_key IN (?, ?) ORDER BY stable_key')
      .all(...keys);
    indexRepository(db, repository);
    const after = db
      .prepare('SELECT stable_key, start_line, end_line FROM symbols WHERE stable_key IN (?, ?) ORDER BY stable_key')
      .all(...keys);
    assert.deepEqual(after, before);
    db.close();
  } finally {
    removeFixtureRepository(root);
    rmSync(directory, { recursive: true, force: true });
  }
});

test('context_get returns bounded deterministic pipeline context', () => {
  const root = createPipelineFixtureRepository();
  const directory = mkdtempSync(join(tmpdir(), 'lean-context-pipeline-retrieval-'));
  try {
    const db = openDatabase(join(directory, 'index.db'));
    const result = indexRepository(db, detectRepository(root));
    const repo = db
      .prepare('SELECT id, canonical_path, identity_key, head_sha FROM repositories WHERE id=?')
      .get(result.repositoryId) as {
      id: string;
      canonical_path: string;
      identity_key: string;
      head_sha: string | null;
    };
    const service = new RetrievalService(db, repo);
    const target = 'src/pipeline.ts::extractProject';
    const first = service.get(target) as {
      structural_context: {
        upstream: Array<{ target: string; depth: number }>;
        downstream: Array<{ target: string; depth: number }>;
        related: Array<{ target: string }>;
      };
    };
    const second = service.get(target) as typeof first;
    assert.deepEqual(second.structural_context, first.structural_context);
    assert.deepEqual(first.structural_context.upstream, [
      {
        target: 'src/pipeline.ts::runPipeline',
        name: 'runPipeline',
        kind: 'function',
        path: 'src/pipeline.ts',
        depth: 1,
      },
    ]);
    assert.deepEqual(first.structural_context.downstream, [
      {
        target: 'src/pipeline.ts::extractRelationships',
        name: 'extractRelationships',
        kind: 'function',
        path: 'src/pipeline.ts',
        depth: 1,
      },
      {
        target: 'src/pipeline.ts::persistResults',
        name: 'persistResults',
        kind: 'function',
        path: 'src/pipeline.ts',
        depth: 2,
      },
    ]);
    const allTargets = [
      ...first.structural_context.upstream,
      ...first.structural_context.downstream,
      ...first.structural_context.related,
    ].map((neighbor) => neighbor.target);
    assert.equal(new Set(allTargets).size, allTargets.length);
    assert.ok(!allTargets.includes('src/pipeline.ts::unrelatedWork'));
    assert.ok(!allTargets.includes('src/pipeline.ts::finalSink'));
    assert.ok(first.structural_context.upstream.every((neighbor) => neighbor.depth <= 2));
    assert.ok(first.structural_context.downstream.every((neighbor) => neighbor.depth <= 2));
    const module = service.get('src/pipeline.ts::<module>') as {
      relationships: Array<{ kind: string; target: string }>;
      structural_context: { related: Array<{ target: string; relationship: string; direction: string }> };
    };
    assert.ok(
      module.relationships.some((edge) => edge.kind === 'imports' && edge.target === 'src/dependency.ts::dependency0'),
    );
    assert.equal(module.structural_context.related.length, 4);
    assert.deepEqual(
      module.structural_context.related.map((neighbor) => neighbor.target),
      [
        'src/dependency.ts::dependency0',
        'src/dependency.ts::dependency1',
        'src/dependency.ts::dependency2',
        'src/dependency.ts::dependency3',
      ],
    );
    assert.ok(
      module.structural_context.related.every(
        (neighbor) => neighbor.relationship === 'imports' && neighbor.direction === 'outgoing',
      ),
    );
    const crowded = service.get('src/pipeline.ts::crowded') as {
      structural_context: {
        upstream: Array<{ target: string; depth: number }>;
        downstream: Array<{ target: string; depth: number }>;
      };
    };
    assert.equal(crowded.structural_context.upstream.length, 6);
    assert.equal(crowded.structural_context.downstream.length, 6);
    assert.ok(crowded.structural_context.upstream.every((neighbor) => neighbor.depth === 1));
    assert.ok(crowded.structural_context.downstream.every((neighbor) => neighbor.depth === 1));
    assert.deepEqual(
      (
        service.get('src/pipeline.ts::isolated') as {
          structural_context: { upstream: unknown[]; downstream: unknown[]; related: unknown[] };
        }
      ).structural_context,
      { upstream: [], downstream: [], related: [] },
    );
    db.close();
  } finally {
    removeFixtureRepository(root);
    rmSync(directory, { recursive: true, force: true });
  }
});
