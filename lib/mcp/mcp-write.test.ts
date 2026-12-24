import { describe, expect, it } from 'vitest';
import { defaultPermissionsForSystemRole } from '@/lib/tenant/permissionCatalog';
import { actorFromMembership, mcpToolsFor, toolCallGate, type McpActor } from '@/lib/mcp/access';
import { handleMcpTransport } from '@/lib/mcp/server';
import { grantScope, parseRequestedScope, scopeIncludesWrite } from '@/lib/mcp/scopes';
import {
  parseCreateClient,
  parseCreateQuote,
  parseCreateVisit,
  visitInsertRow,
  workspaceRow,
} from '@/lib/mcp/writeInput';
import type { Database } from '@/lib/supabase/database.types';
import type { SupabaseClient } from '@supabase/supabase-js';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const USER = '11111111-1111-4111-8111-111111111510';
const GRANT = '11111111-1111-4111-8111-111111111511';

function actor(
  role: 'owner' | 'admin' | 'employee' | 'viewer',
  scope: 'mcp:read' | 'mcp:read mcp:write',
): McpActor {
  return actorFromMembership({
    userId: USER,
    membershipTenantId: TENANT_A,
    role,
    permissions: defaultPermissionsForSystemRole(role),
    scope,
    grantId: GRANT,
  });
}

