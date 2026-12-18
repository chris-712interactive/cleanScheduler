import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { encryptQuickBooksToken } from '@/lib/quickbooks/crypto';
import { freshAccessToken, syncQuickBooksTenant } from '@/lib/quickbooks/runner';

const KEY = Buffer.alloc(32, 9).toString('base64');
const NOW = new Date('2026-12-14T12:00:00.000Z');

type ConnectionRow = Database['public']['Tables']['tenant_quickbooks_connections']['Row'];
type Admin = SupabaseClient<Database>;

function connection(overrides: Partial<ConnectionRow> = {}): ConnectionRow {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    tenant_id: 'tenant-a',
    realm_id: '12345',
    environment: 'sandbox',
    access_token_ciphertext: encryptQuickBooksToken('tenant-a', 'access', 'access-old'),
    refresh_token_ciphertext: encryptQuickBooksToken('tenant-a', 'refresh', 'refresh-old'),
    access_token_expires_at: '2020-01-01T00:00:00.000Z',
    refresh_token_expires_at: '2027-01-01T00:00:00.000Z',
    income_item_id: '1',
    income_item_name: 'Cleaning services',
    company_name: 'Co',
    service_items: [],
    tax_codes: [],
    taxable_tax_code_id: null,
    taxable_tax_code_name: null,
    nontaxable_tax_code_id: null,
    nontaxable_tax_code_name: null,
    connected_by_user_id: null,
    disconnected_at: null,
    refresh_failed_at: null,
    created_at: NOW.toISOString(),
    updated_at: NOW.toISOString(),
    ...overrides,
  };
}

function billingQuery(row: {
  status: string;
  platform_plan: string | null;
  stripe_subscription_status: string | null;
}) {
  return {
    select() {
      return this;
    },
    eq() {
      return this;
    },
    maybeSingle: async () => ({ data: row, error: null }),
  };
}

