import { createHmac } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '@/lib/supabase/database.types';
import { loadFoundingOffer } from '@/lib/billing/foundingOffer';
import {
  FOUNDING_CARD_CUSTOMER_UNAVAILABLE,
  FOUNDING_CARD_OFFICE_PAUSED_MESSAGE,
  FOUNDING_CARD_PAUSED_MESSAGE,
  foundingCardCustomerMessage,
  foundingFreeMonthCardsApply,
  type FoundingCardControlState,
} from '@/lib/billing/foundingCardLimits';
import { serverEnv } from '@/lib/env';

type Admin = SupabaseClient<Database>;

export type FoundingCardControlsRow = Database['public']['Tables']['founding_card_controls']['Row'];

export type FoundingCardChargeKind =
  | 'invoice_pay'
  | 'saved_card'
  | 'setup'
  | 'booking_checkout'
  | 'booking_hold'
  | 'booking_capture'
  | 'subscription_checkout';

export type FoundingCardGuardOk = {
  ok: true;
  founding: boolean;
  freeMonth: boolean;
  reservationKey: string | null;
};

export type FoundingCardGuardBlocked = {
  ok: false;
  message: string;
  reason: string;
};

export type FoundingCardGuardResult = FoundingCardGuardOk | FoundingCardGuardBlocked;

export function isMissingFoundingCardSchema(
  error: { code?: string | null; message?: string | null } | null,
): boolean {
  if (!error) return false;
  const text = `${error.code ?? ''} ${error.message ?? ''}`.toLowerCase();
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    error.code === 'PGRST202' ||
    text.includes('founding_card_') ||
    text.includes('could not find the function')
  );
}

export const FOUNDING_CARD_ATTEMPT_META = 'founding_card_attempt_key';

export function foundingCardAttemptMetadata(
  attemptKey: string | null | undefined,
): Record<string, string> {
  const key = attemptKey?.trim();
  return key ? { [FOUNDING_CARD_ATTEMPT_META]: key } : {};
}

export function readFoundingCardAttemptKey(
  metadata: { [key: string]: string } | null | undefined,
): string | null {
  const key = metadata?.[FOUNDING_CARD_ATTEMPT_META]?.trim();
  return key || null;
}

export function hashFoundingCardIp(ip: string | null | undefined): string | null {
  const value = ip?.trim();
  if (!value || value === 'unknown') return null;
  const key =
    serverEnv.COLUMN_ENCRYPTION_KEY?.trim() ||
    serverEnv.PROPERTY_ACCESS_CODE_KEY?.trim() ||
    serverEnv.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    'founding-card-ip';
  return createHmac('sha256', key).update(value).digest('hex');
}

export async function loadFoundingCardControls(
  admin: Admin,
  tenantId: string,
): Promise<{ controls: FoundingCardControlsRow | null; schemaMissing: boolean }> {
  const { data, error } = await admin
    .from('founding_card_controls')
    .select('*')
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (error) {
    if (isMissingFoundingCardSchema(error)) return { controls: null, schemaMissing: true };
    throw error;
  }
  return { controls: data, schemaMissing: false };
}

export async function foundingCardsAllowConnect(
  admin: Admin,
  tenantId: string,
): Promise<
  | { founding: false }
  | {
      founding: true;
      allowed: boolean;
      paused: boolean;
      verified: boolean;
      freeMonth: boolean;
      state: FoundingCardControlState | 'missing';
      schemaMissing: boolean;
    }
