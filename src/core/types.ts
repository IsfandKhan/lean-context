export type Language = "typescript" | "javascript";

export type SymbolKind =
  | "module"
  | "class"
  | "function"
  | "method"
  | "interface"
  | "type"
  | "enum"
  | "variable";

export type RelationshipKind = "imports" | "exports" | "extends" | "implements" | "calls";

export interface RepositoryInfo {
  rootPath: string;
  gitDir: string;
  identityKey: string;
  headSha: string | null;
}

export interface IndexedFile {
  path: string;
  language: Language;
  contentHash: string;
  tokenCount: number;
}

export interface IndexedSymbol {
  stableKey: string;
  name: string;
  kind: SymbolKind;
  startLine: number;
  endLine: number;
  signature: string;
  summary: string;
  exported: boolean;
}

export interface IndexedRelationship {
  fromStableKey: string;
  toStableKey: string;
  kind: RelationshipKind;
  confidence: number;
}

export interface FileExtraction {
  file: IndexedFile;
  symbols: IndexedSymbol[];
  relationships: IndexedRelationship[];
}

export interface IndexResult {
  repositoryId: string;
  files: number;
  symbols: number;
  relationships: number;
}