describe('QuickBooks refresh failure', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    delete process.env.PROPERTY_ACCESS_CODE_KEY;
    delete process.env.QUICKBOOKS_CLIENT_ID;
    delete process.env.QUICKBOOKS_CLIENT_SECRET;
    delete process.env.QUICKBOOKS_ENVIRONMENT;
    delete process.env.NEXT_PUBLIC_APP_ENV;
  });

  it('marks the connection and does not call Intuit again on the next run', async () => {
    process.env.PROPERTY_ACCESS_CODE_KEY = KEY;
    process.env.QUICKBOOKS_CLIENT_ID = 'id';
    process.env.QUICKBOOKS_CLIENT_SECRET = 'secret';
    process.env.QUICKBOOKS_ENVIRONMENT = 'sandbox';
    process.env.NEXT_PUBLIC_APP_ENV = 'local';
    const updates: Array<Record<string, unknown>> = [];
    const api = {
      update(payload: Record<string, unknown>) {
        updates.push(payload);
        return api;
      },
      eq() {
        return api;
      },
      is: async () => ({ error: null }),
    };
    const fetchImpl = vi.fn(async () => new Response('no', { status: 400 }));
    await expect(
      freshAccessToken(
        { from: () => api } as unknown as Admin,
        connection(),
        NOW,
        fetchImpl as unknown as typeof fetch,
      ),
    ).rejects.toThrow(/token request failed/);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(updates[0]?.refresh_failed_at).toBe(NOW.toISOString());

    const calls: string[] = [];
    const blockedFetch = vi.fn(async () => {
      throw new Error('Intuit should not be called');
    });
    const result = await syncQuickBooksTenant(
      {
        from(table: string) {
          calls.push(table);
          if (table === 'tenant_billing_accounts') {
            return billingQuery({
              status: 'active',
              platform_plan: 'business',
              stripe_subscription_status: 'active',
            });
          }
          return {
            select() {
              return this;
            },
            eq() {
              return this;
            },
            maybeSingle: async () => ({
              data: connection({ refresh_failed_at: NOW.toISOString() }),
              error: null,
            }),
          };
        },
      } as unknown as Admin,
      'tenant-a',
      { fetchImpl: blockedFetch as unknown as typeof fetch, now: NOW },
    );
    expect(result).toEqual({ processed: 0, failed: 0, mismatched: 0 });
    expect(blockedFetch).not.toHaveBeenCalled();
    expect(calls).toEqual(['tenant_billing_accounts', 'tenant_quickbooks_connections']);
  });

  it('does not call Intuit for a paused, trial, or Starter workspace', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('Intuit should not be called');
    });
    for (const billing of [
      { status: 'active', platform_plan: 'pro', stripe_subscription_status: 'paused' },
      { status: 'trialing', platform_plan: 'pro', stripe_subscription_status: null },
      { status: 'active', platform_plan: 'starter', stripe_subscription_status: 'active' },
    ]) {
      const result = await syncQuickBooksTenant(
        {
          from(table: string) {
            if (table !== 'tenant_billing_accounts') {
              throw new Error(`unexpected ${table}`);
            }
            return billingQuery(billing);
          },
        } as unknown as Admin,
        'tenant-a',
        { fetchImpl: fetchImpl as unknown as typeof fetch, now: NOW },
      );
      expect(result).toEqual({ processed: 0, failed: 0, mismatched: 0 });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111';
const INVOICE_ID = '22222222-2222-4222-8222-222222222222';
const CUSTOMER_LINK_ID = '33333333-3333-4333-8333-333333333333';
const INVOICE_LINK_ID = '44444444-4444-4444-8444-444444444444';
const IDENTITY_ID = '55555555-5555-4555-8555-555555555555';

type LinkRow = Database['public']['Tables']['tenant_quickbooks_record_links']['Row'];

function linkRow(
  overrides: Partial<LinkRow> & Pick<LinkRow, 'id' | 'local_type' | 'local_id'>,
): LinkRow {
  return {
    tenant_id: 'tenant-a',
    qbo_type: overrides.local_type === 'customer' ? 'Customer' : 'Invoice',
    qbo_id: null,
    sync_token: null,
    external_key:
      overrides.local_type === 'customer' ? 'CSC1111111111111111' : 'CSI2222222222222222',
    status: 'pending',
    local_total_cents: overrides.local_type === 'invoice' ? 1250 : null,
    qbo_total_cents: null,
    last_error: null,
    attempt_count: 0,
    next_attempt_at: NOW.toISOString(),
    sync_claimed_at: null,
    dirty_at: null,
    last_synced_at: null,
    created_at: NOW.toISOString(),
    updated_at: NOW.toISOString(),
    ...overrides,
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function syncAdmin(
  links: LinkRow[],
  extras?: {
    invoice?: Record<string, unknown>;
    quote?: Record<string, unknown> | null;
    lines?: Array<Record<string, unknown>>;
    connection?: Partial<ConnectionRow>;
  },
) {
  const linkUpdates: Array<Record<string, unknown>> = [];
  const logs: Array<Record<string, unknown>> = [];
  const invoice = {
    id: INVOICE_ID,
    customer_id: CUSTOMER_ID,
    status: 'open',
    amount_cents: 1250,
    title: 'Weekly clean',
    quote_id: null as string | null,
    ...extras?.invoice,
  };
  const customer = { id: CUSTOMER_ID, customer_identity_id: IDENTITY_ID };
  const identity = {
    id: IDENTITY_ID,
    first_name: 'Ada',
    last_name: 'Lovelace',
    full_name: null,
    email: 'ada@example.test',
    phone: null,
  };

  function from(table: string) {
    const state: {
      op: 'select' | 'update' | 'insert';
      filters: Record<string, unknown>;
      payload: Record<string, unknown> | null;
      columns: string;
    } = { op: 'select', filters: {}, payload: null, columns: '*' };
    const builder = {
      select(columns?: string) {
        if (state.op !== 'update' && columns) state.columns = columns;
        if (state.op === 'update' && columns) state.columns = columns;
        return builder;
      },
      update(payload: Record<string, unknown>) {
        state.op = 'update';
        state.payload = payload;
        return builder;
      },
      insert(payload: Record<string, unknown>) {
        state.op = 'insert';
        state.payload = payload;
        return builder;
      },
      eq(column: string, value: unknown) {
        state.filters[column] = value;
        return builder;
      },
      is(column: string, value: unknown) {
        state.filters[column] = value;
        return builder;
      },
      in() {
        return builder;
      },
      lte() {
        return builder;
      },
      or() {
        return builder;
      },
      order() {
        return builder;
      },
      limit() {
        return builder;
      },
      maybeSingle() {
        const result = run();
        if (Array.isArray(result.data)) {
          return Promise.resolve({ data: result.data[0] ?? null, error: null });
        }
        return Promise.resolve(result);
      },
      then(
        onFulfilled: (value: { data: unknown; error: null }) => unknown,
        onRejected?: (reason: unknown) => unknown,
      ) {
        return Promise.resolve(run()).then(onFulfilled, onRejected);
      },
    };

    function matchedLinks(): LinkRow[] {
      return links.filter((link) =>
        Object.entries(state.filters).every(
          ([column, value]) => link[column as keyof LinkRow] === value,
        ),
      );
    }

    function run(): { data: unknown; error: null } {
      if (table === 'tenant_billing_accounts') {
        return {
          data: {
            status: 'active',
            platform_plan: 'business',
            stripe_subscription_status: 'active',
          },
          error: null,
        };
      }
      if (table === 'tenant_quickbooks_connections') {
        return {
          data: connection({
            access_token_expires_at: '2099-01-01T00:00:00.000Z',
            ...extras?.connection,
          }),
          error: null,
        };
      }
      if (table === 'tenant_invoices') return { data: invoice, error: null };
      if (table === 'tenant_quotes') return { data: extras?.quote ?? null, error: null };
      if (table === 'tenant_quote_line_items') return { data: extras?.lines ?? [], error: null };
      if (table === 'customers') return { data: customer, error: null };
      if (table === 'customer_identities') return { data: identity, error: null };
      if (table === 'tenant_customer_profiles') return { data: null, error: null };
      if (table === 'tenant_quickbooks_sync_log') {
        if (state.op === 'insert' && state.payload) logs.push(state.payload);
        return { data: null, error: null };
      }
      if (table !== 'tenant_quickbooks_record_links') {
        throw new Error(`unexpected table ${table}`);
      }
      const rows = matchedLinks();
      if (state.op === 'update' && state.payload) {
        for (const row of rows) Object.assign(row, state.payload);
        linkUpdates.push({ ...state.payload, id: state.filters.id });
        return { data: rows.map((row) => ({ id: row.id })), error: null };
      }
      if (state.columns === 'qbo_id') {
        return { data: rows[0] ? { qbo_id: rows[0].qbo_id } : null, error: null };
      }
      return { data: rows, error: null };
    }

    return builder;
  }

  return { admin: { from } as unknown as Admin, linkUpdates, logs };
}

describe('QuickBooks customer dependency', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    delete process.env.PROPERTY_ACCESS_CODE_KEY;
    delete process.env.QUICKBOOKS_ENVIRONMENT;
    delete process.env.NEXT_PUBLIC_APP_ENV;
  });

  function readyEnv() {
    process.env.PROPERTY_ACCESS_CODE_KEY = KEY;
    process.env.QUICKBOOKS_ENVIRONMENT = 'sandbox';
    process.env.NEXT_PUBLIC_APP_ENV = 'local';
  }

  it('syncs the customer before the invoice when Retry selected only the invoice', async () => {
    readyEnv();
    const posts: Array<{ url: string; body: { CustomerRef?: { value?: string } } | null }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body
        ? (JSON.parse(String(init.body)) as { CustomerRef?: { value?: string } })
        : null;
      if (init?.method === 'POST') posts.push({ url, body });
      if (url.includes('/query')) return jsonResponse(200, { QueryResponse: {} });
      if (url.includes('/customer/') || (url.includes('/customer') && init?.method !== 'POST')) {
        return jsonResponse(200, { Customer: { Id: '42', SyncToken: '0' } });
      }
      if (url.includes('/customer')) {
        return jsonResponse(200, { Customer: { Id: '42', SyncToken: '0' } });
      }
      if (url.includes('/invoice/') || url.includes('/invoice')) {
        return jsonResponse(200, { Invoice: { Id: '77', SyncToken: '0', TotalAmt: 12.5 } });
      }
      return jsonResponse(404, {});
    });
    const { admin, linkUpdates } = syncAdmin([
      linkRow({ id: INVOICE_LINK_ID, local_type: 'invoice', local_id: INVOICE_ID }),
      linkRow({ id: CUSTOMER_LINK_ID, local_type: 'customer', local_id: CUSTOMER_ID }),
    ]);
    const result = await syncQuickBooksTenant(admin, 'tenant-a', {
      linkId: INVOICE_LINK_ID,
      now: NOW,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result).toEqual({ processed: 2, failed: 0, mismatched: 0 });
    expect(posts.map((post) => post.url)).toEqual([
      expect.stringContaining('/customer?'),
      expect.stringContaining('/invoice?'),
    ]);
    expect(posts[1]?.body?.CustomerRef?.value).toBe('42');
    expect(linkUpdates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: CUSTOMER_LINK_ID, status: 'synced', qbo_id: '42' }),
        expect.objectContaining({ id: INVOICE_LINK_ID, status: 'synced', qbo_id: '77' }),
      ]),
    );
  });

  it('marks the invoice failed with the customer error when the customer push fails', async () => {
    readyEnv();
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      urls.push(String(input));
      if (String(input).includes('/query')) return jsonResponse(200, { QueryResponse: {} });
      if (init?.method === 'POST') {
        return jsonResponse(400, {
          Fault: {
            Error: [
              { Message: 'Duplicate Name Exists', Detail: 'Ada is already there.', code: '6240' },
            ],
          },
        });
      }
      return jsonResponse(404, {});
    });
    const { admin, linkUpdates, logs } = syncAdmin([
      linkRow({ id: INVOICE_LINK_ID, local_type: 'invoice', local_id: INVOICE_ID }),
      linkRow({ id: CUSTOMER_LINK_ID, local_type: 'customer', local_id: CUSTOMER_ID }),
    ]);
    const result = await syncQuickBooksTenant(admin, 'tenant-a', {
      linkId: INVOICE_LINK_ID,
      now: NOW,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result).toEqual({ processed: 2, failed: 2, mismatched: 0 });
    expect(urls.some((url) => url.includes('/invoice'))).toBe(false);
    const invoice = linkUpdates.find((update) => update.id === INVOICE_LINK_ID && update.status);
    expect(invoice).toMatchObject({ status: 'failed' });
    expect(invoice?.last_error).toContain('Customer could not be synced to QuickBooks');
    expect(invoice?.last_error).toContain('Duplicate Name Exists');
    expect(logs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          link_id: INVOICE_LINK_ID,
          outcome: 'failed',
          error_message: invoice?.last_error,
        }),
      ]),
    );
  });

  it('leaves a customer that already has a QuickBooks id out of the invoice push', async () => {
    readyEnv();
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      urls.push(`${init?.method ?? 'GET'} ${String(input)}`);
      if (String(input).includes('/query')) return jsonResponse(200, { QueryResponse: {} });
      const body = init?.body
        ? (JSON.parse(String(init.body)) as { CustomerRef?: { value?: string } })
        : null;
      if (body?.CustomerRef) expect(body.CustomerRef.value).toBe('42');
      return jsonResponse(200, { Invoice: { Id: '77', SyncToken: '0', TotalAmt: 12.5 } });
    });
    const { admin, linkUpdates } = syncAdmin([
      linkRow({ id: INVOICE_LINK_ID, local_type: 'invoice', local_id: INVOICE_ID }),
      linkRow({
        id: CUSTOMER_LINK_ID,
        local_type: 'customer',
        local_id: CUSTOMER_ID,
        qbo_id: '42',
        status: 'synced',
      }),
    ]);
    const result = await syncQuickBooksTenant(admin, 'tenant-a', {
      linkId: INVOICE_LINK_ID,
      now: NOW,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result).toEqual({ processed: 1, failed: 0, mismatched: 0 });
    expect(urls.some((url) => url.includes('/customer'))).toBe(false);
    expect(linkUpdates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: INVOICE_LINK_ID, status: 'synced', qbo_id: '77' }),
      ]),
    );
    expect(linkUpdates.some((update) => update.id === CUSTOMER_LINK_ID)).toBe(false);
  });

  it('syncs a taxed quote invoice with the saved QuickBooks tax code', async () => {
    readyEnv();
    const posts: unknown[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/query')) return jsonResponse(200, { QueryResponse: {} });
      if (init?.method === 'POST') {
        posts.push(JSON.parse(String(init.body)));
        if (url.includes('/customer')) {
          return jsonResponse(200, { Customer: { Id: '42', SyncToken: '0' } });
        }
        return jsonResponse(200, { Invoice: { Id: '77', SyncToken: '0', TotalAmt: 108 } });
      }
      if (url.includes('/customer')) {
        return jsonResponse(200, { Customer: { Id: '42', SyncToken: '0' } });
      }
      return jsonResponse(200, { Invoice: { Id: '77', SyncToken: '0', TotalAmt: 108 } });
    });
    const { admin } = syncAdmin(
      [
        linkRow({
          id: INVOICE_LINK_ID,
          local_type: 'invoice',
          local_id: INVOICE_ID,
          local_total_cents: 10800,
        }),
        linkRow({ id: CUSTOMER_LINK_ID, local_type: 'customer', local_id: CUSTOMER_ID }),
      ],
      {
        invoice: { amount_cents: 10800, quote_id: '66666666-6666-4666-8666-666666666666' },
        quote: {
          tax_mode: 'exclusive',
          tax_rate_bps: 800,
          quote_discount_kind: 'none',
          quote_discount_value: 0,
        },
        lines: [{ amount_cents: 10000, line_discount_kind: 'none', line_discount_value: 0 }],
        connection: {
          taxable_tax_code_id: 'TAX',
          taxable_tax_code_name: 'Taxable',
          tax_codes: [
            { id: 'TAX', name: 'Taxable', taxable: true },
            { id: 'NON', name: 'Non-taxable', taxable: false },
          ],
        },
      },
    );
    const result = await syncQuickBooksTenant(admin, 'tenant-a', {
      linkId: INVOICE_LINK_ID,
      now: NOW,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result).toEqual({ processed: 2, failed: 0, mismatched: 0 });
    const invoice = posts.find(
      (body) => typeof body === 'object' && body != null && 'TxnTaxDetail' in (body as object),
    ) as { TxnTaxDetail: { TotalTax: number }; Line: Array<{ Amount: number }> };
    expect(invoice.Line[0]?.Amount).toBe(100);
    expect(invoice.TxnTaxDetail.TotalTax).toBe(8);
  });
});
