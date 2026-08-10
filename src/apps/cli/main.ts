#!/usr/bin/env node
import { databasePath } from '../../config.js';
import { detectRepository } from '../../git/repository.js';
import { indexRepository } from '../../indexer/index-repository.js';
import { connectClient, disconnectClient } from '../../integrations/connect.js';
import { openDatabase } from '../../storage/database.js';

const [command, ...args] = process.argv.slice(2);

try {
  switch (command) {
    case 'init':
    case 'reindex':
      runIndex(args[0]);
      break;
    case 'status':
      runStatus(args[0]);
      break;
    case 'mcp':
      await import('../mcp/main.js');
      break;
    case 'connect':
      runConnection(args[0], false, args[1]);
      break;
    case 'disconnect':
      runConnection(args[0], true, args[1]);
      break;
    case 'help':
    case '--help':
    case '-h':
    case undefined:
      printHelp();
      break;
    default:
      throw new Error(`Unknown command: ${command}`);
  }
} catch (error) {
  console.error(`Lean Context: ${(error as Error).message}`);
  process.exitCode = 1;
}

function runConnection(client: string | undefined, disconnect: boolean, path?: string): void {
  if (client !== 'claude' && client !== 'codex') throw new Error('Choose client: claude or codex.');
  const repository = detectRepository(path);
  const changed = disconnect
    ? disconnectClient(client, repository.rootPath)
    : connectClient(client, repository.rootPath);
  console.log(
    changed.length
      ? `${disconnect ? 'Updated' : 'Connected'} ${client}:\n${changed.join('\n')}`
      : `No Lean Context ${client} configuration found to change.`,
  );
}

function runIndex(path?: string): void {
  const repository = detectRepository(path);
  const db = openDatabase(databasePath());
  try {
    const result = indexRepository(db, repository);
    console.log(`Indexed ${result.files} files, ${result.symbols} symbols, and ${result.relationships} relationships.`);
    console.log(`Repository: ${repository.rootPath}`);
  } finally {
    db.close();
  }
}

function runStatus(path?: string): void {
  const repository = detectRepository(path);
  const db = openDatabase(databasePath());
  try {
    const row = db
      .prepare(
        `
      SELECT r.head_sha, r.updated_at, COUNT(DISTINCT f.id) AS files, COUNT(DISTINCT s.id) AS symbols, COUNT(DISTINCT rel.id) AS relationships
      FROM repositories r
      LEFT JOIN files f ON f.repository_id = r.id
      LEFT JOIN symbols s ON s.file_id = f.id
      LEFT JOIN relationships rel ON rel.repository_id = r.id
      WHERE r.identity_key = ?
      GROUP BY r.id
    `,
      )
      .get(repository.identityKey) as
      | { head_sha: string | null; updated_at: string; files: number; symbols: number; relationships: number }
      | undefined;
    if (!row) throw new Error('Repository is not indexed. Run lean-context init first.');
    console.log(`Repository: ${repository.rootPath}`);
    console.log(`HEAD: ${row.head_sha ?? 'unborn'}`);
    console.log(`Indexed: ${row.files} files, ${row.symbols} symbols, ${row.relationships} relationships`);
    console.log(`Updated: ${row.updated_at}`);
  } finally {
    db.close();
  }
}

function printHelp(): void {
  console.log(
    `Lean Context Phase A\n\nCommands:\n  lean-context init [path]     Index a Git repository\n  lean-context reindex [path]  Rebuild its deterministic index\n  lean-context status [path]   Show index status`,
  );
}
