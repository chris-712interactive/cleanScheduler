import { describe, expect, it } from 'vitest';
import {
  fieldEmployeeCanAccessBrowserPath,
  fieldEmployeeHomePath,
} from '@/lib/tenant/fieldEmployeeAccess';

describe('field employee route access', () => {
  it('blocks office pages that redirect with access=restricted', () => {
    expect(fieldEmployeeCanAccessBrowserPath('/employees')).toBe(false);
    expect(fieldEmployeeCanAccessBrowserPath('/billing/invoices')).toBe(false);
    expect(fieldEmployeeCanAccessBrowserPath('/customers')).toBe(false);
    expect(fieldEmployeeCanAccessBrowserPath('/settings')).toBe(false);
    expect(fieldEmployeeCanAccessBrowserPath('/settings/account')).toBe(true);
    expect(fieldEmployeeCanAccessBrowserPath('/schedule')).toBe(true);
    expect(fieldEmployeeCanAccessBrowserPath('/schedule/import')).toBe(false);
    expect(fieldEmployeeHomePath()).toContain('employee=me');
  });
});
