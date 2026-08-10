import { createHash } from 'node:crypto';

import ts from 'typescript';

import type {
  FileExtraction,
  IndexedRelationship,
  IndexedSymbol,
  RelationshipKind,
  SymbolKind,
} from '../core/types.js';
import { readSource, repositoryPath, sourceLanguage } from './files.js';
import { discoverTypeScriptProjects } from './projects.js';

interface SymbolRecord extends IndexedSymbol {
  filePath: string;
  declaration: ts.Declaration;
}

export function extractTypeScriptProject(rootPath: string, sourcePaths: string[]): FileExtraction[] {
  const records: SymbolRecord[] = [];
  const allRelationships: IndexedRelationship[] = [];
  const projects = discoverTypeScriptProjects(rootPath, sourcePaths);

  for (const project of projects) {
    const program = ts.createProgram(project.sourcePaths, { ...project.options, noEmit: true, skipLibCheck: true });
    const checker = program.getTypeChecker();
    const projectRecords: SymbolRecord[] = [];
    const projectSymbols = new Map<ts.Symbol, SymbolRecord>();
    for (const sourcePath of project.sourcePaths) {
      const sourceFile = program.getSourceFile(sourcePath);
      if (sourceFile) {
        projectRecords.push(moduleRecord(sourceFile, sourcePath, rootPath));
        visitDeclarations(sourceFile, sourcePath, rootPath, projectRecords, projectSymbols, checker);
      }
    }
    assignStableKeys(projectRecords, rootPath);
    records.push(...projectRecords);
    allRelationships.push(...extractRelationships(program, checker, projectRecords, projectSymbols));
  }

  const byFile = new Map<string, FileExtraction>();
  for (const sourcePath of sourcePaths) {
    const source = readSource(sourcePath);
    byFile.set(sourcePath, {
      file: {
        path: repositoryPath(rootPath, sourcePath),
        language: sourceLanguage(sourcePath),
        contentHash: createHash('sha256').update(source).digest('hex'),
        tokenCount: estimateTokens(source),
      },
      symbols: [],
      relationships: [],
    });
  }
  for (const record of records) byFile.get(record.filePath)?.symbols.push(stripRecord(record));

  for (const relationship of allRelationships) {
    const sourcePath = relationship.fromStableKey.split('::', 1)[0];
    const fullPath = sourcePaths.find((candidate) => repositoryPath(rootPath, candidate) === sourcePath);
    if (fullPath) byFile.get(fullPath)?.relationships.push(relationship);
  }
  return [...byFile.values()];
}

function moduleRecord(sourceFile: ts.SourceFile, sourcePath: string, rootPath: string): SymbolRecord {
  const lineCount = sourceFile.getLineAndCharacterOfPosition(sourceFile.getEnd()).line + 1;
  const repoPath = repositoryPath(rootPath, sourcePath);
  return {
    filePath: sourcePath,
    declaration: sourceFile,
    stableKey: `${repoPath}::<module>`,
    name: '<module>',
    kind: 'module',
    startLine: 1,
    endLine: lineCount,
    signature: repoPath,
    summary: `module ${repoPath}`,
    exported: false,
  };
}

function visitDeclarations(
  node: ts.Node,
  sourcePath: string,
  rootPath: string,
  records: SymbolRecord[],
  byCompilerSymbol: Map<ts.Symbol, SymbolRecord>,
  checker: ts.TypeChecker,
): void {
  const kind = symbolKind(node);
  if (kind) {
    const name = declarationName(node);
    if (name) {
      const sourceFile = node.getSourceFile();
      const lineMap = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
      const endLineMap = sourceFile.getLineAndCharacterOfPosition(node.getEnd());
      const qualifiedName = qualifyName(node, name);
      const record: SymbolRecord = {
        filePath: sourcePath,
        declaration: node as ts.Declaration,
        stableKey: '',
        name,
        kind,
        startLine: lineMap.line + 1,
        endLine: endLineMap.line + 1,
        signature: compact(node.getText(sourceFile)),
        summary: deterministicSummary(node, qualifiedName, kind),
        exported: isExported(node),
      };
      const compilerSymbol = symbolForDeclaration(node, checker);
      const existing = compilerSymbol ? byCompilerSymbol.get(compilerSymbol) : undefined;
      if (existing) {
        if (hasImplementation(node) && !hasImplementation(existing.declaration)) Object.assign(existing, record);
      } else {
        records.push(record);
        if (compilerSymbol) byCompilerSymbol.set(compilerSymbol, record);
      }
    }
  }
  ts.forEachChild(node, (child) => visitDeclarations(child, sourcePath, rootPath, records, byCompilerSymbol, checker));
}

