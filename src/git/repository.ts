import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';

import type { RepositoryInfo } from '../core/types.js';

function git(cwd: string, args: string[]): string | null {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch {
    return null;
  }
}

export function detectRepository(startPath = process.cwd()): RepositoryInfo {
  const cwd = realpathSync(resolve(startPath));
  const root = git(cwd, ['rev-parse', '--show-toplevel']);
  const gitDir = git(cwd, ['rev-parse', '--absolute-git-dir']);
  if (!root || !gitDir) throw new Error(`No Git repository found from ${cwd}`);
  const canonicalPath = realpathSync(root);
  const remote = git(canonicalPath, ['config', '--get', 'remote.origin.url']);
  const identityKey = remote ? normalizeRemote(remote) : `path:${canonicalPath}`;
  return {
    rootPath: canonicalPath,
    gitDir: realpathSync(gitDir),
    identityKey,
    headSha: git(canonicalPath, ['rev-parse', 'HEAD']),
  };
}

function normalizeRemote(remote: string): string {
  return remote
    .replace(/^git@([^:]+):/, '$1/')
    .replace(/^https?:\/\//, '')
    .replace(/\.git$/, '')
    .toLowerCase();
}
