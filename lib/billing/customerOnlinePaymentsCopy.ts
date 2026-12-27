import {
  STRIPE_CONNECT_REQUIRES_PAID_SUBSCRIPTION_MESSAGE,
  STRIPE_CONNECT_SETUP_REQUIRED_MESSAGE,
} from '@/lib/billing/requireConnect';

export const CUSTOMER_PAYMENT_METHODS_UNAVAILABLE =
  "Online card payments aren't enabled for this cleaning company yet. Please contact them directly if you need to update a payment method.";

export const CUSTOMER_INVOICE_PAY_UNAVAILABLE =
  "Online card payments aren't available for this invoice. Please contact your cleaning company to pay another way.";

export function customerInvoicePayUnavailableMessage(contact?: {
  companyName?: string | null;
  phone?: string | null;
  email?: string | null;
}): string {
  const company = contact?.companyName?.trim() || 'your cleaning company';
  const phone = contact?.phone?.trim() || '';
  const email = contact?.email?.trim() || '';
  if (phone && email) {
    return `Online card payments aren't available for this invoice. Contact ${company} at ${phone} or ${email} to pay another way.`;
  }
  if (phone) {
    return `Online card payments aren't available for this invoice. Contact ${company} at ${phone} to pay another way.`;
  }
  if (email) {
    return `Online card payments aren't available for this invoice. Contact ${company} at ${email} to pay another way.`;
  }
  return CUSTOMER_INVOICE_PAY_UNAVAILABLE;
}

const PROVIDER_CONNECT_MESSAGES = new Set([
  STRIPE_CONNECT_SETUP_REQUIRED_MESSAGE,
  STRIPE_CONNECT_REQUIRES_PAID_SUBSCRIPTION_MESSAGE,
  'Stripe Connect is not linked.',
]);

export function customerPaymentMethodsGateMessage(providerMessage: string): string {
  if (PROVIDER_CONNECT_MESSAGES.has(providerMessage)) {
    return CUSTOMER_PAYMENT_METHODS_UNAVAILABLE;
  }
  return providerMessage;
}

export function customerInvoicePayGateMessage(providerMessage: string): string {
  if (PROVIDER_CONNECT_MESSAGES.has(providerMessage)) {
    return CUSTOMER_INVOICE_PAY_UNAVAILABLE;
  }
  return providerMessage;
}
