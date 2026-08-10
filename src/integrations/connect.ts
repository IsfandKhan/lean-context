import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type Client = 'claude' | 'codex';
export function connectClient(client: Client, root: string): string[] {
  if (client === 'claude') return connectClaude(root);
  return connectCodex(root);
}
export function disconnectClient(client: Client, root: string): string[] {
  if (client === 'claude') return disconnectClaude(root);
  return disconnectCodex(root);
}
const server = { command: 'lean-context', args: ['mcp'] };
function connectClaude(root: string): string[] {
  const path = join(root, '.mcp.json');
  const data = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
  data.mcpServers ??= {};
  data.mcpServers['lean-context'] = server;
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
  return [path, guidance(root, 'CLAUDE.md')];
}
function disconnectClaude(root: string): string[] {
  const path = join(root, '.mcp.json');
  if (!existsSync(path)) return [];
  const data = JSON.parse(readFileSync(path, 'utf8'));
  if (!data.mcpServers?.['lean-context']) return [];
  delete data.mcpServers['lean-context'];
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
  return [path];
}
function connectCodex(root: string): string[] {
  const dir = join(root, '.codex');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'config.toml');
  const marker = '[mcp_servers.lean-context]';
  const old = existsSync(path) ? readFileSync(path, 'utf8') : '';
  if (!old.includes(marker))
    writeFileSync(
      path,
      `${old}${old && !old.endsWith('\n') ? '\n' : ''}${marker}\ncommand = \"lean-context\"\nargs = [\"mcp\"]\n`,
    );
  return [path, guidance(root, 'AGENTS.md')];
}
function disconnectCodex(root: string): string[] {
  const path = join(root, '.codex', 'config.toml');
  if (!existsSync(path)) return [];
  const old = readFileSync(path, 'utf8');
  const next = old.replace(/\n?\[mcp_servers\.lean-context\]\ncommand = "lean-context"\nargs = \["mcp"\]\n?/g, '');
  if (next === old) return [];
  if (next.trim()) writeFileSync(path, next);
  else {
    rmSync(path);
  }
  return [path];
}
function guidance(root: string, name: string): string {
  const path = join(root, name);
  const text =
    '\n## Lean Context\n\nFor unfamiliar work, use Lean Context in order: overview → search → get → source. Use native repository exploration when Lean Context does not provide sufficient information.\n';
  const old = existsSync(path) ? readFileSync(path, 'utf8') : '';
  if (!old.includes('## Lean Context')) writeFileSync(path, `${old}${text}`);
  return path;
}
