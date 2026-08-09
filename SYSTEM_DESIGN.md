Since both **Codex and Claude Code support MCP**, we can build one local service and connect both VS Code extensions to it. Claude Code explicitly supports project/user-scoped MCP servers, and Codex’s IDE workflow shares MCP configuration with its local tooling. ([Claude Platform Docs][1])

The important constraint is that we **cannot reliably intercept and rewrite every internal prompt** the VS Code extensions send to OpenAI/Anthropic. So the system should instead make the agents *choose cheaper context retrieval paths* before they start reading large parts of the repository.

## Architecture I would build

```text
                    YOUR VS CODE
┌─────────────────────────────────────────────────────┐
│                                                     │
│  Claude Code                    Codex               │
│      │                             │                │
│      └──────────────┬──────────────┘                │
│                     │ MCP                           │
│                     ▼                               │
│            ┌──────────────────┐                     │
│            │   LeanContext    │                     │
│            │    MCP Server    │                     │
│            └────────┬─────────┘                     │
│                     │                               │
│     ┌───────────────┼────────────────┐              │
│     ▼               ▼                ▼              │
│ Symbol Index   Context Engine    Task Memory        │
│     │               │                │              │
│     └───────────────┼────────────────┘              │
│                     ▼                               │
│              Local SQLite DB                        │
│                                                     │
│ Repo ──► Git Watcher ──► Incremental Indexer       │
└─────────────────────────────────────────────────────┘
```

Everything should be **local by default**.

No source code needs to leave your machine just to build the index.

---

# 1. The fundamental object: a Context Graph

I would avoid treating this as conventional RAG.

For software, we already have much stronger relationships than embeddings can discover.

Imagine this:

```text
OrderController
      │
      calls
      ▼
OrderService
      │
      calls
      ├──────────────► PaymentService
      │
      └──────────────► OrderRepository
                              │
                              ▼
                         Order table
```

We store that graph.

For every repository:

```text
Repository
 │
 ├── Module
 │    │
 │    ├── File
 │    │    │
 │    │    ├── Class
 │    │    │     ├── Method
 │    │    │     └── Method
 │    │    │
 │    │    └── Function
 │    │
 │    └── File
 │
 └── Module
```

And relationships:

```text
imports
exports
calls
extends
implements
reads
writes
tests
depends_on
configured_by
```

This becomes much more useful than asking an embedding database:

> "Which chunks look semantically similar?"

---

# 2. Storage

Start with **SQLite**.

Something roughly like:

```text
repos
files
symbols
relationships
summaries
tasks
task_context
file_versions
context_receipts
```

Example file record:

```json
{
  "path": "src/auth/auth.service.ts",
  "sha256": "a89c...",
  "language": "typescript",
  "tokens": 2841,
  "lastIndexedCommit": "df891..."
}
```

Symbol:

```json
{
  "name": "refreshAccessToken",
  "type": "method",
  "file": "src/auth/auth.service.ts",
  "startLine": 181,
  "endLine": 226,
  "tokens": 487
}
```

Summary:

```json
{
  "symbol": "AuthService.refreshAccessToken",
  "summary": "Validates a refresh token, loads the user session and rotates the access token.",
  "tokens": 24
}
```

That means:

```text
487 source tokens

becomes

24 summary tokens
```

until source is actually required.

---

# 3. Three kinds of context

This is important.

We should separate context into:

### Stable context

Things that rarely change.

```text
Architecture
Technology stack
Coding conventions
Database architecture
Authentication strategy
Deployment architecture
Common commands
Directory structure
```

Example:

```text
NestJS backend.
Modules are domain-oriented.
Prisma is the only DB access layer.
Redis/BullMQ handles asynchronous work.
Controllers never access Prisma directly.
```

Maybe:

**80 tokens.**

Instead of Claude rediscovering this every session.

---

### Structural context

Automatically generated from code.

```text
AuthModule
 ├ AuthController
 ├ AuthService
 ├ JwtStrategy
 └ RefreshTokenRepository
```

With dependencies.

---

### Dynamic context

Changes constantly:

```text
Git diff
Uncommitted files
Current branch
Recent commits
Current task
Errors
Test failures
Previous agent work
```

This should always receive priority.

---

# 4. Retrieval hierarchy

The agents should **not receive source code immediately**.

I'd define five context levels.

```text
L0 — Repo
L1 — Module
L2 — File
L3 — Symbol
L4 — Source
```

