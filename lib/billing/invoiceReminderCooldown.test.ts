import { describe, expect, it } from 'vitest';
import { invoiceReminderOnCooldown } from '@/lib/billing/invoiceReminderCooldown';

describe('invoiceReminderOnCooldown', () => {
  const now = Date.parse('2027-01-01T12:00:00.000Z');

  it('blocks a reminder sent less than an hour ago', () => {
    expect(invoiceReminderOnCooldown('2027-01-01T11:30:00.000Z', now)).toBe(true);
  });

  it('allows a reminder after an hour', () => {
    expect(invoiceReminderOnCooldown('2027-01-01T10:59:00.000Z', now)).toBe(false);
  });
});
