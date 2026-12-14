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
