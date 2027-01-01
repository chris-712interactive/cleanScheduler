import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { writeTenantBillingAccount } from '@/lib/billing/writeTenantBillingAccount';
import { revokePlaidBankLink } from '@/lib/plaid/revokePlaidBankLink';
import {
  FOUNDING_DELETION_WARNING_DAYS,
  FOUNDING_PURGE_GRACE_DAYS,
  foundingUsesNinetyDayRetention,
  loadFoundingOffer,
  type FoundingOfferRow,
} from '@/lib/billing/foundingOffer';
import { sendFoundingLifecycleEmail } from '@/lib/billing/foundingEmails';

type Admin = SupabaseClient<Database>;

export async function promoteFoundingPrepaidAfterFreeDays(
  admin: Admin,
  now: Date = new Date(),
): Promise<string[]> {
  const { data, error } = await admin
    .from('founding_offers')
    .select('*')
    .eq('choice', 'prepaid')
    .eq('status', 'paid')
    .not('paid_started_at', 'is', null);
  if (error) {
    return [];
  }

  const promoted: string[] = [];
  for (const offer of data ?? []) {
    const freeEnds = offer.free_ends_at ? new Date(offer.free_ends_at).getTime() : 0;
    if (freeEnds > now.getTime()) continue;
    const { data: billing } = await admin
      .from('tenant_billing_accounts')
      .select('status, activated_at')
      .eq('tenant_id', offer.tenant_id)
      .maybeSingle();
    if (billing?.status === 'active' && billing.activated_at) continue;
    await writeTenantBillingAccount(admin, offer.tenant_id, {
      status: 'active',
      platform_plan: offer.plan === 'business' ? 'business' : 'starter',
      billing_interval: 'month',
      activated_at: billing?.activated_at ?? now.toISOString(),
      canceled_at: null,
      stripe_subscription_id: null,
    });
    await admin.from('tenants').update({ is_active: true }).eq('id', offer.tenant_id);
    promoted.push(offer.tenant_id);
  }
  return promoted;
}

export async function stopUnpaidFoundingFreeMonthCards(
  admin: Admin,
  now: Date = new Date(),
): Promise<string[]> {
  const { data, error } = await admin
    .from('founding_offers')
    .select('tenant_id, first_paid_at, free_ends_at')
    .is('first_paid_at', null)
    .lte('free_ends_at', now.toISOString());
  if (error || !data) return [];
  const stopped: string[] = [];
  const { pauseFoundingCardPayments } = await import('@/lib/billing/foundingCardSafeguards');
  const { shutdownFoundingCardPayments } = await import('@/lib/billing/foundingCardShutdown');
  for (const offer of data) {
    await pauseFoundingCardPayments(admin, offer.tenant_id, 'free_month_ended', false);
    await shutdownFoundingCardPayments(admin, offer.tenant_id, { cancelHolds: false });
    stopped.push(offer.tenant_id);
  }
  return stopped;
}

export async function lockExpiredFoundingOffers(
  admin: Admin,
  now: Date = new Date(),
): Promise<string[]> {
  const { data, error } = await admin
    .from('founding_offers')
    .select('*')
    .in('status', ['paid', 'locked'])
    .not('paid_started_at', 'is', null)
    .is('continue_yes_at', null)
    .lte('offer_ends_at', now.toISOString());
  if (error) {
    return [];
  }

  const locked: string[] = [];
  for (const offer of data ?? []) {
    await writeTenantBillingAccount(admin, offer.tenant_id, {
      status: 'canceled',
      canceled_at: offer.offer_ends_at ?? now.toISOString(),
    });
    await admin.from('tenants').update({ is_active: false }).eq('id', offer.tenant_id);
    try {
      await revokePlaidBankLink(admin, offer.tenant_id, { reason: 'subscription_canceled' });
    } catch (err) {
      console.error('[foundingLifecycle] Plaid revoke failed', offer.tenant_id, err);
    }
    if (offer.status !== 'locked') {
      await admin
        .from('founding_offers')
        .update({ status: 'locked', updated_at: now.toISOString() })
        .eq('tenant_id', offer.tenant_id);
    }
    if (!offer.lock_email_sent_at) {
      const sent = await sendFoundingLifecycleEmail(admin, {
        tenantId: offer.tenant_id,
        kind: 'locked',
        offer,
      });
      await admin
        .from('founding_offers')
        .update({
          lock_email_sent_at: sent.ok ? now.toISOString() : offer.lock_email_sent_at,
          lock_email_error: sent.ok ? null : sent.error,
          updated_at: now.toISOString(),
        })
        .eq('tenant_id', offer.tenant_id);
    }
    const { pauseFoundingCardPayments } = await import('@/lib/billing/foundingCardSafeguards');
    const { shutdownFoundingCardPayments } = await import('@/lib/billing/foundingCardShutdown');
    await pauseFoundingCardPayments(admin, offer.tenant_id, 'founding_locked', false);
    await shutdownFoundingCardPayments(admin, offer.tenant_id, { cancelHolds: false });
    locked.push(offer.tenant_id);
  }
  return locked;
}

