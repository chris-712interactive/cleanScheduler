import { describe, expect, it } from 'vitest';
import {
  adminBillingStatusLabel,
  adminPlanPriceLabel,
  adminTenantStatusLabel,
  displayOrDash,
  founderTenantCountCopy,
} from '@/lib/admin/adminTenantDisplay';

describe('admin tenant list labels', () => {
  it('distinguishes workspace status from billing status', () => {
    expect(adminTenantStatusLabel(true)).toBe('Tenant: active');
    expect(adminBillingStatusLabel('active')).toBe('Billing: active');
  });
});

describe('displayOrDash', () => {
  it('shows an em dash for blank onboarding fields', () => {
    expect(displayOrDash('')).toBe('—');
    expect(displayOrDash('  ')).toBe('—');
    expect(displayOrDash(null)).toBe('—');
    expect(displayOrDash('Austin')).toBe('Austin');
  });
});

describe('founderTenantCountCopy', () => {
  it('explains why dashboard counts can differ from the tenants list', () => {
    expect(founderTenantCountCopy({ activeTenants: 4, tenantsOnTrial: 1 })).toContain(
      'row count can differ',
    );
  });
});

describe('adminPlanPriceLabel', () => {
  it('labels an admin grant instead of the list price', () => {
    expect(
      adminPlanPriceLabel({
        adminGrantedAt: '2026-10-27T00:00:00.000Z',
        monthlyPriceUsd: 129,
      }),
    ).toBe('Free (admin grant)');
    expect(adminPlanPriceLabel({ adminGrantedAt: null, monthlyPriceUsd: 39 })).toBe('$39/mo');
  });
});