> {
  const loaded = await loadFoundingOffer(admin, tenantId);
  if (loaded.schemaMissing || !loaded.offer) return { founding: false };

  const controlsLoaded = await loadFoundingCardControls(admin, tenantId);
  const freeMonth = foundingFreeMonthCardsApply({
    marked: true,
    firstPaidAt: loaded.offer.first_paid_at,
    freeEndsAt: loaded.offer.free_ends_at,
  });
  if (controlsLoaded.schemaMissing) {
    return {
      founding: true,
      allowed: false,
      paused: false,
      verified: false,
      freeMonth,
      state: 'missing',
      schemaMissing: true,
    };
  }
  const controls = controlsLoaded.controls;
  const state = (controls?.state ?? 'off') as FoundingCardControlState;
  const verified = Boolean(controls?.verified_at);
  const paused = state === 'paused';
  const allowed =
    verified &&
    !paused &&
    (state === 'enabled' ||
      state === 'converted' ||
      (!freeMonth && Boolean(loaded.offer.first_paid_at) && state !== 'off'));

  // After a confirmed first founding payment, paid Connect rules apply only when
  // the workspace was verified and the switch is not off or paused.
  const convertedAllowed =
    Boolean(loaded.offer.first_paid_at) && verified && !paused && state !== 'off';

  return {
    founding: true,
    allowed: freeMonth ? allowed && state === 'enabled' : convertedAllowed,
    paused,
    verified,
    freeMonth,
    state,
    schemaMissing: false,
  };
}

function rpcResult(data: Json | null): {
  ok?: boolean;
  error?: string;
  reused?: boolean;
  converted?: boolean;
} {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  return data as { ok?: boolean; error?: string; reused?: boolean; converted?: boolean };
}

export async function guardFoundingCardPayment(
  admin: Admin,
  input: {
    tenantId: string;
    amountCents: number;
    invoiceId?: string | null;
    ip?: string | null;
    officeStarted?: boolean;
    kind: FoundingCardChargeKind;
    attemptKey: string;
    reuseKey?: string | null;
    collapseHoldDuplicate?: boolean;
    audience?: 'customer' | 'office';
  },
): Promise<FoundingCardGuardResult> {
  const access = await foundingCardsAllowConnect(admin, input.tenantId);
  if (!access.founding) {
    return { ok: true, founding: false, freeMonth: false, reservationKey: null };
  }

  const customer = input.audience !== 'office';
  if (access.schemaMissing) {
    return {
      ok: false,
      reason: 'schema',
      message: customer ? FOUNDING_CARD_CUSTOMER_UNAVAILABLE : FOUNDING_CARD_OFFICE_PAUSED_MESSAGE,
    };
  }
  if (access.paused) {
    return {
      ok: false,
      reason: 'paused',
      message: customer ? FOUNDING_CARD_PAUSED_MESSAGE : FOUNDING_CARD_OFFICE_PAUSED_MESSAGE,
    };
  }
  if (!access.allowed) {
    return {
      ok: false,
      reason: access.verified ? 'off' : 'unverified',
      message: customer ? FOUNDING_CARD_CUSTOMER_UNAVAILABLE : FOUNDING_CARD_OFFICE_PAUSED_MESSAGE,
    };
  }

  if (input.kind === 'subscription_checkout' && access.freeMonth) {
    return {
      ok: false,
      reason: 'subscriptions_off',
      message: customer
        ? FOUNDING_CARD_CUSTOMER_UNAVAILABLE
        : 'Customer subscriptions stay off during the founding free month.',
    };
  }

  if (!access.freeMonth) {
    return { ok: true, founding: true, freeMonth: false, reservationKey: null };
  }

  const collapsedRetry = await resolveCollapsedHoldCaptureRetry(admin, input);
  if (collapsedRetry === 'unavailable') {
    return {
      ok: false,
      reason: 'unavailable',
      message: customer ? FOUNDING_CARD_CUSTOMER_UNAVAILABLE : FOUNDING_CARD_OFFICE_PAUSED_MESSAGE,
    };
  }
  if (collapsedRetry) {
    return {
      ok: true,
      founding: true,
      freeMonth: true,
      reservationKey: collapsedRetry,
    };
  }

  const { data, error } = await admin.rpc('reserve_founding_card_payment', {
    p_tenant: input.tenantId,
    p_attempt_key: input.attemptKey,
    p_amount_cents: input.amountCents,
    p_invoice: input.invoiceId ?? null,
    p_ip_hash: hashFoundingCardIp(input.ip),
    p_office_started: Boolean(input.officeStarted),
    p_kind:
      input.kind === 'setup' ? 'setup' : input.kind === 'booking_capture' ? 'capture' : 'charge',
    p_reuse_key: input.reuseKey ?? null,
  });
  if (error) {
    return {
      ok: false,
      reason: 'unavailable',
      message: customer ? FOUNDING_CARD_CUSTOMER_UNAVAILABLE : FOUNDING_CARD_OFFICE_PAUSED_MESSAGE,
    };
  }
  const result = rpcResult(data);
  if (!result.ok) {
    const reason = result.error ?? 'blocked';
    return {
      ok: false,
      reason,
      message: customer
        ? foundingCardCustomerMessage(reason as Parameters<typeof foundingCardCustomerMessage>[0])
        : FOUNDING_CARD_OFFICE_PAUSED_MESSAGE,
    };
  }
  if (result.converted) {
    return { ok: true, founding: true, freeMonth: true, reservationKey: null };
  }
  const reservationKey = await resolveReservedFoundingCardKey(admin, {
    tenantId: input.tenantId,
    attemptKey: input.attemptKey,
    reuseKey: input.reuseKey,
    reused: Boolean(result.reused),
    collapseHoldDuplicate: Boolean(input.collapseHoldDuplicate),
  });
  if (!reservationKey) {
    return {
      ok: false,
      reason: 'unavailable',
      message: customer ? FOUNDING_CARD_CUSTOMER_UNAVAILABLE : FOUNDING_CARD_OFFICE_PAUSED_MESSAGE,
    };
  }
  return {
    ok: true,
    founding: true,
    freeMonth: true,
    reservationKey,
  };
}

