import type { SupabaseClient } from '@supabase/supabase-js';
import { assertConnectChargeAllowed } from '@/lib/billing/connectChargeGuard';
import {
  chargeInvoiceWithSavedCard,
  savedPaymentMethodDb,
} from '@/lib/billing/savedPaymentMethods';
import type { McpActor } from '@/lib/mcp/access';
import { parseChargeSavedPaymentMethod } from '@/lib/mcp/chargeWriteInput';
import { workspaceRow } from '@/lib/mcp/writeInput';
import { claimWrite, finishClaim, releaseClaim, type WriteOutcome } from '@/lib/mcp/writes';
import { getStripe } from '@/lib/stripe/server';
import type { Database } from '@/lib/supabase/database.types';

type Db = SupabaseClient<Database>;

/**
 * Charge a saved card or US bank account on an open invoice.
 * Reuses the office saved-method path: Connect account, in-flight lock,
 * duplicate payment guard, and ACH processing.
 */
export async function chargeSavedPaymentMethod(
  admin: Db,
  actor: McpActor,
  args: Record<string, unknown>,
): Promise<WriteOutcome> {
  const input = parseChargeSavedPaymentMethod(args);
  if ('error' in input) return { ok: false, error: input.error };
  const claim = await claimWrite(
    admin,
    actor,
    'charge_saved_payment_method',
    input.idempotencyKey,
    args,
  );
  if ('ok' in claim) return claim;
  if (claim.kind === 'replay') return { ok: true, body: claim.body };
  const { data, error } = await admin
    .from('tenant_invoices')
    .select('id, tenant_id, customer_id, status, amount_cents, amount_paid_cents')
    .eq('id', input.invoiceId)
    .eq('tenant_id', actor.tenantId)
    .maybeSingle();
  if (error) throw error;
  const invoice = workspaceRow(actor, data);
  if (!invoice) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'That invoice was not found in this workspace.' };
  }
  if (invoice.status !== 'open') {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'Only an open invoice can be charged.' };
  }
  const velocity = await assertConnectChargeAllowed(admin, {
    tenantId: actor.tenantId,
    customerId: invoice.customer_id,
    actorUserId: null,
    kind: 'invoice_pay',
    amountCents: Math.max(0, invoice.amount_cents - invoice.amount_paid_cents),
    invoiceId: invoice.id,
    officeStarted: true,
    attemptKey: `mcp-saved-${invoice.id}`,
    audience: 'office',
    foundingKind: 'saved_card',
  });
  if (!velocity.ok) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: velocity.message };
  }
  const stripe = getStripe();
  if (!stripe) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'Stripe is not configured.' };
  }
  const charged = await chargeInvoiceWithSavedCard(
    { stripe, db: savedPaymentMethodDb(admin) },
    {
      tenantId: actor.tenantId,
      customerId: invoice.customer_id,
      invoiceId: invoice.id,
      cardId: input.paymentMethodId,
      customerPresent: false,
      foundingAttemptKey: velocity.reservationKey ?? null,
    },
  );
  if (!charged.ok) {
    await releaseClaim(admin, actor, claim);
    if ('requiresAction' in charged) {
      return {
        ok: false,
        error: 'This payment method needs the customer to approve the charge.',
      };
    }
    return { ok: false, error: charged.error };
  }
  const body = {
    invoice_id: invoice.id,
    payment_method_id: input.paymentMethodId,
    charged: charged.processing ? false : true,
    processing: charged.processing === true,
  };
  await finishClaim(
    admin,
    actor,
    claim,
    'charge_saved_payment_method',
    input.idempotencyKey,
    body,
    invoice.id,
  );
  return { ok: true, body };
}
