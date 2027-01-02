import type { SupabaseClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import type { Database } from '@/lib/supabase/database.types';
import { loadFoundingOffer } from '@/lib/billing/foundingOffer';
import {
  paidMonthIndex,
  payableAt,
  residualAllowedForStatus,
  residualBasisCents,
  residualCommissionCents,
  residualLedgerKey,
} from '@/lib/commissions/calculate';
import { isMissingCommissionSchema } from '@/lib/commissions/schema';
import { getStripe } from '@/lib/stripe/server';
import { subscriptionPeriodBounds } from '@/lib/stripe/stripeBasilCompat';

type Admin = SupabaseClient<Database>;

export async function createDueCommissionResiduals(
  admin: Admin,
  now: Date = new Date(),
): Promise<{ created: number; skipped: number }> {
  const { data: attributions, error } = await admin
    .from('platform_commission_attributions')
    .select('*')
    .not('first_paid_at', 'is', null);
  if (error) {
    if (isMissingCommissionSchema(error)) return { created: 0, skipped: 0 };
    throw new Error(error.message);
  }

  const stripe = getStripe();
  let created = 0;
  let skipped = 0;

  for (const attribution of attributions ?? []) {
    if (!attribution.first_paid_at) {
      skipped += 1;
      continue;
    }
    const firstPaidAt = new Date(attribution.first_paid_at);
    const monthIndex = paidMonthIndex(firstPaidAt, now);
    const monthStartsAt = new Date(
      Date.UTC(
        firstPaidAt.getUTCFullYear(),
        firstPaidAt.getUTCMonth() + monthIndex - 1,
        firstPaidAt.getUTCDate(),
      ),
    );

    let stripeStatus: string | null = null;
    let cancelAtPeriodEnd = attribution.cancel_at_period_end;
    let periodPaid = false;
    let prepaidPaidThrough: Date | null = attribution.paid_through_at
      ? new Date(attribution.paid_through_at)
      : null;

    if (attribution.tenant_id) {
      const founding = await loadFoundingOffer(admin, attribution.tenant_id);
      if (founding.offer?.choice === 'prepaid' && founding.offer.offer_ends_at) {
        prepaidPaidThrough = new Date(founding.offer.offer_ends_at);
        periodPaid = founding.offer.status === 'paid' || founding.offer.status === 'continued';
      }
    }

    const subscriptionId = attribution.stripe_subscription_id;
    if (subscriptionId && stripe) {
      try {
        const subscription = await stripe.subscriptions.retrieve(subscriptionId);
        stripeStatus = subscription.status;
        cancelAtPeriodEnd = Boolean(subscription.cancel_at_period_end);
        const bounds = subscriptionPeriodBounds(subscription);
        periodPaid =
          subscription.status === 'active' &&
          (bounds.end == null || bounds.end * 1000 >= now.getTime() - 2 * 24 * 60 * 60 * 1000);
        await admin
          .from('platform_commission_attributions')
          .update({
            stripe_subscription_id: subscription.id,
            cancel_at_period_end: cancelAtPeriodEnd,
            paid_through_at: bounds.end ? new Date(bounds.end * 1000).toISOString() : null,
            canceled_at:
              subscription.status === 'canceled'
                ? (attribution.canceled_at ?? now.toISOString())
                : attribution.canceled_at,
          })
          .eq('id', attribution.id);
      } catch {
        skipped += 1;
        continue;
      }
    } else if (prepaidPaidThrough) {
      stripeStatus = 'active';
    } else if (attribution.canceled_at) {
      stripeStatus = 'canceled';
    }

    const allowed = residualAllowedForStatus({
      monthIndex,
      stripeStatus,
      cancelAtPeriodEnd,
      periodPaid: periodPaid || Boolean(prepaidPaidThrough && prepaidPaidThrough > now),
      prepaidPaidThrough,
      monthStartsAt,
    });
    if (!allowed) {
      skipped += 1;
      continue;
    }

    let foundingDiscount = attribution.founding_discount;
    if (attribution.tenant_id) {
      const founding = await loadFoundingOffer(admin, attribution.tenant_id);
      foundingDiscount =
        Boolean(founding.offer) &&
        founding.offer?.status !== 'continued' &&
        founding.offer?.status !== 'refunded';
    }
    const basis =
      residualBasisCents({
        plan: attribution.plan,
        foundingDiscountActive: foundingDiscount,
      }) ||
      attribution.residual_basis_cents ||
      0;
    const amount = residualCommissionCents(basis, attribution.residual_rate_bps);
    if (amount <= 0) {
      skipped += 1;
      continue;
    }

    const year = monthStartsAt.getUTCFullYear();
    const month = monthStartsAt.getUTCMonth() + 1;
    const uniqueKey = residualLedgerKey(attribution.id, year, month);
    const holdUntil = payableAt(monthStartsAt);
    const { data: lead } = attribution.lead_id
      ? await admin
          .from('platform_sales_leads')
          .select('business_name')
          .eq('id', attribution.lead_id)
          .maybeSingle()
      : { data: null };

    const { error: insertError } = await admin.from('platform_commission_ledger').insert({
      attribution_id: attribution.id,
      payment_id: null,
      rep_user_id: attribution.rep_user_id,
      kind: 'residual',
      unique_key: uniqueKey,
      amount_cents: amount,
      rate_bps: attribution.residual_rate_bps,
      basis_cents: basis,
      company_name: lead?.business_name ?? null,
      earned_at: monthStartsAt.toISOString(),
      payable_at: holdUntil.toISOString(),
    });
    if (insertError) {
      if (insertError.code === '23505') {
        skipped += 1;
        continue;
      }
      if (isMissingCommissionSchema(insertError)) return { created, skipped };
      throw new Error(insertError.message);
    }
    created += 1;
  }

  return { created, skipped };
}

export async function saveCommissionSubscriptionSnapshot(
  admin: Admin,
  subscription: Stripe.Subscription,
): Promise<void> {
  const tenantId = subscription.metadata?.tenant_id?.trim();
  if (!tenantId) return;
  const { error } = await admin
    .from('platform_commission_attributions')
    .update({
      stripe_subscription_id: subscription.id,
      stripe_customer_id:
        typeof subscription.customer === 'string'
          ? subscription.customer
          : (subscription.customer?.id ?? null),
      cancel_at_period_end: Boolean(subscription.cancel_at_period_end),
      canceled_at: subscription.status === 'canceled' ? new Date().toISOString() : null,
    })
    .eq('tenant_id', tenantId);
  if (error && !isMissingCommissionSchema(error)) {
    throw new Error(error.message);
  }
}
