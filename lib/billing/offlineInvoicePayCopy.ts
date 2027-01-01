import {
  CUSTOMER_PAYMENT_METHOD_LABEL,
  type TenantPaymentMethod,
} from '@/lib/tenant/operationalSettings';

export function offlineInvoicePayInstructions(input: {
  companyName?: string | null;
  methods: TenantPaymentMethod[];
}): string {
  const company = input.companyName?.trim() || 'the cleaning company';
  const labels = input.methods
    .filter((method) => method !== 'card')
    .map((method) => CUSTOMER_PAYMENT_METHOD_LABEL[method]);
  if (labels.length === 0) {
    return `Pay ${company} with the method they asked for, or message them about this invoice.`;
  }
  if (labels.length === 1) {
    return `${company} accepts ${labels[0]}. Message them about this invoice if you need details.`;
  }
  const last = labels[labels.length - 1];
  const rest = labels.slice(0, -1).join(', ');
  return `${company} accepts ${rest} or ${last}. Message them about this invoice if you need details.`;
}
