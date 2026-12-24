import { beforeAll, describe, expect, it } from 'vitest';
import { defaultPermissionsForSystemRole } from '@/lib/tenant/permissionCatalog';
import { actorFromMembership, mcpToolsFor, toolCallGate, type McpActor } from '@/lib/mcp/access';
import {
  parseCreateInvoice,
  parseRecordPayment,
  parseUpdateInvoice,
} from '@/lib/mcp/billingWriteInput';
import { parseCreateMessage } from '@/lib/mcp/messageWriteInput';
import { handleMcpTransport } from '@/lib/mcp/server';
import type { Database } from '@/lib/supabase/database.types';
import type { SupabaseClient } from '@supabase/supabase-js';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const USER = '11111111-1111-4111-8111-111111111510';
const GRANT = '11111111-1111-4111-8111-111111111511';
const CLIENT_A = '11111111-1111-4111-8111-111111111201';
const CLIENT_B = '22222222-2222-4222-8222-222222222201';
const INVOICE_A = '11111111-1111-4111-8111-111111111701';
const INVOICE_B = '22222222-2222-4222-8222-222222222701';
const INVOICE_DRAFT = '11111111-1111-4111-8111-111111111702';
const THREAD_A = '11111111-1111-4111-8111-111111111801';
const THREAD_B = '22222222-2222-4222-8222-222222222801';

type Row = Record<string, unknown>;

