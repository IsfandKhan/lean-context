import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import { detectRepository } from '../git/repository.js';
import { indexRepository } from '../indexer/index-repository.js';
import { openDatabase } from '../storage/database.js';
import { createFixtureRepository, removeFixtureRepository } from './fixtures.js';

const cli = fileURLToPath(new URL('../apps/cli/main.js', import.meta.url));
const timeout = <T>(operation: Promise<T>, milliseconds = 5000): Promise<T> =>
  Promise.race([
    operation,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`MCP test exceeded ${milliseconds}ms`)), milliseconds),
    ),
  ]);
test('real lean-context mcp command serves all tools and terminates cleanly', async () => {
  const root = createFixtureRepository();
  const dir = mkdtempSync(join(tmpdir(), 'lean-context-mcp-'));
  let transport: StdioClientTransport | undefined;
  try {
    const dbPath = join(dir, 'index.db');
    const db = openDatabase(dbPath);
    indexRepository(db, detectRepository(root));
    db.close();
    transport = new StdioClientTransport({
      command: process.execPath,
      args: [cli, 'mcp'],
      cwd: root,
      env: { ...process.env, LEAN_CONTEXT_DB_PATH: dbPath } as Record<string, string>,
      stderr: 'pipe',
    });
    const client = new Client({ name: 'test', version: '1' });
    await timeout(client.connect(transport));
    const tools = await timeout(client.listTools());
    assert.deepEqual(tools.tools.map((tool) => tool.name).sort(), [
      'context_get',
      'context_overview',
      'context_search',
      'context_source',
    ]);
    const overview = await timeout(client.callTool({ name: 'context_overview', arguments: {} }));
    assert.notEqual(overview.isError, true);
    const search = await timeout(client.callTool({ name: 'context_search', arguments: { query: 'capture' } }));
    const content = search.content as Array<{ type: string; text?: string }>;
    const text = content[0]?.type === 'text' ? (content[0].text ?? '') : '';
    const target = JSON.parse(text).results[0].target as string;
    assert.notEqual((await timeout(client.callTool({ name: 'context_get', arguments: { target } }))).isError, true);
    assert.notEqual(
      (await timeout(client.callTool({ name: 'context_source', arguments: { target, max_tokens: 2 } }))).isError,
      true,
    );
    assert.equal(
      (await timeout(client.callTool({ name: 'context_source', arguments: { target: 'missing' } }))).isError,
      true,
    );
    assert.equal((await timeout(client.callTool({ name: 'context_search', arguments: {} }))).isError, true);
    assert.equal(
      (await timeout(client.callTool({ name: 'context_search', arguments: { query: 'capture', scope: '   ' } })))
        .isError,
      true,
    );
    assert.notEqual(
      (
        await timeout(
          client.callTool({ name: 'context_search', arguments: { query: 'capture', scope: 'src/payment' } }),
        )
      ).isError,
      true,
    );
    assert.notEqual((await timeout(client.callTool({ name: 'context_overview', arguments: {} }))).isError, true);
    await timeout(client.close());
    assert.equal(transport.pid, null);
  } finally {
    await transport?.close();
    removeFixtureRepository(root);
    rmSync(dir, { recursive: true, force: true });
  }
});