Example task:

> Add rate limiting to login.

LeanContext starts with:

```text
L0

NestJS API.
Auth lives in src/modules/auth.
Redis is available.
Global guards live under src/common/guards.
```

Maybe:

```text
~90 tokens
```

The agent asks:

```text
context.search("login authentication")
```

We return:

```text
AuthController.login
AuthService.login
LoginDto
AuthGuard
RateLimitGuard
```

~150 tokens.

Claude decides it needs:

```text
AuthController.login
```

Then:

```text
context.symbol("AuthController.login")
```

We could return:

```text
POST /auth/login.
Validates LoginDto.
Delegates credentials to AuthService.login().
Returns AuthTokens.
No rate limiting currently applied.
Lines 32–51.
```

Only if Claude needs to edit it:

```text
context.source("AuthController.login")
```

Then the ~300 actual tokens appear.

That **progressive disclosure** is the heart of the system.

---

# 5. MCP API

I wouldn't expose 25 MCP tools.

Too many tool definitions themselves consume context and make agents worse.

Start with perhaps **six**.

```text
context_overview
context_search
context_get
context_source
context_changes
context_record
```

### `context_overview`

```text
context_overview()
```

Returns:

```text
Project: StaffOS Backend
Framework: NestJS
DB: PostgreSQL / Prisma
Cache: Redis
Branch: feature/payroll-export

Changed modules:
- payroll
- reports

Relevant architecture:
Controllers -> Services -> Prisma
BullMQ used for background jobs
```

---

### `context_search`

```text
context_search({
  query: "payroll approval"
})
```

Returns:

```text
1. PayrollService.approvePayroll
2. PayrollController.approve
3. PayrollApproval entity
4. PermissionGuard
5. payroll-approval.spec.ts
```

With extremely short descriptions.

---

### `context_get`

```text
context_get({
  target: "PayrollService.approvePayroll"
})
```

Returns summary + dependencies.

---

### `context_source`

Explicitly expensive.

```text
context_source({
  target: "PayrollService.approvePayroll"
})
```

Returns only lines containing the relevant symbol.

Not the entire file.

---

### `context_changes`

Very valuable.

```text
context_changes()
```

Returns:

```text
Current branch:
feature/payroll-export

Modified:
src/payroll/payroll.service.ts
src/reports/payroll-report.service.ts

New:
src/reports/dto/payroll-export.dto.ts

Affected symbols:
PayrollService.calculate
PayrollReportService.export
```

---

### `context_record`

Agent tells us:

```text
context_record({
  task: "Add payroll CSV export",
  learned: [
    "Payroll export must respect tenant scope.",
    "Exports over 10k rows must stream."
  ]
})
```

Now future agents inherit that knowledge.

---

# 6. Shared memory between Claude and Codex

This is where your use case gets especially interesting.

Today:

```text
Claude investigates bug
      ↓
Claude learns system
      ↓
session ends

Codex starts task
      ↓
Codex investigates everything again
```

Our system becomes:

```text
Claude
   │
   ├── discovers relationship
   │
   ▼
LeanContext
   │
   │ persistent knowledge
   ▼
Codex
```

For example Claude discovers:

```text
Deleting a primary listing automatically promotes the
oldest active secondary listing through DB RPC.
```

Instead of placing that in Claude's conversation only:

```text
knowledge.add({
    scope: "catalog",
    fact: "...",
    source: "catalog.sql:187"
})
```

Next week Codex asks:

```text
context_search("delete listing")
```

and immediately gets the knowledge.

**You paid to discover it once.**

That's probably one of the strongest features.

---

# 7. But we have to control stale knowledge

This is the hard problem.

Imagine we save:

```text
AuthService.login uses bcrypt.
```

Two months later you switch to Argon2.

We cannot feed obsolete context.

So every knowledge item should maintain provenance:

```json
{
  "fact": "Passwords use bcrypt.",
  "sources": [
    {
      "file": "src/auth/auth.service.ts",
      "hash": "123abc"
    }
  ]
}
```

When:

```text
hash(current) != hash(saved)
```

mark knowledge:

```text
STALE
```

It isn't returned until revalidated.

This should apply to:

```text
summaries
relationships
agent memories
architecture facts
```

---

# 8. Incremental indexing

Never re-index the whole repository.

On initialization:

```text
lean init
```

do the expensive scan once.

After that:

```text
git diff previous-index..HEAD
```

