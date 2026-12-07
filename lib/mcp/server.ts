import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import {
  parseInvoiceStatus,
  parseQuoteStatus,
  parseRecordId,
  resolveVisitWindow,
  searchText,
  toolAllowed,
  visitListFilter,
  type McpActor,
  type McpToolName,
} from '@/lib/mcp/access';
import {
  getClient,
  getVisit,
  listInvoices,
  listQuotes,
  listUpcomingVisits,
  searchClients,
} from '@/lib/mcp/data';

type Db = SupabaseClient<Database>;

function textResult(payload: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(payload) }] };
}

function errorResult(message: string) {
  return { isError: true as const, content: [{ type: 'text' as const, text: message }] };
}

const readOnly = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

function register(
  server: McpServer,
  name: McpToolName,
  config: {
    description: string;
    inputSchema?: Record<string, z.ZodType>;
  },
  run: (
    args: Record<string, unknown>,
  ) => Promise<{ content: { type: 'text'; text: string }[]; isError?: true }>,
) {
  server.registerTool(
    name,
    {
      description: config.description,
      inputSchema: config.inputSchema,
      annotations: readOnly,
    },
    async (args) => run(args as Record<string, unknown>),
  );
}

export function createMcpServer(admin: Db, actor: McpActor): McpServer {
  const server = new McpServer(
    { name: 'clean-scheduler', version: '1.0.0' },
    { maxToolInputElements: 16 },
  );

  if (toolAllowed(actor, 'list_upcoming_visits')) {
    register(
      server,
      'list_upcoming_visits',
      {
        description:
          'List scheduled visits in a date range for this workspace. Field employees only see visits assigned to them. At most 50 visits, and the range can be at most 90 days. Defaults to the next 14 days.',
        inputSchema: {
          from: z.string().optional().describe('Inclusive range start, ISO-8601.'),
          to: z.string().optional().describe('Exclusive range end, ISO-8601.'),
        },
      },
      async (args) => {
        const window = resolveVisitWindow({
          from: typeof args.from === 'string' ? args.from : null,
          to: typeof args.to === 'string' ? args.to : null,
          now: new Date(),
        });
        if ('error' in window) return errorResult(window.error);
        const visits = await listUpcomingVisits(admin, actor, visitListFilter(actor, window));
        return textResult({ visits });
      },
    );
  }

  if (toolAllowed(actor, 'get_visit')) {
    register(
      server,
      'get_visit',
      {
        description:
          'Read one visit in this workspace. A visit in another workspace is not found. Field employees only see a visit assigned to them. Payment methods and entry codes are not included.',
        inputSchema: {
          visit_id: z.string().describe('Visit id.'),
        },
      },
      async (args) => {
        const id = parseRecordId(typeof args.visit_id === 'string' ? args.visit_id : null);
        if (typeof id !== 'string') return errorResult(id.error);
        const visit = await getVisit(admin, actor, id);
        if (!visit) return errorResult('That visit was not found in this workspace.');
        return textResult({ visit });
      },
    );
  }

  if (toolAllowed(actor, 'search_clients')) {
    register(
      server,
      'search_clients',
      {
        description:
          'Search this workspace for clients by name, email, phone, or company. At most 25 matches. Does not include payment methods or entry codes.',
        inputSchema: {
          query: z.string().describe('Name, email, phone, or company.'),
        },
      },
      async (args) => {
        const query = searchText(typeof args.query === 'string' ? args.query : null);
        if (typeof query !== 'string') return errorResult(query.error);
        const clients = await searchClients(admin, actor, query);
        return textResult({ clients });
      },
    );
  }

  if (toolAllowed(actor, 'get_client')) {
    register(
      server,
      'get_client',
      {
        description:
          'Read one client in this workspace, including service addresses. A client in another workspace is not found. Payment methods and entry codes are not included.',
        inputSchema: {
          client_id: z.string().describe('Client id.'),
        },
      },
      async (args) => {
        const id = parseRecordId(typeof args.client_id === 'string' ? args.client_id : null);
        if (typeof id !== 'string') return errorResult(id.error);
        const client = await getClient(admin, actor, id);
        if (!client) return errorResult('That client was not found in this workspace.');
        return textResult({ client });
      },
    );
  }

  if (toolAllowed(actor, 'list_quotes')) {
    register(
      server,
      'list_quotes',
      {
        description:
          'List quotes in this workspace. Optional status: draft, sent, accepted, declined, or expired. At most 50 quotes.',
        inputSchema: {
          status: z.string().optional().describe('Quote status filter.'),
        },
      },
      async (args) => {
        const status = parseQuoteStatus(typeof args.status === 'string' ? args.status : null);
        if (typeof status !== 'string') return errorResult(status.error);
        const quotes = await listQuotes(admin, actor, status);
        return textResult({ quotes });
      },
    );
  }

  if (toolAllowed(actor, 'list_invoices')) {
    register(
      server,
      'list_invoices',
      {
        description:
          'List invoices in this workspace. Optional status: draft, open, paid, or void. At most 50 invoices. total_outstanding_cents is the unpaid balance of open invoices in this workspace. No card or bank details are included.',
        inputSchema: {
          status: z.string().optional().describe('Invoice status filter.'),
        },
      },
      async (args) => {
        const status = parseInvoiceStatus(typeof args.status === 'string' ? args.status : null);
        if (typeof status !== 'string') return errorResult(status.error);
        const result = await listInvoices(admin, actor, status);
        return textResult(result);
      },
    );
  }

  return server;
}

export async function handleMcpTransport(
  request: Request,
  admin: Db,
  actor: McpActor,
): Promise<Response> {
  const server = createMcpServer(admin, actor);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close().catch(() => undefined);
  }
}
