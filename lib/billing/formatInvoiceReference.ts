/** Display reference for an invoice row (e.g. INV-10438). */
export function formatInvoiceReference(
  id: string,
  title?: string | null,
  importedInvoiceId?: string | null,
  importedSourceLabel?: string | null,
): string {
  const imported = importedInvoiceId?.trim() ?? '';
  if (imported) {
    const source = importedSourceLabel?.trim() ?? '';
    return source ? `${imported} · ${source}` : imported;
  }
  const t = title?.trim() ?? '';
  if (/^inv[-\s#]/i.test(t)) return t;
  return `INV-${id.replace(/-/g, '').slice(0, 6).toUpperCase()}`;
}

export function invoiceDisplayName(params: {
  id: string;
  title?: string | null;
  importedInvoiceId?: string | null;
  importedSourceLabel?: string | null;
}): string {
  const imported = params.importedInvoiceId?.trim() ?? '';
  if (imported) {
    const source = params.importedSourceLabel?.trim() ?? '';
    return source ? `${imported} · ${source}` : imported;
  }
  return params.title?.trim() || formatInvoiceReference(params.id, params.title);
}
