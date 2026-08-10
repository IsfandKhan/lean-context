# Phase A indexing semantics

## TypeScript project configuration

Lean Context discovers `tsconfig.json` and `jsconfig.json` files outside ignored build/vendor directories. For each discovered config it uses TypeScript's `getParsedCommandLineOfConfigFile`, then creates a Program with the parsed compiler options and the source files assigned to that config.

This delegates `extends`, `baseUrl`, `paths`, `moduleResolution`, `jsx`, and project-local module lookup to the TypeScript compiler. When a source file is covered by more than one config, the nearest config directory wins. Files covered by no config are parsed in a fallback Program with conservative NodeNext settings. Config discovery does not implement custom alias resolution.

## Stable symbol keys

A `stable_key` is a deterministic source identity, not a database identity:

```text
<repository-relative-posix-path>::<qualified-symbol-name>
```

Examples:

```text
src/auth/auth.service.ts::AuthService
src/auth/auth.service.ts::AuthService.login
src/utils/token.ts::generateToken
src/http/client.ts::client.request
```

The path makes same-named symbols in different files distinct. Class/interface methods include their containing type; object-literal methods include the variable holding the object when it can be determined. The key never includes SQLite IDs, line numbers, or traversal sequence, so adding lines or methods above a declaration does not change it.

Variables include their nearest named lexical function/method/class scope when one exists. For example, a `repository` variable in `runIndex` is `src/apps/cli/main.ts::runIndex.repository`; an identically named variable in `runStatus` has a different key.

TypeScript overload declarations sharing one compiler symbol are collapsed to one logical indexed symbol. Lean Context prefers the implementation declaration for its range/signature when present; the shared key remains the unsuffixed key above. If distinct compiler symbols nevertheless have the same path and qualified name, each receives a deterministic `#<10-character SHA-256>` suffix based on its kind, normalized declaration signature, and nearest lexical semantic context (for example a distinct loop/block body). Exact indistinguishable invalid duplicate declarations are represented by the compiler as one logical symbol when possible; Lean Context does not create arbitrary order-based suffixes.

## Relationship edge model

All current graph edges are **symbol → symbol**. There are no file nodes or guessed file-to-file edges in the relationship table.

- `imports`: the deterministic synthetic module symbol `<repo-path>::<module>` points to each resolvable project-local symbol imported by that file. Real symbols in the file do **not** inherit those edges merely because they share a file; this avoids false graph neighbors.
- `extends`: a class symbol points to its resolved base-class symbol.
- `implements`: a class symbol points to its resolved interface symbol.
- `calls`: the nearest containing indexed symbol points to the resolved called symbol.

`exports` is currently an attribute on `symbols.exported`, not a relationship edge. Import targets, heritage targets, and call targets are emitted only when TypeScript resolves them to a symbol that Lean Context also indexed. External packages, unresolved modules, dynamic property access, reflection, and runtime dispatch create no edge; they are deliberately absent rather than guessed with low confidence.
