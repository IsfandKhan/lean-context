import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { indexRepository } from '../indexer/index-repository.js';
import { RetrievalService } from '../retrieval/service.js';
import { openDatabase } from '../storage/database.js';

type Case = {
  id: string;
  fixture: string;
  category: string;
  query: string;
  required: string[];
  alternatives: string[];
};
const root = process.cwd();
const dataset = JSON.parse(readFileSync(join(root, 'benchmarks/retrieval-v1.json'), 'utf8')) as {
  version: string;
  fixture_revision: string;
  cases: Case[];
};
const results: Array<{ id: string; fixture: string; lean: string[]; native: string[]; relevant: string[] }> = [];
for (const fixture of [...new Set(dataset.cases.map((c) => c.fixture))]) {
  const path = join(root, 'benchmarks/fixtures', fixture);
  const dir = mkdtempSync(join(tmpdir(), 'lean-benchmark-'));
  const db = openDatabase(join(dir, 'index.db'));
  const indexed = indexRepository(db, {
    rootPath: path,
    gitDir: path,
    identityKey: `benchmark:${fixture}`,
    headSha: dataset.fixture_revision,
  });
  const repo = db
    .prepare('SELECT id,canonical_path,identity_key,head_sha FROM repositories WHERE id=?')
    .get(indexed.repositoryId) as { id: string; canonical_path: string; identity_key: string; head_sha: string | null };
  const service = new RetrievalService(db, repo);
  for (const c of dataset.cases.filter((c) => c.fixture === fixture)) {
    const lean = (service.search(c.query) as { results: Array<{ target: string }> }).results.map((x) => x.target);
    results.push({
      id: c.id,
      fixture,
      lean,
      native: nativeSearch(db, indexed.repositoryId, c.query),
      relevant: [...c.required, ...c.alternatives],
    });
  }
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
const metric = (field: 'lean' | 'native') => {
  const per = results.map((r) => {
    const ranks = r[field].map((x, i) => (r.relevant.includes(x) ? i + 1 : 0)).filter(Boolean);
    return {
      hit: ranks.length > 0,
      precision: r[field].filter((x) => r.relevant.includes(x)).length / 5,
      mrr: ranks.length ? 1 / (ranks[0] ?? 1) : 0,
      recall: r.relevant.filter((x) => r[field].includes(x)).length / r.relevant.length,
      top1: r[field][0] !== undefined && r.relevant.includes(r[field][0]),
    };
  });
  return {
    recallAt5: avg(per.map((x) => x.recall)),
    precisionAt5: avg(per.map((x) => x.precision)),
    mrr: avg(per.map((x) => x.mrr)),
    hitRate: avg(per.map((x) => Number(x.hit))),
    top1: avg(per.map((x) => Number(x.top1))),
  };
};
console.log(
  JSON.stringify(
    {
      version: dataset.version,
      fixture_revision: dataset.fixture_revision,
      cases: results,
      lean_context: metric('lean'),
      native_baseline: metric('native'),
    },
    null,
    2,
  ),
);
function nativeSearch(db: ReturnType<typeof openDatabase>, repo: string, query: string): string[] {
  const terms = query.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return (
    db
      .prepare(
        'SELECT s.stable_key,s.name,s.signature,f.repo_path FROM symbols s JOIN files f ON f.id=s.file_id WHERE f.repository_id=?',
      )
      .all(repo) as Array<{ stable_key: string; name: string; signature: string; repo_path: string }>
  )
    .map((row) => ({
      ...row,
      score: terms.reduce(
        (sum, term) => sum + Number(`${row.name} ${row.signature} ${row.repo_path}`.toLowerCase().includes(term)),
        0,
      ),
    }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || a.stable_key.localeCompare(b.stable_key))
    .slice(0, 5)
    .map((row) => row.stable_key);
}
function avg(values: number[]): number {
  return Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 1000) / 1000;
}
