import type { SupabaseClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import type { Database } from '@/lib/supabase/database.types';
import { recordPlatformAuditEvent } from '@/lib/audit/recordPlatformAuditEvent';
import {
  proportionalReversalCents,
  restorationLedgerKey,
  reversalLedgerKey,
} from '@/lib/commissions/calculate';
import { isMissingCommissionSchema } from '@/lib/commissions/schema';

type Admin = SupabaseClient<Database>;
const SYSTEM_ACTOR = '00000000-0000-4000-8000-000000000000';

async function findPayment(
  admin: Admin,
  input: { chargeId?: string | null; paymentIntentId?: string | null },
) {
  if (input.chargeId) {
    const { data, error } = await admin
      .from('platform_commission_payments')
      .select('*')
      .eq('stripe_charge_id', input.chargeId)
      .maybeSingle();
    if (error && !isMissingCommissionSchema(error)) throw new Error(error.message);
    if (data) return data;
  }
  if (input.paymentIntentId) {
    const { data, error } = await admin
      .from('platform_commission_payments')
      .select('*')
      .eq('stripe_payment_intent_id', input.paymentIntentId)
      .maybeSingle();
    if (error && !isMissingCommissionSchema(error)) throw new Error(error.message);
    if (data) return data;
  }
  return null;
}

async function ledgerRowsForPayment(admin: Admin, paymentId: string) {
  const { data, error } = await admin
    .from('platform_commission_ledger')
    .select('*')
    .eq('payment_id', paymentId)
    .in('kind', ['year_one', 'residual']);
  if (error) {
    if (isMissingCommissionSchema(error)) return [];
    throw new Error(error.message);
  }
  return data ?? [];
}

export async function reverseCommissionForRefund(
  admin: Admin,
  input: {
    chargeId?: string | null;
    paymentIntentId?: string | null;
    amountRefundedCents: number;
    amountCapturedCents: number;
    refundKey: string;
  },
): Promise<void> {
  const payment = await findPayment(admin, input);
  if (!payment) return;
  if (input.chargeId && !payment.stripe_charge_id) {
    await admin
      .from('platform_commission_payments')
      .update({ stripe_charge_id: input.chargeId })
      .eq('id', payment.id);
  }
  const captured = Math.max(
    input.amountCapturedCents,
    payment.amount_paid_cents + payment.tax_cents,
  );
  const refundedExTax =
    captured > 0
      ? Math.round(payment.amount_paid_cents * Math.min(1, input.amountRefundedCents / captured))
      : 0;
  if (refundedExTax <= 0) return;

  const originals = await ledgerRowsForPayment(admin, payment.id);
  const residualRows = await admin
    .from('platform_commission_ledger')
    .select('*')
    .eq('attribution_id', payment.attribution_id)
    .eq('kind', 'residual');
  const residualForPayment = (residualRows.data ?? []).filter((row) => {
    const earned = new Date(row.earned_at).getTime();
    const paid = new Date(payment.paid_at).getTime();
    return Math.abs(earned - paid) < 40 * 24 * 60 * 60 * 1000;
  });
  const targets = [...originals, ...residualForPayment.filter((row) => !originals.includes(row))];

  for (const original of targets) {
    const amount = proportionalReversalCents(
      original.amount_cents,
      refundedExTax,
      payment.amount_paid_cents,
    );
    if (amount === 0) continue;
    const uniqueKey = reversalLedgerKey(original.unique_key, input.refundKey);
    const { error } = await admin.from('platform_commission_ledger').insert({
      attribution_id: original.attribution_id,
      payment_id: payment.id,
      rep_user_id: original.rep_user_id,
      kind: 'reversal',
      unique_key: uniqueKey,
      amount_cents: amount,
      rate_bps: original.rate_bps,
      basis_cents: refundedExTax,
      company_name: original.company_name,
      earned_at: new Date().toISOString(),
      payable_at: new Date().toISOString(),
      reverses_entry_id: original.id,
      reason: 'Refund or chargeback',
    });
    if (error && error.code !== '23505' && !isMissingCommissionSchema(error)) {
      throw new Error(error.message);
    }
  }

  await recordPlatformAuditEvent(admin, {
    actorUserId: SYSTEM_ACTOR,
    action: 'commission.refund_reversed',
    targetTenantId: payment.tenant_id,
    payload: {
      paymentKey: payment.payment_key,
      refundKey: input.refundKey,
      refundedExTax,
    },
  });
}

export async function restoreCommissionForWonDispute(
  admin: Admin,
  input: {
    chargeId?: string | null;
    paymentIntentId?: string | null;
    disputeKey: string;
  },
): Promise<void> {
  const payment = await findPayment(admin, input);
  if (!payment) return;
  const { data: reversals, error } = await admin
    .from('platform_commission_ledger')
    .select('*')
    .eq('payment_id', payment.id)
    .eq('kind', 'reversal');
  if (error) {
    if (isMissingCommissionSchema(error)) return;
    throw new Error(error.message);
  }
  for (const reversal of reversals ?? []) {
    const uniqueKey = restorationLedgerKey(reversal.unique_key, input.disputeKey);
    const { error: insertError } = await admin.from('platform_commission_ledger').insert({
      attribution_id: reversal.attribution_id,
      payment_id: payment.id,
      rep_user_id: reversal.rep_user_id,
      kind: 'restoration',
      unique_key: uniqueKey,
      amount_cents: Math.abs(reversal.amount_cents),
      rate_bps: reversal.rate_bps,
      basis_cents: reversal.basis_cents,
      company_name: reversal.company_name,
      earned_at: new Date().toISOString(),
      payable_at: new Date().toISOString(),
      reverses_entry_id: reversal.id,
      reason: 'Dispute won',
    });
    if (insertError && insertError.code !== '23505' && !isMissingCommissionSchema(insertError)) {
      throw new Error(insertError.message);
    }
  }
}

export async function handlePlatformChargeRefunded(
  admin: Admin,
  charge: Stripe.Charge,
): Promise<void> {
  const paymentIntentId =
    typeof charge.payment_intent === 'string'
      ? charge.payment_intent
      : (charge.payment_intent?.id ?? null);
  await reverseCommissionForRefund(admin, {
    chargeId: charge.id,
    paymentIntentId,
    amountRefundedCents: charge.amount_refunded ?? 0,
    amountCapturedCents: charge.amount_captured ?? charge.amount ?? 0,
    refundKey: `refund:${charge.id}:${charge.amount_refunded ?? 0}`,
  });
}

export async function handlePlatformDisputeCreated(
  admin: Admin,
  dispute: Stripe.Dispute,
): Promise<void> {
  const chargeId =
    typeof dispute.charge === 'string' ? dispute.charge : (dispute.charge?.id ?? null);
  const paymentIntentId =
    typeof dispute.payment_intent === 'string'
      ? dispute.payment_intent
      : (dispute.payment_intent?.id ?? null);
  await reverseCommissionForRefund(admin, {
    chargeId,
    paymentIntentId,
    amountRefundedCents: dispute.amount ?? 0,
    amountCapturedCents: dispute.amount ?? 0,
    refundKey: `dispute:${dispute.id}`,
  });
}

export async function handlePlatformDisputeClosed(
  admin: Admin,
  dispute: Stripe.Dispute,
): Promise<void> {
  if (dispute.status !== 'won') return;
  const chargeId =
    typeof dispute.charge === 'string' ? dispute.charge : (dispute.charge?.id ?? null);
  const paymentIntentId =
    typeof dispute.payment_intent === 'string'
      ? dispute.payment_intent
      : (dispute.payment_intent?.id ?? null);
  await restoreCommissionForWonDispute(admin, {
    chargeId,
    paymentIntentId,
    disputeKey: `dispute:${dispute.id}`,
  });
}
