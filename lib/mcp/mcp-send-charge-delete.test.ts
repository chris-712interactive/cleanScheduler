import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultPermissionsForSystemRole } from '@/lib/tenant/permissionCatalog';
import { actorFromMembership, mcpToolsFor, toolCallGate, type McpActor } from '@/lib/mcp/access';
import { parseChargeSavedPaymentMethod } from '@/lib/mcp/chargeWriteInput';
import { parseDeleteVisit } from '@/lib/mcp/deleteWriteInput';
import { parseSendInvoice, parseSendMessage } from '@/lib/mcp/sendWriteInput';
import { handleMcpTransport } from '@/lib/mcp/server';
import { OUTBOUND_SUPPRESSED_MESSAGE } from '@/lib/outbound/suppression';
import type { Database } from '@/lib/supabase/database.types';
import type { SupabaseClient } from '@supabase/supabase-js';

const sendInvoiceEmail = vi.fn();
const sendStaffReply = vi.fn();
const notifyCustomerReply = vi.fn();
const chargeSaved = vi.fn();
const velocity = vi.fn();
const coverageNeeded = vi.fn();
const recordCoverage = vi.fn();
const recordSkip = vi.fn();
const notifyCancel = vi.fn();
const notifySkip = vi.fn();

vi.mock('@/lib/billing/sendTenantInvoiceEmail', () => ({
  sendTenantInvoiceEmailForInvoice: (...args: unknown[]) => sendInvoiceEmail(...args),
}));

vi.mock('@/lib/tenant/supportMessageNotifications', () => ({
  sendStaffSupportReplyNotification: (...args: unknown[]) => sendStaffReply(...args),
}));

vi.mock('@/lib/messaging/supportPushNotifications', () => ({
  notifyCustomerOfStaffSupportReply: (...args: unknown[]) => notifyCustomerReply(...args),
}));

vi.mock('@/lib/billing/savedPaymentMethods', () => ({
  chargeInvoiceWithSavedCard: (...args: unknown[]) => chargeSaved(...args),
  savedPaymentMethodDb: () => ({}),
}));

vi.mock('@/lib/stripe/server', () => ({
  getStripe: () => ({ mocked: true }),
}));

vi.mock('@/lib/billing/connectPaymentVelocity', () => ({
  assertConnectPaymentVelocityAllowed: (...args: unknown[]) => velocity(...args),
}));

vi.mock('@/lib/billing/connectChargeGuard', () => ({
  assertConnectChargeAllowed: (...args: unknown[]) => velocity(...args),
}));

vi.mock('@/lib/billing/applySubscriptionCoverage', () => ({
  propertyHasCoverageSubscription: (...args: unknown[]) => coverageNeeded(...args),
  recordCoverageCancellation: (...args: unknown[]) => recordCoverage(...args),
}));

vi.mock('@/lib/schedule/recurringOccurrenceSkips', () => ({
  recordRecurringOccurrenceSkip: (...args: unknown[]) => recordSkip(...args),
}));

vi.mock('@/lib/email/officeVisitNotifications', () => ({
  notifyCustomerOfficeVisitCancelled: (...args: unknown[]) => notifyCancel(...args),
}));

