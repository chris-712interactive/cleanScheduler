import { describe, expect, it } from 'vitest';
import {
  CUSTOMER_PORTAL_SIGN_IN_DESCRIPTION,
  isCustomerPortalSignInHost,
} from '@/lib/auth/customerPortalSignInCopy';

describe('customerPortalSignInCopy', () => {
  it('treats my.* and white-label hosts as the customer portal', () => {
    expect(isCustomerPortalSignInHost({ inferredKind: 'customer' })).toBe(true);
    expect(
      isCustomerPortalSignInHost({
        inferredKind: 'marketing',
        whiteLabelHostname: 'portal.example.test',
      }),
    ).toBe(true);
    expect(isCustomerPortalSignInHost({ inferredKind: 'marketing' })).toBe(false);
  });

  it('does not mention a free trial or workspace creation', () => {
    expect(CUSTOMER_PORTAL_SIGN_IN_DESCRIPTION.toLowerCase()).not.toContain('trial');
    expect(CUSTOMER_PORTAL_SIGN_IN_DESCRIPTION.toLowerCase()).not.toContain('workspace');
  });
});
