import Link from 'next/link';
import { PageHeader } from '@/components/portal/PageHeader';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { createAdminClient, createTenantPortalDbClient } from '@/lib/supabase/server';
import { resolveMembershipPermissions } from '@/lib/tenant/resolveMembershipPermissions';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import {
  BILLING_LIST_PAGE_SIZE,
  billingListRange,
  parseBillingListPage,
} from '@/lib/billing/billingListPaging';
import {
  customerHasAnyNameParts,
  formatCustomerDisplayName,
} from '@/lib/tenant/customerIdentityName';
import { canExportReports } from '@/lib/tenant/reportPermissions';
import { formatUsdFromCents } from '@/lib/format/money';
import { isMissingBillingImportSchema } from '@/lib/tenant/billingImport/schema';
import { BillingListPagination } from '../BillingListPagination';
import { TransactionsTable, type TransactionRow } from './TransactionsTable';
import styles from './transactions.module.scss';

export const dynamic = 'force-dynamic';

type PaymentRow = {
  id: string;
  amount_cents: number;
  method: string;
  recorded_at: string;
  recorded_via: string;
  notes: string | null;
  is_imported_payment?: boolean | null;
  tenant_invoices: {
    id: string;
    title: string;
    imported_invoice_id?: string | null;
    customers: {
      customer_identities: {
        first_name: string | null;
        last_name: string | null;
        full_name: string | null;
      } | null;
    } | null;
  } | null;
};

function customerLabel(row: PaymentRow): string {
  const ident = row.tenant_invoices?.customers?.customer_identities;
  if (!ident || !customerHasAnyNameParts(ident)) return '—';
  const name = formatCustomerDisplayName(ident);
  return name === 'Unnamed' ? '—' : name;
}

function toTransactionRow(row: PaymentRow): TransactionRow {
  const inv = row.tenant_invoices;

  return {
    id: row.id,
    amount_cents: row.amount_cents,
    method: row.method,
    recorded_at: row.recorded_at,
    recorded_via: row.recorded_via,
    notes: row.notes,
    imported: row.is_imported_payment === true,
    tenant_invoices: inv
      ? {
          id: inv.id,
          title: inv.title,
          importedInvoiceId: inv.imported_invoice_id ?? null,
          customerLabel: customerLabel(row),
        }
      : null,
  };
}

function firstParam(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

export default async function TenantBillingTransactionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const page = parseBillingListPage(firstParam(sp.page));
  const { from, to } = billingListRange(page);

  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug, '/billing/transactions');
  const db = createTenantPortalDbClient();
  const permissions = await resolveMembershipPermissions(createAdminClient(), membership);
  const canExport = canExportReports(membership.role, permissions);

  const {
    data: payments,
    error,
    count,
  } = await db
    .from('tenant_invoice_payments')
    .select(
      `
      id,
      amount_cents,
      method,
      recorded_at,
      recorded_via,
      notes,
      is_imported_payment,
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
    `,
      { count: 'exact' },
    )
    .eq('tenant_id', membership.tenantId)
    .order('recorded_at', { ascending: false })
    .range(from, to);

  let paymentRows = (payments ?? []) as PaymentRow[];
  let listError = error;
  let totalCount = count ?? paymentRows.length;
  if (error && isMissingBillingImportSchema(error)) {
    const fallback = await db
      .from('tenant_invoice_payments')
      .select(
        `
      id,
      amount_cents,
      method,
      recorded_at,
      recorded_via,
      notes,
      tenant_invoices (
        id,
        title,
        customers (
          customer_identities (
            first_name,
            last_name,
            full_name
          )
        )
      )
    `,
        { count: 'exact' },
      )
      .eq('tenant_id', membership.tenantId)
      .order('recorded_at', { ascending: false })
      .range(from, to);
    paymentRows = (fallback.data ?? []) as PaymentRow[];
    listError = fallback.error;
    totalCount = fallback.count ?? paymentRows.length;
  }
  const rows = paymentRows;
  const tableRows = rows.map(toTransactionRow);
  const collectedCents = rows.reduce(
    (sum, row) =>
      row.is_imported_payment === true || row.amount_cents <= 0 ? sum : sum + row.amount_cents,
    0,
  );
  const totalPages = Math.max(1, Math.ceil(totalCount / BILLING_LIST_PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);

  return (
    <>
      <PageHeader
        title="Customer payments"
        backHref="/billing"
        backLabel="Workspace billing"
        titleHint="All payments recorded on customer invoices — manual entries and Stripe Checkout."
        description="Payment ledger for your customers. For Zelle and bank deposits, use Deposit matching; for check and cash entries, use Payment audits."
        actions={
          canExport ? (
            <Button variant="secondary" as="a" href="/api/tenant/billing/export?type=transactions">
              Export CSV
            </Button>
          ) : undefined
        }
      />

      {listError ? (
        <div className={styles.errorPanel}>
          <p className={styles.muted}>{listError.message}</p>
        </div>
      ) : !tableRows.length && currentPage === 1 ? (
        <EmptyState
          title="No transactions yet"
          description="Payments appear here when you record them on an invoice or when a customer pays online."
          action={
            <Link href="/billing/invoices" className={styles.backLink}>
              View invoices
            </Link>
          }
        />
      ) : (
        <>
          <p className={styles.muted}>
            Collected on this page: {formatUsdFromCents(collectedCents)}
          </p>
          <TransactionsTable
            rows={tableRows}
            footer={
              <BillingListPagination
                basePath="/billing/transactions"
                currentPage={currentPage}
                totalPages={totalPages}
                totalCount={totalCount}
                fromIndex={totalCount === 0 ? 0 : from + 1}
                toIndex={from + tableRows.length}
              />
            }
          />
        </>
      )}
    </>
  );
}
