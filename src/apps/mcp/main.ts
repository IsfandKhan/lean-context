import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

import { RetrievalService, tokens } from '../../retrieval/service.js';

const server = new McpServer({ name: 'lean-context', version: '0.1.0' });
const output = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] });
const guarded =
  <T>(fn: (args: T) => Record<string, unknown>) =>
  (args: T) => {
    try {
      return output(fn(args));
    } catch (error) {
      return { content: [{ type: 'text' as const, text: (error as Error).message }], isError: true };
    }
  };
server.registerTool(
  'context_overview',
  { description: 'Return a compact indexed repository overview.' },
  guarded(() => {
    const service = RetrievalService.forCurrentRepository();
    try {
      const result = service.overview();
      service.recordReceipt('context_overview', undefined, tokens(JSON.stringify(result)));
      return result;
    } finally {
      service.close();
    }
  }),
);
server.registerTool(
  'context_search',
  {
    description: 'Search indexed symbols without returning source.',
    inputSchema: {
      query: z.string().min(1),
      scope: z
        .string()
        .refine((value) => value.trim().length > 0, 'scope must not be whitespace only')
        .optional(),
      limit: z.number().int().positive().optional(),
    },
  },
  guarded(({ query, scope, limit }) => {
    const service = RetrievalService.forCurrentRepository();
    try {
      const result = service.search(query, scope, limit);
      service.recordReceipt('context_search', query, tokens(JSON.stringify(result)));
      return result;
    } finally {
      service.close();
    }
  }),
);
server.registerTool(
  'context_get',
  { description: 'Get compact structural context for an indexed target.', inputSchema: { target: z.string().min(1) } },
  guarded(({ target }) => {
    const service = RetrievalService.forCurrentRepository();
    try {
      const result = service.get(target);
      service.recordReceipt(
        'context_get',
        target,
        tokens(JSON.stringify(result)),
        Number(result.source_equivalent_tokens),
      );
      return result;
    } finally {
      service.close();
    }
  }),
);
server.registerTool(
  'context_source',
  {
    description: 'Return a token-bounded exact source slice for a symbol.',
    inputSchema: {
      target: z.string().min(1),
      max_tokens: z.number().int().positive().optional(),
      cursor: z.string().optional(),
    },
  },
  guarded(({ target, max_tokens, cursor }) => {
    const service = RetrievalService.forCurrentRepository();
    try {
      const result = service.source(target, max_tokens, cursor);
      service.recordReceipt(
        'context_source',
        target,
        Number(result.delivered_tokens),
        Number(result.source_equivalent_tokens),
      );
      return result;
    } finally {
      service.close();
    }
  }),
);
const transport = new StdioServerTransport();
process.stdin.once('end', () => {
  transport.close().finally(() => process.exit(0));
});
await server.connect(transport);