function call(name: string, args: Record<string, unknown> = {}) {
  return new Request('http://lvh.me:3000/api/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
}

describe('mcp:write scope', () => {
  it('keeps read as the default and accepts write only with read', () => {
    expect(parseRequestedScope('')).toEqual({ ok: true, scope: 'mcp:read' });
    expect(parseRequestedScope('mcp:write mcp:read')).toEqual({
      ok: true,
      scope: 'mcp:read mcp:write',
    });
    expect(parseRequestedScope('mcp:write').ok).toBe(false);
    expect(parseRequestedScope('mcp:admin').ok).toBe(false);
    expect(grantScope({ requested: 'mcp:read mcp:write', allowWrite: false })).toBe('mcp:read');
    expect(grantScope({ requested: 'mcp:read mcp:write', allowWrite: true })).toBe(
      'mcp:read mcp:write',
    );
    expect(grantScope({ requested: 'mcp:read', allowWrite: true })).toBe('mcp:read');
    expect(scopeIncludesWrite('mcp:read')).toBe(false);
  });

  it('hides write tools unless the token and the role both allow them', () => {
    expect(mcpToolsFor(actor('owner', 'mcp:read'))).not.toContain('create_client');
    expect(mcpToolsFor(actor('owner', 'mcp:read mcp:write'))).toEqual(
      expect.arrayContaining([
        'create_client',
        'create_visit',
        'create_quote',
        'update_visit',
        'update_website',
        'update_website_page',
        'create_invoice',
        'record_payment',
        'create_message',
      ]),
    );
    expect(mcpToolsFor(actor('employee', 'mcp:read mcp:write'))).toEqual([
      'list_upcoming_visits',
      'get_visit',
    ]);
    expect(mcpToolsFor(actor('viewer', 'mcp:read mcp:write'))).not.toContain('update_client');
    expect(toolCallGate(actor('owner', 'mcp:read'), 'create_visit')).toBe('insufficient_scope');
    expect(toolCallGate(actor('owner', 'mcp:read mcp:write'), 'create_visit')).toBe('ok');
    expect(toolCallGate(actor('viewer', 'mcp:read mcp:write'), 'create_quote')).toBe('denied');
    expect(toolCallGate(actor('owner', 'mcp:read'), 'delete_tenant')).toBe('unknown');
  });

  it('returns 403 when a read token calls a write tool', async () => {
    const response = await handleMcpTransport(
      call('update_quote', { quote_id: TENANT_A }),
      {} as SupabaseClient<Database>,
      actor('owner', 'mcp:read'),
    );
    expect(response.status).toBe(403);
    const body = (await response.json()) as { error?: string };
    expect(body.error).toBe('insufficient_scope');
    expect(response.headers.get('www-authenticate')).toContain('insufficient_scope');
  });

  it('lists write tools only for a write token', async () => {
    const request = new Request('http://lvh.me:3000/api/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    const read = await handleMcpTransport(
      request.clone(),
      {} as SupabaseClient<Database>,
      actor('owner', 'mcp:read'),
    );
    const write = await handleMcpTransport(
      request.clone(),
      {} as SupabaseClient<Database>,
      actor('owner', 'mcp:read mcp:write'),
    );
    const readNames = (
      (await read.json()) as { result: { tools: { name: string }[] } }
    ).result.tools.map((tool) => tool.name);
    const writeTools = (
      (await write.json()) as {
        result: { tools: { name: string; annotations: { readOnlyHint: boolean } }[] };
      }
    ).result.tools;
    expect(readNames).not.toContain('create_client');
    const createClient = writeTools.find((tool) => tool.name === 'create_client');
    expect(createClient?.annotations.readOnlyHint).toBe(false);
  });
});

describe('mcp write validation', () => {
  const owner = actor('owner', 'mcp:read mcp:write');

  it('rejects a foreign workspace, a bad visit, and a price on create', () => {
    expect(
      parseCreateClient({ first_name: 'Ada', idempotency_key: 'client-key', tenant_id: TENANT_B }),
    ).toEqual({
      error: 'The workspace comes from the connection.',
    });
    expect(
      parseCreateVisit({
        idempotency_key: 'visit-key1',
        customer_id: TENANT_A,
        starts_at: '2026-12-20T15:00:00.000Z',
        ends_at: '2026-12-20T14:00:00.000Z',
      }),
    ).toEqual({ error: 'The end must be after the start.' });
    const cancelled = parseCreateVisit({
      idempotency_key: 'visit-key1',
      customer_id: TENANT_A,
      starts_at: '2026-12-20T15:00:00.000Z',
      ends_at: '2026-12-20T16:00:00.000Z',
      status: 'cancelled',
    });
    expect('error' in cancelled ? cancelled.error : '').toMatch(/cannot change billing/i);
    expect(
      parseCreateQuote({
        idempotency_key: 'quote-key1',
        customer_id: TENANT_A,
        title: 'A',
        lines: [],
      }),
    ).toMatchObject({
      error: expect.stringMatching(/lines/),
    });
  });

  it('stamps the connection tenant and drops another workspace row', () => {
    const parsed = parseCreateVisit({
      idempotency_key: 'visit-key1',
      customer_id: TENANT_B,
      title: 'Hall',
      starts_at: '2026-12-20T15:00:00.000Z',
      ends_at: '2026-12-20T16:00:00.000Z',
    });
    if ('error' in parsed) throw new Error(parsed.error);
    const row = visitInsertRow(owner, parsed);
    expect(row.tenant_id).toBe(TENANT_A);
    expect(row.customer_id).toBe(TENANT_B);
    expect(row.status).toBe('scheduled');
    expect(row).not.toHaveProperty('expected_amount_cents');
    expect(workspaceRow(owner, { tenant_id: TENANT_B, id: 'x' })).toBeNull();
    expect(workspaceRow(owner, { tenant_id: TENANT_A, id: 'x' })?.id).toBe('x');
  });

  it('accepts a client and a draft quote', () => {
    const client = parseCreateClient({
      idempotency_key: 'client-key',
      first_name: 'Ada',
      last_name: 'Lovelace',
      email: 'Ada@Example.test',
      notes: 'Gate is on the side door',
    });
    if ('error' in client) throw new Error(client.error);
    expect(client.email).toBe('ada@example.test');
    expect(client.notes).toContain('side door');
    const quote = parseCreateQuote({
      idempotency_key: 'quote-key1',
      customer_id: TENANT_A,
      title: 'Spring clean',
      lines: [{ label: 'Kitchen', amount_cents: 8000 }],
    });
    if ('error' in quote) throw new Error(quote.error);
    expect(quote.amountCents).toBe(8000);
  });
});
