import { beforeEach, describe, expect, it, vi } from 'vitest';

const send = vi.hoisted(() => vi.fn());
const suppressed = vi.hoisted(() => ({ current: false }));

vi.mock('@/lib/email/resend', () => ({
  isResendConfigured: () => true,
  sendTransactionalEmail: send,
}));

vi.mock('@/lib/outbound/suppression', () => ({
  isOutboundSuppressed: () => suppressed.current,
}));

vi.mock('@/lib/portal/publicOrigin', () => ({
  getPublicOrigin: (subdomain: string | null) =>
    subdomain ? `https://${subdomain}.example.test` : 'https://example.test',
}));

import { notifyLowVisitRating } from '@/lib/visits/notifyLowVisitRating';

function adminStub(state: { alerts: Set<string>; bodies: string[] }) {
  return {
    from(table: string) {
      if (table === 'tenant_visit_alerts') {
        return {
          select() {
            return this;
          },
          eq() {
            return this;
          },
          is() {
            return this;
          },
          maybeSingle() {
            return Promise.resolve({
              data: state.alerts.size > 0 ? { id: 'alert-1' } : null,
              error: null,
            });
          },
          insert(row: { visit_id: string; body?: string }) {
            if (state.alerts.has(row.visit_id)) {
              return Promise.resolve({ error: { code: '23505', message: 'duplicate' } });
            }
            state.alerts.add(row.visit_id);
            if (row.body) state.bodies.push(row.body);
            return Promise.resolve({ error: null });
          },
          update(row: { body?: string }) {
            if (row.body) state.bodies.push(row.body);
            const chain = {
              eq() {
                return chain;
              },
              is() {
                return Promise.resolve({ error: null });
              },
            };
            return chain;
          },
        };
      }
      if (table === 'tenants') {
        return {
          select() {
            return this;
          },
          eq() {
            return this;
          },
          maybeSingle: () =>
            Promise.resolve({ data: { business_email: 'office@acme.test' }, error: null }),
        };
      }
      if (table === 'tenant_memberships') {
        return {
          select() {
            return this;
          },
          eq() {
            return this;
          },
          in: () => Promise.resolve({ data: [], error: null }),
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
    auth: {
      admin: {
        getUserById: async () => ({ data: { user: { email: 'owner@acme.test' } } }),
      },
    },
  };
}

describe('low score rating alerts', () => {
  beforeEach(() => {
    send.mockReset();
    send.mockResolvedValue({ ok: true });
    suppressed.current = false;
  });

  it('emails the office once and does not send again for the same visit', async () => {
    const params = {
      tenantId: 'tenant-1',
      visitId: 'visit-1',
      visitTitle: 'Weekly clean',
      tenantSlug: 'acme',
      rating: 2,
      threshold: 3,
      comment: 'The kitchen was missed.',
    };
    const state = { alerts: new Set<string>(), bodies: [] as string[] };
    const admin = adminStub(state);
    await expect(notifyLowVisitRating(admin as never, params)).resolves.toBe('sent');
    await expect(
      notifyLowVisitRating(admin as never, { ...params, comment: 'Added on the thanks page.' }),
    ).resolves.toBe('skip_deduped');
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]?.to).toBe('office@acme.test');
    expect(state.bodies.some((body) => body.includes('Added on the thanks page.'))).toBe(true);
  });

  it('records the alert and does not call the provider when outbound mail is suppressed', async () => {
    suppressed.current = true;
    const admin = adminStub({ alerts: new Set(), bodies: [] });
    const result = await notifyLowVisitRating(admin as never, {
      tenantId: 'tenant-1',
      visitId: 'visit-1',
      visitTitle: 'Weekly clean',
      tenantSlug: 'acme',
      rating: 1,
      threshold: 3,
      comment: null,
    });
    expect(result).toBe('skip_suppressed');
    expect(send).not.toHaveBeenCalled();
    await expect(
      notifyLowVisitRating(admin as never, {
        tenantId: 'tenant-1',
        visitId: 'visit-1',
        visitTitle: 'Weekly clean',
        tenantSlug: 'acme',
        rating: 1,
        threshold: 3,
        comment: null,
      }),
    ).resolves.toBe('skip_deduped');
    expect(send).not.toHaveBeenCalled();
  });
});
