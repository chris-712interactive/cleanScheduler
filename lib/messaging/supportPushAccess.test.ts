import { describe, expect, it } from 'vitest';
import { supportPushOperatorFromContext } from '@/lib/messaging/supportPushAccess';

const userId = 'user-1';
const tenantId = 'tenant-1';

describe('support push role enforcement', () => {
  it('allows workspace owners and admins', () => {
    expect(
      supportPushOperatorFromContext({
        portal: 'tenant',
        userId,
        appRole: 'employee',
        tenantRole: 'owner',
        tenantId,
      }),
    ).toEqual({ audience: 'tenant_office', userId, tenantId });
    expect(
      supportPushOperatorFromContext({
        portal: 'tenant',
        userId,
        appRole: 'employee',
        tenantRole: 'admin',
        tenantId,
      })?.audience,
    ).toBe('tenant_office');
  });

  it('blocks employees, viewers, and customers without a portal identity', () => {
    expect(
      supportPushOperatorFromContext({
        portal: 'tenant',
        userId,
        appRole: 'employee',
        tenantRole: 'employee',
        tenantId,
      }),
    ).toBeNull();
    expect(
      supportPushOperatorFromContext({
        portal: 'tenant',
        userId,
        appRole: 'employee',
        tenantRole: 'viewer',
        tenantId,
      }),
    ).toBeNull();
    expect(
      supportPushOperatorFromContext({
        portal: 'customer',
        userId,
        appRole: 'customer',
        tenantRole: 'owner',
        tenantId,
      }),
    ).toBeNull();
  });

  it('allows a customer portal identity on the shared host and a white-label host', () => {
    expect(
      supportPushOperatorFromContext({
        portal: 'customer',
        userId,
        appRole: 'customer',
        hasCustomerIdentity: true,
      }),
    ).toEqual({ audience: 'customer_portal', userId, tenantId: null });
    expect(
      supportPushOperatorFromContext({
        portal: 'customer',
        userId,
        appRole: 'customer',
        tenantId,
        hasCustomerIdentity: true,
      }),
    ).toEqual({ audience: 'customer_portal', userId, tenantId });
  });

  it('allows platform admins and blocks sales', () => {
    expect(
      supportPushOperatorFromContext({
        portal: 'admin',
        userId,
        appRole: 'super_admin',
      }),
    ).toEqual({ audience: 'platform_admin', userId, tenantId: null });
    expect(
      supportPushOperatorFromContext({
        portal: 'admin',
        userId,
        appRole: 'admin',
      })?.audience,
    ).toBe('platform_admin');
    expect(
      supportPushOperatorFromContext({
        portal: 'admin',
        userId,
        appRole: 'sales',
      }),
    ).toBeNull();
  });

  it('does not treat a platform admin on a workspace host as an office member', () => {
    expect(
      supportPushOperatorFromContext({
        portal: 'tenant',
        userId,
        appRole: 'admin',
        tenantRole: null,
        tenantId,
      }),
    ).toBeNull();
  });
});
