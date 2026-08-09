import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export const SCHEMA_VERSION = 1;

export function openDatabase(databasePath: string): DatabaseSync {
  mkdirSync(dirname(databasePath), { recursive: true });
  const db = new DatabaseSync(databasePath);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
  migrate(db);
  return db;
}

export function migrate(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
  const applied = db.prepare("SELECT 1 FROM schema_migrations WHERE version = ?").get(SCHEMA_VERSION);
  if (applied) return;

  db.exec(`
    CREATE TABLE repositories (
      id TEXT PRIMARY KEY,
      identity_key TEXT NOT NULL UNIQUE,
      canonical_path TEXT NOT NULL UNIQUE,
      git_dir TEXT NOT NULL,
      head_sha TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE files (
      id TEXT PRIMARY KEY,
      repository_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
      repo_path TEXT NOT NULL,
      language TEXT NOT NULL CHECK(language IN ('typescript', 'javascript')),
      content_hash TEXT NOT NULL,
      token_count INTEGER NOT NULL CHECK(token_count >= 0),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(repository_id, repo_path)
    );

    CREATE TABLE symbols (
      id TEXT PRIMARY KEY,
      file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      stable_key TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      start_line INTEGER NOT NULL,
      end_line INTEGER NOT NULL,
      signature TEXT NOT NULL,
      summary TEXT NOT NULL,
      exported INTEGER NOT NULL CHECK(exported IN (0, 1)),
      UNIQUE(file_id, stable_key)
    );

    CREATE TABLE relationships (
      id TEXT PRIMARY KEY,
      repository_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
      from_symbol_id TEXT NOT NULL REFERENCES symbols(id) ON DELETE CASCADE,
      to_symbol_id TEXT NOT NULL REFERENCES symbols(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('imports', 'exports', 'extends', 'implements', 'calls')),
      confidence REAL NOT NULL CHECK(confidence >= 0 AND confidence <= 1),
      UNIQUE(from_symbol_id, to_symbol_id, kind)
    );

    CREATE TABLE context_receipts (
      id TEXT PRIMARY KEY,
      repository_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
      tool_name TEXT NOT NULL,
      target TEXT,
      delivered_tokens INTEGER NOT NULL CHECK(delivered_tokens >= 0),
      source_equivalent_tokens INTEGER,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX files_repository_path_idx ON files(repository_id, repo_path);
    CREATE INDEX symbols_file_idx ON symbols(file_id);
    CREATE INDEX symbols_stable_key_idx ON symbols(stable_key);
    CREATE INDEX relationships_from_idx ON relationships(from_symbol_id);
    CREATE INDEX relationships_to_idx ON relationships(to_symbol_id);
    CREATE INDEX receipts_repository_created_idx ON context_receipts(repository_id, created_at);

    CREATE VIRTUAL TABLE symbol_search USING fts5(
      stable_key, name, signature, summary, repo_path UNINDEXED, repository_id UNINDEXED
    );
  `);
  db.prepare("INSERT INTO schema_migrations(version) VALUES (?)").run(SCHEMA_VERSION);
}
