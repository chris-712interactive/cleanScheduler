import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { requireConnectForOnlinePayments } from '@/lib/billing/requireConnect';
import { assertConnectPaymentVelocityAllowed } from '@/lib/billing/connectPaymentVelocity';
import {
  findOpenBookingHoldReservationKey,
  guardFoundingCardPayment,
} from '@/lib/billing/foundingCardSafeguards';

type Admin = SupabaseClient<Database>;

export const BOOKING_CARD_GATE_MESSAGE = 'Card payments are not available for this workspace.';

/**
 * Shared gate for booking holds and captures. Every workspace must pass Connect
 * readiness and the new-account velocity check. Founding free-month workspaces
 * also take a reservation.
 */
export async function requireBookingCardCharge(
  admin: Admin,
  input: {
    tenantId: string;
    customerId?: string | null;
    amountCents: number;
    bookingId: string;
    kind: 'booking_hold' | 'booking_capture';
    reuseKey?: string | null;
    skipHoldReuse?: boolean;
    collapseHoldDuplicate?: boolean;
  },
): Promise<{ ok: true; reservationKey: string | null } | { ok: false; message: string }> {
  const gate = await requireConnectForOnlinePayments(admin, input.tenantId);
  if (!gate.ok) return { ok: false, message: gate.message };

  const reuseKey =
    input.reuseKey ??
    (input.kind === 'booking_capture' && !input.skipHoldReuse
      ? await findOpenBookingHoldReservationKey(admin, input.tenantId, input.bookingId)
      : null);

  const founding = await guardFoundingCardPayment(admin, {
    tenantId: input.tenantId,
    amountCents: input.amountCents,
    officeStarted: true,
    kind: input.kind,
    attemptKey: `${input.kind}-${input.bookingId}-${input.amountCents}`,
    reuseKey,
    collapseHoldDuplicate: Boolean(input.collapseHoldDuplicate),
    audience: 'office',
  });
  if (!founding.ok) return founding;

  if (!founding.freeMonth) {
    const velocity = await assertConnectPaymentVelocityAllowed(admin, {
      tenantId: input.tenantId,
      customerId: input.customerId ?? null,
      actorUserId: null,
      kind: 'instant_booking',
    });
    if (!velocity.ok) return { ok: false, message: velocity.message };
  }

  return { ok: true, reservationKey: founding.reservationKey };
}
