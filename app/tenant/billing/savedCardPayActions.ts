'use server';

import { createAdminClient } from '@/lib/supabase/server';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { assertConnectChargeAllowed } from '@/lib/billing/connectChargeGuard';
import {
  authorizeSavedCardActor,
  type SavedCardPayResult,
} from '@/lib/billing/savedPaymentMethodAccess';
import {
  chargeInvoiceWithSavedCard,
  finalizeSavedCardPayment,
  savedPaymentMethodDb,
} from '@/lib/billing/savedPaymentMethods';
import { getStripe } from '@/lib/stripe/server';
import {
  hasPermission,
  resolveMembershipPermissions,
} from '@/lib/tenant/resolveMembershipPermissions';

async function officeInvoiceTarget(
  tenantSlug: string,
  invoiceId: string,
): Promise<{ ok: true; tenantId: string; customerId: string } | { ok: false; error: string }> {
  const membership = await requireTenantPortalAccess(tenantSlug, `/billing/invoices/${invoiceId}`);
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  const { data: inv } = await admin
    .from('tenant_invoices')
    .select('id, tenant_id, customer_id')
    .eq('id', invoiceId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();
  if (!inv) return { ok: false, error: 'Invoice not found.' };
  const access = authorizeSavedCardActor(
    {
      kind: 'office',
      tenantId: membership.tenantId,
      canView: hasPermission(permissions, 'billing.view'),
      canManage: hasPermission(permissions, 'billing.manage'),
    },
    { tenantId: inv.tenant_id, customerId: inv.customer_id },
    'manage',
  );
  if (!access.ok) return { ok: false, error: access.error };
  return { ok: true, tenantId: inv.tenant_id, customerId: inv.customer_id };
}

export async function payOfficeInvoiceWithSavedCard(
  tenantSlug: string,
  invoiceId: string,
  cardId: string,
): Promise<SavedCardPayResult> {
  const target = await officeInvoiceTarget(tenantSlug, invoiceId);
  if (!target.ok) return target;
  const admin = createAdminClient();
  const { data: invoiceAmount } = await admin
    .from('tenant_invoices')
    .select('amount_cents, amount_paid_cents')
    .eq('id', invoiceId)
    .eq('tenant_id', target.tenantId)
    .maybeSingle();
  const velocity = await assertConnectChargeAllowed(admin, {
    tenantId: target.tenantId,
    customerId: target.customerId,
    actorUserId: null,
    kind: 'invoice_pay',
    amountCents: Math.max(
      0,
      (invoiceAmount?.amount_cents ?? 0) - (invoiceAmount?.amount_paid_cents ?? 0),
    ),
    invoiceId,
    officeStarted: true,
    attemptKey: `office-saved-${invoiceId}`,
    audience: 'office',
    foundingKind: 'saved_card',
  });
  if (!velocity.ok) return { ok: false, error: velocity.message };
  const stripe = getStripe();
  if (!stripe) return { ok: false, error: 'Stripe is not configured.' };
  return chargeInvoiceWithSavedCard(
    { stripe, db: savedPaymentMethodDb(admin) },
    {
      tenantId: target.tenantId,
      customerId: target.customerId,
      invoiceId,
      cardId,
      customerPresent: false,
      foundingAttemptKey: velocity.reservationKey ?? null,
    },
  );
}

export async function finalizeOfficeInvoiceSavedCard(
  tenantSlug: string,
  invoiceId: string,
  paymentIntentId: string,
): Promise<SavedCardPayResult> {
  const target = await officeInvoiceTarget(tenantSlug, invoiceId);
  if (!target.ok) return target;
  const stripe = getStripe();
  if (!stripe) return { ok: false, error: 'Stripe is not configured.' };
  return finalizeSavedCardPayment(
    { stripe, db: savedPaymentMethodDb(createAdminClient()) },
    {
      tenantId: target.tenantId,
      customerId: target.customerId,
      invoiceId,
      paymentIntentId,
    },
  );
}
