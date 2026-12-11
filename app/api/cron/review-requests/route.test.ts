import { afterEach, describe, expect, it, vi } from 'vitest';

const sendDue = vi.hoisted(() => vi.fn());

vi.mock('@/lib/env', () => ({
  serverEnv: { CRON_SECRET: 'cron-secret' },
}));

vi.mock('@/lib/email/sendDueReviewRequests', () => ({
  sendDueReviewRequests: sendDue,
}));

import { GET } from '@/app/api/cron/review-requests/route';

describe('review request cron auth', () => {
  afterEach(() => {
    sendDue.mockReset();
  });

  it('rejects a call with no bearer token', async () => {
    const response = await GET(new Request('https://example.test/api/cron/review-requests'));
    expect(response.status).toBe(401);
    expect(sendDue).not.toHaveBeenCalled();
  });

  it('rejects a call with the wrong bearer token', async () => {
    const response = await GET(
      new Request('https://example.test/api/cron/review-requests', {
        headers: { authorization: 'Bearer wrong' },
      }),
    );
    expect(response.status).toBe(401);
    expect(sendDue).not.toHaveBeenCalled();
  });

  it('runs when the bearer token matches the cron secret', async () => {
    sendDue.mockResolvedValue({ tenants: 0, considered: 0, sent: 0 });
    const response = await GET(
      new Request('https://example.test/api/cron/review-requests', {
        headers: { authorization: 'Bearer cron-secret' },
      }),
    );
    expect(response.status).toBe(200);
    expect(sendDue).toHaveBeenCalledOnce();
  });
});
