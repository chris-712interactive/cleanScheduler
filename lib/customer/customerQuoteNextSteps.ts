import {
  CUSTOMER_PAYMENT_METHOD_LABEL,
  type TenantInvoiceExpectation,
  type TenantPaymentMethod,
} from '@/lib/tenant/operationalSettings';

export function customerQuotePaymentTimingCopy(input: {
  method: TenantPaymentMethod | null;
  invoiceExpectation: TenantInvoiceExpectation;
}): string {
  const method = input.method;
  const methodLabel = method ? CUSTOMER_PAYMENT_METHOD_LABEL[method] : null;

  if (method === 'card' || method === 'ach') {
    if (input.invoiceExpectation === 'prepay') {
      return `You chose ${methodLabel}. An invoice is prepared so you can pay before the visit. Open Billing to pay when it appears.`;
    }
    return `You chose ${methodLabel}. Payment is due after the visit. Invoices appear under Billing.`;
  }

  if (method === 'cash' || method === 'check' || method === 'zelle' || method === 'other') {
    if (input.invoiceExpectation === 'prepay') {
      return `You chose ${methodLabel}. The office will confirm how to pay before the visit.`;
    }
    return `You chose ${methodLabel}. Payment is collected as arranged with the company, typically around the visit.`;
  }

  if (input.invoiceExpectation === 'prepay') {
    return 'The office will send payment details before the visit. Open Billing when an invoice appears.';
  }
  return 'Payment timing follows the method you chose. Invoices appear under Billing after the visit is billed.';
}

export function customerQuoteScheduleNextStepCopy(autoScheduleEnabled: boolean): string {
  if (autoScheduleEnabled) {
    return 'Your visit may already be on Schedule. If it is not listed yet, the office will confirm the time.';
  }
  return 'The office will confirm your visit time. Check upcoming visits under Schedule.';
}
