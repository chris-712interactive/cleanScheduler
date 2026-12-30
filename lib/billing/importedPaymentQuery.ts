import { isMissingBillingImportSchema } from '@/lib/tenant/billingImport/schema';

export function paymentIsImported(row: { is_imported_payment?: boolean | null }): boolean {
  return row.is_imported_payment === true;
}

export function collectedPaymentCents(
  rows: Array<{ amount_cents: number; is_imported_payment?: boolean | null }>,
): number {
  let total = 0;
  for (const row of rows) {
    if (paymentIsImported(row)) continue;
    if (row.amount_cents > 0) total += row.amount_cents;
  }
  return total;
}

export function importedPaymentSchemaMissing(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  return isMissingBillingImportSchema(error);
}