/** Assign stable keys after declaration collection, never from SQLite IDs or positions. */
function assignStableKeys(records: SymbolRecord[], rootPath: string): void {
  const groups = new Map<string, SymbolRecord[]>();
  for (const record of records) {
    const base = `${repositoryPath(rootPath, record.filePath)}::${qualifyName(record.declaration, record.name)}`;
    const group = groups.get(base) ?? [];
    group.push(record);
    groups.set(base, group);
  }
  for (const [base, group] of groups) {
    if (group.length === 1 && group[0]) {
      group[0].stableKey = base;
      continue;
    }
    for (const record of group) {
      const discriminator = createHash('sha256')
        .update(`${record.kind}\u0000${record.signature}\u0000${semanticDiscriminatorContext(record.declaration)}`)
        .digest('hex')
        .slice(0, 10);
      record.stableKey = `${base}#${discriminator}`;
    }
  }
}

function semanticDiscriminatorContext(node: ts.Node): string {
  let current: ts.Node | undefined = node.parent;
  while (current) {
    if (
      ts.isForStatement(current) ||
      ts.isForInStatement(current) ||
      ts.isForOfStatement(current) ||
      ts.isBlock(current)
    )
      return compact(current.getText(current.getSourceFile()));
    current = current.parent;
  }
  return compact(node.getSourceFile().getText());
}

function hasImplementation(node: ts.Node): boolean {
  return (
    (ts.isFunctionDeclaration(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node)) &&
    Boolean(node.body)
  );
}

function extractRelationships(
  program: ts.Program,
  checker: ts.TypeChecker,
  records: SymbolRecord[],
  byCompilerSymbol: Map<ts.Symbol, SymbolRecord>,
): IndexedRelationship[] {
  const recordByDeclaration = new Map<ts.Node, SymbolRecord>();
  for (const record of records) recordByDeclaration.set(record.declaration, record);
  const seen = new Set<string>();
  const result: IndexedRelationship[] = [];
  const add = (
    from: SymbolRecord | undefined,
    target: ts.Symbol | undefined,
    kind: RelationshipKind,
    confidence: number,
  ): void => {
    const resolvedTarget = target ? unalias(target, checker) : undefined;
    const to = resolvedTarget ? byCompilerSymbol.get(resolvedTarget) : undefined;
    if (!from || !to || from.stableKey === to.stableKey) return;
    const key = `${from.stableKey}\u0000${to.stableKey}\u0000${kind}`;
    if (!seen.has(key)) {
      seen.add(key);
      result.push({ fromStableKey: from.stableKey, toStableKey: to.stableKey, kind, confidence });
    }
  };

  for (const sourceFile of program.getSourceFiles()) {
    if (sourceFile.isDeclarationFile) continue;
    const module = records.find((record) => record.filePath === sourceFile.fileName && record.kind === 'module');
    const ownerAt = (node: ts.Node): SymbolRecord | undefined => {
      let current: ts.Node | undefined = node;
      while (current) {
        const record = recordByDeclaration.get(current);
        // Calls in a variable initializer belong to their enclosing executable
        // declaration, not a temporary data holder.
        if (record && record.kind !== 'variable') return record;
        current = current.parent;
      }
      return undefined;
    };
    const visit = (node: ts.Node): void => {
      const owner = ownerAt(node);
      if (ts.isCallExpression(node)) add(owner, checker.getSymbolAtLocation(node.expression), 'calls', 0.95);
      if ((ts.isExpressionWithTypeArguments(node) || ts.isHeritageClause(node)) && owner) {
        // Individual expression-with-type-arguments nodes are the reliable heritage targets.
        if (ts.isExpressionWithTypeArguments(node)) {
          const clause = node.parent;
          const kind: RelationshipKind =
            ts.isHeritageClause(clause) && clause.token === ts.SyntaxKind.ExtendsKeyword ? 'extends' : 'implements';
          add(owner, checker.getSymbolAtLocation(node.expression), kind, 1);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);

    for (const importDeclaration of sourceFile.statements.filter(ts.isImportDeclaration)) {
      const targets = importedSymbols(importDeclaration, checker);
      for (const target of targets) add(module, target, 'imports', 0.9);
    }
  }
  return result;
}

function importedSymbols(declaration: ts.ImportDeclaration, checker: ts.TypeChecker): ts.Symbol[] {
  const bindings = declaration.importClause;
  if (!bindings) return [];
  const symbols: ts.Symbol[] = [];
  if (bindings.name) {
    const symbol = checker.getSymbolAtLocation(bindings.name);
    if (symbol) symbols.push(symbol);
  }
  if (bindings.namedBindings && ts.isNamedImports(bindings.namedBindings)) {
    for (const element of bindings.namedBindings.elements) {
      const symbol = checker.getSymbolAtLocation(element.name);
      if (symbol) symbols.push(symbol);
    }
  }
  if (bindings.namedBindings && ts.isNamespaceImport(bindings.namedBindings)) {
    const symbol = checker.getSymbolAtLocation(bindings.namedBindings.name);
    if (symbol) symbols.push(symbol);
  }
  return symbols;
}

function symbolKind(node: ts.Node): SymbolKind | undefined {
  if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) return 'class';
  if (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node)) return 'function';
  if (ts.isMethodDeclaration(node) || ts.isMethodSignature(node)) return 'method';
  if (ts.isInterfaceDeclaration(node)) return 'interface';
  if (ts.isTypeAliasDeclaration(node)) return 'type';
  if (ts.isEnumDeclaration(node)) return 'enum';
  if (ts.isVariableDeclaration(node)) return 'variable';
  return undefined;
}

