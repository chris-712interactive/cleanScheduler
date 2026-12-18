export type InvoiceAmountSource = {
  status: string;
  currency: string | null;
  amountCents: number;
  amountPaidCents: number;
};

export type CurrencyAmountDue = {
  currency: string;
  amountCents: number;
};

function normalizeCurrency(currency: string | null): string {
  const code = currency?.trim().toLowerCase() ?? '';
  return code || 'usd';
}

/** Remaining cents that count toward amount due. Paid, void, and zero balances contribute nothing. */
export function openInvoiceBalanceCents(invoice: InvoiceAmountSource): number {
  if (invoice.status === 'paid' || invoice.status === 'void') return 0;
  const amount = Number.isFinite(invoice.amountCents) ? invoice.amountCents : 0;
  const paid = Number.isFinite(invoice.amountPaidCents) ? invoice.amountPaidCents : 0;
  return Math.max(0, Math.trunc(amount) - Math.trunc(paid));
}

/**
 * Open balance summed per currency across every invoice passed in.
 * Callers pass the invoices already loaded for the signed-in customer's linked companies.
 */
export function combinedAmountDueByCurrency(
  invoices: readonly InvoiceAmountSource[],
): CurrencyAmountDue[] {
  const totals = new Map<string, number>();
  for (const invoice of invoices) {
    const due = openInvoiceBalanceCents(invoice);
    if (due <= 0) continue;
    const currency = normalizeCurrency(invoice.currency);
    totals.set(currency, (totals.get(currency) ?? 0) + due);
  }
  return [...totals.entries()]
    .map(([currency, amountCents]) => ({ currency, amountCents }))
    .sort((a, b) => a.currency.localeCompare(b.currency));
}