vi.mock('@/lib/email/recurringSeriesNotifications', () => ({
  notifyCustomerSeriesOccurrenceSkipped: (...args: unknown[]) => notifySkip(...args),
}));

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const USER = '11111111-1111-4111-8111-111111111510';
const GRANT = '11111111-1111-4111-8111-111111111511';
const CLIENT_A = '11111111-1111-4111-8111-111111111201';
const CLIENT_B = '22222222-2222-4222-8222-222222222201';
const INVOICE_A = '11111111-1111-4111-8111-111111111701';
const INVOICE_B = '22222222-2222-4222-8222-222222222701';
const INVOICE_DRAFT = '11111111-1111-4111-8111-111111111702';
const INVOICE_PAID = '11111111-1111-4111-8111-111111111703';
const INVOICE_VOID = '11111111-1111-4111-8111-111111111704';
const INVOICE_OPEN_B = '11111111-1111-4111-8111-111111111705';
const THREAD_A = '11111111-1111-4111-8111-111111111801';
const THREAD_B = '22222222-2222-4222-8222-222222222801';
const VISIT_A = '11111111-1111-4111-8111-111111111901';
const VISIT_B = '22222222-2222-4222-8222-222222222901';
const METHOD_A = '11111111-1111-4111-8111-111111111a01';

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

  private rows(): Row[] {
    return (this.store[this.table] ?? []).filter((row) => this.filters.every((fn) => fn(row)));
  }

  private apply(): { data: Row[]; error: { message: string; code: string } | null } {
    if (this.insertError) return { data: [], error: this.insertError };
    if (this.inserted) {
      const table = this.store[this.table] ?? [];
      table.push(this.inserted);
      this.store[this.table] = table;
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
    tenants: [
      { id: TENANT_A, slug: 'alpha' },
      { id: TENANT_B, slug: 'beta' },
    ],
    tenant_invoices: [
      {
        id: INVOICE_A,
        tenant_id: TENANT_A,
        customer_id: CLIENT_A,
        status: 'open',
        amount_cents: 10000,
        amount_paid_cents: 0,
      },
      {
        id: INVOICE_DRAFT,
        tenant_id: TENANT_A,
        customer_id: CLIENT_A,
        status: 'draft',
        amount_cents: 5000,
        amount_paid_cents: 0,
      },
      {
        id: INVOICE_PAID,
        tenant_id: TENANT_A,
        customer_id: CLIENT_A,
        status: 'paid',
        amount_cents: 5000,
        amount_paid_cents: 5000,
      },
      {
        id: INVOICE_VOID,
        tenant_id: TENANT_A,
        customer_id: CLIENT_A,
        status: 'void',
        amount_cents: 5000,
        amount_paid_cents: 0,
      },
      {
        id: INVOICE_OPEN_B,
        tenant_id: TENANT_A,
        customer_id: CLIENT_A,
        status: 'open',
        amount_cents: 7000,
        amount_paid_cents: 0,
      },
      {
        id: INVOICE_B,
        tenant_id: TENANT_B,
        customer_id: CLIENT_B,
        status: 'open',
        amount_cents: 22000,
        amount_paid_cents: 0,
      },
    ],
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
    tenant_scheduled_visits: [
      {
        id: VISIT_A,
        tenant_id: TENANT_A,
        customer_id: CLIENT_A,
        property_id: null,
        title: 'Alpha visit',
        recurring_rule_id: null,
        starts_at: '2026-12-24T15:00:00.000Z',
        ends_at: '2026-12-24T17:00:00.000Z',
      },
      {
        id: VISIT_B,
        tenant_id: TENANT_B,
        customer_id: CLIENT_B,
        property_id: null,
        title: 'Beta visit',
        recurring_rule_id: null,
        starts_at: '2026-12-24T15:00:00.000Z',
        ends_at: '2026-12-24T17:00:00.000Z',
      },
    ],
    mcp_write_requests: [],
  };
}

beforeAll(() => {
  process.env.NEXT_PUBLIC_APP_ENV ??= 'local';
  process.env.NEXT_PUBLIC_APP_DOMAIN ??= 'lvh.me:3000';
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'http://127.0.0.1:54321';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= 'test-anon-key';
});

beforeEach(() => {
  sendInvoiceEmail.mockReset();
  sendStaffReply.mockReset();
  notifyCustomerReply.mockReset();
  chargeSaved.mockReset();
  velocity.mockReset();
  coverageNeeded.mockReset();
  recordCoverage.mockReset();
  recordSkip.mockReset();
  notifyCancel.mockReset();
  notifySkip.mockReset();
  sendInvoiceEmail.mockResolvedValue({ ok: true });
  sendStaffReply.mockResolvedValue({ status: 'sent' });
  notifyCustomerReply.mockResolvedValue({ status: 'sent', sent: 1 });
  chargeSaved.mockResolvedValue({ ok: true });
  velocity.mockResolvedValue({ ok: true });
  coverageNeeded.mockResolvedValue(false);
  recordCoverage.mockResolvedValue(undefined);
  recordSkip.mockResolvedValue(undefined);
  notifyCancel.mockResolvedValue({ emailed: 1, skipped: 'none' });
  notifySkip.mockResolvedValue({ emailed: 1, skipped: 'none' });
});

