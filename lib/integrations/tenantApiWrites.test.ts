import { randomBytes } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { hashIntegrationSecret } from '@/lib/integrations/integrationSecrets';
import { withColumnEncryption } from '@/lib/security/encryptedSupabaseClient';
import { isEncryptedColumnValue, phoneLookupHash } from '@/lib/security/columnEncryption';
import type { Database } from '@/lib/supabase/database.types';
import type { SupabaseClient } from '@supabase/supabase-js';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const CUSTOMER_A = '11111111-1111-4111-8111-111111111201';
const CUSTOMER_B = '22222222-2222-4222-8222-222222222201';
const VISIT_A = '11111111-1111-4111-8111-111111111301';
const VISIT_B = '22222222-2222-4222-8222-222222222301';
const QUOTE_A = '11111111-1111-4111-8111-111111111401';
const QUOTE_SENT = '11111111-1111-4111-8111-111111111402';
const INVOICE_DRAFT = '11111111-1111-4111-8111-111111111501';
const INVOICE_OPEN = '11111111-1111-4111-8111-111111111502';
const KEY_READ = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const KEY_WRITE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const TOKEN_READ = 'cs_live_readonlykeymaterialxxxx';
const TOKEN_WRITE = 'cs_live_writekeymaterialxxxxxxx';
const ENC_KEY = randomBytes(32).toString('base64');

type Row = Record<string, unknown>;

const harness = vi.hoisted(() => ({
  store: {} as Record<string, Row[]>,
  notifyCancel: vi.fn(async () => undefined),
  notifyCreated: vi.fn(async () => ({ emailed: 0, skipped: 'not_configured' })),
  emitVisit: vi.fn(async () => undefined),
}));

vi.mock('@/lib/email/officeVisitNotifications', () => ({
  notifyCustomerOfficeVisitCreated: (...args: unknown[]) => harness.notifyCreated(...(args as [])),
  notifyCustomerOfficeVisitRescheduled: vi.fn(async () => ({ emailed: 0, skipped: 'unchanged' })),
}));

vi.mock('@/lib/schedule/notifyVisitCancellation', () => ({
  notifyVisitCancelled: (...args: unknown[]) => harness.notifyCancel(...(args as [])),
}));

vi.mock('@/lib/integrations/emitVisitWebhook', () => ({
  emitVisitWebhookEvent: (...args: unknown[]) => harness.emitVisit(...(args as [])),
}));

vi.mock('@/lib/schedule/applyVisitScheduleTime', () => ({
  applyVisitScheduleTime: vi.fn(async () => ({ ok: true })),
}));

vi.mock('@/lib/schedule/memberScheduleProfile', () => ({
  loadTenantTimezone: vi.fn(async () => 'America/Chicago'),
}));

vi.mock('@/lib/billing/applySubscriptionCoverage', () => ({
  propertyHasCoverageSubscription: vi.fn(async () => false),
  recordCoverageCancellation: vi.fn(async () => undefined),
}));

vi.mock('@/lib/billing/checkLimit', () => ({
  assertMeteredLimit: vi.fn(async () => undefined),
  isLimitExceededError: () => false,
}));

vi.mock('@/lib/tenant/quotePipelineStages', () => ({
  ensureTenantQuotePipelineStages: vi.fn(async () => undefined),
}));

vi.mock('@/lib/tenant/loadTenantServiceSegment', () => ({
  defaultPropertyKindForTenant: vi.fn(async () => 'residential'),
}));

vi.mock('@/lib/billing/invoiceProperty', () => ({
  inferInvoicePropertyId: vi.fn(async () => null),
}));

vi.mock('@/lib/billing/entitlements', () => ({
  resolveTenantPlanTier: vi.fn(async () => 'pro'),
  assertFeatureEnabled: vi.fn(),
}));

vi.mock('@/lib/billing/tenantSubscriptionAccess', () => ({
  canUsePaidSubscriptionFeatures: () => true,
}));

class Query {
  private filters: Array<(row: Row) => boolean> = [];
  private patch: Row | null = null;
  private inserted: Row | null = null;
  private insertError: { message: string; code: string } | null = null;
  private countHead = false;

  constructor(
    private readonly table: string,
    private readonly store: Record<string, Row[]>,
  ) {}

  select(_columns?: string, options?: { count?: string; head?: boolean }) {
    if (options?.head) this.countHead = true;
    return this;
  }

