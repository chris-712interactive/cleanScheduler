import { describe, expect, it } from 'vitest';
import {
  hybridConfirmEmailMatchesCustomer,
  hybridInstantBookingAllowed,
} from '@/lib/booking/hybridInstantBooking';

const enabledCustomer = {
  customerId: 'cust-1',
  email: 'pat@example.test',
  instantBookingAllowed: true,
};

describe('hybrid instant booking eligibility', () => {
  it('leaves instant mode open without a customer flag', () => {
    expect(
      hybridInstantBookingAllowed({
        mode: 'instant',
        actor: { userId: null, appRole: null },
        customer: null,
      }),
    ).toBe(true);
  });

  it('keeps request and off closed to instant booking', () => {
    expect(
      hybridInstantBookingAllowed({
        mode: 'request',
        actor: { userId: 'user-1', appRole: 'customer' },
        customer: enabledCustomer,
      }),
    ).toBe(false);
    expect(
      hybridInstantBookingAllowed({
        mode: 'off',
        actor: { userId: 'user-1', appRole: 'customer' },
        customer: enabledCustomer,
      }),
    ).toBe(false);
  });

  it('lets a signed-in enabled customer of the tenant instant book in hybrid mode', () => {
    expect(
      hybridInstantBookingAllowed({
        mode: 'hybrid',
        actor: { userId: 'user-1', appRole: 'customer' },
        customer: enabledCustomer,
      }),
    ).toBe(true);
  });

  it('blocks anonymous visitors, disabled customers, staff, and a missing tenant link', () => {
    expect(
      hybridInstantBookingAllowed({
        mode: 'hybrid',
        actor: { userId: null, appRole: null },
        customer: enabledCustomer,
      }),
    ).toBe(false);
    expect(
      hybridInstantBookingAllowed({
        mode: 'hybrid',
        actor: { userId: 'user-1', appRole: 'customer' },
        customer: { ...enabledCustomer, instantBookingAllowed: false },
      }),
    ).toBe(false);
    expect(
      hybridInstantBookingAllowed({
        mode: 'hybrid',
        actor: { userId: 'staff-1', appRole: 'employee' },
        customer: enabledCustomer,
      }),
    ).toBe(false);
    expect(
      hybridInstantBookingAllowed({
        mode: 'hybrid',
        actor: { userId: 'user-2', appRole: 'customer' },
        customer: null,
      }),
    ).toBe(false);
  });

  it('requires the confirm email to match the signed-in customer', () => {
    expect(hybridConfirmEmailMatchesCustomer('Pat@Example.Test', 'pat@example.test')).toBe(true);
    expect(hybridConfirmEmailMatchesCustomer('other@example.test', 'pat@example.test')).toBe(false);
    expect(hybridConfirmEmailMatchesCustomer('pat@example.test', null)).toBe(false);
  });
});