For example:

```text
2 files changed
```

Only parse:

```text
auth.service.ts
auth.service.spec.ts
```

Then trace affected relationships.

So:

```text
10,000-file repository

commit changes 3 files

index work:
3 files

not:
10,000 files
```

---

# 9. Parsing

For your TypeScript-heavy projects, I'd start with **TypeScript Compiler API**, not Tree-sitter.

Because we can understand TypeScript more deeply:

```text
types
imports
exports
interfaces
decorators
references
classes
methods
```

Then later support:

```text
Python → tree-sitter / Python AST
Go     → tree-sitter / go parser
C#     → Roslyn
Java   → tree-sitter / compiler APIs
```

We can abstract it:

```ts
interface LanguageIndexer {
    parseFile(): ParsedFile;
    symbols(): Symbol[];
    dependencies(): Dependency[];
}
```

---

# 10. Don't summarize everything using Claude

Otherwise we create a hilariously bad product:

> Spend Claude tokens to save Claude tokens.

😄

Most indexing should be deterministic.

For example:

```ts
class AuthService {
  constructor(
      private users: UsersService,
      private jwt: JwtService
  ) {}

  async login(dto: LoginDto) {...}
  async refresh(token: string) {...}
}
```

We can generate cheaply:

```text
AuthService
Dependencies: UsersService, JwtService
Methods:
- login(LoginDto)
- refresh(string)
```

No LLM.

Then optional summaries can be produced by:

```text
local model
```

or even skipped initially.

Later we could use your local Ollama setup:

```text
Qwen coder
```

for richer summaries at **zero API-token cost**.

---

# 11. Retrieval scoring

Suppose the query is:

```text
"Fix refresh token expiry bug"
```

Ranking could be:

```text
score =
    0.30 lexical similarity
  + 0.25 symbol similarity
  + 0.20 dependency distance
  + 0.15 git recency
  + 0.10 task history
```

So:

```text
AuthService.refresh             .97
JwtService.generateToken        .89
RefreshTokenRepository          .85
AuthController.refresh          .82
AuthService.login               .53
```

Later add embeddings as another signal:

```text
+ 0.15 semantic similarity
```

rather than making embeddings the entire retrieval mechanism.

---

# 12. VS Code extension eventually

MVP does **not** need its own VS Code extension.

But Phase 2 absolutely should have one.

Something like:

```text
LEANCONTEXT

Repository
● Indexed
2,431 files
18,290 symbols

Current session

Claude
Context supplied     13.2k
Estimated raw        76.4k
Reduction             82%

Codex
Context supplied      8.7k
Estimated raw        44.1k
Reduction             80%

Recent context

✓ AuthModule
✓ UserService
○ PaymentModule
○ NotificationModule
```

And commands:

```text
LeanContext: Reindex
LeanContext: Show Graph
LeanContext: Forget Memory
LeanContext: Inspect Context
LeanContext: Explain Savings
```

---

# 13. Agent instructions

This is important because MCP existing doesn't mean Claude/Codex will automatically prefer it.

Claude automatically loads project memory such as `CLAUDE.md`, and Anthropic recommends putting architecture/workflow information there. ([Claude Platform Docs][2])

We use a **very small CLAUDE.md**:

```markdown
# Context policy

Use the LeanContext MCP server before exploring the
repository.

1. Call context_overview for unfamiliar tasks.
2. Use context_search before searching files.
3. Use context_get before reading full source.
4. Retrieve source only for symbols you need to modify.
5. Record durable discoveries with context_record.

Do not recursively inspect the repository when equivalent
information is available through LeanContext.
```

And equivalent `AGENTS.md` for Codex.

OpenAI itself recommends using `AGENTS.md` to guide Codex toward MCP resources when appropriate. ([OpenAI Developer Community][3])

This nudging mechanism is essential.

---

# 14. Something I would NOT do

I wouldn't initially build a proxy like:

```text
Claude API
    ↑
LeanContext proxy
    ↑
Claude extension
```

There are several problems.

You may be using subscription authentication instead of API billing.

We shouldn't attempt to intercept proprietary extension communication.

It makes updates brittle.

It potentially exposes authentication credentials.

And the biggest token waste is often **agent exploration**, which MCP can attack directly.

Anthropic does support LLM gateways in certain configurations for centralized usage tracking and controls, but that's a different layer from what we're trying to solve here. ([Claude Platform Docs][4])

