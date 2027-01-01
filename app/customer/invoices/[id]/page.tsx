import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { PageHeader } from '@/components/portal/PageHeader';
import { Card } from '@/components/ui/Card';
import { FeedbackToasts } from '@/components/ui/FeedbackToast';
import { Button } from '@/components/ui/Button';
import { requirePortalAccess } from '@/lib/auth/portalAccess';
import { getCustomerPortalContext } from '@/lib/customer/customerContext';
import { createAdminClient } from '@/lib/supabase/server';
import { loadInvoicePropertyLabels } from '@/lib/billing/invoiceProperty';
import { formatUsdFromCents } from '@/lib/format/money';
import { createCustomerInvoicePayCheckoutSessionAction } from '@/app/customer/invoices/invoicePayCheckoutActions';
import {
  finalizeCustomerInvoiceSavedCard,
  payCustomerInvoiceWithSavedCard,
} from '@/app/customer/invoices/savedCardPayActions';
import { PayWithSavedCard } from '@/components/billing/PayWithSavedCard';
import { loadSavedCardsForCustomer } from '@/lib/billing/savedPaymentMethods';
import { publicEnv } from '@/lib/env';
import { CustomerInvoicePromotionPanel } from '@/app/customer/invoices/CustomerInvoicePromotionPanel';
import { customerPromotionsEnabledForTenant } from '@/lib/promotions/loadCustomerWalletPortal';
import { getCustomerWalletBalanceCents } from '@/lib/promotions/customerWallet';
import {
  invoiceCollectibleCents,
  invoicePromotionDefaults,
} from '@/lib/promotions/applyCustomerInvoicePromotions';
import { parseInvoiceLineItems } from '@/lib/billing/invoiceLineItems';
import { requireConnectForOnlinePayments } from '@/lib/billing/requireConnect';
import {
  customerInvoicePayGateMessage,
  customerInvoicePayUnavailableMessage,
} from '@/lib/billing/customerOnlinePaymentsCopy';
import { formatInvoiceDueDate } from '@/lib/billing/invoiceCalendarDate';
import { formatInvoiceReference } from '@/lib/billing/formatInvoiceReference';
import { formatWorkspaceDateTime } from '@/lib/datetime/formatInTimeZone';
import { loadTenantOperationalSettings } from '@/lib/tenant/loadTenantOperationalSettings';
import { offlineInvoicePayInstructions } from '@/lib/billing/offlineInvoicePayCopy';
import {
  invoicePageTitle,
  missingImportedInvoiceColumn,
} from '@/lib/billing/importedInvoiceFields';
import styles from '../invoices.module.scss';

export const dynamic = 'force-dynamic';

type InvoiceDetailRow = {
  id: string;
  title: string;
  status: string;
  amount_cents: number;
  amount_paid_cents: number;
  due_date: string | null;
  notes: string | null;
  line_items?: unknown;
  created_at: string;
  property_id: string | null;
  tenant_id: string;
  customer_id: string;
  hosted_invoice_url: string | null;
  invoice_pdf_url: string | null;
  source: string | null;
  imported_invoice_id?: string | null;
  applied_promo_code: string | null;
  promo_discount_cents: number;
  wallet_credit_applied_cents: number;
  tenants: {
    name: string;
    stripe_connect_status: string;
    timezone: string | null;
    business_email: string | null;
    business_phone: string | null;
  } | null;
};

type PaymentRow = {
  id: string;
  amount_cents: number;
  method: string;
  notes: string | null;
  recorded_at: string;
  recorded_via: string | null;
};

