import type { SupabaseClient } from '@supabase/supabase-js';
import { isOutboundSuppressed } from '@/lib/outbound/suppression';
import { applyLaunchAward, type LaunchAwardRecord } from '@/lib/programs/launchProgramAward';
import {
  LOCAL_LAUNCH_STARTER_PRICE_ID,
  localLaunchStripeDouble,
  type LaunchStripe,
} from '@/lib/programs/launchProgramCoupon';
import {
  duplicateConstraintKind,
  winnerChangeAllowed,
  winnerScoresReady,
} from '@/lib/programs/launchProgramRules';
import {
  type LaunchApplicationStatus,
  LAUNCH_APPLICATION_STATUSES,
  NEW_BUSINESS_LAUNCH_COUPON_ID,
} from '@/lib/programs/newBusinessLaunch';
import { resolvePlatformPriceId } from '@/lib/billing/platformPlans';
import { publicEnv, serverEnv } from '@/lib/env';
import { getStripe } from '@/lib/stripe/server';
import type { Database } from '@/lib/supabase/database.types';

type Admin = SupabaseClient<Database>;

export function launchProgramCouponId(): string {
  return serverEnv.LAUNCH_PROGRAM_STRIPE_COUPON_ID?.trim() || NEW_BUSINESS_LAUNCH_COUPON_ID;
}

function isStatus(value: string): value is LaunchApplicationStatus {
  return (LAUNCH_APPLICATION_STATUSES as readonly string[]).includes(value);
}

export async function saveLaunchScore(
  admin: Admin,
  input: {
    applicationId: string;
    need: number;
    planQuality: number;
    localImpact: number;
    notes: string;
    scoredBy: string;
  },
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (
    !winnerScoresReady({
      need: input.need,
      planQuality: input.planQuality,
      localImpact: input.localImpact,
    })
  ) {
    return { ok: false, error: 'Score need, plan quality, and local impact from 1 to 5.' };
  }
  const notes = input.notes.trim();
  if (notes.length > 2000) return { ok: false, error: 'Notes must be 2,000 characters or fewer.' };

  const { error } = await admin.from('launch_program_scores').upsert(
    {
      application_id: input.applicationId,
      need: input.need,
      plan_quality: input.planQuality,
      local_impact: input.localImpact,
      notes: notes || null,
      scored_by: input.scoredBy,
      scored_at: new Date().toISOString(),
    },
    { onConflict: 'application_id' },
  );
  if (error) return { ok: false, error: 'The score could not be saved.' };
  return { ok: true };
}

export async function setLaunchApplicationStatus(
  admin: Admin,
  input: { applicationId: string; status: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!isStatus(input.status)) return { ok: false, error: 'Choose a status from the list.' };

  const { data: application, error: loadError } = await admin
    .from('launch_program_applications')
    .select('id, cycle_month, status')
    .eq('id', input.applicationId)
    .maybeSingle();
  if (loadError || !application) return { ok: false, error: 'That application was not found.' };

  if (input.status === 'winner') {
    const { data: score } = await admin
      .from('launch_program_scores')
      .select('need, plan_quality, local_impact')
      .eq('application_id', input.applicationId)
      .maybeSingle();
    if (
      !winnerScoresReady(
        score
          ? { need: score.need, planQuality: score.plan_quality, localImpact: score.local_impact }
          : null,
      )
    ) {
      return { ok: false, error: 'Score the rubric before marking a winner.' };
    }

    const { data: currentWinner } = await admin
      .from('launch_program_applications')
      .select('id')
      .eq('cycle_month', application.cycle_month)
      .eq('status', 'winner')
      .maybeSingle();
    const allowed = winnerChangeAllowed({
      applicationId: input.applicationId,
      nextStatus: 'winner',
      currentWinnerId: currentWinner?.id ?? null,
    });
    if (!allowed.ok) return allowed;
  }

  const { error } = await admin
    .from('launch_program_applications')
    .update({ status: input.status, updated_at: new Date().toISOString() })
    .eq('id', input.applicationId);
  if (error) {
    if (duplicateConstraintKind(error) === 'winner') {
      return {
        ok: false,
        error: 'This month already has a winner. Change that application first.',
      };
    }
    return { ok: false, error: 'The status could not be saved.' };
  }
  return { ok: true };
}

function toAwardRecord(
  row: Database['public']['Tables']['launch_program_awards']['Row'],
): LaunchAwardRecord {
  return {
    id: row.id,
    applicationId: row.application_id,
    tenantId: row.tenant_id,
    couponId: row.coupon_id,
    promotionCodeId: row.promotion_code_id,
    promotionCode: row.promotion_code,
    stripeSubscriptionId: row.stripe_subscription_id,
    appliedVia: row.applied_via,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
  };
}

function awardStripeClient():
  { stripe: LaunchStripe; starterPriceId: string | null } | { error: string } {
  if (isOutboundSuppressed()) {
    return {
      error: 'Stripe is turned off in this environment, so the award was not applied.',
    };
  }
  const live = getStripe();
  if (live) {
    return {
      stripe: live as unknown as LaunchStripe,
      starterPriceId: resolvePlatformPriceId('starter'),
    };
  }
  if (publicEnv.NEXT_PUBLIC_APP_ENV === 'local') {
    return {
      stripe: localLaunchStripeDouble(launchProgramCouponId()),
      starterPriceId: resolvePlatformPriceId('starter') ?? LOCAL_LAUNCH_STARTER_PRICE_ID,
    };
  }
  return { error: 'Stripe is not configured.' };
}

