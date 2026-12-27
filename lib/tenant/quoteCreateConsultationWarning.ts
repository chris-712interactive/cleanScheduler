/**
 * Quote create should warn about a blocked send only when the selected
 * customer (or a new customer) still needs a completed consultation.
 */
export function quoteCreateShowsConsultationSendWarning(input: {
  requireConsultationBeforeQuote: boolean;
  customerSource: 'existing' | 'new';
  customerId: string;
  customersNeedingConsultation: Record<string, unknown>;
}): boolean {
  if (!input.requireConsultationBeforeQuote) return false;
  if (input.customerSource === 'new') return true;
  const customerId = input.customerId.trim();
  if (!customerId) return true;
  return Boolean(input.customersNeedingConsultation[customerId]);
}