---

# 15. Our MVP

I would constrain **v0.1** heavily.

```text
LeanContext v0.1

Supported:
✓ TypeScript
✓ JavaScript
✓ NestJS
✓ React
✓ Angular
✓ Next.js
✓ Node.js

Storage:
✓ SQLite

Integration:
✓ Claude Code MCP
✓ Codex MCP

Context:
✓ Repo map
✓ Symbols
✓ Imports
✓ Exports
✓ Git changes
✓ Search
✓ Exact symbol retrieval
✓ Source slicing

Memory:
✓ Persistent discoveries
✓ Hash-based invalidation

Metrics:
✓ Context tokens returned
✓ Raw-source tokens avoided
```

No:

```text
❌ Cloud service
❌ accounts
❌ billing
❌ vector DB
❌ fancy dashboard
❌ 20 languages
❌ autonomous summaries
❌ team sync
```

---

# 16. Project structure

I'd use something like:

```text
leancontext/
│
├── apps/
│   ├── cli/
│   └── mcp/
│
├── packages/
│   ├── core/
│   │
│   ├── indexer/
│   │
│   ├── retrieval/
│   │
│   ├── storage/
│   │
│   ├── git/
│   │
│   ├── tokenizer/
│   │
│   └── language-typescript/
│
├── prisma/
│   └── schema.prisma
│
├── AGENTS.md
├── CLAUDE.md
└── package.json
```

Although for SQLite I'd probably use **Drizzle** rather than Prisma here because this is a small local developer utility.

---

# 17. The command flow

After installation:

```bash
npm install -g leancontext
```

Inside a repo:

```bash
leancontext init
```

Output:

```text
✓ Git repository detected
✓ TypeScript detected
✓ NestJS detected

Scanning repository...

2,431 files
18,391 symbols
4,782 relationships

Index saved:
.leancontext/index.db

Estimated source:
1,820,441 tokens

Structural index:
48,291 tokens
```

Then:

```bash
leancontext connect claude
```

and:

```bash
leancontext connect codex
```

It automatically adds the MCP configuration.

Then:

```bash
leancontext status
```

```text
Repository      indexed
Claude          connected
Codex           connected
Watcher         running

Files            2,431
Symbols         18,391
Changed              3
Knowledge facts     127
```

---

# 18. The metric we actually care about

We shouldn't advertise:

> We reduced tokens 80%.

based on an arbitrary estimate.

We need two measurements:

```text
Context Delivered

vs.

Source Equivalent
```

For example:

```text
Agent requested:
AuthService

LeanContext supplied:
312 tokens

Equivalent symbols/files:
4,912 source tokens

Context compression:
93.6%
```

And separately:

```text
Source reads avoided
```

That's objective.

Eventually, if the agents expose enough usage telemetry, we could measure actual session consumption too.

---

# 19. There's an even bigger idea here

We are initially calling this a **token saver**.

But what we're actually building is:

> **A persistent code intelligence layer shared between AI coding agents.**

That gives us:

```text
Claude learns something
          ↓
     LeanContext
          ↑
Codex benefits from it

Codex learns something
          ↓
     LeanContext
          ↑
Claude benefits from it
```

Then later:

```text
Cursor
Copilot
Gemini CLI
local Qwen
CI agents
code review agents
```

can all use the same repository brain.

That changes the positioning from:

> "save Claude tokens"

to:

> **"Stop every AI agent from relearning your codebase."**

And I think **that is the product**.

For the next design step, I would define the exact **SQLite schema + MCP tool contracts + indexing algorithm** before we write any code. That will tell us whether the architecture actually works rather than jumping straight into implementation. ([Claude Platform Docs][1])

[1]: https://docs.anthropic.com/id/docs/claude-code/mcp?utm_source=chatgpt.com "Hubungkan Claude Code ke alat melalui MCP - Anthropic"
[2]: https://docs.anthropic.com/zh-CN/docs/claude-code/memory?utm_source=chatgpt.com "管理 Claude 的内存 - Anthropic"
[3]: https://community.openai.com/t/connect-codex-to-openai-developer-docs-via-mcp/1371352?utm_source=chatgpt.com "Connect Codex to OpenAI Developer Docs via MCP - Codex CLI - OpenAI Developer Community"
[4]: https://docs.anthropic.com/en/docs/claude-code/llm-gateway?utm_source=chatgpt.com "LLM gateway configuration - Anthropic"
