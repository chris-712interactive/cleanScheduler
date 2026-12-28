import { describe, expect, it } from 'vitest';
import {
  adminBillingStatusLabel,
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
