const INVOICE_STATUSES = ['draft', 'open', 'paid', 'void'] as const;
export type InvoiceListStatusFilter = (typeof INVOICE_STATUSES)[number];

export function parseInvoiceListStatus(raw: string | undefined): InvoiceListStatusFilter | null {
  const value = raw?.trim().toLowerCase() ?? '';
  return INVOICE_STATUSES.find((status) => status === value) ?? null;
}
