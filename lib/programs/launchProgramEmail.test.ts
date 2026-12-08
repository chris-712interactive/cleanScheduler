import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/email/resend', () => ({
  sendTransactionalEmail: vi.fn(),
}));

import { sendTransactionalEmail } from '@/lib/email/resend';
import { sendLaunchApplicationReceived } from '@/lib/programs/launchProgramEmail';

describe('launch program confirmation email', () => {
  it('uses the transactional email layer and treats suppression as not a failure', async () => {
    vi.mocked(sendTransactionalEmail).mockResolvedValueOnce({
      ok: false,
      suppressed: true,
      error: 'Outbound providers are suppressed on this environment',
    });

    const result = await sendLaunchApplicationReceived({
      to: 'ada@example.test',
      businessLegalName: 'Harbor Cleaning LLC',
      cycleMonth: '2026-12-01',
      applicationId: '11111111-1111-4111-8111-111111111111',
      origin: 'https://cleanscheduler.com',
    });

    expect(result).toBe('suppressed');
    expect(sendTransactionalEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'ada@example.test',
        idempotencyKey: 'launch-apply-11111111-1111-4111-8111-111111111111',
      }),
    );
  });
});