/**
 * After a hold collapse, the capture attempt key is released. A retry of that
 * same capture reuses the kept hold, whether that hold is still open or already
 * succeeded, and does not call reserve with the released key. An open hold stays
 * counted.
 */
async function resolveCollapsedHoldCaptureRetry(
  admin: Admin,
  input: {
    tenantId: string;
    attemptKey: string;
    reuseKey?: string | null;
    collapseHoldDuplicate?: boolean;
  },
): Promise<string | 'unavailable' | null> {
  if (!input.collapseHoldDuplicate || !input.reuseKey || input.reuseKey === input.attemptKey) {
    return null;
  }
  const capture = await lookupFoundingCardReservationRow(admin, input.tenantId, input.attemptKey);
  if (capture.error) return 'unavailable';
  if (capture.row?.status !== 'released') return null;

  const hold = await lookupFoundingCardReservationRow(admin, input.tenantId, input.reuseKey);
  if (hold.error) return 'unavailable';
  if (hold.row && (hold.row.status === 'open' || hold.row.status === 'succeeded')) {
    return input.reuseKey;
  }
  return null;
}

type FoundingCardReservationLookup = {
  attempt_key: string;
  status: string;
  ip_hash: string | null;
  office_started: boolean;
  invoice_id: string | null;
};

async function lookupFoundingCardReservationRow(
  admin: Admin,
  tenantId: string,
  attemptKey: string,
): Promise<{ row: FoundingCardReservationLookup | null; error: boolean }> {
  const { data, error } = await admin
    .from('founding_card_events')
    .select('attempt_key, status, ip_hash, office_started, invoice_id')
    .eq('tenant_id', tenantId)
    .eq('attempt_key', attemptKey)
    .in('kind', ['reservation', 'setup'])
    .maybeSingle();
  if (error) {
    console.error('[founding-card] reservation lookup failed', {
      tenantId,
      attemptKey,
      error: error.message,
    });
    return { row: null, error: true };
  }
  return { row: data, error: false };
}

