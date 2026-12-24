import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import {
  isWriteTool,
  parseInvoiceStatus,
  parseQuoteStatus,
  parseRecordId,
  resolveVisitWindow,
  searchText,
  toolAllowed,
  toolCallGate,
  toolDeniedMessage,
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
import { insufficientScopeResponse } from '@/lib/mcp/http';
import { executeMcpWrite } from '@/lib/mcp/writes';
import { getWebsite } from '@/lib/mcp/websiteData';

type Db = SupabaseClient<Database>;

type Json = Record<string, unknown>;

type ToolHandler = {
  name: McpToolName;
  description: string;
  inputSchema: Json;
  readOnly: boolean;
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
      readOnly: true,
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
      readOnly: true,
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
      readOnly: true,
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
      readOnly: true,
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
      readOnly: true,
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
      readOnly: true,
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

  if (toolAllowed(actor, 'get_website')) {
    tools.push({
      name: 'get_website',
      readOnly: true,
      description:
        'Read this workspace marketing website: publish state, appearance including the custom accent hex, site defaults, pages, sections, and public URLs. A page in another workspace is not found.',
      inputSchema: objectSchema({
        page_id: stringProp('Optional page id. Omit to return every page.'),
      }),
      call: async (args) => {
        let pageId: string | null = null;
        if (typeof args.page_id === 'string' && args.page_id.trim()) {
          const id = parseRecordId(args.page_id);
          if (typeof id !== 'string') return failure(id.error);
          pageId = id;
        }
        const website = await getWebsite(admin, actor, pageId);
        if ('error' in website) return failure(website.error);
        return text({ website });
      },
    });
  }

  if (toolAllowed(actor, 'create_client')) {
    tools.push({
      name: 'create_client',
      readOnly: false,
      description:
        'Create a client in this workspace. Requires idempotency_key. Does not send email or a portal invite. Optional address is stored for later geocoding.',
      inputSchema: objectSchema(
        {
          idempotency_key: stringProp('8 to 80 letters, numbers, _ or -.'),
          first_name: stringProp('Given name.'),
          last_name: stringProp('Family name.'),
          email: stringProp('Email address.'),
          phone: stringProp('Phone number.'),
          company_name: stringProp('Company name.'),
          notes: stringProp('Office notes. Not an entry code.'),
          address_line1: stringProp('Street address.'),
          address_line2: stringProp('Apartment or suite.'),
          city: stringProp('City.'),
          state: stringProp('State.'),
          postal_code: stringProp('Postal code.'),
        },
        ['idempotency_key', 'first_name'],
      ),
      call: (args) => runWrite(admin, actor, 'create_client', args),
    });
  }

  if (toolAllowed(actor, 'update_client')) {
    tools.push({
      name: 'update_client',
      readOnly: false,
      description:
        'Update a client name, phone, company, or office notes in this workspace. Does not change email, status, or payment methods.',
      inputSchema: objectSchema(
        {
          client_id: stringProp('Client id.'),
          idempotency_key: stringProp('Optional idempotency key.'),
          first_name: stringProp('Given name.'),
          last_name: stringProp('Family name.'),
          phone: stringProp('Phone number.'),
          company_name: stringProp('Company name.'),
          notes: stringProp('Office notes.'),
        },
        ['client_id'],
      ),
      call: (args) => runWrite(admin, actor, 'update_client', args),
    });
  }

  if (toolAllowed(actor, 'create_visit')) {
    tools.push({
      name: 'create_visit',
      readOnly: false,
      description:
        'Schedule one service visit in this workspace. Status is scheduled. Does not set a price, assign crew, or cancel anything.',
      inputSchema: objectSchema(
        {
          idempotency_key: stringProp('8 to 80 letters, numbers, _ or -.'),
          customer_id: stringProp('Client id in this workspace.'),
          title: stringProp('Visit title. Defaults to Visit.'),
          notes: stringProp('Job notes.'),
          starts_at: stringProp('Start, ISO-8601.'),
          ends_at: stringProp('End, ISO-8601. At most 7 days after the start.'),
        },
        ['idempotency_key', 'customer_id', 'starts_at', 'ends_at'],
      ),
      call: (args) => runWrite(admin, actor, 'create_visit', args),
    });
  }

  if (toolAllowed(actor, 'update_visit')) {
    tools.push({
      name: 'update_visit',
      readOnly: false,
      description:
        'Update the title, notes, or time of one scheduled visit in this workspace. Repeating visits, checked-in visits, price, and crew stay in the schedule.',
      inputSchema: objectSchema(
        {
          visit_id: stringProp('Visit id.'),
          idempotency_key: stringProp('Optional idempotency key.'),
          title: stringProp('Visit title.'),
          notes: stringProp('Job notes.'),
          starts_at: stringProp('New start, ISO-8601. Send ends_at too.'),
          ends_at: stringProp('New end, ISO-8601.'),
        },
        ['visit_id'],
      ),
      call: (args) => runWrite(admin, actor, 'update_visit', args),
    });
  }

  if (toolAllowed(actor, 'create_quote')) {
    tools.push({
      name: 'create_quote',
      readOnly: false,
      description:
        'Create a draft quote in this workspace. It is not sent. Lines are a label and amount_cents. Does not charge a card.',
      inputSchema: objectSchema(
        {
          idempotency_key: stringProp('8 to 80 letters, numbers, _ or -.'),
          customer_id: stringProp('Client id in this workspace.'),
          title: stringProp('Quote title.'),
          notes: stringProp('Notes the client can see on the draft.'),
          internal_notes: stringProp('Office notes.'),
          lines: {
            type: 'array',
            description: '1 to 20 services, each with label and amount_cents.',
            items: objectSchema(
              {
                label: stringProp('Service name.'),
                amount_cents: { type: 'integer', description: 'Price in cents.' },
              },
              ['label', 'amount_cents'],
            ),
          },
        },
        ['idempotency_key', 'customer_id', 'title', 'lines'],
      ),
      call: (args) => runWrite(admin, actor, 'create_quote', args),
    });
  }

  if (toolAllowed(actor, 'update_quote')) {
    tools.push({
      name: 'update_quote',
      readOnly: false,
      description:
        'Update the title or notes on an unlocked draft quote in this workspace. Does not send the quote or change the price.',
      inputSchema: objectSchema(
        {
          quote_id: stringProp('Quote id.'),
          idempotency_key: stringProp('Optional idempotency key.'),
          title: stringProp('Quote title.'),
          notes: stringProp('Notes the client can see.'),
          internal_notes: stringProp('Office notes.'),
        },
        ['quote_id'],
      ),
      call: (args) => runWrite(admin, actor, 'update_quote', args),
    });
  }

  if (toolAllowed(actor, 'update_website')) {
    tools.push({
      name: 'update_website',
      readOnly: false,
      description:
        'Update this workspace website publish state, appearance, or site defaults. Uses the same hex, URL, and text rules as Website settings. Does not change another workspace.',
      inputSchema: objectSchema({
        idempotency_key: stringProp('Optional idempotency key.'),
        is_published: { type: 'boolean', description: 'Publish or unpublish the site.' },
        site_template: stringProp('classic, modern, or editorial.'),
        color_scheme: stringProp('brand, ocean, forest, slate, sunset, plum, or custom.'),
        custom_accent_color: stringProp('Custom accent hex such as #0D9488.'),
        default_cta_label: stringProp('Primary CTA label.'),
        default_cta_href: stringProp('Primary CTA path or https, mailto, or tel link.'),
        contact_email: stringProp('Public contact email.'),
        contact_phone: stringProp('Public contact phone.'),
        service_area_summary: stringProp('Service area summary.'),
      }),
      call: (args) => runWrite(admin, actor, 'update_website', args),
    });
  }

  if (toolAllowed(actor, 'update_website_page')) {
    tools.push({
      name: 'update_website_page',
      readOnly: false,
      description:
        'Update one website page in this workspace: copy, sections, FAQ, SEO, slug, or draft/published status. HTML is stripped. Home slug stays fixed.',
      inputSchema: objectSchema(
        {
          page_id: stringProp('Page id.'),
          idempotency_key: stringProp('Optional idempotency key.'),
          slug: stringProp('Page slug. Ignored on the home page.'),
          status: stringProp('draft or published.'),
          meta_title: stringProp('SEO title.'),
          meta_description: stringProp('SEO description.'),
          eyebrow: stringProp('Hero eyebrow.'),
          headline: stringProp('Hero headline.'),
          lead: stringProp('Hero lead.'),
          sections: {
            type: 'array',
            description: 'Content sections with title, paragraphs, and bullets.',
          },
          faq: { type: 'array', description: 'FAQ items with question and answer.' },
          cta_title: stringProp('Bottom CTA title.'),
          cta_lead: stringProp('Bottom CTA lead.'),
          location_name: stringProp('Service-area location name.'),
          city: stringProp('Service-area city.'),
          state: stringProp('Service-area state.'),
          postal_code: stringProp('Service-area postal code.'),
        },
        ['page_id'],
      ),
      call: (args) => runWrite(admin, actor, 'update_website_page', args),
    });
  }

  if (toolAllowed(actor, 'create_invoice')) {
    tools.push({
      name: 'create_invoice',
      readOnly: false,
      description:
        'Create a draft invoice in this workspace. It is not sent and does not charge a card. Requires idempotency_key.',
      inputSchema: objectSchema(
        {
          idempotency_key: stringProp('8 to 80 letters, numbers, _ or -.'),
          customer_id: stringProp('Client id in this workspace.'),
          title: stringProp('Invoice title. Defaults to Invoice.'),
          amount_cents: { type: 'integer', description: 'Amount in cents.' },
          notes: stringProp('Invoice notes.'),
          due_date: stringProp('Due date, YYYY-MM-DD.'),
          property_id: stringProp('Service location id in this workspace.'),
          quote_id: stringProp('Quote id for this client.'),
        },
        ['idempotency_key', 'customer_id', 'amount_cents'],
      ),
      call: (args) => runWrite(admin, actor, 'create_invoice', args),
    });
  }

  if (toolAllowed(actor, 'update_invoice')) {
    tools.push({
      name: 'update_invoice',
      readOnly: false,
      description:
        'Update the title, notes, or due date on a draft invoice in this workspace. Does not send the invoice, change the amount, or charge a card.',
      inputSchema: objectSchema(
        {
          invoice_id: stringProp('Invoice id.'),
          idempotency_key: stringProp('Optional idempotency key.'),
          title: stringProp('Invoice title.'),
          notes: stringProp('Invoice notes.'),
          due_date: stringProp('Due date, YYYY-MM-DD.'),
        },
        ['invoice_id'],
      ),
      call: (args) => runWrite(admin, actor, 'update_invoice', args),
    });
  }

  if (toolAllowed(actor, 'record_payment')) {
    tools.push({
      name: 'record_payment',
      readOnly: false,
      description:
        'Record an offline payment on an open invoice in this workspace. Methods: cash, check, zelle, ach, or other. Does not charge a card or use a saved payment method. Requires idempotency_key.',
      inputSchema: objectSchema(
        {
          idempotency_key: stringProp('8 to 80 letters, numbers, _ or -.'),
          invoice_id: stringProp('Open invoice id in this workspace.'),
          amount_cents: {
            type: 'integer',
            description: 'Amount in cents. Capped at the remaining balance.',
          },
          method: stringProp('cash, check, zelle, ach, or other. Defaults to other.'),
          notes: stringProp('Payment notes.'),
          check_number: stringProp('Check number when method is check.'),
          zelle_confirmation: stringProp('Zelle confirmation when method is zelle.'),
        },
        ['idempotency_key', 'invoice_id', 'amount_cents'],
      ),
      call: (args) => runWrite(admin, actor, 'record_payment', args),
    });
  }

  if (toolAllowed(actor, 'create_message')) {
    tools.push({
      name: 'create_message',
      readOnly: false,
      description:
        'Save a staff reply on an open customer support thread in this workspace. Does not send email or SMS. Requires idempotency_key.',
      inputSchema: objectSchema(
        {
          idempotency_key: stringProp('8 to 80 letters, numbers, _ or -.'),
          thread_id: stringProp('Support thread id in this workspace.'),
          body: stringProp('Reply text.'),
        },
        ['idempotency_key', 'thread_id', 'body'],
      ),
      call: (args) => runWrite(admin, actor, 'create_message', args),
    });
  }

  if (toolAllowed(actor, 'send_invoice')) {
    tools.push({
      name: 'send_invoice',
      readOnly: false,
      description:
        'Email an invoice in this workspace with the same office invoice-send path. Does not change invoice status or charge a card. Requires idempotency_key.',
      inputSchema: objectSchema(
        {
          idempotency_key: stringProp('8 to 80 letters, numbers, _ or -.'),
          invoice_id: stringProp('Invoice id in this workspace.'),
        },
        ['idempotency_key', 'invoice_id'],
      ),
      call: (args) => runWrite(admin, actor, 'send_invoice', args),
    });
  }

  if (toolAllowed(actor, 'send_message')) {
    tools.push({
      name: 'send_message',
      readOnly: false,
      description:
        'Save a staff reply on an open customer support thread and send the same customer email and push notification as an office reply. Does not send SMS. Requires idempotency_key.',
      inputSchema: objectSchema(
        {
          idempotency_key: stringProp('8 to 80 letters, numbers, _ or -.'),
          thread_id: stringProp('Support thread id in this workspace.'),
          body: stringProp('Reply text.'),
        },
        ['idempotency_key', 'thread_id', 'body'],
      ),
      call: (args) => runWrite(admin, actor, 'send_message', args),
    });
  }

  if (toolAllowed(actor, 'charge_saved_payment_method')) {
    tools.push({
      name: 'charge_saved_payment_method',
      readOnly: false,
      description:
        'Charge a saved card or saved US bank account on an open invoice in this workspace. Uses the office saved-method charge path. A bank debit can stay processing. Requires idempotency_key. Card and bank numbers are not accepted.',
      inputSchema: objectSchema(
        {
          idempotency_key: stringProp('8 to 80 letters, numbers, _ or -.'),
          invoice_id: stringProp('Open invoice id in this workspace.'),
          payment_method_id: stringProp('Saved payment method id for that invoice client.'),
        },
        ['idempotency_key', 'invoice_id', 'payment_method_id'],
      ),
      call: (args) => runWrite(admin, actor, 'charge_saved_payment_method', args),
    });
  }

  if (toolAllowed(actor, 'delete_visit')) {
    tools.push({
      name: 'delete_visit',
      readOnly: false,
      description:
        'Delete one visit in this workspace. Owners and admins only, matching the schedule. Requires confirm true and idempotency_key. A covered visit also needs coverage_party company or customer.',
      inputSchema: objectSchema(
        {
          visit_id: stringProp('Visit id.'),
          confirm: { type: 'boolean', description: 'Must be true to delete.' },
          idempotency_key: stringProp('8 to 80 letters, numbers, _ or -.'),
          coverage_party: stringProp('company or customer when the property has included cleans.'),
        },
        ['visit_id', 'confirm', 'idempotency_key'],
      ),
      call: (args) => runWrite(admin, actor, 'delete_visit', args),
    });
  }

  if (toolAllowed(actor, 'delete_invoice')) {
    tools.push({
      name: 'delete_invoice',
      readOnly: false,
      description:
        'Refused. The office cannot delete an invoice, including a draft or a paid invoice. Requires confirm true and idempotency_key.',
      inputSchema: objectSchema(
        {
          invoice_id: stringProp('Invoice id.'),
          confirm: { type: 'boolean', description: 'Must be true to attempt a delete.' },
          idempotency_key: stringProp('8 to 80 letters, numbers, _ or -.'),
        },
        ['invoice_id', 'confirm', 'idempotency_key'],
      ),
      call: (args) => runWrite(admin, actor, 'delete_invoice', args),
    });
  }

  return tools;
}

async function runWrite(
  admin: Db,
  actor: McpActor,
  tool: McpToolName,
  args: Json,
): Promise<{ text: string; isError?: boolean }> {
  if (!isWriteTool(tool)) return failure('That tool cannot change records.');
  const result = await executeMcpWrite(admin, actor, tool, args);
  if (!result.ok) return failure(result.error);
  return text(result.body);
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
          readOnlyHint: tool.readOnly,
          destructiveHint: tool.name === 'delete_visit' || tool.name === 'delete_invoice',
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
    const gate = toolCallGate(actor, name);
    if (gate === 'insufficient_scope') {
      const metadata = `${new URL(request.url).origin}/.well-known/oauth-protected-resource`;
      return insufficientScopeResponse(metadata);
    }
    if (gate === 'unknown') return rpcError(id, -32602, `Unknown tool: ${name}`);
    if (gate === 'denied') {
      return rpc(id, {
        isError: true,
        content: [{ type: 'text', text: toolDeniedMessage(name as McpToolName) }],
      });
    }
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
