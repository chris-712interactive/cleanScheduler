import { isMissingColumnError } from '@/lib/supabase/optionalColumn';
import { invoiceDisplayName } from '@/lib/billing/formatInvoiceReference';

export function importedInvoiceIdFromRow(row: {
  imported_invoice_id?: string | null;
}): string | null {
  return row.imported_invoice_id?.trim() || null;
}

export function invoiceCheckoutName(row: {
  id: string;
  title?: string | null;
  imported_invoice_id?: string | null;
}): string {
  return invoiceDisplayName({
    id: row.id,
    title: row.title,
    importedInvoiceId: importedInvoiceIdFromRow(row),
  });
}

export function missingImportedInvoiceColumn(
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  return isMissingColumnError(error, 'imported_invoice_id');
}