function actor(
  role: 'owner' | 'admin' | 'employee' | 'viewer',
  scope: 'mcp:read' | 'mcp:read mcp:write',
  tenantId = TENANT_A,
): McpActor {
  return actorFromMembership({
    userId: USER,
    membershipTenantId: tenantId,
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

function toolPayload(body: { result?: { content?: { text?: string }[]; isError?: boolean } }) {
  const text = body.result?.content?.[0]?.text ?? '';
  return {
    text,
    isError: Boolean(body.result?.isError),
    json: text.startsWith('{') ? JSON.parse(text) : null,
  };
}

class Query {
  private filters: Array<(row: Row) => boolean> = [];
  private patch: Row | null = null;
  private inserted: Row | null = null;
  private limitCount: number | null = null;
  private insertError: { message: string; code: string } | null = null;

  constructor(
    private readonly table: string,
    private readonly store: Record<string, Row[]>,
  ) {}

  select() {
    return this;
  }

  insert(row: Row) {
    if (this.table === 'mcp_write_requests') {
      const existing = (this.store.mcp_write_requests ?? []).find(
        (item) =>
          item.tenant_id === row.tenant_id &&
          item.grant_id === row.grant_id &&
          item.tool === row.tool &&
          item.idempotency_key === row.idempotency_key,
      );
      if (existing) {
        this.insertError = { message: 'duplicate key', code: '23505' };
        this.inserted = null;
        return this;
      }
    }
    this.inserted = { ...row, id: row.id ?? crypto.randomUUID() };
    return this;
  }

  update(row: Row) {
    this.patch = row;
    return this;
  }

  delete() {
    this.patch = { __delete: true };
    return this;
  }

  eq(column: string, value: unknown) {
    this.filters.push((row) => row[column] === value);
    return this;
  }

  limit(count: number) {
    this.limitCount = count;
    return this;
  }

  private rows(): Row[] {
    let rows = (this.store[this.table] ?? []).filter((row) => this.filters.every((fn) => fn(row)));
    if (this.limitCount != null) rows = rows.slice(0, this.limitCount);
    return rows;
  }

  private apply(): { data: Row[]; error: { message: string; code: string } | null } {
    if (this.insertError) return { data: [], error: this.insertError };
    if (this.inserted) {
      const table = this.store[this.table] ?? [];
      table.push(this.inserted);
      this.store[this.table] = table;
      if (this.table === 'tenant_invoice_payments') {
        const invoice = (this.store.tenant_invoices ?? []).find(
          (row) => row.id === this.inserted?.invoice_id,
        );
        if (invoice && invoice.status !== 'void') {
          const paid = Math.min(
            Number(invoice.amount_cents ?? 0),
            Number(invoice.amount_paid_cents ?? 0) + Number(this.inserted.amount_cents ?? 0),
          );
          invoice.amount_paid_cents = paid;
          invoice.status = paid >= Number(invoice.amount_cents ?? 0) ? 'paid' : 'open';
        }
      }
      return { data: [this.inserted], error: null };
    }
    const matched = this.rows();
    if (this.patch?.__delete) {
      this.store[this.table] = (this.store[this.table] ?? []).filter(
        (row) => !matched.includes(row),
      );
      return { data: matched, error: null };
    }
    if (this.patch) {
      for (const row of matched) Object.assign(row, this.patch);
    }
    return { data: matched, error: null };
  }

  maybeSingle() {
    const result = this.apply();
    return Promise.resolve({ data: result.data[0] ?? null, error: result.error });
  }

  then<T>(resolve: (value: { data: Row[]; error: { message: string; code: string } | null }) => T) {
    return Promise.resolve(this.apply()).then(resolve);
  }
}

function fakeAdmin(store: Record<string, Row[]>): SupabaseClient<Database> {
  return {
    from(table: string) {
      return new Query(table, store);
    },
  } as unknown as SupabaseClient<Database>;
}

function seedStore(): Record<string, Row[]> {
  return {
    customers: [
      { id: CLIENT_A, tenant_id: TENANT_A },
      { id: CLIENT_B, tenant_id: TENANT_B },
    ],
    tenant_customer_properties: [],
    tenant_quotes: [],
    tenant_scheduled_visits: [],
    tenant_invoices: [
      {
        id: INVOICE_A,
        tenant_id: TENANT_A,
        customer_id: CLIENT_A,
        title: 'Alpha open',
        status: 'open',
        amount_cents: 10000,
        amount_paid_cents: 0,
        notes: 'Office only',
      },
      {
        id: INVOICE_DRAFT,
        tenant_id: TENANT_A,
        customer_id: CLIENT_A,
        title: 'Alpha draft',
        status: 'draft',
        amount_cents: 5000,
        amount_paid_cents: 0,
        notes: null,
      },
      {
        id: INVOICE_B,
        tenant_id: TENANT_B,
        customer_id: CLIENT_B,
        title: 'Beta secret',
        status: 'open',
        amount_cents: 22000,
        amount_paid_cents: 0,
        notes: 'Beta only',
      },
    ],
    tenant_invoice_payments: [],
    tenant_payment_events: [],
    tenant_webhook_endpoints: [],
    customer_subscriptions: [],
    customer_support_threads: [
      {
        id: THREAD_A,
        tenant_id: TENANT_A,
        customer_id: CLIENT_A,
        subject: 'Gate code',
        status: 'open',
      },
      {
        id: THREAD_B,
        tenant_id: TENANT_B,
        customer_id: CLIENT_B,
        subject: 'Beta thread',
        status: 'open',
      },
    ],
    customer_support_messages: [],
    user_profiles: [{ user_id: USER, display_name: 'Owner A', first_name: 'Ada', last_name: 'A' }],
    mcp_write_requests: [],
  };
}

beforeAll(() => {
  process.env.NEXT_PUBLIC_APP_ENV ??= 'local';
  process.env.NEXT_PUBLIC_APP_DOMAIN ??= 'lvh.me:3000';
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'http://127.0.0.1:54321';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= 'test-anon-key';
});

describe('MCP invoice, payment, and message validation', () => {
  it('rejects a foreign workspace, a card charge, and a send flag', () => {
    expect(
      parseCreateInvoice({
        idempotency_key: 'invoice-key',
        customer_id: CLIENT_A,
        amount_cents: 2500,
        tenant_id: TENANT_B,
      }),
    ).toEqual({ error: 'The workspace comes from the connection.' });
    expect(
      parseCreateInvoice({
        idempotency_key: 'invoice-key',
        customer_id: CLIENT_A,
        amount_cents: 2500,
        send: true,
      }),
    ).toMatchObject({ error: expect.stringMatching(/cannot send an invoice/i) });
    expect(
      parseRecordPayment({
        idempotency_key: 'payment-key',
        invoice_id: INVOICE_A,
        amount_cents: 2500,
        method: 'card',
      }),
    ).toMatchObject({ error: expect.stringMatching(/card charges stay in the office/i) });
    expect(
      parseRecordPayment({
        idempotency_key: 'payment-key',
        invoice_id: INVOICE_A,
        amount_cents: 2500,
        charge: true,
      }),
    ).toMatchObject({ error: expect.stringMatching(/cannot send an invoice/i) });
    expect(
      parseCreateMessage({
        idempotency_key: 'message-key',
        thread_id: THREAD_A,
        body: 'On our way',
        email: true,
      }),
    ).toMatchObject({ error: expect.stringMatching(/cannot send email/i) });
    expect(parseUpdateInvoice({ invoice_id: INVOICE_DRAFT, amount_cents: 1 })).toMatchObject({
      error: expect.stringMatching(/cannot send an invoice/i),
    });
  });
});

describe('MCP invoice, payment, and message tools', () => {
  it('lists the new write tools only with mcp:write and billing or message rights', () => {
    expect(mcpToolsFor(actor('owner', 'mcp:read'))).not.toContain('create_invoice');
    expect(mcpToolsFor(actor('owner', 'mcp:read mcp:write'))).toEqual(
      expect.arrayContaining([
        'create_invoice',
        'update_invoice',
        'record_payment',
        'create_message',
      ]),
    );
    expect(mcpToolsFor(actor('viewer', 'mcp:read mcp:write'))).not.toContain('record_payment');
    expect(mcpToolsFor(actor('viewer', 'mcp:read mcp:write'))).not.toContain('create_message');
    expect(mcpToolsFor(actor('employee', 'mcp:read mcp:write'))).not.toContain('create_invoice');
    expect(toolCallGate(actor('owner', 'mcp:read'), 'record_payment')).toBe('insufficient_scope');
    expect(toolCallGate(actor('owner', 'mcp:read mcp:write'), 'create_message')).toBe('ok');
  });

  it('returns 403 when a read token records a payment', async () => {
    const response = await handleMcpTransport(
      call('record_payment', {
        idempotency_key: 'payment-key',
        invoice_id: INVOICE_A,
        amount_cents: 1000,
      }),
      fakeAdmin(seedStore()),
      actor('owner', 'mcp:read'),
    );
    expect(response.status).toBe(403);
    const body = (await response.json()) as { error?: string };
    expect(body.error).toBe('insufficient_scope');
  });

  it('creates a draft invoice, records an offline payment, and stays in the workspace', async () => {
    const store = seedStore();
    const admin = fakeAdmin(store);
    const writeActor = actor('owner', 'mcp:read mcp:write');

    const foreign = await handleMcpTransport(
      call('create_invoice', {
        idempotency_key: 'invoice-foreign',
        customer_id: CLIENT_B,
        amount_cents: 2500,
      }),
      admin,
      writeActor,
    );
    expect(toolPayload((await foreign.json()) as never).text).toMatch(/not found/i);

    const created = await handleMcpTransport(
      call('create_invoice', {
        idempotency_key: 'invoice-key1',
        customer_id: CLIENT_A,
        title: 'March clean',
        amount_cents: 4500,
        notes: 'Draft only',
      }),
      admin,
      writeActor,
    );
    const createdPayload = toolPayload((await created.json()) as never);
    expect(createdPayload.isError).toBe(false);
    expect(createdPayload.json.status).toBe('draft');
    const invoiceId = createdPayload.json.invoice_id as string;
    expect(
      store.tenant_invoices?.some((row) => row.id === invoiceId && row.status === 'draft'),
    ).toBe(true);
    expect(store.tenant_invoices?.find((row) => row.id === INVOICE_B)?.title).toBe('Beta secret');

    const replay = await handleMcpTransport(
      call('create_invoice', {
        idempotency_key: 'invoice-key1',
        customer_id: CLIENT_A,
        title: 'March clean',
        amount_cents: 4500,
        notes: 'Draft only',
      }),
      admin,
      writeActor,
    );
    const replayPayload = toolPayload((await replay.json()) as never);
    expect(replayPayload.json.invoice_id).toBe(invoiceId);
    expect(replayPayload.json.replayed).toBe(true);

    const updated = await handleMcpTransport(
      call('update_invoice', { invoice_id: invoiceId, title: 'March clean updated' }),
      admin,
      writeActor,
    );
    expect(toolPayload((await updated.json()) as never).isError).toBe(false);
    expect(store.tenant_invoices?.find((row) => row.id === invoiceId)?.title).toBe(
      'March clean updated',
    );

    const draftPay = await handleMcpTransport(
      call('record_payment', {
        idempotency_key: 'payment-draft',
        invoice_id: invoiceId,
        amount_cents: 1000,
        method: 'cash',
      }),
      admin,
      writeActor,
    );
    expect(toolPayload((await draftPay.json()) as never).text).toMatch(/open invoice/i);

    const foreignPay = await handleMcpTransport(
      call('record_payment', {
        idempotency_key: 'payment-foreign',
        invoice_id: INVOICE_B,
        amount_cents: 1000,
        method: 'cash',
      }),
      admin,
      writeActor,
    );
    expect(toolPayload((await foreignPay.json()) as never).text).toMatch(/not found/i);
    expect(store.tenant_invoice_payments).toHaveLength(0);

    const paid = await handleMcpTransport(
      call('record_payment', {
        idempotency_key: 'payment-key1',
        invoice_id: INVOICE_A,
        amount_cents: 2500,
        method: 'check',
        check_number: '1044',
      }),
      admin,
      writeActor,
    );
    const paidPayload = toolPayload((await paid.json()) as never);
    expect(paidPayload.isError).toBe(false);
    expect(paidPayload.json.amount_cents).toBe(2500);
    expect(paidPayload.json.method).toBe('check');
    expect(store.tenant_invoice_payments?.[0]?.recorded_via).toBe('manual');
    expect(store.tenant_invoice_payments?.[0]?.tenant_id).toBe(TENANT_A);
    expect(store.tenant_invoices?.find((row) => row.id === INVOICE_A)?.amount_paid_cents).toBe(
      2500,
    );
    expect(store.tenant_payment_events?.[0]?.action).toBe('payment.recorded');

    const audit = store.mcp_write_requests ?? [];
    expect(audit.some((row) => row.tool === 'create_invoice' && row.tenant_id === TENANT_A)).toBe(
      true,
    );
    expect(audit.some((row) => row.tool === 'record_payment' && row.tenant_id === TENANT_A)).toBe(
      true,
    );
    expect(audit.every((row) => row.tenant_id === TENANT_A)).toBe(true);
  });

  it('saves a support reply without sending and hides another workspace thread', async () => {
    const store = seedStore();
    const admin = fakeAdmin(store);
    const writeActor = actor('owner', 'mcp:read mcp:write');

    const foreign = await handleMcpTransport(
      call('create_message', {
        idempotency_key: 'message-foreign',
        thread_id: THREAD_B,
        body: 'Should not land',
      }),
      admin,
      writeActor,
    );
    expect(toolPayload((await foreign.json()) as never).text).toMatch(/not found/i);
    expect(store.customer_support_messages).toHaveLength(0);

    const created = await handleMcpTransport(
      call('create_message', {
        idempotency_key: 'message-key1',
        thread_id: THREAD_A,
        body: 'We can come Thursday.',
      }),
      admin,
      writeActor,
    );
    const payload = toolPayload((await created.json()) as never);
    expect(payload.isError).toBe(false);
    expect(payload.json.emailed).toBe(false);
    expect(store.customer_support_messages?.[0]?.body).toBe('We can come Thursday.');
    expect(store.customer_support_messages?.[0]?.is_from_customer).toBe(false);
    expect(store.customer_support_messages?.[0]?.thread_id).toBe(THREAD_A);
    expect(
      (store.mcp_write_requests ?? []).some(
        (row) => row.tool === 'create_message' && row.tenant_id === TENANT_A,
      ),
    ).toBe(true);
  });
});
