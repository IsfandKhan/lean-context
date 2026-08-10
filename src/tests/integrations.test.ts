import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { connectClient, disconnectClient } from '../integrations/connect.js';
import { createFixtureRepository, removeFixtureRepository } from './fixtures.js';

test('agent connection is idempotent and preserves unrelated configuration', () => {
  const root = createFixtureRepository();
  try {
    writeFileSync(join(root, '.mcp.json'), JSON.stringify({ mcpServers: { other: { command: 'other' } } }));
    connectClient('claude', root);
    connectClient('claude', root);
    const claude = JSON.parse(readFileSync(join(root, '.mcp.json'), 'utf8'));
    assert.equal(claude.mcpServers.other.command, 'other');
    assert.equal(claude.mcpServers['lean-context'].command, 'lean-context');
    disconnectClient('claude', root);
    assert.equal(JSON.parse(readFileSync(join(root, '.mcp.json'), 'utf8')).mcpServers['lean-context'], undefined);
    const codexDirectory = join(root, '.codex');
    mkdirSync(codexDirectory, { recursive: true });
    writeFileSync(join(codexDirectory, 'config.toml'), '[other]\nvalue = "preserve"\n');
    connectClient('codex', root);
    connectClient('codex', root);
    const codex = readFileSync(join(root, '.codex', 'config.toml'), 'utf8');
    assert.equal((codex.match(/\[mcp_servers\.lean-context\]/g) ?? []).length, 1);
    disconnectClient('codex', root);
    assert.ok(readFileSync(join(root, '.codex', 'config.toml'), 'utf8').includes('[other]'));
  } finally {
    removeFixtureRepository(root);
  }
});
