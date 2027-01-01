import { describe, expect, it, vi } from 'vitest';
import { completeFoundingCardReservation } from '@/lib/billing/foundingCardSafeguards';

describe('completeFoundingCardReservation', () => {
  it('does not insert when no reservation matches', async () => {
    const rpc = vi.fn();
    const admin = {
      from() {
        return {
          select() {
            return this;
          },
          eq() {
            return this;
          },
          in() {
            return this;
          },
          order() {
            return this;
          },
          limit() {
            return this;
          },
          maybeSingle: async () => ({ data: null, error: null }),
        };
      },
      rpc,
    };
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await completeFoundingCardReservation(
      admin as never,
      'tenant-1',
      'missing-key',
      'pi_1',
      'inv-1',
    );
    expect(rpc).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
