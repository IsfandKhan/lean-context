import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

import { databasePath } from '../config.js';
import { detectRepository } from '../git/repository.js';
import { openDatabase } from '../storage/database.js';
import { LIMITS } from './limits.js';

type RepoRow = { id: string; canonical_path: string; identity_key: string; head_sha: string | null };
type SymbolRow = {
  stable_key: string;
  name: string;
  kind: string;
  start_line: number;
  end_line: number;
  signature: string;
  summary: string;
  exported: number;
  repo_path: string;
  token_count: number;
};
type RelationshipRow = { kind: string; target: string };
type StructuralNeighbor = { target: string; name: string; kind: string; path: string; depth: number };
type RelatedNeighbor = {
  target: string;
  name: string;
  kind: string;
  path: string;
  relationship: string;
  direction: 'incoming' | 'outgoing';
};

export class RetrievalService {
  static forCurrentRepository(): RetrievalService {
    const repo = detectRepository();
    const db = openDatabase(databasePath());
    const row = db
      .prepare('SELECT id, canonical_path, identity_key, head_sha FROM repositories WHERE identity_key = ?')
      .get(repo.identityKey) as RepoRow | undefined;
    if (!row) {
      db.close();
      throw new Error('Repository is not indexed. Run lean-context init first.');
    }
    return new RetrievalService(db, row);
  }
  constructor(
    private readonly db: DatabaseSync,
    private readonly repo: RepoRow,
  ) {}
  close(): void {
    this.db.close();
  }
  recordReceipt(
    tool: string,
    target: string | undefined,
    deliveredTokens: number,
    sourceEquivalentTokens?: number,
  ): void {
    this.db
      .prepare(
        'INSERT INTO context_receipts(id,repository_id,tool_name,target,delivered_tokens,source_equivalent_tokens) VALUES (lower(hex(randomblob(16))),?,?,?,?,?)',
      )
      .run(this.repo.id, tool, target ?? null, deliveredTokens, sourceEquivalentTokens ?? null);
  }
  overview(): Record<string, unknown> {
    const counts = this.db
      .prepare(
        `SELECT COUNT(DISTINCT f.id) files, COUNT(DISTINCT s.id) symbols FROM files f LEFT JOIN symbols s ON s.file_id=f.id WHERE f.repository_id=?`,
      )
      .get(this.repo.id) as { files: number; symbols: number };
    const kinds = this.db
      .prepare('SELECT kind, COUNT(*) count FROM relationships WHERE repository_id=? GROUP BY kind')
      .all(this.repo.id) as Array<{ kind: string; count: number }>;
    const dirs = this.db.prepare('SELECT repo_path FROM files WHERE repository_id=?').all(this.repo.id) as Array<{
      repo_path: string;
    }>;
    const modules = [...new Set(dirs.map(({ repo_path }) => repo_path.split('/')[0]).filter(Boolean))].slice(0, 10);
    return {
      repository: basename(this.repo.canonical_path),
      path: this.repo.canonical_path,
      identity: this.repo.identity_key,
      branch: git(this.repo.canonical_path, ['branch', '--show-current']),
      head: this.repo.head_sha,
      indexed: counts,
      relationships: Object.fromEntries(kinds.map((row) => [row.kind, row.count])),
      modules,
      hints: packageHints(this.repo.canonical_path),
      status: 'indexed',
    };
  }
  search(query: string, scope?: string, limit: number = LIMITS.defaultSearchResults): Record<string, unknown> {
    const bounded = Math.max(1, Math.min(limit, LIMITS.maxSearchResults));
    const terms = query.match(/[A-Za-z0-9_@/.-]+/g)?.filter((term) => term.length > 1) ?? [];
    const fts = terms.length ? terms.map((term) => `"${term.replaceAll('"', '')}"`).join(' OR ') : '*';
    let rows: SymbolRow[] = [];
    try {
      rows = this.db
        .prepare(
          `SELECT s.stable_key,s.name,s.kind,s.start_line,s.end_line,s.signature,s.summary,s.exported,f.repo_path,f.token_count FROM symbol_search ss JOIN symbols s ON s.stable_key=ss.stable_key JOIN files f ON f.id=s.file_id WHERE ss.repository_id=? AND symbol_search MATCH ? ${scope ? 'AND f.repo_path LIKE ?' : ''} ORDER BY bm25(symbol_search), s.name LIMIT ?`,
        )
        .all(...(scope ? [this.repo.id, fts, `%${scope}%`, bounded] : [this.repo.id, fts, bounded])) as SymbolRow[];
    } catch {
      /* fall through */
    }
    if (!rows.length)
      rows = this.db
        .prepare(
          `SELECT s.stable_key,s.name,s.kind,s.start_line,s.end_line,s.signature,s.summary,s.exported,f.repo_path,f.token_count FROM symbols s JOIN files f ON f.id=s.file_id WHERE f.repository_id=? AND (s.name LIKE ? OR s.stable_key LIKE ? OR f.repo_path LIKE ?) ${scope ? 'AND f.repo_path LIKE ?' : ''} ORDER BY CASE WHEN s.name=? THEN 0 ELSE 1 END, s.name LIMIT ?`,
        )
        .all(
          ...(scope
            ? [this.repo.id, `%${query}%`, `%${query}%`, `%${query}%`, `%${scope}%`, query, bounded]
            : [this.repo.id, `%${query}%`, `%${query}%`, `%${query}%`, query, bounded]),
        ) as SymbolRow[];
    return {
      query,
      results: rows.map((row) => ({
        target: row.stable_key,
        name: row.name,
        kind: row.kind,
        path: row.repo_path,
        signature: row.signature.slice(0, 180),
        description: row.summary,
        reason:
          row.name === query
            ? 'exact symbol match'
            : row.stable_key.includes(query)
              ? 'qualified/path match'
              : 'lexical match',
        relationship_counts: this.relationshipCounts(row.stable_key),
      })),
    };
  }
  get(target: string): Record<string, unknown> {
    const symbol = this.symbol(target);
    const id = this.db.prepare('SELECT id FROM symbols WHERE stable_key=?').get(target) as { id: string };
    const edges = this.db
      .prepare(
        `SELECT r.kind, other.stable_key target FROM relationships r JOIN symbols other ON other.id=CASE WHEN r.from_symbol_id=? THEN r.to_symbol_id ELSE r.from_symbol_id END WHERE r.from_symbol_id=? OR r.to_symbol_id=? ORDER BY r.kind, other.stable_key LIMIT ?`,
      )
      .all(id.id, id.id, id.id, LIMITS.graphNeighbors) as RelationshipRow[];
    const sourceText = readFileSync(join(this.repo.canonical_path, symbol.repo_path), 'utf8')
      .split(/\r?\n/)
      .slice(symbol.start_line - 1, symbol.end_line)
      .join('\n');
    return {
      target: symbol.stable_key,
      name: symbol.name,
      kind: symbol.kind,
      path: symbol.repo_path,
      signature: symbol.signature,
      description: symbol.summary,
      exported: Boolean(symbol.exported),
      lines: [symbol.start_line, symbol.end_line],
      relationships: edges,
      structural_context: this.structuralContext(id.id),
      source_equivalent_tokens: tokens(sourceText),
    };
  }
  source(target: string, maxTokens: number = LIMITS.defaultSourceTokens, cursor?: string): Record<string, unknown> {
    const symbol = this.symbol(target);
    if (symbol.kind === 'module') throw new Error('context_source requires a concrete symbol, not a module target.');
    const budget = Math.max(1, Math.min(maxTokens, LIMITS.maxSourceTokens));
    const text = readFileSync(join(this.repo.canonical_path, symbol.repo_path), 'utf8')
      .split(/\r?\n/)
      .slice(symbol.start_line - 1, symbol.end_line)
      .join('\n');
    const offset = cursor ? decodeCursor(cursor, target) : 0;
    const maxChars = budget * 4;
    const chunk = text.slice(offset, offset + maxChars);
    const nextOffset = offset + chunk.length;
    return {
      target,
      path: symbol.repo_path,
      lines: [symbol.start_line, symbol.end_line],
      source: chunk,
      delivered_tokens: tokens(chunk),
      source_equivalent_tokens: tokens(text),
      next_cursor: nextOffset < text.length ? encodeCursor(target, nextOffset) : undefined,
    };
  }
  private symbol(target: string): SymbolRow {
    const row = this.db
      .prepare(
        'SELECT s.stable_key,s.name,s.kind,s.start_line,s.end_line,s.signature,s.summary,s.exported,f.repo_path,f.token_count FROM symbols s JOIN files f ON f.id=s.file_id WHERE s.stable_key=? AND f.repository_id=?',
      )
      .get(target, this.repo.id) as SymbolRow | undefined;
    if (!row) throw new Error(`Unknown indexed target: ${target}`);
    return row;
  }
  private relationshipCounts(target: string): { incoming: number; outgoing: number } {
    const counts = this.db
      .prepare(
        `SELECT SUM(r.to_symbol_id = s.id) incoming, SUM(r.from_symbol_id = s.id) outgoing FROM symbols s LEFT JOIN relationships r ON r.from_symbol_id = s.id OR r.to_symbol_id = s.id JOIN files f ON f.id = s.file_id WHERE s.stable_key = ? AND f.repository_id = ?`,
      )
      .get(target, this.repo.id) as { incoming: number | null; outgoing: number | null };
    return { incoming: counts.incoming ?? 0, outgoing: counts.outgoing ?? 0 };
  }
  private structuralContext(symbolId: string): {
    upstream: StructuralNeighbor[];
    downstream: StructuralNeighbor[];
    related: RelatedNeighbor[];
  } {
    const upstream = this.callNeighborhood(symbolId, 'incoming');
    const downstream = this.callNeighborhood(
      symbolId,
      'outgoing',
      new Set(upstream.map((neighbor) => neighbor.target)),
    );
    return {
      upstream,
      downstream,
      related: this.relatedNeighbors(
        symbolId,
        new Set([...upstream, ...downstream].map((neighbor) => neighbor.target)),
      ),
    };
  }
  private callNeighborhood(
    symbolId: string,
    direction: 'incoming' | 'outgoing',
    excluded = new Set<string>(),
  ): StructuralNeighbor[] {
    const visited = new Set([symbolId]);
    const queue: Array<{ id: string; depth: number }> = [{ id: symbolId, depth: 0 }];
    const neighbors: StructuralNeighbor[] = [];
    const edgeColumn = direction === 'incoming' ? 'r.to_symbol_id' : 'r.from_symbol_id';
    const otherColumn = direction === 'incoming' ? 'r.from_symbol_id' : 'r.to_symbol_id';
    const find = this.db.prepare(`
      SELECT other.id, other.stable_key target, other.name, other.kind, file.repo_path path
      FROM relationships r
      JOIN symbols other ON other.id = ${otherColumn}
      JOIN files file ON file.id = other.file_id
      WHERE r.repository_id = ? AND ${edgeColumn} = ? AND r.kind = 'calls'
      ORDER BY other.stable_key
    `);
    for (let cursor = 0; cursor < queue.length && neighbors.length < LIMITS.structuralNeighbors; cursor += 1) {
      const current = queue[cursor];
      if (!current || current.depth >= LIMITS.structuralDepth) continue;
      const rows = find.all(this.repo.id, current.id) as Array<StructuralNeighbor & { id: string }>;
      for (const row of rows) {
        if (visited.has(row.id) || excluded.has(row.target)) continue;
        visited.add(row.id);
        const neighbor = {
          target: row.target,
          name: row.name,
          kind: row.kind,
          path: row.path,
          depth: current.depth + 1,
        };
        neighbors.push(neighbor);
        if (neighbor.depth < LIMITS.structuralDepth) queue.push({ id: row.id, depth: neighbor.depth });
        if (neighbors.length === LIMITS.structuralNeighbors) break;
      }
    }
    return neighbors;
  }
  private relatedNeighbors(symbolId: string, excluded: Set<string>): RelatedNeighbor[] {
    const rows = this.db
      .prepare(
        `
      SELECT r.kind relationship, CASE WHEN r.from_symbol_id = ? THEN 'outgoing' ELSE 'incoming' END direction,
        other.stable_key target, other.name, other.kind, file.repo_path path
      FROM relationships r
      JOIN symbols other ON other.id = CASE WHEN r.from_symbol_id = ? THEN r.to_symbol_id ELSE r.from_symbol_id END
      JOIN files file ON file.id = other.file_id
      WHERE r.repository_id = ? AND (r.from_symbol_id = ? OR r.to_symbol_id = ?) AND r.kind != 'calls'
      ORDER BY r.kind, other.stable_key, direction
      LIMIT ?
    `,
      )
      .all(
        symbolId,
        symbolId,
        this.repo.id,
        symbolId,
        symbolId,
        LIMITS.relatedNeighbors + excluded.size,
      ) as RelatedNeighbor[];
    const seen = new Set(excluded);
    return rows
      .filter((row) => !seen.has(row.target) && (seen.add(row.target), true))
      .slice(0, LIMITS.relatedNeighbors);
  }
}
export function tokens(text: string): number {
  return Math.ceil(text.length / 4);
}
function encodeCursor(target: string, offset: number): string {
  return Buffer.from(JSON.stringify({ target, offset })).toString('base64url');
}
function decodeCursor(cursor: string, target: string): number {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { target: string; offset: number };
    if (parsed.target !== target || !Number.isInteger(parsed.offset) || parsed.offset < 0) throw new Error();
    return parsed.offset;
  } catch {
    throw new Error('Invalid source continuation cursor.');
  }
}
function git(cwd: string, args: string[]): string | null {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch {
    return null;
  }
}
function packageHints(root: string): string[] {
  const path = join(root, 'package.json');
  if (!existsSync(path)) return [];
  try {
    const pkg = JSON.parse(readFileSync(path, 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const dependencies = { ...pkg.dependencies, ...pkg.devDependencies };
    const hints: Array<[string, string]> = [
      ['@nestjs/core', 'NestJS'],
      ['next', 'Next.js'],
      ['react', 'React'],
      ['@angular/core', 'Angular'],
      ['typescript', 'TypeScript'],
    ];
    return hints.filter(([name]) => Boolean(dependencies[name])).map(([, hint]) => hint);
  } catch {
    return [];
  }
}