  insert(row: Row | Row[]) {
    const value = Array.isArray(row) ? row[0]! : row;
    if (this.table === 'tenant_api_write_requests') {
      const existing = (this.store.tenant_api_write_requests ?? []).find(
        (item) =>
          item.tenant_id === value.tenant_id &&
          item.api_key_id === value.api_key_id &&
          item.action === value.action &&
          item.idempotency_key === value.idempotency_key,
      );
      if (existing) {
        this.insertError = { message: 'duplicate key', code: '23505' };
        return this;
      }
    }
    this.inserted = { ...value, id: value.id ?? crypto.randomUUID() };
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

  is(column: string, value: unknown) {
    this.filters.push((row) => row[column] === value);
    return this;
  }

  limit() {
    return this;
  }

  order() {
    return this;
  }

  private rows(): Row[] {
    return (this.store[this.table] ?? []).filter((row) => this.filters.every((fn) => fn(row)));
  }

  private apply(): {
    data: Row[];
    error: { message: string; code: string } | null;
    count?: number;
  } {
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
    if (this.countHead) return { data: [], error: null, count: matched.length };
    return { data: matched, error: null };
  }

  maybeSingle() {
    const result = this.apply();
    return Promise.resolve({ data: result.data[0] ?? null, error: result.error });
  }

  single() {
    const result = this.apply();
    return Promise.resolve({
      data: result.data[0] ?? null,
      error: result.error ?? (result.data[0] ? null : { message: 'missing', code: 'PGRST116' }),
    });
  }

  then<T>(
    resolve: (value: {
      data: Row[] | null;
      error: { message: string; code: string } | null;
      count?: number;
    }) => T,
  ) {
    const result = this.apply();
    return Promise.resolve({
      data: this.countHead ? null : result.data,
      error: result.error,
      count: result.count,
    }).then(resolve);
  }
}

function seedStore(): Record<string, Row[]> {
  return {
    tenant_api_keys: [
      {
        id: KEY_READ,
        tenant_id: TENANT_A,
        key_hash: hashIntegrationSecret(TOKEN_READ),
        revoked_at: null,
        allow_writes: false,
      },
      {
        id: KEY_WRITE,
        tenant_id: TENANT_A,
        key_hash: hashIntegrationSecret(TOKEN_WRITE),
        revoked_at: null,
        allow_writes: true,
      },
    ],
    tenant_billing_accounts: [{ tenant_id: TENANT_A, status: 'active' }],
    customers: [
      { id: CUSTOMER_A, tenant_id: TENANT_A, customer_identity_id: 'id-a', status: 'active' },
      { id: CUSTOMER_B, tenant_id: TENANT_B, customer_identity_id: 'id-b', status: 'active' },
    ],
    customer_identities: [
      { id: 'id-a', first_name: 'Ada', last_name: 'A', email: 'ada@example.test', phone: null },
      { id: 'id-b', first_name: 'Bea', last_name: 'B', email: 'bea@example.test', phone: null },
    ],
    customer_tenant_links: [],
    tenant_customer_profiles: [
      { customer_id: CUSTOMER_A, tenant_id: TENANT_A, internal_notes: null },
      { customer_id: CUSTOMER_B, tenant_id: TENANT_B, internal_notes: null },
    ],
    tenant_customer_properties: [],
    tenant_scheduled_visits: [
      {
        id: VISIT_A,
        tenant_id: TENANT_A,
        customer_id: CUSTOMER_A,
        title: 'Kitchen',
        status: 'scheduled',
        checked_in_at: null,
        recurring_rule_id: null,
        starts_at: '2026-12-26T15:00:00.000Z',
        ends_at: '2026-12-26T17:00:00.000Z',
        property_id: null,
        notes: null,
      },
      {
        id: VISIT_B,
        tenant_id: TENANT_B,
        customer_id: CUSTOMER_B,
        title: 'Beta visit',
        status: 'scheduled',
        checked_in_at: null,
        recurring_rule_id: null,
        starts_at: '2026-12-26T15:00:00.000Z',
        ends_at: '2026-12-26T17:00:00.000Z',
        property_id: null,
        notes: null,
      },
    ],
    tenant_scheduled_visit_assignees: [],
    tenant_quotes: [
      {
        id: QUOTE_A,
        tenant_id: TENANT_A,
        customer_id: CUSTOMER_A,
        title: 'Draft quote',
        status: 'draft',
        is_locked: false,
        notes: null,
        internal_notes: null,
      },
      {
        id: QUOTE_SENT,
        tenant_id: TENANT_A,
        customer_id: CUSTOMER_A,
        title: 'Sent quote',
        status: 'sent',
        is_locked: false,
        notes: null,
        internal_notes: null,
      },
    ],
    tenant_invoices: [
      {
        id: INVOICE_DRAFT,
        tenant_id: TENANT_A,
        customer_id: CUSTOMER_A,
        title: 'Draft invoice',
        status: 'draft',
        amount_cents: 5000,
        notes: null,
      },
      {
        id: INVOICE_OPEN,
        tenant_id: TENANT_A,
        customer_id: CUSTOMER_A,
        title: 'Open invoice',
        status: 'open',
        amount_cents: 5000,
        notes: null,
      },
    ],
    tenant_api_write_requests: [],
  };
}

function fakeAdmin(store: Record<string, Row[]>): SupabaseClient<Database> {
  const client = {
    from(table: string) {
      return new Query(table, store);
    },
    rpc(fn: string, args: Record<string, unknown>) {
      if (fn !== 'tenant_quote_create_with_line_items') {
        return Promise.resolve({ data: null, error: { message: 'unknown rpc' } });
      }
      const id = crypto.randomUUID();
      const quotes = store.tenant_quotes ?? [];
      quotes.push({
        id,
        tenant_id: args.p_tenant_id,
        customer_id: args.p_customer_id,
        title: args.p_title,
        status: 'draft',
        is_locked: false,
        notes: args.p_notes,
        internal_notes: args.p_internal_notes,
      });
      store.tenant_quotes = quotes;
      return Promise.resolve({ data: id, error: null });
    },
  };
  return withColumnEncryption(client) as unknown as SupabaseClient<Database>;
}

vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => fakeAdmin(harness.store),
}));

