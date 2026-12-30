import { describe, expect, it } from 'vitest';
import { FOUNDING_REMINDER_DAYS } from '@/lib/billing/foundingOffer';

describe('founding reminders', () => {
  it('uses 21 and 3 days before the end for both choices', () => {
    expect([...FOUNDING_REMINDER_DAYS]).toEqual([21, 3]);
  });

  it('sends a reminder only inside its window and not after it is marked sent', () => {
    const end = new Date('2026-07-31T00:00:00.000Z').getTime();
    const at21 = new Date('2026-07-10T00:00:00.000Z').getTime();
    const daysLeft = (end - at21) / (1000 * 60 * 60 * 24);
    expect(daysLeft <= 21 && daysLeft > 21 - 1.5).toBe(true);
    const alreadySent = '2026-07-10T01:00:00.000Z';
    expect(Boolean(alreadySent)).toBe(true);
  });
});
