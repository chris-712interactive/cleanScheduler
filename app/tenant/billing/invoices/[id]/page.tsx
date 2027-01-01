import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/portal/PageHeader';
import { FeedbackToasts } from '@/components/ui/FeedbackToast';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { KeyValueList } from '@/components/ui/KeyValueList';
import { createAdminClient, createTenantPortalDbClient } from '@/lib/supabase/server';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { createInvoicePayCheckoutSessionAction } from '@/app/tenant/billing/invoiceCheckoutActions';
import {
  sendTenantInvoiceEmailAction,
  sendTenantInvoiceReminderAction,
} from '@/app/tenant/billing/invoiceEmailActions';
import { refundStripeInvoicePaymentAction } from '@/app/tenant/billing/invoiceRefundActions';
import { RecordInvoicePaymentForm } from './RecordInvoicePaymentForm';
import { setImportedInvoiceRemindersAction } from '@/app/tenant/billing/importedInvoiceReminderActions';
import { loadInvoicePropertyLabels } from '@/lib/billing/invoiceProperty';
import { formatUsdFromCents } from '@/lib/format/money';
import { invoiceCollectibleCents } from '@/lib/promotions/invoiceCollectible';
import { loadSavedCardsForCustomer } from '@/lib/billing/savedPaymentMethods';
import { PayWithSavedCard } from '@/components/billing/PayWithSavedCard';
import {
  finalizeOfficeInvoiceSavedCard,
  payOfficeInvoiceWithSavedCard,
} from '@/app/tenant/billing/savedCardPayActions';
import { publicEnv } from '@/lib/env';
import { canManageCustomerInvoices } from '@/lib/tenant/permissionCatalog';
import {
  hasPermission,
  resolveMembershipPermissions,
} from '@/lib/tenant/resolveMembershipPermissions';
import { isResendConfigured } from '@/lib/email/resend';
import { getInvoiceRelatedRecords } from '@/lib/tenant/relatedRecords';
import { parseInvoiceLineItems } from '@/lib/billing/invoiceLineItems';
import { RelatedRecordsPanel } from '@/app/tenant/RelatedRecordsPanel';
import { formatWorkspaceDateTime } from '@/lib/datetime/formatInTimeZone';
import { formatInvoiceDueDate } from '@/lib/billing/invoiceCalendarDate';
import styles from '../../billing.module.scss';

export const dynamic = 'force-dynamic';