async function releaseOpenFoundingCardReservation(
  admin: Admin,
  tenantId: string,
  attemptKey: string,
): Promise<boolean> {
  const { error } = await admin.rpc('release_founding_card_reservation', {
    p_tenant: tenantId,
    p_attempt_key: attemptKey,
  });
  if (error) {
    console.error('[founding-card] reservation release failed', {
      tenantId,
      attemptKey,
      error: error.message,
    });
    return false;
  }
  return true;
}

/**
 * `reserve_founding_card_payment` reuses an existing attempt-key row before a
 * reuse key. Return that same row. Collapse a leftover hold only when this
 * charge is capturing that hold authorization.
 */
async function resolveReservedFoundingCardKey(
  admin: Admin,
  input: {
    tenantId: string;
    attemptKey: string;
    reuseKey?: string | null;
    reused: boolean;
    collapseHoldDuplicate: boolean;
  },
): Promise<string | null> {
  if (!input.reused) return input.attemptKey;

  const own = await lookupFoundingCardReservationRow(admin, input.tenantId, input.attemptKey);
  if (own.error) return null;
  if (own.row) {
    if (input.collapseHoldDuplicate && input.reuseKey && input.reuseKey !== input.attemptKey) {
      return collapseHoldCaptureDuplicate(admin, {
        tenantId: input.tenantId,
        captureKey: input.attemptKey,
        captureStatus: own.row.status,
        holdKey: input.reuseKey,
      });
    }
    return input.attemptKey;
  }

  if (input.reuseKey) {
    const reused = await lookupFoundingCardReservationRow(admin, input.tenantId, input.reuseKey);
    if (reused.error) return input.reuseKey;
    if (reused.row) return input.reuseKey;
  }

  return null;
}

async function collapseHoldCaptureDuplicate(
  admin: Admin,
  input: {
    tenantId: string;
    captureKey: string;
    captureStatus: string;
    holdKey: string;
  },
): Promise<string> {
  const hold = await lookupFoundingCardReservationRow(admin, input.tenantId, input.holdKey);
  if (hold.error) return input.captureKey;
  if (!hold.row) return input.captureKey;

  if (hold.row.status === 'open') {
    await releaseOpenFoundingCardReservation(admin, input.tenantId, input.holdKey);
    return input.captureKey;
  }

  if (hold.row.status === 'succeeded' && input.captureStatus === 'open') {
    const released = await releaseOpenFoundingCardReservation(
      admin,
      input.tenantId,
      input.captureKey,
    );
    return released ? input.holdKey : input.captureKey;
  }

  return input.captureKey;
}

