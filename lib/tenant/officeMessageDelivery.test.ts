import { describe, expect, it } from 'vitest';
import {
  compareInboxActivity,
  portalDeliverySummary,
  textStartEligibility,
} from './officeMessageDelivery';

describe('textStartEligibility', () => {
  const ready = {
    smsAllowed: true,
    inboundNumber: '+15555550100',
    phone: '+15555550123',
    optedIn: true,
    optedOut: false,
  };

  it('allows a Pro workspace with opt-in and a receiving number', () => {
    expect(textStartEligibility(ready)).toEqual({ allowed: true, phone: '+15555550123' });
  });

  it('hides texting when the plan does not include it', () => {
    expect(textStartEligibility({ ...ready, smsAllowed: false }).allowed).toBe(false);
  });

  it('hides texting when the customer has not opted in', () => {
    const result = textStartEligibility({ ...ready, optedIn: false });
    expect(result.allowed).toBe(false);
    if (!result.allowed) expect(result.reason).toMatch(/opted in/i);
  });

  it('hides texting when the number opted out', () => {
    const result = textStartEligibility({ ...ready, optedOut: true });
    expect(result.allowed).toBe(false);
    if (!result.allowed) expect(result.reason).toMatch(/opted out/i);
  });
});

describe('portalDeliverySummary', () => {
  it('says when the portal invite was included', () => {
    expect(
      portalDeliverySummary({
        emailStatus: 'sent',
        invited: true,
        inviteFailed: false,
      }),
    ).toMatch(/portal invite/i);
  });

  it('does not say the invite was emailed when emailed is false', () => {
    expect(
      portalDeliverySummary({
        emailStatus: 'skipped',
        emailReason: 'disabled',
        invited: false,
        inviteFailed: false,
        inviteNotEmailed: true,
      }),
    ).toMatch(/invite email was not sent/i);
  });

  it('says when the email notice is off', () => {
    expect(
      portalDeliverySummary({
        emailStatus: 'skipped',
        emailReason: 'disabled',
        invited: false,
        inviteFailed: false,
      }),
    ).toMatch(/notice is off/i);
  });
});

describe('compareInboxActivity', () => {
  it('sorts the newest activity first', () => {
    expect(
      compareInboxActivity('2026-12-02T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
    ).toBeLessThan(0);
  });
});
