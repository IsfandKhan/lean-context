import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

import type { IndexResult, RepositoryInfo } from '../core/types.js';
import { discoverSourceFiles } from './files.js';
import { extractTypeScriptProject } from './typescript.js';

export function indexRepository(db: DatabaseSync, repository: RepositoryInfo): IndexResult {
  const sourcePaths = discoverSourceFiles(repository.rootPath);
  const extractions = extractTypeScriptProject(repository.rootPath, sourcePaths);
  const repositoryId = upsertRepository(db, repository);
  const symbolIds = new Map<string, string>();

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM symbol_search WHERE repository_id = ?').run(repositoryId);
    db.prepare('DELETE FROM files WHERE repository_id = ?').run(repositoryId);

    const insertFile = db.prepare(`
      INSERT INTO files(id, repository_id, repo_path, language, content_hash, token_count)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const insertSymbol = db.prepare(`
      INSERT INTO symbols(id, file_id, stable_key, name, kind, start_line, end_line, signature, summary, exported)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertSearch = db.prepare(`
      INSERT INTO symbol_search(rowid, stable_key, name, signature, summary, repo_path, repository_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    let searchRow = 1;
    for (const extraction of extractions) {
      assertUniqueStableKeys(extraction.file.path, extraction.symbols);
      const fileId = randomUUID();
      insertFile.run(
        fileId,
        repositoryId,
        extraction.file.path,
        extraction.file.language,
        extraction.file.contentHash,
        extraction.file.tokenCount,
      );
      for (const symbol of extraction.symbols) {
        const symbolId = randomUUID();
        symbolIds.set(symbol.stableKey, symbolId);
        insertSymbol.run(
          symbolId,
          fileId,
          symbol.stableKey,
          symbol.name,
          symbol.kind,
          symbol.startLine,
          symbol.endLine,
          symbol.signature,
          symbol.summary,
          symbol.exported ? 1 : 0,
        );
        insertSearch.run(
          searchRow++,
          symbol.stableKey,
          symbol.name,
          symbol.signature,
          symbol.summary,
          extraction.file.path,
          repositoryId,
        );
      }
    }
    const insertRelationship = db.prepare(`
      INSERT OR IGNORE INTO relationships(id, repository_id, from_symbol_id, to_symbol_id, kind, confidence)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    let relationships = 0;
    for (const extraction of extractions)
      for (const relationship of extraction.relationships) {
        const fromId = symbolIds.get(relationship.fromStableKey);
        const toId = symbolIds.get(relationship.toStableKey);
        if (fromId && toId) {
          const outcome = insertRelationship.run(
            randomUUID(),
            repositoryId,
            fromId,
            toId,
            relationship.kind,
            relationship.confidence,
          );
          relationships += Number(outcome.changes);
        }
      }
    db.prepare('UPDATE repositories SET head_sha = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(
      repository.headSha,
      repositoryId,
    );
    db.exec('COMMIT');
    return { repositoryId, files: extractions.length, symbols: symbolIds.size, relationships };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function assertUniqueStableKeys(
  filePath: string,
  symbols: Array<{ stableKey: string; kind: string; signature: string; startLine: number; endLine: number }>,
): void {
  const seen = new Map<string, typeof symbols>();
  for (const symbol of symbols) {
    const matches = seen.get(symbol.stableKey) ?? [];
    matches.push(symbol);
    seen.set(symbol.stableKey, matches);
  }
  for (const [stableKey, matches] of seen) {
    if (matches.length > 1) {
      const metadata = matches.map((symbol) => ({
        stableKey,
        kind: symbol.kind,
        qualifiedName: stableKey.split('::')[1],
        signature: symbol.signature,
        lines: `${symbol.startLine}-${symbol.endLine}`,
      }));
      throw new Error(
        `Duplicate extracted stable key in ${filePath}: ${stableKey}\n${JSON.stringify(metadata, null, 2)}`,
      );
    }
  }
}

function upsertRepository(db: DatabaseSync, repository: RepositoryInfo): string {
  const existing = db.prepare('SELECT id FROM repositories WHERE identity_key = ?').get(repository.identityKey) as
    { id: string } | undefined;
  if (existing) {
    db.prepare(
      `UPDATE repositories SET canonical_path = ?, git_dir = ?, head_sha = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    ).run(repository.rootPath, repository.gitDir, repository.headSha, existing.id);
    return existing.id;
  }
  const id = randomUUID();
  db.prepare(
    `INSERT INTO repositories(id, identity_key, canonical_path, git_dir, head_sha) VALUES (?, ?, ?, ?, ?)`,
  ).run(id, repository.identityKey, repository.rootPath, repository.gitDir, repository.headSha);
  return id;
}