export async function findFoundingCardReservation(
  admin: Admin,
  input: {
    tenantId: string;
    attemptKey?: string | null;
    stripeId?: string | null;
  },
): Promise<{
  attempt_key: string;
  ip_hash: string | null;
  office_started: boolean;
  invoice_id: string | null;
} | null> {
  if (input.attemptKey) {
    const { data } = await admin
      .from('founding_card_events')
      .select('attempt_key, ip_hash, office_started, invoice_id')
      .eq('tenant_id', input.tenantId)
      .eq('attempt_key', input.attemptKey)
      .in('kind', ['reservation', 'setup'])
      .maybeSingle();
    if (data) return data;
  }
  if (input.stripeId) {
    const { data } = await admin
      .from('founding_card_events')
      .select('attempt_key, ip_hash, office_started, invoice_id')
      .eq('tenant_id', input.tenantId)
      .eq('stripe_id', input.stripeId)
      .in('kind', ['reservation', 'setup'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data) return data;
  }
  return null;
}

export async function findOpenBookingHoldReservationKey(
  admin: Admin,
  tenantId: string,
  bookingId: string,
): Promise<string | null> {
  const { data } = await admin
    .from('founding_card_events')
    .select('attempt_key')
    .eq('tenant_id', tenantId)
    .eq('kind', 'reservation')
    .in('status', ['open', 'succeeded'])
    .or(
      `attempt_key.like.booking-checkout-${bookingId}-%,attempt_key.like.booking_hold-${bookingId}-%`,
    )
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return data?.attempt_key ?? null;
}

export async function noteFoundingCardReservationStripeId(
  admin: Admin,
  tenantId: string,
  attemptKey: string | null | undefined,
  stripeId: string | null | undefined,
): Promise<void> {
  if (!attemptKey || !stripeId) return;
  await admin
    .from('founding_card_events')
    .update({ stripe_id: stripeId, updated_at: new Date().toISOString() })
    .eq('tenant_id', tenantId)
    .eq('attempt_key', attemptKey)
    .in('kind', ['reservation', 'setup']);
}

export async function completeFoundingCardReservation(
  admin: Admin,
  tenantId: string,
  attemptKey: string | null | undefined,
  stripeId: string | null | undefined,
): Promise<void> {
  const match = await findFoundingCardReservation(admin, {
    tenantId,
    attemptKey,
    stripeId,
  });
  if (!match) {
    console.error('[founding-card] complete missed reservation', {
      tenantId,
      attemptKey: attemptKey ?? null,
      stripeId: stripeId ?? null,
    });
    return;
  }
  await admin.rpc('complete_founding_card_reservation', {
    p_tenant: tenantId,
    p_attempt_key: match.attempt_key,
    p_stripe_id: stripeId ?? null,
  });
}

export async function releaseFoundingCardReservation(
  admin: Admin,
  tenantId: string,
  attemptKey: string | null | undefined,
): Promise<void> {
  if (!attemptKey) return;
  await admin.rpc('release_founding_card_reservation', {
    p_tenant: tenantId,
    p_attempt_key: attemptKey,
  });
}

export async function recordFoundingCardFailure(
  admin: Admin,
  input: {
    tenantId: string;
    attemptKey: string;
    invoiceId?: string | null;
    ipHash?: string | null;
    officeStarted?: boolean;
  },
): Promise<void> {
  const access = await foundingCardsAllowConnect(admin, input.tenantId);
  if (!access.founding || access.schemaMissing) return;
  await admin.rpc('record_founding_card_failure', {
    p_tenant: input.tenantId,
    p_attempt_key: input.attemptKey,
    p_invoice: input.invoiceId ?? null,
    p_ip_hash: input.ipHash ?? null,
    p_office_started: Boolean(input.officeStarted),
  });
}

export async function pauseFoundingCardPayments(
  admin: Admin,
  tenantId: string,
  reason: string,
  fraud: boolean,
): Promise<void> {
  const access = await foundingCardsAllowConnect(admin, tenantId);
  if (!access.founding || access.schemaMissing) return;
  await admin.rpc('pause_founding_card_payments', {
    p_tenant: tenantId,
    p_reason: reason,
    p_fraud: fraud,
  });
}

export async function convertFoundingCardControls(admin: Admin, tenantId: string): Promise<void> {
  const loaded = await loadFoundingCardControls(admin, tenantId);
  if (loaded.schemaMissing) return;
  if (!loaded.controls) {
    await admin.from('founding_card_controls').insert({ tenant_id: tenantId, state: 'off' });
    return;
  }
  if (loaded.controls.state === 'paused') {
    await admin
      .from('founding_card_controls')
      .update({ converted_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('tenant_id', tenantId);
    return;
  }
  if (loaded.controls.verified_at && loaded.controls.state === 'enabled') {
    await admin
      .from('founding_card_controls')
      .update({
        state: 'converted',
        converted_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('tenant_id', tenantId);
  }
}

export async function foundingRefundsAllowed(
  admin: Admin,
  tenantId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const access = await foundingCardsAllowConnect(admin, tenantId);
  if (!access.founding) return { ok: false, message: 'Card refunds need an active subscription.' };
  if (!access.verified) {
    return {
      ok: false,
      message: 'This founding workspace still needs verification before refunds.',
    };
  }
  return { ok: true };
}
