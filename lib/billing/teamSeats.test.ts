import { describe, expect, it } from 'vitest';
import { EntitlementGateError, PLATFORM_TIER_ENTITLEMENTS } from '@/lib/billing/entitlements';
import {
  assertCanAssignTeamSeat,
  formatOfficeFieldSeatLine,
  isFieldSeatRole,
  isOfficeSeatRole,
} from '@/lib/billing/teamSeats';

describe('team seats', () => {
  it('counts owners, admins, and viewers as office seats and employees as field seats', () => {
    expect(isOfficeSeatRole('owner')).toBe(true);
    expect(isOfficeSeatRole('admin')).toBe(true);
    expect(isOfficeSeatRole('viewer')).toBe(true);
    expect(isOfficeSeatRole('employee')).toBe(false);
    expect(isFieldSeatRole('employee')).toBe(true);
    expect(isFieldSeatRole('admin')).toBe(false);
  });

  it('allows a sixth Starter field employee and blocks the seventh', () => {
    expect(PLATFORM_TIER_ENTITLEMENTS.starter.limits.includedOfficeSeats).toBe(2);
    expect(PLATFORM_TIER_ENTITLEMENTS.starter.limits.includedFieldSeats).toBe(6);
    expect(PLATFORM_TIER_ENTITLEMENTS.business.limits.includedFieldSeats).toBe(10);
    expect(PLATFORM_TIER_ENTITLEMENTS.pro.limits.includedFieldSeats).toBeNull();
    expect(PLATFORM_TIER_ENTITLEMENTS.business.limits.includedOfficeSeats).toBe(2);
    expect(PLATFORM_TIER_ENTITLEMENTS.pro.limits.includedOfficeSeats).toBe(10);

    expect(() =>
      assertCanAssignTeamSeat({
        plan: 'starter',
        role: 'employee',
        usage: { officeUsed: 1, fieldUsed: 5 },
      }),
    ).not.toThrow();

    let message = '';
    try {
      assertCanAssignTeamSeat({
        plan: 'starter',
        role: 'employee',
        usage: { officeUsed: 1, fieldUsed: 6 },
      });
    } catch (error) {
      expect(error).toBeInstanceOf(EntitlementGateError);
      message = error instanceof Error ? error.message : '';
    }
    expect(message).toBe(
      'Starter includes up to 6 field seats. Upgrade your subscription to invite more team members.',
    );
    expect(message).not.toMatch(/\$9|overage|per seat|per 100/i);
  });

  it('keeps the Starter office cap at two', () => {
    expect(() =>
      assertCanAssignTeamSeat({
        plan: 'starter',
        role: 'admin',
        usage: { officeUsed: 1, fieldUsed: 6 },
      }),
    ).not.toThrow();

    expect(() =>
      assertCanAssignTeamSeat({
        plan: 'starter',
        role: 'viewer',
        usage: { officeUsed: 2, fieldUsed: 0 },
      }),
    ).toThrow(
      'Starter includes up to 2 office seats. Upgrade your subscription to invite more team members.',
    );
  });

  it('leaves Business at ten field seats and Pro unlimited', () => {
    expect(() =>
      assertCanAssignTeamSeat({
        plan: 'business',
        role: 'employee',
        usage: { officeUsed: 2, fieldUsed: 9 },
      }),
    ).not.toThrow();
    expect(() =>
      assertCanAssignTeamSeat({
        plan: 'business',
        role: 'employee',
        usage: { officeUsed: 2, fieldUsed: 10 },
      }),
    ).toThrow('Business includes up to 10 field seats.');

    expect(() =>
      assertCanAssignTeamSeat({
        plan: 'pro',
        role: 'employee',
        usage: { officeUsed: 10, fieldUsed: 40 },
      }),
    ).not.toThrow();
  });

  it('formats the Starter marketing line from the entitlement cap', () => {
    expect(formatOfficeFieldSeatLine(PLATFORM_TIER_ENTITLEMENTS.starter.limits)).toBe(
      '2 office · 6 field seats',
    );
    expect(formatOfficeFieldSeatLine(PLATFORM_TIER_ENTITLEMENTS.pro.limits)).toBe(
      '10 office seats · Unlimited field seats',
    );
  });
});
