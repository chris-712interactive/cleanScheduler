import { describe, expect, it, vi } from 'vitest';
import {
  CUSTOMER_PORTAL_LOAD_ERROR,
  logCustomerPortalError,
} from '@/lib/customer/customerPortalErrors';

describe('customerPortalErrors', () => {
  it('keeps a customer-facing fallback that does not mention tables or grants', () => {
    expect(CUSTOMER_PORTAL_LOAD_ERROR.toLowerCase()).not.toContain('permission denied');
    expect(CUSTOMER_PORTAL_LOAD_ERROR.toLowerCase()).not.toContain('customer_support_threads');
  });

  it('logs the server-side message without returning it', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    logCustomerPortalError('messages.list', {
      message: 'permission denied for table customer_support_threads',
    });
    expect(spy).toHaveBeenCalledWith(
      '[customer-portal] messages.list: permission denied for table customer_support_threads',
    );
    spy.mockRestore();
  });
});
