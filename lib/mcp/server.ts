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

type Json = Record<string, unknown>;

type ToolHandler = {
  name: McpToolName;
  description: string;
  inputSchema: Json;
  call: (args: Json) => Promise<{ text: string; isError?: boolean }>;
};

const PROTOCOL_VERSION = '2025-03-26';

function text(payload: unknown): { text: string } {
  return { text: JSON.stringify(payload) };
}

function failure(message: string): { text: string; isError: true } {
  return { text: message, isError: true };
}

function objectSchema(properties: Json, required: string[] = []): Json {
  return {
    type: 'object',
    properties,
    required,
    additionalProperties: false,
  };
}

function stringProp(description: string): Json {
  return { type: 'string', description };
}

function toolsFor(admin: Db, actor: McpActor): ToolHandler[] {
  const tools: ToolHandler[] = [];

  if (toolAllowed(actor, 'list_upcoming_visits')) {
    tools.push({
      name: 'list_upcoming_visits',
      description:
        'List scheduled visits in a date range for this workspace. Field employees only see visits assigned to them. At most 50 visits, and the range can be at most 90 days. Defaults to the next 14 days.',
      inputSchema: objectSchema({
        from: stringProp('Inclusive range start, ISO-8601.'),
        to: stringProp('Exclusive range end, ISO-8601.'),
      }),
      call: async (args) => {
        const window = resolveVisitWindow({
          from: typeof args.from === 'string' ? args.from : null,
          to: typeof args.to === 'string' ? args.to : null,
          now: new Date(),
        });
        if ('error' in window) return failure(window.error);
        const visits = await listUpcomingVisits(admin, actor, visitListFilter(actor, window));
        return text({ visits });
      },
    });
  }

  if (toolAllowed(actor, 'get_visit')) {
    tools.push({
      name: 'get_visit',
      description:
        'Read one visit in this workspace. A visit in another workspace is not found. Field employees only see a visit assigned to them. Payment methods and entry codes are not included.',
      inputSchema: objectSchema({ visit_id: stringProp('Visit id.') }, ['visit_id']),
      call: async (args) => {
        const id = parseRecordId(typeof args.visit_id === 'string' ? args.visit_id : null);
        if (typeof id !== 'string') return failure(id.error);
        const visit = await getVisit(admin, actor, id);
        if (!visit) return failure('That visit was not found in this workspace.');
        return text({ visit });
      },
    });
  }

  if (toolAllowed(actor, 'search_clients')) {
    tools.push({
      name: 'search_clients',
      description:
        'Search this workspace for clients by name, email, phone, or company. At most 25 matches. Does not include payment methods or entry codes.',
      inputSchema: objectSchema({ query: stringProp('Name, email, phone, or company.') }, [
        'query',
      ]),
      call: async (args) => {
        const query = searchText(typeof args.query === 'string' ? args.query : null);
        if (typeof query !== 'string') return failure(query.error);
        const clients = await searchClients(admin, actor, query);
        return text({ clients });
      },
    });
  }

  if (toolAllowed(actor, 'get_client')) {
    tools.push({
      name: 'get_client',
      description:
        'Read one client in this workspace, including service addresses. A client in another workspace is not found. Payment methods and entry codes are not included.',
      inputSchema: objectSchema({ client_id: stringProp('Client id.') }, ['client_id']),
      call: async (args) => {
        const id = parseRecordId(typeof args.client_id === 'string' ? args.client_id : null);
        if (typeof id !== 'string') return failure(id.error);
        const client = await getClient(admin, actor, id);
        if (!client) return failure('That client was not found in this workspace.');
        return text({ client });
      },
    });
  }

  if (toolAllowed(actor, 'list_quotes')) {
    tools.push({
      name: 'list_quotes',
      description:
        'List quotes in this workspace. Optional status: draft, sent, accepted, declined, or expired. At most 50 quotes.',
      inputSchema: objectSchema({ status: stringProp('Quote status filter.') }),
      call: async (args) => {
        const status = parseQuoteStatus(typeof args.status === 'string' ? args.status : null);
        if (typeof status !== 'string') return failure(status.error);
        const quotes = await listQuotes(admin, actor, status);
        return text({ quotes });
      },
    });
  }

  if (toolAllowed(actor, 'list_invoices')) {
    tools.push({
      name: 'list_invoices',
      description:
        'List invoices in this workspace. Optional status: draft, open, paid, or void. At most 50 invoices. total_outstanding_cents is the unpaid balance of open invoices in this workspace. No card or bank details are included.',
      inputSchema: objectSchema({ status: stringProp('Invoice status filter.') }),
      call: async (args) => {
        const status = parseInvoiceStatus(typeof args.status === 'string' ? args.status : null);
        if (typeof status !== 'string') return failure(status.error);
        return text(await listInvoices(admin, actor, status));
      },
    });
  }

  return tools;
}

function rpc(id: unknown, result: unknown): Response {
  return Response.json(
    { jsonrpc: '2.0', id: id ?? null, result },
    { headers: { 'cache-control': 'no-store' } },
  );
}

function rpcError(id: unknown, code: number, message: string): Response {
  return Response.json(
    { jsonrpc: '2.0', id: id ?? null, error: { code, message } },
    { headers: { 'cache-control': 'no-store' } },
  );
}

/**
 * Stateless Streamable HTTP. The official SDK pulls an Express tree that this
 * repo's dependency review rejects, so this handler speaks the JSON-RPC methods
 * the inspector and remote clients use: initialize, tools/list, and tools/call.
 * Clients should send Accept: application/json, text/event-stream. Responses are JSON.
 */
export async function handleMcpTransport(
  request: Request,
  admin: Db,
  actor: McpActor,
): Promise<Response> {
  if (request.method === 'GET' || request.method === 'DELETE') {
    return new Response(null, {
      status: 405,
      headers: { allow: 'POST, OPTIONS', 'cache-control': 'no-store' },
    });
  }

  let message: Json;
  try {
    const parsed = (await request.json()) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return rpcError(null, -32600, 'Expected a single JSON-RPC object.');
    }
    message = parsed as Json;
  } catch {
    return rpcError(null, -32700, 'Parse error.');
  }

  const method = typeof message.method === 'string' ? message.method : '';
  const id = message.id;
  if (method.startsWith('notifications/')) {
    return new Response(null, { status: 202, headers: { 'cache-control': 'no-store' } });
  }

  if (method === 'initialize') {
    return rpc(id, {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'clean-scheduler', version: '1.0.0' },
    });
  }
  if (method === 'ping') return rpc(id, {});

  const tools = toolsFor(admin, actor);
  if (method === 'tools/list') {
    return rpc(id, {
      tools: tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      })),
    });
  }

  if (method === 'tools/call') {
    const params = message.params;
    const record =
      params && typeof params === 'object' && !Array.isArray(params) ? (params as Json) : {};
    const name = typeof record.name === 'string' ? record.name : '';
    const args =
      record.arguments && typeof record.arguments === 'object' && !Array.isArray(record.arguments)
        ? (record.arguments as Json)
        : {};
    const tool = tools.find((item) => item.name === name);
    if (!tool) return rpcError(id, -32602, `Unknown tool: ${name}`);
    try {
      const result = await tool.call(args);
      return rpc(id, {
        content: [{ type: 'text', text: result.text }],
        ...(result.isError ? { isError: true } : {}),
      });
    } catch {
      return rpc(id, {
        isError: true,
        content: [{ type: 'text', text: 'The connector could not read that.' }],
      });
    }
  }

  return rpcError(id, -32601, `Method not found: ${method}`);
}