function writeRequest(
  path: string,
  token: string,
  body: Record<string, unknown>,
  idempotencyKey?: string,
  method = 'POST',
) {
  const headers: Record<string, string> = {
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
  };
  if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
  return new Request(`http://lvh.me:3000${path}`, {
    method,
    headers,
    body: JSON.stringify(body),
  });
}

beforeAll(() => {
  process.env.NEXT_PUBLIC_APP_ENV ??= 'local';
  process.env.NEXT_PUBLIC_APP_DOMAIN ??= 'lvh.me:3000';
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'http://127.0.0.1:54321';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= 'test-anon-key';
  process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test-service-role';
});

beforeEach(() => {
  process.env.COLUMN_ENCRYPTION_KEY = ENC_KEY;
  harness.store = seedStore();
  harness.notifyCancel.mockClear();
  harness.notifyCreated.mockClear();
  harness.emitVisit.mockClear();
});

afterEach(() => {
  delete process.env.COLUMN_ENCRYPTION_KEY;
});

describe('tenant REST writes', () => {
  it('returns 403 when a read-only key attempts a write', async () => {
    const { POST } = await import('@/app/api/v1/customers/route');
    const response = await POST(
      writeRequest('/api/v1/customers', TOKEN_READ, { first_name: 'Ada' }, 'create-cust-1'),
    );
    expect(response.status).toBe(403);
    const body = (await response.json()) as { error: string };
    expect(body.error).toMatch(/read-only/i);
  });

  it('rejects tenant_id in the body and a customer from another workspace', async () => {
    const { POST } = await import('@/app/api/v1/customers/route');
    const tenantRejected = await POST(
      writeRequest(
        '/api/v1/customers',
        TOKEN_WRITE,
        { first_name: 'Ada', tenant_id: TENANT_B },
        'create-cust-2',
      ),
    );
    expect(tenantRejected.status).toBe(400);
    expect(((await tenantRejected.json()) as { error: string }).error).toMatch(/tenant_id/);

    const { PATCH } = await import('@/app/api/v1/customers/[id]/route');
    const cross = await PATCH(
      writeRequest(
        `/api/v1/customers/${CUSTOMER_B}`,
        TOKEN_WRITE,
        { first_name: 'Nope' },
        undefined,
        'PATCH',
      ),
      { params: Promise.resolve({ id: CUSTOMER_B }) },
    );
    expect(cross.status).toBe(404);
  });

  it('replays the same create and refuses a mismatched Idempotency-Key', async () => {
    const { POST } = await import('@/app/api/v1/customers/route');
    const first = await POST(
      writeRequest('/api/v1/customers', TOKEN_WRITE, { first_name: 'Cara' }, 'replay-key-1'),
    );
    expect(first.status).toBe(201);
    const created = (await first.json()) as { id: string };
    const replay = await POST(
      writeRequest('/api/v1/customers', TOKEN_WRITE, { first_name: 'Cara' }, 'replay-key-1'),
    );
    expect(replay.status).toBe(200);
    const replayed = (await replay.json()) as { id: string; replayed?: boolean };
    expect(replayed.id).toBe(created.id);
    expect(replayed.replayed).toBe(true);

    const mismatch = await POST(
      writeRequest('/api/v1/customers', TOKEN_WRITE, { first_name: 'Other' }, 'replay-key-1'),
    );
    expect(mismatch.status).toBe(409);
    expect(((await mismatch.json()) as { error: string }).error).toMatch(/different input/);
    expect(harness.store.customers?.filter((row) => row.tenant_id === TENANT_A).length).toBe(2);
  });

  it('requires first_name and stores encrypted phone and notes with a lookup hash', async () => {
    const { POST } = await import('@/app/api/v1/customers/route');
    const missing = await POST(
      writeRequest('/api/v1/customers', TOKEN_WRITE, { email: 'x@example.test' }, 'create-cust-3'),
    );
    expect(missing.status).toBe(400);

    const created = await POST(
      writeRequest(
        '/api/v1/customers',
        TOKEN_WRITE,
        {
          first_name: 'Dana',
          phone: '+15555550123',
          notes: 'Gate code is with the neighbor',
        },
        'create-cust-4',
      ),
    );
    expect(created.status).toBe(201);
    const identity = (harness.store.customer_identities ?? []).find(
      (row) => row.first_name === 'Dana',
    );
    expect(identity).toBeTruthy();
    expect(isEncryptedColumnValue(String(identity?.phone ?? ''))).toBe(true);
    expect(String(identity?.phone)).not.toContain('5555550123');
    expect(identity?.phone_lookup_hash).toBe(phoneLookupHash('+15555550123'));
    const profile = (harness.store.tenant_customer_profiles ?? []).find(
      (row) =>
        row.customer_id ===
        (harness.store.customers ?? []).find((c) => c.customer_identity_id === identity?.id)?.id,
    );
    expect(isEncryptedColumnValue(String(profile?.internal_notes ?? ''))).toBe(true);
    expect(String(profile?.internal_notes)).not.toContain('neighbor');
    const audit = harness.store.tenant_api_write_requests ?? [];
    expect(audit.length).toBeGreaterThan(0);
    const stored = JSON.stringify(audit.map((row) => row.result));
    expect(stored).not.toContain('+15555550123');
    expect(stored).not.toContain('neighbor');
    expect(stored).not.toContain('5555550123');
  });

  it('creates a visit, emits visit.scheduled, and cancels with the office notice', async () => {
    const { POST } = await import('@/app/api/v1/visits/route');
    const created = await POST(
      writeRequest(
        '/api/v1/visits',
        TOKEN_WRITE,
        {
          customer_id: CUSTOMER_A,
          starts_at: '2026-12-27T15:00:00.000Z',
          ends_at: '2026-12-27T17:00:00.000Z',
          notes: 'Park in the alley',
        },
        'create-visit-1',
      ),
    );
    expect(created.status).toBe(201);
    const visit = (await created.json()) as { id: string };
    expect(harness.emitVisit).toHaveBeenCalled();
    const stored = (harness.store.tenant_scheduled_visits ?? []).find((row) => row.id === visit.id);
    expect(isEncryptedColumnValue(String(stored?.notes ?? ''))).toBe(true);

    const { POST: cancel } = await import('@/app/api/v1/visits/[id]/cancel/route');
    const cancelled = await cancel(
      writeRequest(`/api/v1/visits/${visit.id}/cancel`, TOKEN_WRITE, {}),
      {
        params: Promise.resolve({ id: visit.id }),
      },
    );
    expect(cancelled.status).toBe(200);
    expect(harness.notifyCancel).toHaveBeenCalled();
    expect(
      (harness.store.tenant_scheduled_visits ?? []).find((row) => row.id === visit.id)?.status,
    ).toBe('cancelled');
  });

  it('refuses a sent quote and an open invoice', async () => {
    const { PATCH: patchQuote } = await import('@/app/api/v1/quotes/[id]/route');
    const quote = await patchQuote(
      writeRequest(
        `/api/v1/quotes/${QUOTE_SENT}`,
        TOKEN_WRITE,
        { title: 'Nope' },
        undefined,
        'PATCH',
      ),
      { params: Promise.resolve({ id: QUOTE_SENT }) },
    );
    expect(quote.status).toBe(409);

    const { PATCH: patchInvoice } = await import('@/app/api/v1/invoices/[id]/route');
    const invoice = await patchInvoice(
      writeRequest(
        `/api/v1/invoices/${INVOICE_OPEN}`,
        TOKEN_WRITE,
        { title: 'Nope' },
        undefined,
        'PATCH',
      ),
      { params: Promise.resolve({ id: INVOICE_OPEN }) },
    );
    expect(invoice.status).toBe(409);
  });

  it('creates a draft quote and encrypts quote notes', async () => {
    const { POST } = await import('@/app/api/v1/quotes/route');
    const created = await POST(
      writeRequest(
        '/api/v1/quotes',
        TOKEN_WRITE,
        {
          customer_id: CUSTOMER_A,
          title: 'Spring clean',
          notes: 'Use the side door',
          lines: [{ label: 'Kitchen', amount_cents: 8000 }],
        },
        'create-quote-1',
      ),
    );
    expect(created.status).toBe(201);
    const body = (await created.json()) as { id: string; status: string };
    expect(body.status).toBe('draft');
    const quote = (harness.store.tenant_quotes ?? []).find((row) => row.id === body.id);
    expect(isEncryptedColumnValue(String(quote?.notes ?? ''))).toBe(true);
  });
});
