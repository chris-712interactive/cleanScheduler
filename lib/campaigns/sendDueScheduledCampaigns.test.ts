import { beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({
  suppressed: false,
  rows: [] as Array<{
    id: string;
    tenant_id: string;
    created_by_user_id: string | null;
  }>,
  queryError: null as { message: string } | null,
}));

vi.mock('@/lib/outbound/suppression', () => ({
  isOutboundSuppressed: () => harness.suppressed,
}));

import { sendDueScheduledCampaigns } from '@/lib/campaigns/sendDueScheduledCampaigns';

function adminStub() {
  const calls: { lte?: string; limit?: number } = {};
  return {
    calls,
    client: {
      from(table: string) {
        if (table !== 'tenant_email_campaigns') throw new Error(table);
        const chain = {
          select() {
            return chain;
          },
          eq() {
            return chain;
          },
          lte(_column: string, value: string) {
            calls.lte = value;
            return chain;
          },
          order() {
            return chain;
          },
          limit(value: number) {
            calls.limit = value;
            return Promise.resolve({ data: harness.rows, error: harness.queryError });
          },
        };
        return chain;
      },
    },
  };
}

describe('sendDueScheduledCampaigns', () => {
  beforeEach(() => {
    harness.suppressed = false;
    harness.queryError = null;
    harness.rows = [
      { id: 'camp-1', tenant_id: 'tenant-1', created_by_user_id: 'user-1' },
      { id: 'camp-2', tenant_id: 'tenant-2', created_by_user_id: null },
    ];
  });

  it('sends each due campaign for its own tenant', async () => {
    const send = vi.fn(async () => ({ ok: true as const }));
    const { client } = adminStub();
    const now = new Date('2026-06-15T15:00:00.000Z');

    const result = await sendDueScheduledCampaigns({
      admin: client as never,
      now,
      send: send as never,
    });

    expect(result).toEqual({ due: 2, sent: 2, failed: 0, suppressed: false });
    expect(send).toHaveBeenCalledTimes(2);
    const calls = send.mock.calls as unknown as Array<
      [{ tenantId: string; campaignId: string; actorUserId: string | null }]
    >;
    const first = calls[0]?.[0];
    const second = calls[1]?.[0];
    expect(first).toMatchObject({
      tenantId: 'tenant-1',
      campaignId: 'camp-1',
      actorUserId: 'user-1',
    });
    expect(second).toMatchObject({
      tenantId: 'tenant-2',
      campaignId: 'camp-2',
      actorUserId: null,
    });
  });

  it('counts a failed send and continues', async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: 'No recipients match this audience.' })
      .mockResolvedValueOnce({ ok: true });

    const result = await sendDueScheduledCampaigns({
      admin: adminStub().client as never,
      send,
    });

    expect(result).toEqual({ due: 2, sent: 1, failed: 1, suppressed: false });
  });

  it('leaves due rows unsent when outbound is suppressed', async () => {
    harness.suppressed = true;
    const send = vi.fn();

    const result = await sendDueScheduledCampaigns({
      admin: adminStub().client as never,
      send,
    });

    expect(result).toEqual({ due: 2, sent: 0, failed: 0, suppressed: true });
    expect(send).not.toHaveBeenCalled();
  });

  it('stops the batch when a send reports suppression', async () => {
    const send = vi.fn(async () => ({ ok: false as const, suppressed: true as const, error: 'x' }));

    const result = await sendDueScheduledCampaigns({
      admin: adminStub().client as never,
      send,
    });

    expect(send).toHaveBeenCalledTimes(1);
    expect(result.suppressed).toBe(true);
    expect(result.sent).toBe(0);
  });

  it('throws when the due query fails', async () => {
    harness.queryError = { message: 'db down' };
    await expect(
      sendDueScheduledCampaigns({ admin: adminStub().client as never, send: vi.fn() }),
    ).rejects.toThrow('db down');
  });
});
