import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { supersededQuotePaymentDenied } from '@/lib/tenant/pendingQuoteRevision';

type Admin = SupabaseClient<Database>;

export async function invoiceQuotePaymentDenied(
  admin: Admin,
  input: { tenantId: string; quoteId: string | null | undefined },
): Promise<string | null> {
  if (!input.quoteId) return null;
  const { data: quote } = await admin
    .from('tenant_quotes')
    .select('id, tenant_id, status, superseded_by_quote_id')
    .eq('id', input.quoteId)
    .eq('tenant_id', input.tenantId)
    .maybeSingle();
  if (!quote) return null;
  return supersededQuotePaymentDenied({
    quoteStatus: quote.status,
    supersededByQuoteId: quote.superseded_by_quote_id,
  });
}