function declarationName(node: ts.Node): string | undefined {
  const name = (node as ts.NamedDeclaration).name;
  if (name && ts.isIdentifier(name)) return name.text;
  return undefined;
}

function qualifyName(node: ts.Node, ownName: string): string {
  const parent = node.parent;
  if (
    (ts.isMethodDeclaration(node) || ts.isMethodSignature(node)) &&
    (ts.isClassDeclaration(parent) || ts.isInterfaceDeclaration(parent))
  ) {
    const parentName = declarationName(parent);
    return parentName ? `${parentName}.${ownName}` : ownName;
  }
  if (
    ts.isMethodDeclaration(node) &&
    ts.isObjectLiteralExpression(parent) &&
    ts.isVariableDeclaration(parent.parent?.parent)
  ) {
    const objectName = declarationName(parent.parent.parent);
    return objectName ? `${objectName}.${ownName}` : ownName;
  }
  if (ts.isVariableDeclaration(node)) {
    const scope = enclosingNamedScope(parent);
    return scope ? `${scope}.${ownName}` : ownName;
  }
  return ownName;
}

function enclosingNamedScope(node: ts.Node | undefined): string | undefined {
  let current = node;
  while (current) {
    if (
      ts.isFunctionDeclaration(current) ||
      ts.isMethodDeclaration(current) ||
      ts.isMethodSignature(current) ||
      ts.isClassDeclaration(current) ||
      ts.isInterfaceDeclaration(current)
    ) {
      const name = declarationName(current);
      if (name) return qualifyName(current, name);
    }
    if (ts.isArrowFunction(current) || ts.isFunctionExpression(current)) {
      const callbackScope = callbackRegistrationScope(current);
      if (callbackScope) return callbackScope;
    }
    current = current.parent;
  }
  return undefined;
}

/** Gives anonymous callbacks a semantic owner when registered under a string-named call (for example registerTool("context_search", …)). */
function callbackRegistrationScope(callback: ts.ArrowFunction | ts.FunctionExpression): string | undefined {
  let current: ts.Node | undefined = callback.parent;
  while (current) {
    if (ts.isCallExpression(current)) {
      const firstArgument = current.arguments[0];
      if (firstArgument && ts.isStringLiteral(firstArgument)) return `callback(${firstArgument.text})`;
    }
    current = current.parent;
  }
  return undefined;
}

function symbolForDeclaration(node: ts.Node, checker: ts.TypeChecker): ts.Symbol | undefined {
  const name = (node as ts.NamedDeclaration).name;
  if (name && ts.isIdentifier(name)) return unalias(checker.getSymbolAtLocation(name), checker);
  return undefined;
}

function unalias(symbol: ts.Symbol | undefined, checker: ts.TypeChecker): ts.Symbol | undefined {
  return symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
}

function isExported(node: ts.Node): boolean {
  return Boolean(ts.getCombinedModifierFlags(node as ts.Declaration) & ts.ModifierFlags.Export);
}

function deterministicSummary(node: ts.Node, qualifiedName: string, kind: SymbolKind): string {
  const children = node
    .getChildren()
    .filter(ts.isIdentifier)
    .map((child) => child.text)
    .slice(0, 8);
  return `${kind} ${qualifiedName}${children.length ? ` (${children.join(', ')})` : ''}`;
}

function compact(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, 500);
}

function stripRecord(record: SymbolRecord): IndexedSymbol {
  const { filePath: _filePath, declaration: _declaration, ...symbol } = record;
  return symbol;
}

function estimateTokens(source: string): number {
  return Math.ceil(source.length / 4);
}