export async function awardLaunchWinner(
  admin: Admin,
  input: { applicationId: string; tenantId: string; now?: Date },
): Promise<
  { ok: true; award: LaunchAwardRecord; idempotent: boolean } | { ok: false; error: string }
> {
  const client = awardStripeClient();
  if ('error' in client) return { ok: false, error: client.error };

  const { loadFoundingOffer } = await import('@/lib/billing/foundingOffer');
  const founding = await loadFoundingOffer(admin, input.tenantId);
  if (founding.offer) {
    return {
      ok: false,
      error:
        'This workspace has a founding-customer offer and cannot receive a launch-program award.',
    };
  }

  return applyLaunchAward({
    stripe: client.stripe,
    starterPriceId: client.starterPriceId,
    now: input.now ?? new Date(),
    couponId: launchProgramCouponId(),
    applicationId: input.applicationId,
    tenantId: input.tenantId,
    store: {
      loadApplication: async () => {
        const { data } = await admin
          .from('launch_program_applications')
          .select('id, status')
          .eq('id', input.applicationId)
          .maybeSingle();
        return data ? { id: data.id, status: data.status } : null;
      },
      loadAwardByApplication: async () => {
        const { data } = await admin
          .from('launch_program_awards')
          .select('*')
          .eq('application_id', input.applicationId)
          .maybeSingle();
        return data ? toAwardRecord(data) : null;
      },
      loadAwardByTenant: async () => {
        const { data } = await admin
          .from('launch_program_awards')
          .select('*')
          .eq('tenant_id', input.tenantId)
          .maybeSingle();
        return data ? toAwardRecord(data) : null;
      },
      loadBilling: async () => {
        const { data } = await admin
          .from('tenant_billing_accounts')
          .select('stripe_subscription_id, platform_plan')
          .eq('tenant_id', input.tenantId)
          .maybeSingle();
        return {
          stripeSubscriptionId: data?.stripe_subscription_id ?? null,
          platformPlan: data?.platform_plan ?? null,
        };
      },
      claimAward: async (claim) => {
        const { data, error } = await admin
          .from('launch_program_awards')
          .insert({
            application_id: claim.applicationId,
            tenant_id: claim.tenantId,
            coupon_id: claim.couponId,
            applied_via: 'pending',
            starts_on: claim.startsOn,
            ends_on: claim.endsOn,
          })
          .select('id')
          .single();
        if (!error && data) return { ok: true, claimed: true, awardId: data.id };
        if (error?.code !== '23505') return { ok: false, error: 'The award could not be saved.' };
        const { data: row } = await admin
          .from('launch_program_awards')
          .select('*')
          .eq('application_id', claim.applicationId)
          .maybeSingle();
        if (!row) return { ok: true, claimed: false, existing: null, pending: false };
        const record = toAwardRecord(row);
        if (record.appliedVia === 'pending') {
          return { ok: true, claimed: false, existing: null, pending: true };
        }
        return { ok: true, claimed: false, existing: record, pending: false };
      },
      completeAward: async (awardId, draft) => {
        const { data, error } = await admin
          .from('launch_program_awards')
          .update({
            coupon_id: draft.couponId,
            promotion_code_id: draft.promotionCodeId,
            promotion_code: draft.promotionCode,
            stripe_subscription_id: draft.stripeSubscriptionId,
            applied_via: draft.appliedVia,
            starts_on: draft.startsOn,
            ends_on: draft.endsOn,
          })
          .eq('id', awardId)
          .eq('applied_via', 'pending')
          .select('*')
          .single();
        if (error || !data) return { ok: false, error: 'The award could not be saved.' };
        return { ok: true, award: toAwardRecord(data) };
      },
      releaseAward: async (awardId) => {
        await admin
          .from('launch_program_awards')
          .delete()
          .eq('id', awardId)
          .eq('applied_via', 'pending');
      },
    },
  });
}

export async function saveLaunchCheckin(
  admin: Admin,
  input: {
    awardId: string;
    monthsAfter: number;
    jobsAdded: number | null;
    customersServed: number | null;
    stillActive: boolean;
    stillSubscribed: boolean;
    notes: string;
  },
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (input.monthsAfter !== 6 && input.monthsAfter !== 12) {
    return { ok: false, error: 'Check-ins are recorded at 6 and 12 months.' };
  }
  if (
    (input.jobsAdded != null && (!Number.isInteger(input.jobsAdded) || input.jobsAdded < 0)) ||
    (input.customersServed != null &&
      (!Number.isInteger(input.customersServed) || input.customersServed < 0))
  ) {
    return { ok: false, error: 'Jobs and customers must be whole numbers, or left blank.' };
  }
  const notes = input.notes.trim();
  if (notes.length > 2000) return { ok: false, error: 'Notes must be 2,000 characters or fewer.' };

  const { error } = await admin.from('launch_program_checkins').upsert(
    {
      award_id: input.awardId,
      months_after: input.monthsAfter,
      jobs_added: input.jobsAdded,
      customers_served: input.customersServed,
      still_active: input.stillActive,
      still_subscribed: input.stillSubscribed,
      notes: notes || null,
      recorded_at: new Date().toISOString(),
    },
    { onConflict: 'award_id,months_after' },
  );
  if (error) return { ok: false, error: 'The check-in could not be saved.' };
  return { ok: true };
}