function firstParam(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

async function OfficeSavedCardPay({
  tenantSlug,
  tenantId,
  customerId,
  invoiceId,
  amountLabel,
}: {
  tenantSlug: string;
  tenantId: string;
  customerId: string;
  invoiceId: string;
  amountLabel: string;
}) {
  const loaded = await loadSavedCardsForCustomer(createAdminClient(), tenantId, customerId);
  if (!loaded.ok || !loaded.cards.length) return null;
  return (
    <PayWithSavedCard
      cards={loaded.cards}
      amountLabel={amountLabel}
      publishableKey={publicEnv.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim() || null}
      pay={payOfficeInvoiceWithSavedCard.bind(null, tenantSlug, invoiceId)}
      finalize={finalizeOfficeInvoiceSavedCard.bind(null, tenantSlug, invoiceId)}
    />
  );
}

function paymentMethodLabel(p: { method: string; recorded_via?: string | null }): string {
  if (p.recorded_via === 'stripe_checkout') return 'Card (Stripe Checkout)';
  if (p.recorded_via === 'stripe_saved_card') return 'Card on file';
  if (p.recorded_via === 'stripe_saved_ach') return 'Bank account on file';
  return p.method;
}

export default async function TenantInvoiceDetailPage({ params, searchParams }: PageProps) {
  const { id } = await params;
  const sp = await searchParams;
  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug, `/billing/invoices/${id}`);
  const db = createTenantPortalDbClient();

  const checkoutErr = firstParam(sp.error);
  const paidNotice = checkoutErr === 'paid' || firstParam(sp.paid) === '1';
  const checkoutOk = firstParam(sp.checkout) === 'success';
  const checkoutCanceled = firstParam(sp.checkout) === 'canceled';
  const emailSent = firstParam(sp.email) === 'sent';
  const refundOk = firstParam(sp.refund) === 'ok';

  const { data: inv, error } = await db
    .from('tenant_invoices')
    .select('*')
    .eq('id', id)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();

  if (error || !inv) {
    notFound();
  }

  const { data: payments } = await db
    .from('tenant_invoice_payments')
    .select('*')
    .eq('invoice_id', id)
    .order('recorded_at', { ascending: false });

  const { data: tenantRow } = await db
    .from('tenants')
    .select('stripe_connect_status, timezone')
    .eq('id', membership.tenantId)
    .maybeSingle();

  const connectComplete = tenantRow?.stripe_connect_status === 'complete';
  const permissions = await resolveMembershipPermissions(db, membership);
  const canManageBilling = hasPermission(permissions, 'billing.manage');
  const canManageInvoices = canManageCustomerInvoices(permissions);
  const canChargeSavedCard = canManageBilling;

  const remaining = inv.amount_cents - inv.amount_paid_cents;
  const lineItems = parseInvoiceLineItems(inv.line_items);
  const collectible = invoiceCollectibleCents(inv);
  const propertyLabels = await loadInvoicePropertyLabels(db, membership.tenantId, [
    inv.property_id,
  ]);
  const propertyLabel = inv.property_id ? (propertyLabels.get(inv.property_id) ?? '') : '';
  const relatedRecords = await getInvoiceRelatedRecords(db, membership.tenantId, {
    id: inv.id,
    customer_id: inv.customer_id,
    visit_id: inv.visit_id,
    propertyLabel,
  });
  const { data: recipientRow } = await db
    .from('customers')
    .select('customer_identities ( email, full_name, first_name, last_name )')
    .eq('id', inv.customer_id)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();
  const recipientIdentity = Array.isArray(recipientRow?.customer_identities)
    ? recipientRow?.customer_identities[0]
    : recipientRow?.customer_identities;
  const recipientEmail = recipientIdentity?.email?.trim() || null;

  return (
    <>
      <PageHeader
        title={
          'imported_invoice_id' in inv && inv.imported_invoice_id
            ? String(inv.imported_invoice_id)
            : inv.title
        }
        backHref="/billing/invoices"
        backLabel="Customer invoices"
        titleHint={`Invoice · ${inv.status}${
          'imported_invoice_id' in inv && inv.imported_invoice_id
            ? ' · Not synced to QuickBooks'
            : ''
        }`}
      />

      <FeedbackToasts
        messages={[
          paidNotice ? { title: 'Paid', variant: 'success' } : null,
          checkoutErr && !paidNotice ? { title: checkoutErr, variant: 'danger' } : null,
          checkoutOk
            ? {
                title:
                  'Checkout completed. If the balance did not clear, wait a few seconds and refresh — the webhook records the payment.',
                variant: 'success',
              }
            : null,
          checkoutCanceled
            ? { title: 'Checkout canceled — no charge was made.', variant: 'info' }
            : null,
          emailSent
            ? {
                title: "Invoice email sent to the customer's address on file.",
                variant: 'success',
              }
            : null,
          refundOk
            ? {
                title:
                  'Refund submitted in Stripe and a matching credit was applied to this invoice.',
                variant: 'success',
              }
            : null,
        ]}
      />

      <div
        className={
          inv.status === 'void'
            ? `${styles.invoiceWorkspace} ${styles.invoiceWorkspaceSingle}`
            : styles.invoiceWorkspace
        }
      >
        {inv.status !== 'void' ? (
          <div className={styles.invoiceActions}>
            <Card title="Invoice actions">
              <p className={styles.invoiceBalance}>
                Balance due
                <strong>{formatUsdFromCents(Math.max(0, remaining))}</strong>
              </p>

              {canManageBilling && 'imported_invoice_id' in inv && inv.imported_invoice_id ? (
                <div className={styles.invoiceActionGroup}>
                  <p className={styles.invoiceActionLabel}>Automatic overdue reminders</p>
                  <p className={styles.invoiceActionHint}>
                    Imported invoices stay out of the daily reminder job until you turn this on.
                    QuickBooks does not receive this invoice or any payment on it.
                  </p>
                  <form action={setImportedInvoiceRemindersAction}>
                    <input type="hidden" name="tenant_slug" value={membership.tenantSlug} />
                    <input type="hidden" name="invoice_id" value={inv.id} />
                    <label>
                      <input
                        type="checkbox"
                        name="enabled"
                        defaultChecked={
                          'imported_reminders_enabled' in inv &&
                          Boolean(inv.imported_reminders_enabled)
                        }
                      />{' '}
                      Send automatic overdue reminders
                    </label>
                    <Button type="submit" variant="secondary" fullWidth>
                      Save reminder setting
                    </Button>
                  </form>
                </div>
              ) : null}

              {canManageInvoices ? (
                <div className={styles.invoiceActionGroup}>
                  <p className={styles.invoiceActionLabel}>Resend invoice</p>
                  {isResendConfigured() ? (
                    <>
                      <p className={styles.invoiceActionHint}>
                        Emails a summary and a link to the customer portal invoice
                        {recipientEmail ? ` at ${recipientEmail}` : ''}.
                      </p>
                      <form action={sendTenantInvoiceEmailAction}>
                        <input type="hidden" name="tenant_slug" value={membership.tenantSlug} />
                        <input type="hidden" name="invoice_id" value={inv.id} />
                        <Button type="submit" variant="secondary" fullWidth>
                          Send invoice email
                        </Button>
                      </form>
                      {inv.status === 'open' ? (
                        <form action={sendTenantInvoiceReminderAction}>
                          <input type="hidden" name="tenant_slug" value={membership.tenantSlug} />
                          <input type="hidden" name="invoice_id" value={inv.id} />
                          <Button type="submit" variant="secondary" fullWidth>
                            Send reminder
                          </Button>
                        </form>
                      ) : null}
                    </>
                  ) : (
                    <p className={styles.invoiceActionHint}>
                      Set RESEND_API_KEY and RESEND_FROM_EMAIL to send invoice email from the app.
                    </p>
                  )}
                </div>
              ) : null}

              {remaining > 0 ? (
                <div className={styles.invoiceActionGroup}>
                  <p className={styles.invoiceActionLabel}>Card payment</p>
                  {connectComplete ? (
                    <>
                      <p className={styles.invoiceActionHint}>
                        Opens Stripe Checkout for the remaining balance.
                      </p>
                      {canChargeSavedCard && collectible > 0 ? (
                        <OfficeSavedCardPay
                          tenantSlug={membership.tenantSlug}
                          tenantId={membership.tenantId}
                          customerId={inv.customer_id}
                          invoiceId={inv.id}
                          amountLabel={formatUsdFromCents(collectible)}
                        />
                      ) : null}
                      {canChargeSavedCard ? (
                        <form action={createInvoicePayCheckoutSessionAction}>
                          <input type="hidden" name="tenant_slug" value={membership.tenantSlug} />
                          <input type="hidden" name="invoice_id" value={inv.id} />
                          <Button type="submit" variant="primary" fullWidth>
                            Pay {formatUsdFromCents(remaining)} with card
                          </Button>
                        </form>
                      ) : null}
                    </>
                  ) : (
                    <>
                      <p className={styles.invoiceActionHint}>
                        Finish Stripe Connect before customers can pay this invoice by card.
                      </p>
                      {canManageBilling ? (
                        <Button variant="primary" as="a" href="/billing/payment-setup" fullWidth>
                          Open payment setup
                        </Button>
                      ) : null}
                    </>
                  )}
                </div>
              ) : null}

              {remaining > 0 && canManageInvoices ? (
                <div className={styles.invoiceActionGroup}>
                  <p className={styles.invoiceActionLabel}>Record a payment</p>
                  <p className={styles.invoiceActionHint}>
                    Cash, check, Zelle, ACH, or other. Card payments use the button above.
                  </p>
                  <RecordInvoicePaymentForm
                    tenantSlug={membership.tenantSlug}
                    invoiceId={inv.id}
                    remainingCents={remaining}
                  />
                </div>
              ) : remaining > 0 ? null : (
                <div className={styles.invoiceActionGroup}>
                  <p className={styles.invoiceActionHint}>This invoice is paid in full.</p>
                </div>
              )}
            </Card>
          </div>
        ) : null}

        <div className={styles.invoiceMain}>
          <Card title="Summary">
            <KeyValueList
              items={[
                ...(propertyLabel ? [{ key: 'Property', value: propertyLabel }] : []),
                { key: 'Total', value: formatUsdFromCents(inv.amount_cents) },
                ...(lineItems.length > 0
                  ? [
                      {
                        key: 'Services',
                        value: lineItems
                          .map((item) => `${item.label} (${formatUsdFromCents(item.amountCents)})`)
                          .join(', '),
                      },
                    ]
                  : []),
                { key: 'Paid', value: formatUsdFromCents(inv.amount_paid_cents) },
                { key: 'Balance', value: formatUsdFromCents(Math.max(0, remaining)) },
                {
                  key: 'Due',
                  value: inv.due_date
                    ? (formatInvoiceDueDate(String(inv.due_date), tenantRow?.timezone) ??
                      String(inv.due_date))
                    : '—',
                },
                {
                  key: 'Recipient',
                  value: recipientEmail ?? 'No email on file',
                },
                { key: 'Notes', value: inv.notes?.trim() || '—' },
                ...('imported_invoice_id' in inv && inv.imported_invoice_id
                  ? [
                      {
                        key: 'Previous number',
                        value:
                          'imported_source' in inv && inv.imported_source
                            ? `${inv.imported_invoice_id} · ${
                                inv.imported_source === 'jobber'
                                  ? 'Jobber'
                                  : inv.imported_source === 'housecall'
                                    ? 'Housecall Pro'
                                    : 'Spreadsheet'
                              }`
                            : String(inv.imported_invoice_id),
                      },
                      { key: 'QuickBooks', value: 'Not synced' },
                    ]
                  : []),
                ...(inv.source === 'stripe_billing'
                  ? [{ key: 'Source', value: 'Stripe Billing subscription' }]
                  : []),
                ...(inv.last_payment_error
                  ? [{ key: 'Last payment error', value: inv.last_payment_error }]
                  : []),
              ]}
            />
            <div className={styles.invoiceSummaryLinks}>
              {inv.hosted_invoice_url ? (
                <a href={inv.hosted_invoice_url} target="_blank" rel="noopener noreferrer">
                  View on Stripe
                </a>
              ) : null}
              {inv.invoice_pdf_url ? (
                <a href={inv.invoice_pdf_url} target="_blank" rel="noopener noreferrer">
                  Stripe PDF
                </a>
              ) : null}
              <a href={`/api/tenant/billing/invoices/${inv.id}/pdf`}>Download PDF</a>
            </div>
          </Card>

          <RelatedRecordsPanel snapshot={relatedRecords} />

          <Card
            title="Payment history"
            description={payments?.length ? `${payments.length} entries` : 'No payments yet'}
          >
            {!payments?.length ? (
              <p className={styles.muted}>Payments appear here when recorded.</p>
            ) : (
              <ul className={styles.invoicePaymentList}>
                {payments.map((p) => {
                  const refundable =
                    inv.status !== 'void' &&
                    connectComplete &&
                    (p.recorded_via === 'stripe_checkout' ||
                      p.recorded_via === 'stripe_saved_card' ||
                      p.recorded_via === 'stripe_saved_ach') &&
                    Boolean(p.stripe_charge_id) &&
                    p.amount_cents > 0;
                  return (
                    <li key={p.id} className={styles.invoicePaymentItem}>
                      <div>
                        <strong>{formatUsdFromCents(p.amount_cents)}</strong> ·{' '}
                        {paymentMethodLabel(p)} ·{' '}
                        {formatWorkspaceDateTime(p.recorded_at, tenantRow?.timezone)}
                        {p.notes ? <span className={styles.muted}> — {p.notes}</span> : null}
                      </div>
                      {refundable ? (
                        <form
                          action={refundStripeInvoicePaymentAction}
                          className={`${styles.resumeForm} ${styles.invoiceRefundForm}`}
                        >
                          <input type="hidden" name="tenant_slug" value={membership.tenantSlug} />
                          <input type="hidden" name="invoice_id" value={inv.id} />
                          <input type="hidden" name="payment_id" value={p.id} />
                          <label className={styles.field}>
                            <span>Refund amount (USD), optional</span>
                            <input
                              name="refund_amount_dollars"
                              type="text"
                              className={styles.input}
                              placeholder={`Max ${(p.amount_cents / 100).toFixed(2)}`}
                            />
                          </label>
                          <Button type="submit" variant="secondary">
                            Refund in Stripe
                          </Button>
                        </form>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
