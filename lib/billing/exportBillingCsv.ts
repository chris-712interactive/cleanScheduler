import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { formatInvoiceReference } from '@/lib/billing/formatInvoiceReference';
import { formatInvoiceListDate, invoiceListStatusLabel } from '@/lib/billing/invoiceListDisplay';
import {
  customerHasAnyNameParts,
  formatCustomerDisplayName,
} from '@/lib/tenant/customerIdentityName';
import { formatUsdFromCents } from '@/lib/format/money';
import { rowsToCsv, type CsvColumn } from '@/lib/reports/toCsv';
import { isMissingBillingImportSchema } from '@/lib/tenant/billingImport/schema';

type InvoiceExportRow = {
  reference: string;
  customer: string;
  status: string;
  total: string;
  created: string;
};

type TransactionExportRow = {
  posted: string;
  customer: string;
  invoice: string;
  method: string;
  source: string;
  amount: string;
};

export async function exportInvoicesCsv(
  db: SupabaseClient<Database>,
  tenantId: string,
): Promise<string> {
  const invoiceExportSelect = `
      id,
      title,
      status,
      amount_cents,
      created_at,
      imported_invoice_id,
      customers (
        customer_identities (
          first_name,
          last_name,
          full_name
        )
      )
    `;
  const first = await db
    .from('tenant_invoices')
    .select(invoiceExportSelect)
    .eq('tenant_id', tenantId)
    .order('created_at', { ascending: false })
    .limit(5000);
  let data = first.data;
  if (first.error) {
    const fallback = await db
      .from('tenant_invoices')
      .select(invoiceExportSelect.replace('imported_invoice_id,', ''))
      .eq('tenant_id', tenantId)
      .order('created_at', { ascending: false })
      .limit(5000);
    data = fallback.data as typeof data;
  }

  const rows: InvoiceExportRow[] = (data ?? []).map((row) => {
    const ident = (
      row.customers as {
        customer_identities: Parameters<typeof formatCustomerDisplayName>[0] | null;
      } | null
    )?.customer_identities;
    const customer =
      ident && customerHasAnyNameParts(ident) ? formatCustomerDisplayName(ident) : '—';
    return {
      reference: formatInvoiceReference(
        row.id,
        row.title,
        'imported_invoice_id' in row ? (row.imported_invoice_id as string | null) : null,
      ),
      customer: customer === 'Unnamed' ? '—' : customer,
      status: invoiceListStatusLabel(row.status),
      total: formatUsdFromCents(row.amount_cents),
      created: formatInvoiceListDate(row.created_at),
    };
  });

  const columns: CsvColumn<InvoiceExportRow>[] = [
    { key: 'reference', header: 'Invoice', format: (r) => r.reference },
    { key: 'customer', header: 'Customer', format: (r) => r.customer },
    { key: 'status', header: 'Status', format: (r) => r.status },
    { key: 'total', header: 'Total', format: (r) => r.total },
    { key: 'created', header: 'Created', format: (r) => r.created },
  ];

  return rowsToCsv(columns, rows);
}

export async function exportTransactionsCsv(
  db: SupabaseClient<Database>,
  tenantId: string,
): Promise<string> {
  const paymentSelect = `
      amount_cents,
      method,
      recorded_at,
      recorded_via,
      tenant_invoices (
        id,
        title,
        imported_invoice_id,
        customers (
          customer_identities (
            first_name,
            last_name,
            full_name
          )
        )
      )
    `;
  const first = await db
    .from('tenant_invoice_payments')
    .select(paymentSelect)
    .eq('tenant_id', tenantId)
    .order('recorded_at', { ascending: false })
    .limit(5000);
  let data = first.data;
  if (first.error && isMissingBillingImportSchema(first.error)) {
    const fallback = await db
      .from('tenant_invoice_payments')
      .select(paymentSelect.replace('imported_invoice_id,', ''))
      .eq('tenant_id', tenantId)
      .order('recorded_at', { ascending: false })
      .limit(5000);
    if (fallback.error) throw new Error(fallback.error.message);
    data = fallback.data as unknown as typeof data;
  } else if (first.error) {
    throw new Error(first.error.message);
  }

  const rows: TransactionExportRow[] = (data ?? []).map((row) => {
    const inv = row.tenant_invoices as {
      id: string;
      title: string;
      imported_invoice_id?: string | null;
      customers: {
        customer_identities: Parameters<typeof formatCustomerDisplayName>[0] | null;
      } | null;
    } | null;
    const ident = inv?.customers?.customer_identities;
    const customer =
      ident && customerHasAnyNameParts(ident) ? formatCustomerDisplayName(ident) : '—';
    return {
      posted: formatInvoiceListDate(row.recorded_at),
      customer: customer === 'Unnamed' ? '—' : customer,
      invoice: inv ? formatInvoiceReference(inv.id, inv.title, inv.imported_invoice_id) : '—',
      method: row.method,
      source: row.recorded_via === 'stripe_checkout' ? 'Stripe Checkout' : 'Manual',
      amount: formatUsdFromCents(row.amount_cents),
    };
  });

  const columns: CsvColumn<TransactionExportRow>[] = [
    { key: 'posted', header: 'Posted', format: (r) => r.posted },
    { key: 'customer', header: 'Customer', format: (r) => r.customer },
    { key: 'invoice', header: 'Invoice', format: (r) => r.invoice },
    { key: 'method', header: 'Method', format: (r) => r.method },
    { key: 'source', header: 'Source', format: (r) => r.source },
    { key: 'amount', header: 'Amount', format: (r) => r.amount },
  ];

  return rowsToCsv(columns, rows);
}