function firstParam(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function CustomerInvoiceDetailPage({ params, searchParams }: PageProps) {
  const { id } = await params;
  const sp = await searchParams;
  const auth = await requirePortalAccess('customer', `/invoices/${id}`);
  const ctx = await getCustomerPortalContext(auth.user.id);
  if (!ctx?.customerIds.length) redirect('/access-denied?reason=no_customer_profile');

  const admin = createAdminClient();
  const { data: inv, error } = await admin
    .from('tenant_invoices')
    .select(
      `
      id,
      title,
      status,
      amount_cents,
      amount_paid_cents,
      due_date,
      notes,
      line_items,
      created_at,
      property_id,
      tenant_id,
      customer_id,
      hosted_invoice_url,
      invoice_pdf_url,
      source,
      imported_invoice_id,
      applied_promo_code,
      promo_discount_cents,
      wallet_credit_applied_cents,
      tenants:tenants!inner ( name, stripe_connect_status, timezone, business_email, business_phone )
    `,
    )
    .eq('id', id)
    .in('customer_id', ctx.customerIds)
    .maybeSingle();

  let invoiceRow: InvoiceDetailRow | null = inv as InvoiceDetailRow | null;
  if (error && missingImportedInvoiceColumn(error)) {
    const importedFallback = await admin
      .from('tenant_invoices')
      .select(
        `
      id,
      title,
      status,
      amount_cents,
      amount_paid_cents,
      due_date,
      notes,
      line_items,
      created_at,
      property_id,
      tenant_id,
      customer_id,
      hosted_invoice_url,
      invoice_pdf_url,
      source,
      applied_promo_code,
      promo_discount_cents,
      wallet_credit_applied_cents,
      tenants:tenants!inner ( name, stripe_connect_status, timezone, business_email, business_phone )
    `,
      )
      .eq('id', id)
      .in('customer_id', ctx.customerIds)
      .maybeSingle();
    invoiceRow = importedFallback.data as InvoiceDetailRow | null;
    if (importedFallback.error) {
      invoiceRow = null;
    }
  } else if (error) {
    const fallback = await admin
      .from('tenant_invoices')
      .select(
        `
      id,
      title,
      status,
      amount_cents,
      amount_paid_cents,
      due_date,
      notes,
      created_at,
      property_id,
      tenant_id,
      customer_id,
      hosted_invoice_url,
      invoice_pdf_url,
      source,
      applied_promo_code,
      promo_discount_cents,
      wallet_credit_applied_cents,
      tenants:tenants!inner ( name, stripe_connect_status, timezone, business_email, business_phone )
    `,
      )
      .eq('id', id)
      .in('customer_id', ctx.customerIds)
      .maybeSingle();
    if (fallback.error || !fallback.data) notFound();
    invoiceRow = fallback.data as InvoiceDetailRow;
  }
  if (!invoiceRow) notFound();
  const row = invoiceRow as InvoiceDetailRow;
  const parsedLineItems = parseInvoiceLineItems(row.line_items);
  const lineItems =
    parsedLineItems.length > 0
      ? parsedLineItems
      : [
          {
            label: row.title,
            amountCents: row.amount_cents,
            kind: 'base' as const,
          },
        ];

  const tenants = row.tenants;
  const unpaid = row.amount_cents - row.amount_paid_cents;
  const promoDiscount = row.promo_discount_cents ?? 0;
  const walletCredit = row.wallet_credit_applied_cents ?? 0;
  const collectible = invoiceCollectibleCents(row);
  const payGate = await requireConnectForOnlinePayments(admin, row.tenant_id);
  const canPayOnline = payGate.ok && collectible > 0 && row.status !== 'void';
  const stripeHostedPay = Boolean(row.hosted_invoice_url?.trim()) && payGate.ok;
  const showPromotions =
    canPayOnline &&
    !stripeHostedPay &&
    row.status !== 'void' &&
    row.status !== 'paid' &&
    unpaid > 0;
  const dueDateLabel = formatInvoiceDueDate(row.due_date, tenants?.timezone);
  const invoiceNumber = formatInvoiceReference(row.id, row.title, row.imported_invoice_id);
  const ops = await loadTenantOperationalSettings(admin, row.tenant_id);
  const payUnavailableMessage = customerInvoicePayUnavailableMessage({
    companyName: tenants?.name,
    phone: tenants?.business_phone,
    email: tenants?.business_email,
  });
  const offlinePayInstructions = offlineInvoicePayInstructions({
    companyName: tenants?.name,
    methods: ops.allowedCustomerPaymentMethods,
  });
  const invoiceMessageHref = `/messages?customer_id=${encodeURIComponent(row.customer_id)}&subject=${encodeURIComponent(`Invoice ${invoiceNumber}`)}`;

  const promotionsEnabled = showPromotions
    ? await customerPromotionsEnabledForTenant(admin, row.tenant_id)
    : false;
  const walletBalanceCents =
    promotionsEnabled && showPromotions
      ? await getCustomerWalletBalanceCents(admin, row.tenant_id, row.customer_id)
      : 0;
  const promotionDefaults = invoicePromotionDefaults(row);

  const checkoutErrRaw = firstParam(sp.error);
  const checkoutErr = checkoutErrRaw ? customerInvoicePayGateMessage(checkoutErrRaw) : undefined;
  const checkoutOk = firstParam(sp.checkout) === 'success';
  const checkoutCanceled = firstParam(sp.checkout) === 'canceled';

  const propertyLabels = await loadInvoicePropertyLabels(admin, row.tenant_id, [row.property_id]);
  const propertyLabel = row.property_id ? (propertyLabels.get(row.property_id) ?? '') : '';

  const { data: payments } = await admin
    .from('tenant_invoice_payments')
    .select('id, amount_cents, method, notes, recorded_at, recorded_via')
    .eq('invoice_id', id)
    .order('recorded_at', { ascending: false });

  return (
    <>
      <PageHeader
        title={invoicePageTitle(row)}
        description={`${tenants?.name ?? 'Provider'} · ${invoiceNumber} · ${row.status}${
          dueDateLabel ? ` · Due ${dueDateLabel}` : ''
        }`}
      />

      <p className={styles.meta}>
        <Link href="/invoices">← All invoices</Link>
      </p>

      <FeedbackToasts
        messages={[
          checkoutErr ? { title: checkoutErr, variant: 'danger' } : null,
          checkoutOk
            ? {
                title:
                  'Payment received. If your balance has not updated yet, refresh in a few seconds.',
                variant: 'success',
              }
            : null,
          checkoutCanceled
            ? { title: 'Checkout canceled — no charge was made.', variant: 'info' }
            : null,
        ]}
      />

      <Card title="Balance">
        <p className={styles.meta}>
          Invoice total {formatUsdFromCents(row.amount_cents)} · Paid{' '}
          {formatUsdFromCents(row.amount_paid_cents)}
        </p>
        <ul className={styles.balanceBreakdown}>
          {lineItems.map((item) => (
            <li key={`${item.kind}-${item.quoteLineItemId ?? item.label}`}>
              {item.label}: {formatUsdFromCents(item.amountCents)}
            </li>
          ))}
        </ul>
        {promoDiscount > 0 || walletCredit > 0 ? (
          <ul className={styles.balanceBreakdown}>
            {promoDiscount > 0 ? (
              <li>
                Promo discount
                {row.applied_promo_code ? ` (${row.applied_promo_code})` : ''}: −
                {formatUsdFromCents(promoDiscount)}
              </li>
            ) : null}
            {walletCredit > 0 ? (
              <li>Account credit applied: −{formatUsdFromCents(walletCredit)}</li>
            ) : null}
          </ul>
        ) : null}
        <p className={styles.meta}>
          Balance due <strong>{formatUsdFromCents(Math.max(0, collectible))}</strong>
        </p>
        {propertyLabel ? <p className={styles.meta}>{propertyLabel}</p> : null}
        <p className={styles.meta}>Invoice {invoiceNumber}</p>
        {dueDateLabel ? <p className={styles.meta}>Due {dueDateLabel}</p> : null}

        {promotionsEnabled && showPromotions ? (
          <div style={{ marginTop: 'var(--space-4)' }}>
            <CustomerInvoicePromotionPanel
              invoiceId={row.id}
              walletBalanceCents={walletBalanceCents}
              defaults={promotionDefaults}
            />
          </div>
        ) : null}

        {stripeHostedPay ? (
          <div
            style={{
              marginTop: 'var(--space-3)',
              display: 'flex',
              flexWrap: 'wrap',
              gap: 'var(--space-3)',
            }}
          >
            <a
              href={row.hosted_invoice_url!}
              className={styles.meta}
              target="_blank"
              rel="noopener noreferrer"
            >
              View & pay on Stripe →
            </a>
            {row.invoice_pdf_url ? (
              <a
                href={row.invoice_pdf_url}
                className={styles.meta}
                target="_blank"
                rel="noopener noreferrer"
              >
                Download PDF →
              </a>
            ) : null}
          </div>
        ) : canPayOnline ? (
          <div style={{ marginTop: 'var(--space-3)', display: 'grid', gap: 'var(--space-3)' }}>
            <SavedCardInvoicePay
              tenantId={row.tenant_id}
              customerId={row.customer_id}
              invoiceId={row.id}
              amountLabel={formatUsdFromCents(collectible)}
            />
            <form action={createCustomerInvoicePayCheckoutSessionAction}>
              <input type="hidden" name="invoice_id" value={row.id} />
              <Button type="submit" variant="secondary">
                Pay {formatUsdFromCents(collectible)} with a new card
              </Button>
            </form>
          </div>
        ) : collectible > 0 ? (
          <div style={{ marginTop: 'var(--space-3)', display: 'grid', gap: 'var(--space-3)' }}>
            <p className={styles.muted}>{payUnavailableMessage}</p>
            <p className={styles.meta}>{offlinePayInstructions}</p>
            <Button as="a" href={invoiceMessageHref} variant="secondary">
              Message {tenants?.name?.trim() || 'the company'} about this invoice
            </Button>
          </div>
        ) : null}
        <p className={styles.meta} style={{ marginTop: 'var(--space-3)' }}>
          <a href={`/api/customer/invoices/${row.id}/pdf`}>Download invoice PDF</a>
        </p>
      </Card>

      {row.notes?.trim() ? (
        <Card title="Notes">
          <p className={styles.meta}>{row.notes.trim()}</p>
        </Card>
      ) : null}

      <Card title="Payments">
        {!payments?.length ? (
          <p className={styles.muted}>No payments recorded yet.</p>
        ) : (
          <ul className={styles.meta} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {(payments as PaymentRow[]).map((p) => (
              <li
                key={p.id}
                style={{
                  padding: 'var(--space-2) 0',
                  borderTop: '1px solid var(--color-border)',
                }}
              >
                {formatUsdFromCents(p.amount_cents)} · {p.method}
                {p.recorded_via === 'stripe_checkout' ? ' (Stripe)' : ''}
                {p.notes ? ` · ${p.notes}` : ''}
                <span className={styles.muted}>
                  {' '}
                  · {formatWorkspaceDateTime(String(p.recorded_at), tenants?.timezone)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

async function SavedCardInvoicePay({
  tenantId,
  customerId,
  invoiceId,
  amountLabel,
}: {
  tenantId: string;
  customerId: string;
  invoiceId: string;
  amountLabel: string;
}) {
  const admin = createAdminClient();
  const loaded = await loadSavedCardsForCustomer(admin, tenantId, customerId);
  if (!loaded.ok || !loaded.cards.length) return null;
  return (
    <PayWithSavedCard
      cards={loaded.cards}
      amountLabel={amountLabel}
      publishableKey={publicEnv.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim() || null}
      pay={payCustomerInvoiceWithSavedCard.bind(null, invoiceId)}
      finalize={finalizeCustomerInvoiceSavedCard.bind(null, invoiceId)}
    />
  );
}
