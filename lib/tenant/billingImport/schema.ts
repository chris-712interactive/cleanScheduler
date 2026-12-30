export const BILLING_IMPORT_MIGRATION_MESSAGE =
  'Quote and invoice import needs migration 0185_quotes_invoices_import.sql applied on this database.';

export function isMissingBillingImportSchema(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  const message = error.message?.toLowerCase() ?? '';
  if (
    !message.includes('imported_quote_id') &&
    !message.includes('imported_invoice_id') &&
    !message.includes('imported_source') &&
    !message.includes('imported_reminders_enabled') &&
    !message.includes('is_imported_payment') &&
    !message.includes('import_tenant_quotes_invoices')
  ) {
    return false;
  }
  return (
    error.code === '42P01' ||
    error.code === '42703' ||
    error.code === '42883' ||
    error.code === 'PGRST202' ||
    error.code === 'PGRST204' ||
    error.code === 'PGRST205' ||
    message.includes('does not exist') ||
    message.includes('schema cache') ||
    message.includes('column')
  );
}
