import type { InvoiceCompletionLineItem } from '@/lib/visits/visitExtraServices';

export function parseInvoiceLineItems(value: unknown): InvoiceCompletionLineItem[] {
  if (!Array.isArray(value)) return [];
  const items: InvoiceCompletionLineItem[] = [];
  for (const row of value) {
    if (!row || typeof row !== 'object') continue;
    const record = row as {
      label?: unknown;
      amountCents?: unknown;
      kind?: unknown;
      quoteLineItemId?: unknown;
    };
    const label = typeof record.label === 'string' ? record.label.trim() : '';
    const amountCents = Number(record.amountCents);
    const kind =
      record.kind === 'extra' ||
      record.kind === 'base' ||
      record.kind === 'discount' ||
      record.kind === 'tax' ||
      record.kind === 'adjustment'
        ? record.kind
        : null;
    if (!label || !kind || !Number.isFinite(amountCents)) continue;
    if (kind !== 'discount' && kind !== 'adjustment' && amountCents < 0) continue;
    items.push({
      label,
      amountCents: Math.round(amountCents),
      kind,
      quoteLineItemId:
        typeof record.quoteLineItemId === 'string' ? record.quoteLineItemId : undefined,
    });
  }
  return items;
}
