import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { isMissingColumnError } from '@/lib/supabase/optionalColumn';
import {
  PUBLIC_BOOKING_UNAVAILABLE,
  publicBookingModeAllowsInstant,
  type PublicBookingMode,
} from '@/lib/booking/publicBookingMode';

type Admin = SupabaseClient<Database>;

export type HybridInstantBookingActor = {
  userId: string | null;
  appRole: string | null;
};

export type HybridInstantBookingCustomer = {
  customerId: string;
  email: string | null;
  instantBookingAllowed: boolean;
};

/**
 * Hybrid instant booking is for a signed-in customer of this tenant whose
 * office flag is on. Email typed on the form is not an input: looking it up
 * would tell a visitor whether that address can instant book.
 */
export function hybridInstantBookingAllowed(input: {
  mode: PublicBookingMode;
  actor: HybridInstantBookingActor;
  customer: HybridInstantBookingCustomer | null;
}): boolean {
  if (input.mode === 'instant') return true;
  if (input.mode !== 'hybrid') return false;
  if (!input.actor.userId || input.actor.appRole !== 'customer') return false;
  if (!input.customer?.instantBookingAllowed) return false;
  return true;
}

export function hybridInstantBookingDeniedMessage(): string {
  return PUBLIC_BOOKING_UNAVAILABLE;
}

export async function loadHybridInstantBookingCustomer(
  admin: Admin,
  tenantId: string,
  userId: string,
): Promise<HybridInstantBookingCustomer | null> {
  const { data: identity } = await admin
    .from('customer_identities')
    .select('id, email')
    .eq('auth_user_id', userId)
    .maybeSingle();
  if (!identity) return null;

  const { data: link } = await admin
    .from('customer_tenant_links')
    .select('customer_id')
    .eq('customer_identity_id', identity.id)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (!link) return null;

  const { data: customer } = await admin
    .from('customers')
    .select('id, status')
    .eq('id', link.customer_id)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (!customer || customer.status === 'inactive') return null;

  const profile = await admin
    .from('tenant_customer_profiles')
    .select('instant_booking_allowed')
    .eq('tenant_id', tenantId)
    .eq('customer_id', customer.id)
    .maybeSingle();
  if (profile.error && isMissingColumnError(profile.error, 'instant_booking_allowed')) {
    return {
      customerId: customer.id,
      email: identity.email,
      instantBookingAllowed: false,
    };
  }

  return {
    customerId: customer.id,
    email: identity.email,
    instantBookingAllowed: Boolean(profile.data?.instant_booking_allowed),
  };
}

export async function callerMayUseInstantBooking(
  admin: Admin,
  input: {
    mode: PublicBookingMode;
    tenantId: string;
    actor: HybridInstantBookingActor;
  },
): Promise<{ allowed: boolean; customer: HybridInstantBookingCustomer | null }> {
  if (!publicBookingModeAllowsInstant(input.mode)) {
    return { allowed: false, customer: null };
  }
  if (input.mode === 'instant') {
    return { allowed: true, customer: null };
  }
  if (!input.actor.userId || input.actor.appRole !== 'customer') {
    return { allowed: false, customer: null };
  }
  const customer = await loadHybridInstantBookingCustomer(
    admin,
    input.tenantId,
    input.actor.userId,
  );
  return {
    allowed: hybridInstantBookingAllowed({
      mode: input.mode,
      actor: input.actor,
      customer,
    }),
    customer,
  };
}

export function hybridConfirmEmailMatchesCustomer(
  submittedEmail: string,
  customerEmail: string | null,
): boolean {
  const expected = (customerEmail ?? '').trim().toLowerCase();
  if (!expected) return false;
  return submittedEmail.trim().toLowerCase() === expected;
}
