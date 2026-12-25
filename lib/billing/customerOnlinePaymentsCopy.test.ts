import { describe, expect, it } from 'vitest';
import {
  CUSTOMER_INVOICE_PAY_UNAVAILABLE,
  CUSTOMER_PAYMENT_METHODS_UNAVAILABLE,
  customerInvoicePayGateMessage,
  customerPaymentMethodsGateMessage,
} from '@/lib/billing/customerOnlinePaymentsCopy';
import {
  STRIPE_CONNECT_REQUIRES_PAID_SUBSCRIPTION_MESSAGE,
  STRIPE_CONNECT_SETUP_REQUIRED_MESSAGE,
} from '@/lib/billing/requireConnect';
import { CONNECT_CHARGES_FROZEN_MESSAGE } from '@/lib/admin/tenantRiskControls';

describe('customerOnlinePaymentsCopy', () => {
  it('replaces provider Stripe setup copy on payment methods', () => {
    expect(customerPaymentMethodsGateMessage(STRIPE_CONNECT_SETUP_REQUIRED_MESSAGE)).toBe(
      CUSTOMER_PAYMENT_METHODS_UNAVAILABLE,
    );
    expect(
      customerPaymentMethodsGateMessage(STRIPE_CONNECT_REQUIRES_PAID_SUBSCRIPTION_MESSAGE),
    ).toBe(CUSTOMER_PAYMENT_METHODS_UNAVAILABLE);
    expect(CUSTOMER_PAYMENT_METHODS_UNAVAILABLE).not.toContain('Billing');
    expect(CUSTOMER_PAYMENT_METHODS_UNAVAILABLE).not.toContain('Stripe');
  });

  it('replaces provider Stripe setup copy on invoices', () => {
    expect(customerInvoicePayGateMessage(STRIPE_CONNECT_SETUP_REQUIRED_MESSAGE)).toBe(
      CUSTOMER_INVOICE_PAY_UNAVAILABLE,
    );
  });

  it('keeps a freeze message that is already written for the customer', () => {
    expect(customerInvoicePayGateMessage(CONNECT_CHARGES_FROZEN_MESSAGE)).toBe(
      CONNECT_CHARGES_FROZEN_MESSAGE,
    );
  });
});
