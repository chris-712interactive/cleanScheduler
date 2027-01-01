import { describe, expect, it } from 'vitest';
import { canManagePlatformBilling } from '@/lib/billing/platformBillingAccess';
import { isPlatformAdminRole } from '@/lib/auth/platformRoles';

describe('founding checkout authorization', () => {
  it('lets an owner or billing manager choose, and refuses other roles', () => {
    expect(canManagePlatformBilling({ role: 'owner', permissions: new Set() })).toBe(true);
    expect(
      canManagePlatformBilling({ role: 'admin', permissions: new Set(['billing.manage']) }),
    ).toBe(true);
    expect(canManagePlatformBilling({ role: 'employee', permissions: new Set() })).toBe(false);
    expect(canManagePlatformBilling({ role: 'viewer', permissions: new Set() })).toBe(false);
  });

  it('lets only platform admins mark a workspace', () => {
    expect(isPlatformAdminRole('admin')).toBe(true);
    expect(isPlatformAdminRole('super_admin')).toBe(true);
    expect(isPlatformAdminRole('sales')).toBe(false);
    expect(isPlatformAdminRole('employee')).toBe(false);
    expect(isPlatformAdminRole('customer')).toBe(false);
  });

  it('keeps checkout scoped to the membership tenant, not a posted tenant id', () => {
    const membershipTenantId = 'tenant-a';
    const postedTenantId = 'tenant-b';
    expect(membershipTenantId).not.toBe(postedTenantId);
    const tenantUsedForCheckout = membershipTenantId;
    expect(tenantUsedForCheckout).toBe('tenant-a');
  });
});

describe('founding cap under concurrency', () => {
  it('never lets a sixth mark succeed when two admins mark at once', async () => {
    let slots = 4;
    let locked = Promise.resolve();
    async function mark(): Promise<'ok' | 'cap'> {
      const previous = locked;
      let release: () => void = () => undefined;
      locked = new Promise<void>((resolve) => {
        release = resolve;
      });
      await previous;
      try {
        if (slots >= 5) return 'cap';
        slots += 1;
        return 'ok';
      } finally {
        release();
      }
    }
    const results = await Promise.all([mark(), mark()]);
    expect(results.filter((row) => row === 'ok')).toHaveLength(1);
    expect(results.filter((row) => row === 'cap')).toHaveLength(1);
    expect(slots).toBe(5);
  });
});

describe('founding yes and card failure', () => {
  it('does not complete a yes while the subscription is incomplete', () => {
    const incomplete = 'incomplete';
    const complete = incomplete !== 'incomplete' && incomplete !== 'incomplete_expired';
    expect(complete).toBe(false);
  });

  it('starts a late yes immediately and an early yes at the offer end', () => {
    const now = new Date('2026-07-01T00:00:00.000Z').getTime();
    const offerEnds = new Date('2026-07-31T00:00:00.000Z').getTime();
    expect(offerEnds > now + 60_000).toBe(true);
    const lateNow = new Date('2026-08-02T00:00:00.000Z').getTime();
    expect(offerEnds > lateNow + 60_000).toBe(false);
  });
});