describe('MCP send, charge, and delete validation', () => {
  it('rejects a foreign workspace, a card number, and a delete without confirm', () => {
    expect(
      parseSendInvoice({
        idempotency_key: 'send-inv-1',
        invoice_id: INVOICE_DRAFT,
        tenant_id: TENANT_B,
      }),
    ).toEqual({ error: 'The workspace comes from the connection.' });
    expect(
      parseChargeSavedPaymentMethod({
        idempotency_key: 'charge-key',
        invoice_id: INVOICE_A,
        payment_method_id: METHOD_A,
        card_number: '4242424242424242',
      }),
    ).toMatchObject({ error: expect.stringMatching(/Card and bank numbers are not accepted/) });
    expect(
      parseDeleteVisit({
        visit_id: VISIT_A,
        idempotency_key: 'delete-visit',
      }),
    ).toEqual({ error: 'confirm must be true before a record can be deleted.' });
    expect(
      parseSendMessage({
        idempotency_key: 'send-msg-1',
        thread_id: THREAD_A,
        body: 'On our way',
        sms: true,
      }),
    ).toMatchObject({ error: expect.stringMatching(/cannot send a text message/) });
  });
});

describe('MCP send, charge, and delete tools', () => {
  it('lists the new write tools only with mcp:write and the matching permission', () => {
    expect(mcpToolsFor(actor('owner', 'mcp:read'))).not.toContain('send_invoice');
    expect(mcpToolsFor(actor('owner', 'mcp:read mcp:write'))).toEqual(
      expect.arrayContaining([
        'send_invoice',
        'send_message',
        'charge_saved_payment_method',
        'delete_visit',
        'delete_invoice',
      ]),
    );
    expect(mcpToolsFor(actor('viewer', 'mcp:read mcp:write'))).not.toContain('send_invoice');
    expect(mcpToolsFor(actor('viewer', 'mcp:read mcp:write'))).not.toContain('send_message');
    expect(mcpToolsFor(actor('employee', 'mcp:read mcp:write'))).not.toContain('delete_visit');
    expect(toolCallGate(actor('owner', 'mcp:read'), 'send_invoice')).toBe('insufficient_scope');
    expect(toolCallGate(actor('owner', 'mcp:read mcp:write'), 'charge_saved_payment_method')).toBe(
      'ok',
    );
  });

  it('returns 403 when a read token sends an invoice', async () => {
    const response = await handleMcpTransport(
      call('send_invoice', { idempotency_key: 'send-inv-1', invoice_id: INVOICE_DRAFT }),
      fakeAdmin(seedStore()),
      actor('owner', 'mcp:read'),
    );
    expect(response.status).toBe(403);
    const body = (await response.json()) as { error?: string };
    expect(body.error).toBe('insufficient_scope');
  });

  it('sends a draft invoice once and stays in the workspace', async () => {
    const store = seedStore();
    const admin = fakeAdmin(store);
    const writeActor = actor('owner', 'mcp:read mcp:write');

    const foreign = await handleMcpTransport(
      call('send_invoice', { idempotency_key: 'send-foreign', invoice_id: INVOICE_B }),
      admin,
      writeActor,
    );
    expect(toolPayload((await foreign.json()) as never).text).toMatch(/not found/i);
    expect(sendInvoiceEmail).not.toHaveBeenCalled();

    const sent = await handleMcpTransport(
      call('send_invoice', { idempotency_key: 'send-inv-1', invoice_id: INVOICE_DRAFT }),
      admin,
      writeActor,
    );
    const payload = toolPayload((await sent.json()) as never);
    expect(payload.isError).toBe(false);
    expect(payload.json.status).toBe('draft');
    expect(payload.json.emailed).toBe(true);
    expect(sendInvoiceEmail).toHaveBeenCalledTimes(1);
    expect(sendInvoiceEmail.mock.calls[0]?.[1]).toMatchObject({
      tenantId: TENANT_A,
      tenantSlug: 'alpha',
      invoiceId: INVOICE_DRAFT,
    });

    const replay = await handleMcpTransport(
      call('send_invoice', { idempotency_key: 'send-inv-1', invoice_id: INVOICE_DRAFT }),
      admin,
      writeActor,
    );
    expect(toolPayload((await replay.json()) as never).json.replayed).toBe(true);
    expect(sendInvoiceEmail).toHaveBeenCalledTimes(1);

    const mismatch = await handleMcpTransport(
      call('send_invoice', { idempotency_key: 'send-inv-1', invoice_id: INVOICE_OPEN_B }),
      admin,
      writeActor,
    );
    expect(toolPayload((await mismatch.json()) as never).text).toMatch(/different input/i);
    expect(sendInvoiceEmail).toHaveBeenCalledTimes(1);
  });

  it('refuses a void invoice and releases the idempotency claim', async () => {
    const store = seedStore();
    const response = await handleMcpTransport(
      call('send_invoice', { idempotency_key: 'send-void-1', invoice_id: INVOICE_VOID }),
      fakeAdmin(store),
      actor('owner', 'mcp:read mcp:write'),
    );
    expect(toolPayload((await response.json()) as never).text).toMatch(
      /void invoice cannot be sent/i,
    );
    expect(sendInvoiceEmail).not.toHaveBeenCalled();
    expect(store.mcp_write_requests).toHaveLength(0);
    expect(store.tenant_invoices?.find((row) => row.id === INVOICE_VOID)?.status).toBe('void');
  });

  it('does not mark an invoice sent when outbound is suppressed', async () => {
    sendInvoiceEmail.mockResolvedValue({ ok: false, error: OUTBOUND_SUPPRESSED_MESSAGE });
    const store = seedStore();
    const response = await handleMcpTransport(
      call('send_invoice', { idempotency_key: 'send-suppressed', invoice_id: INVOICE_DRAFT }),
      fakeAdmin(store),
      actor('owner', 'mcp:read mcp:write'),
    );
    expect(toolPayload((await response.json()) as never).text).toBe(OUTBOUND_SUPPRESSED_MESSAGE);
    expect(store.mcp_write_requests).toHaveLength(0);
  });

  it('sends a support reply with the office notification helpers', async () => {
    const store = seedStore();
    const admin = fakeAdmin(store);
    const writeActor = actor('owner', 'mcp:read mcp:write');

    const foreign = await handleMcpTransport(
      call('send_message', {
        idempotency_key: 'send-msg-foreign',
        thread_id: THREAD_B,
        body: 'Should not land',
      }),
      admin,
      writeActor,
    );
    expect(toolPayload((await foreign.json()) as never).text).toMatch(/not found/i);
    expect(store.customer_support_messages).toHaveLength(0);
    expect(sendStaffReply).not.toHaveBeenCalled();

    const sent = await handleMcpTransport(
      call('send_message', {
        idempotency_key: 'send-msg-1',
        thread_id: THREAD_A,
        body: 'We can come Thursday.',
      }),
      admin,
      writeActor,
    );
    const payload = toolPayload((await sent.json()) as never);
    expect(payload.isError).toBe(false);
    expect(payload.json.emailed).toBe(true);
    expect(payload.json.email).toBe('sent');
    expect(payload.json.pushed).toBe(true);
    expect(store.customer_support_messages?.[0]?.body).toBe('We can come Thursday.');
    expect(sendStaffReply).toHaveBeenCalledTimes(1);
    expect(notifyCustomerReply).toHaveBeenCalledTimes(1);

    const replay = await handleMcpTransport(
      call('send_message', {
        idempotency_key: 'send-msg-1',
        thread_id: THREAD_A,
        body: 'We can come Thursday.',
      }),
      admin,
      writeActor,
    );
    expect(toolPayload((await replay.json()) as never).json.replayed).toBe(true);
    expect(store.customer_support_messages).toHaveLength(1);
    expect(sendStaffReply).toHaveBeenCalledTimes(1);
  });

  it('reports skipped or suppressed notification outcomes without claiming email', async () => {
    sendStaffReply.mockResolvedValue({ status: 'skipped', reason: 'suppressed' });
    notifyCustomerReply.mockResolvedValue({ status: 'skipped', reason: 'suppressed' });
    const store = seedStore();
    const sent = await handleMcpTransport(
      call('send_message', {
        idempotency_key: 'send-msg-suppressed',
        thread_id: THREAD_A,
        body: 'Saved while outbound is suppressed.',
      }),
      fakeAdmin(store),
      actor('owner', 'mcp:read mcp:write'),
    );
    const payload = toolPayload((await sent.json()) as never);
    expect(payload.isError).toBe(false);
    expect(payload.json.emailed).toBe(false);
    expect(payload.json.email).toBe('skipped');
    expect(payload.json.pushed).toBe(false);
    expect(payload.json.push).toBe('skipped');
    expect(store.customer_support_messages).toHaveLength(1);
  });

  it('reports a failed notification without claiming email', async () => {
    sendStaffReply.mockResolvedValue({ status: 'failed', error: 'provider down' });
    notifyCustomerReply.mockResolvedValue({ status: 'failed' });
    const store = seedStore();
    const sent = await handleMcpTransport(
      call('send_message', {
        idempotency_key: 'send-msg-failed',
        thread_id: THREAD_A,
        body: 'Saved after a failed notify.',
      }),
      fakeAdmin(store),
      actor('owner', 'mcp:read mcp:write'),
    );
    const payload = toolPayload((await sent.json()) as never);
    expect(payload.isError).toBe(false);
    expect(payload.json.emailed).toBe(false);
    expect(payload.json.email).toBe('failed');
    expect(payload.json.pushed).toBe(false);
    expect(payload.json.push).toBe('failed');
    expect(store.customer_support_messages).toHaveLength(1);
  });

  it('does not claim email when the notification outcome is unknown', async () => {
    sendStaffReply.mockResolvedValue(undefined);
    notifyCustomerReply.mockResolvedValue(undefined);
    const store = seedStore();
    const sent = await handleMcpTransport(
      call('send_message', {
        idempotency_key: 'send-msg-unknown',
        thread_id: THREAD_A,
        body: 'Saved with an unknown notify result.',
      }),
      fakeAdmin(store),
      actor('owner', 'mcp:read mcp:write'),
    );
    const payload = toolPayload((await sent.json()) as never);
    expect(payload.json.emailed).toBe(false);
    expect(payload.json.email).toBe('failed');
  });

  it('charges a saved method on an open invoice and refuses a draft or another workspace', async () => {
    const store = seedStore();
    const admin = fakeAdmin(store);
    const writeActor = actor('owner', 'mcp:read mcp:write');

    const draft = await handleMcpTransport(
      call('charge_saved_payment_method', {
        idempotency_key: 'charge-draft',
        invoice_id: INVOICE_DRAFT,
        payment_method_id: METHOD_A,
      }),
      admin,
      writeActor,
    );
    expect(toolPayload((await draft.json()) as never).text).toMatch(/open invoice/i);
    expect(chargeSaved).not.toHaveBeenCalled();

    const foreign = await handleMcpTransport(
      call('charge_saved_payment_method', {
        idempotency_key: 'charge-foreign',
        invoice_id: INVOICE_B,
        payment_method_id: METHOD_A,
      }),
      admin,
      writeActor,
    );
    expect(toolPayload((await foreign.json()) as never).text).toMatch(/not found/i);

    const charged = await handleMcpTransport(
      call('charge_saved_payment_method', {
        idempotency_key: 'charge-key1',
        invoice_id: INVOICE_A,
        payment_method_id: METHOD_A,
      }),
      admin,
      writeActor,
    );
    const payload = toolPayload((await charged.json()) as never);
    expect(payload.isError).toBe(false);
    expect(payload.json.charged).toBe(true);
    expect(chargeSaved).toHaveBeenCalledTimes(1);
    expect(chargeSaved.mock.calls[0]?.[1]).toMatchObject({
      tenantId: TENANT_A,
      customerId: CLIENT_A,
      invoiceId: INVOICE_A,
      cardId: METHOD_A,
      customerPresent: false,
    });

    const replay = await handleMcpTransport(
      call('charge_saved_payment_method', {
        idempotency_key: 'charge-key1',
        invoice_id: INVOICE_A,
        payment_method_id: METHOD_A,
      }),
      admin,
      writeActor,
    );
    expect(toolPayload((await replay.json()) as never).json.replayed).toBe(true);
    expect(chargeSaved).toHaveBeenCalledTimes(1);
  });

  it('keeps an ACH charge processing and does not charge again on replay', async () => {
    chargeSaved.mockResolvedValue({ ok: true, processing: true });
    const store = seedStore();
    const admin = fakeAdmin(store);
    const writeActor = actor('owner', 'mcp:read mcp:write');
    const first = await handleMcpTransport(
      call('charge_saved_payment_method', {
        idempotency_key: 'charge-ach-1',
        invoice_id: INVOICE_A,
        payment_method_id: METHOD_A,
      }),
      admin,
      writeActor,
    );
    const payload = toolPayload((await first.json()) as never);
    expect(payload.json.processing).toBe(true);
    expect(payload.json.charged).toBe(false);
    expect(store.tenant_invoices?.find((row) => row.id === INVOICE_A)?.status).toBe('open');

    const replay = await handleMcpTransport(
      call('charge_saved_payment_method', {
        idempotency_key: 'charge-ach-1',
        invoice_id: INVOICE_A,
        payment_method_id: METHOD_A,
      }),
      admin,
      writeActor,
    );
    expect(toolPayload((await replay.json()) as never).json.replayed).toBe(true);
    expect(chargeSaved).toHaveBeenCalledTimes(1);
  });

  it('does not charge when outbound is suppressed', async () => {
    chargeSaved.mockResolvedValue({ ok: false, error: OUTBOUND_SUPPRESSED_MESSAGE });
    const store = seedStore();
    const response = await handleMcpTransport(
      call('charge_saved_payment_method', {
        idempotency_key: 'charge-suppressed',
        invoice_id: INVOICE_A,
        payment_method_id: METHOD_A,
      }),
      fakeAdmin(store),
      actor('owner', 'mcp:read mcp:write'),
    );
    expect(toolPayload((await response.json()) as never).text).toBe(OUTBOUND_SUPPRESSED_MESSAGE);
    expect(store.mcp_write_requests).toHaveLength(0);
  });

  it('deletes a visit with confirm and refuses a missing confirm, another workspace, and a paid invoice', async () => {
    const store = seedStore();
    const admin = fakeAdmin(store);
    const writeActor = actor('owner', 'mcp:read mcp:write');

    const unconfirmed = await handleMcpTransport(
      call('delete_visit', { visit_id: VISIT_A, idempotency_key: 'delete-visit-1' }),
      admin,
      writeActor,
    );
    expect(toolPayload((await unconfirmed.json()) as never).text).toMatch(/confirm must be true/i);
    expect(store.tenant_scheduled_visits).toHaveLength(2);

    const foreign = await handleMcpTransport(
      call('delete_visit', {
        visit_id: VISIT_B,
        confirm: true,
        idempotency_key: 'delete-foreign',
      }),
      admin,
      writeActor,
    );
    expect(toolPayload((await foreign.json()) as never).text).toMatch(/not found/i);
    expect(store.tenant_scheduled_visits?.some((row) => row.id === VISIT_B)).toBe(true);

    const deleted = await handleMcpTransport(
      call('delete_visit', {
        visit_id: VISIT_A,
        confirm: true,
        idempotency_key: 'delete-visit-1',
      }),
      admin,
      writeActor,
    );
    expect(toolPayload((await deleted.json()) as never).json.deleted).toBe(true);
    expect(store.tenant_scheduled_visits?.some((row) => row.id === VISIT_A)).toBe(false);
    expect(notifyCancel).toHaveBeenCalledTimes(1);

    const replay = await handleMcpTransport(
      call('delete_visit', {
        visit_id: VISIT_A,
        confirm: true,
        idempotency_key: 'delete-visit-1',
      }),
      admin,
      writeActor,
    );
    expect(toolPayload((await replay.json()) as never).json.replayed).toBe(true);

    const paid = await handleMcpTransport(
      call('delete_invoice', {
        invoice_id: INVOICE_PAID,
        confirm: true,
        idempotency_key: 'delete-paid',
      }),
      admin,
      writeActor,
    );
    expect(toolPayload((await paid.json()) as never).text).toMatch(
      /paid invoice cannot be deleted/i,
    );
    expect(store.tenant_invoices?.some((row) => row.id === INVOICE_PAID)).toBe(true);

    const draft = await handleMcpTransport(
      call('delete_invoice', {
        invoice_id: INVOICE_DRAFT,
        confirm: true,
        idempotency_key: 'delete-draft',
      }),
      admin,
      writeActor,
    );
    expect(toolPayload((await draft.json()) as never).text).toMatch(/cannot delete an invoice/i);
    expect(store.tenant_invoices?.some((row) => row.id === INVOICE_DRAFT)).toBe(true);
  });
});
