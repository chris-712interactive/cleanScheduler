import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { loadInvoicePropertyLabels } from '@/lib/billing/invoiceProperty';
import { customerLabelFromIdentity } from '@/lib/reports/customerLabel';
import { renderInvoicePdf } from '@/lib/billing/renderInvoicePdf';
import { parseInvoiceLineItems } from '@/lib/billing/invoiceLineItems';
import { isMissingColumnError } from '@/lib/supabase/optionalColumn';
import { importedInvoiceIdFromRow } from '@/lib/billing/importedInvoiceFields';

type Admin = SupabaseClient<Database>;

export async function buildInvoicePdfBuffer(
  admin: Admin,
  params: { tenantId: string; invoiceId: string },
): Promise<{ buffer: Buffer; filename: string } | null> {
  const invoiceSelect = `
      id,
      title,
      status,
      amount_cents,
      amount_paid_cents,
      due_date,
      notes,
      line_items,
      imported_invoice_id,
      created_at,
      property_id,
      customers (
        customer_identities (
          first_name,
          last_name,
          full_name
        )
      )
    `;
  const firstRead = await admin
    .from('tenant_invoices')
    .select(invoiceSelect)
    .eq('tenant_id', params.tenantId)
    .eq('id', params.invoiceId)
    .maybeSingle();
  let fallbackRead = firstRead;
  if (firstRead.error && isMissingColumnError(firstRead.error, 'imported_invoice_id')) {
    fallbackRead = await admin
      .from('tenant_invoices')
      .select(invoiceSelect.replace('imported_invoice_id,', ''))
      .eq('tenant_id', params.tenantId)
      .eq('id', params.invoiceId)
      .maybeSingle();
  }
  if (fallbackRead.error && isMissingColumnError(fallbackRead.error, 'line_items')) {
    fallbackRead = await admin
      .from('tenant_invoices')
      .select(invoiceSelect.replace('line_items,', '').replace('imported_invoice_id,', ''))
      .eq('tenant_id', params.tenantId)
      .eq('id', params.invoiceId)
      .maybeSingle();
  }
  const inv = fallbackRead.data as
    | (NonNullable<typeof firstRead.data> & {
        line_items?: unknown;
        imported_invoice_id?: string | null;
      })
    | null;

  if (!inv) return null;

  const { data: tenant } = await admin
    .from('tenants')
    .select('name, slug')
    .eq('id', params.tenantId)
    .maybeSingle();

  const { data: payments } = await admin
    .from('tenant_invoice_payments')
    .select('amount_cents, method, recorded_at, notes')
    .eq('invoice_id', params.invoiceId)
    .order('recorded_at', { ascending: true });

  const ident = inv.customers?.customer_identities ?? null;
  const propertyLabels = await loadInvoicePropertyLabels(admin, params.tenantId, [inv.property_id]);
  const buffer = await renderInvoicePdf({
    tenantName: tenant?.name?.trim() || tenant?.slug || 'Workspace',
    invoiceTitle: importedInvoiceIdFromRow(inv) || inv.title,
    status: inv.status,
    customerLabel: customerLabelFromIdentity(ident),
    propertyLabel: inv.property_id ? propertyLabels.get(inv.property_id) : null,
    amountCents: inv.amount_cents,
    amountPaidCents: inv.amount_paid_cents,
    dueDate: inv.due_date,
    notes: inv.notes,
    lineItems: parseInvoiceLineItems('line_items' in inv ? inv.line_items : null),
    createdAt: inv.created_at,
    payments: (payments ?? []).map((p) => ({
      amountCents: p.amount_cents,
      method: p.method,
      recordedAt: p.recorded_at,
      notes: p.notes,
    })),
  });

  const safeTitle = inv.title.replace(/[^\w.-]+/g, '-').slice(0, 40) || 'invoice';
  return { buffer, filename: `${safeTitle}-${inv.id.slice(0, 8)}.pdf` };
}