export async function warnFoundingDeletionSoon(
  admin: Admin,
  now: Date = new Date(),
): Promise<string[]> {
  const { data, error } = await admin
    .from('founding_offers')
    .select('*')
    .eq('status', 'locked')
    .is('continue_yes_at', null)
    .is('deletion_warning_sent_at', null);
  if (error) {
    return [];
  }

  const warned: string[] = [];
  for (const offer of data ?? []) {
    if (!offer.offer_ends_at) continue;
    const purgeAt = new Date(offer.offer_ends_at);
    purgeAt.setUTCDate(purgeAt.getUTCDate() + FOUNDING_PURGE_GRACE_DAYS);
    const warnAt = new Date(purgeAt);
    warnAt.setUTCDate(warnAt.getUTCDate() - FOUNDING_DELETION_WARNING_DAYS);
    if (now.getTime() < warnAt.getTime() || now.getTime() >= purgeAt.getTime()) continue;
    const sent = await sendFoundingLifecycleEmail(admin, {
      tenantId: offer.tenant_id,
      kind: 'deletion_warning',
      offer,
    });
    await admin
      .from('founding_offers')
      .update({
        deletion_warning_sent_at: sent.ok ? now.toISOString() : null,
        deletion_warning_error: sent.ok ? null : sent.error,
        updated_at: now.toISOString(),
      })
      .eq('tenant_id', offer.tenant_id);
    if (sent.ok) warned.push(offer.tenant_id);
  }
  return warned;
}

export async function foundingPaidTenantIds(admin: Admin): Promise<Set<string>> {
  const { data, error } = await admin
    .from('founding_offers')
    .select('tenant_id, paid_started_at, first_paid_at')
    .not('first_paid_at', 'is', null);
  if (error) {
    return new Set();
  }
  return new Set(
    (data ?? [])
      .filter((row) => foundingUsesNinetyDayRetention(row as FoundingOfferRow))
      .map((row) => row.tenant_id),
  );
}

export async function foundingPendingFirstPaymentTenantIds(admin: Admin): Promise<Set<string>> {
  const { data, error } = await admin
    .from('founding_offers')
    .select('tenant_id, first_paid_at, first_payment_pending_at')
    .is('first_paid_at', null)
    .not('first_payment_pending_at', 'is', null);
  if (error) return new Set();
  return new Set((data ?? []).map((row) => row.tenant_id));
}

export async function foundingOfferEndsAtByTenant(admin: Admin): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const { data, error } = await admin
    .from('founding_offers')
    .select('tenant_id, offer_ends_at, first_paid_at')
    .not('first_paid_at', 'is', null)
    .not('offer_ends_at', 'is', null);
  if (error) return map;
  for (const row of data ?? []) {
    if (row.offer_ends_at) map.set(row.tenant_id, row.offer_ends_at);
  }
  return map;
}

export async function foundingRetentionDaysForTenant(
  admin: Admin,
  tenantId: string,
): Promise<number> {
  const loaded = await loadFoundingOffer(admin, tenantId);
  return foundingUsesNinetyDayRetention(loaded.offer) ? FOUNDING_PURGE_GRACE_DAYS : 30;
}
