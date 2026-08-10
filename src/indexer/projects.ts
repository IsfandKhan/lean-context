import { readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import ts from 'typescript';

import { discoverSourceFiles } from './files.js';

export interface TypeScriptProject {
  configPath: string | null;
  sourcePaths: string[];
  options: ts.CompilerOptions;
}

const CONFIG_NAMES = new Set(['tsconfig.json', 'jsconfig.json']);
const IGNORED_DIRECTORIES = new Set(['.git', 'node_modules', 'dist', 'build', 'coverage', '.next', '.turbo']);

/**
 * Selects the nearest parsed TypeScript/JavaScript project config for each source
 * file. `getParsedCommandLineOfConfigFile` deliberately delegates `extends`,
 * `baseUrl`, `paths`, JSX, and module resolution semantics to TypeScript.
 */
export function discoverTypeScriptProjects(
  rootPath: string,
  sourcePaths = discoverSourceFiles(rootPath),
): TypeScriptProject[] {
  const parsed = discoverConfigPaths(rootPath)
    .map((configPath) => ({ configPath, parsed: ts.getParsedCommandLineOfConfigFile(configPath, {}, configHost) }))
    .filter((entry): entry is { configPath: string; parsed: ts.ParsedCommandLine } => Boolean(entry.parsed));

  const assignments = new Map<string, { configPath: string; options: ts.CompilerOptions }>();
  for (const entry of parsed.sort(
    (a, b) => dirname(b.configPath).length - dirname(a.configPath).length || a.configPath.localeCompare(b.configPath),
  )) {
    const configuredPaths = new Set(entry.parsed.fileNames.map((fileName) => resolve(fileName)));
    for (const sourcePath of sourcePaths) {
      const normalized = resolve(sourcePath);
      if (!assignments.has(normalized) && configuredPaths.has(normalized))
        assignments.set(normalized, { configPath: entry.configPath, options: entry.parsed.options });
    }
  }

  const projects = new Map<string, TypeScriptProject>();
  for (const sourcePath of sourcePaths) {
    const normalized = resolve(sourcePath);
    const assignment = assignments.get(normalized);
    const key = assignment?.configPath ?? '<fallback>';
    const project = projects.get(key) ?? {
      configPath: assignment?.configPath ?? null,
      sourcePaths: [],
      options: assignment?.options ?? fallbackCompilerOptions(),
    };
    project.sourcePaths.push(normalized);
    projects.set(key, project);
  }
  return [...projects.values()].map((project) => ({ ...project, sourcePaths: project.sourcePaths.sort() }));
}

const configHost: ts.ParseConfigFileHost = {
  ...ts.sys,
  onUnRecoverableConfigFileDiagnostic: () => undefined,
};

function discoverConfigPaths(rootPath: string): string[] {
  const paths: string[] = [];
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const fullPath = join(directory, entry.name);
      if (entry.isDirectory() && !IGNORED_DIRECTORIES.has(entry.name)) visit(fullPath);
      else if (entry.isFile() && CONFIG_NAMES.has(entry.name)) paths.push(fullPath);
    }
  };
  visit(rootPath);
  return paths.sort();
}

function fallbackCompilerOptions(): ts.CompilerOptions {
  return {
    allowJs: true,
    checkJs: false,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    noEmit: true,
    skipLibCheck: true,
  };
}
