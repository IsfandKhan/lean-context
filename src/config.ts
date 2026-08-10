import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export function databasePath(environment = process.env, cwd = process.cwd()): string {
  const envPath = resolve(cwd, '.env');
  const fileValues = existsSync(envPath) ? parseDotEnv(readFileSync(envPath, 'utf8')) : {};
  const configured = environment.LEAN_CONTEXT_DB_PATH ?? fileValues.LEAN_CONTEXT_DB_PATH;
  if (!configured)
    throw new Error('LEAN_CONTEXT_DB_PATH is required. Copy .env.example to .env and set an absolute database path.');
  if (!configured.startsWith('/')) throw new Error('LEAN_CONTEXT_DB_PATH must be an absolute path.');
  return configured;
}

function parseDotEnv(contents: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of contents.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match?.[1] && match[2]) values[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
  return values;
}
