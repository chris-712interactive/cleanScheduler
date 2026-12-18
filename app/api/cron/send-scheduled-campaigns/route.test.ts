import { beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({
  secret: 'cron-secret' as string | undefined,
  result: { due: 1, sent: 1, failed: 0, suppressed: false },
  run: vi.fn(async () => harness.result),
}));

vi.mock('@/lib/env', () => ({
  serverEnv: new Proxy(
    {},
    {
      get(_target, prop: string) {
        if (prop === 'CRON_SECRET') return harness.secret;
        return undefined;
      },
    },
  ),
}));
vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({ kind: 'admin' }),
}));
vi.mock('@/lib/campaigns/sendDueScheduledCampaigns', () => ({
  sendDueScheduledCampaigns: () => harness.run(),
}));

import { GET } from './route';

describe('GET /api/cron/send-scheduled-campaigns', () => {
  beforeEach(() => {
    harness.secret = 'cron-secret';
    harness.run.mockClear();
  });

  it('returns 501 when the cron secret is unset', async () => {
    harness.secret = undefined;
    const response = await GET(new Request('http://localhost/api/cron/send-scheduled-campaigns'));
    expect(response.status).toBe(501);
    expect(harness.run).not.toHaveBeenCalled();
  });

  it('returns 401 when the bearer token does not match', async () => {
    const response = await GET(
      new Request('http://localhost/api/cron/send-scheduled-campaigns', {
        headers: { authorization: 'Bearer wrong' },
      }),
    );
    expect(response.status).toBe(401);
    expect(harness.run).not.toHaveBeenCalled();
  });

  it('runs due campaigns when the bearer token matches', async () => {
    const response = await GET(
      new Request('http://localhost/api/cron/send-scheduled-campaigns', {
        headers: { authorization: 'Bearer cron-secret' },
      }),
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(harness.result);
    expect(harness.run).toHaveBeenCalledTimes(1);
  });
});
