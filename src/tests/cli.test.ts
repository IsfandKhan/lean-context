import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createFixtureRepository, removeFixtureRepository } from './fixtures.js';

const cliPath = fileURLToPath(new URL('../apps/cli/main.js', import.meta.url));

test('init and status commands operate on a Git checkout', () => {
  const repositoryRoot = createFixtureRepository();
  const databaseDirectory = mkdtempSync(join(tmpdir(), 'lean-context-cli-'));
  try {
    const environment = { ...process.env, LEAN_CONTEXT_DB_PATH: join(databaseDirectory, 'lean-context.db') };
    const init = execFileSync(process.execPath, [cliPath, 'init', repositoryRoot], {
      cwd: repositoryRoot,
      env: environment,
      encoding: 'utf8',
    });
    assert.match(init, /Indexed 4 files/);
    const status = execFileSync(process.execPath, [cliPath, 'status', repositoryRoot], {
      cwd: repositoryRoot,
      env: environment,
      encoding: 'utf8',
    });
    assert.match(status, /Indexed: 4 files/);
  } finally {
    removeFixtureRepository(repositoryRoot);
    rmSync(databaseDirectory, { recursive: true, force: true });
  }
});
