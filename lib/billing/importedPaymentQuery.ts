import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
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

export async function loadMatchablePaymentsForBank(
  db: SupabaseClient<Database>,
  tenantId: string,
): Promise<Array<{ id: string; invoice_id: string; amount_cents: number }>> {
  const first = await db
    .from('tenant_invoice_payments')
    .select('id, invoice_id, amount_cents, is_imported_payment')
    .eq('tenant_id', tenantId)
    .eq('is_imported_payment', false)
    .gt('amount_cents', 0);
  if (first.error && importedPaymentSchemaMissing(first.error)) {
    const fallback = await db
      .from('tenant_invoice_payments')
      .select('id, invoice_id, amount_cents')
      .eq('tenant_id', tenantId)
      .gt('amount_cents', 0);
    return fallback.data ?? [];
  }
  return (first.data ?? []).map((row) => ({
    id: row.id,
    invoice_id: row.invoice_id,
    amount_cents: row.amount_cents,
  }));
}
