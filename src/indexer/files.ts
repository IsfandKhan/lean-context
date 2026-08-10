import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const SOURCE_EXTENSIONS = new Map<string, 'typescript' | 'javascript'>([
  ['.ts', 'typescript'],
  ['.tsx', 'typescript'],
  ['.mts', 'typescript'],
  ['.cts', 'typescript'],
  ['.js', 'javascript'],
  ['.jsx', 'javascript'],
  ['.mjs', 'javascript'],
  ['.cjs', 'javascript'],
]);
const IGNORED = new Set(['.git', 'node_modules', 'dist', 'build', 'coverage', '.next', '.turbo']);

export function discoverSourceFiles(root: string): string[] {
  const paths: string[] = [];
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!IGNORED.has(entry.name)) visit(join(directory, entry.name));
      } else if (entry.isFile() && SOURCE_EXTENSIONS.has(extension(entry.name))) {
        paths.push(join(directory, entry.name));
      }
    }
  };
  visit(root);
  return paths.sort();
}

export function sourceLanguage(filePath: string): 'typescript' | 'javascript' {
  const language = SOURCE_EXTENSIONS.get(extension(filePath));
  if (!language) throw new Error(`Unsupported source file: ${filePath}`);
  return language;
}

export function repositoryPath(root: string, fullPath: string): string {
  return relative(root, fullPath).split(sep).join('/');
}

export function readSource(filePath: string): string {
  return readFileSync(filePath, 'utf8');
}

export function isRegularFile(filePath: string): boolean {
  return statSync(filePath).isFile();
}

function extension(filePath: string): string {
  const index = filePath.lastIndexOf('.');
  return index >= 0 ? filePath.slice(index) : '';
}
