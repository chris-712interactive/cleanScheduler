import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/env', () => ({
  serverEnv: { CRON_SECRET: 'cron-secret' },
}));

vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => {
    throw new Error('quickbooks sync should not open the database');
  },
}));

import { GET } from '@/app/api/cron/quickbooks-sync/route';

describe('quickbooks sync cron while outbound calls are suppressed', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('is a no-op and does not read connections', async () => {
    vi.stubEnv('OUTBOUND_SUPPRESSED', '1');
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('NEXT_PUBLIC_APP_DOMAIN', 'dev.cleanscheduler.com');
    vi.stubEnv('QUICKBOOKS_CLIENT_ID', 'client');
    vi.stubEnv('QUICKBOOKS_CLIENT_SECRET', 'secret');
    vi.stubEnv('QUICKBOOKS_ENVIRONMENT', 'sandbox');
    const response = await GET(
      new Request('https://dev.cleanscheduler.com/api/cron/quickbooks-sync', {
        headers: { authorization: 'Bearer cron-secret' },
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      suppressed: true,
      tenants: 0,
      processed: 0,
      failed: 0,
    });
  });

  it('rejects a missing cron secret', async () => {
    const response = await GET(
      new Request('https://dev.cleanscheduler.com/api/cron/quickbooks-sync'),
    );
    expect(response.status).toBe(401);
  });
});
