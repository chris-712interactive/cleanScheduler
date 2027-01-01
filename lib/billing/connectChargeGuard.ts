import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import {
  assertConnectPaymentVelocityAllowed,
  type ConnectVelocityGateResult,
} from '@/lib/billing/connectPaymentVelocity';
import {
  foundingCardsAllowConnect,
  guardFoundingCardPayment,
  type FoundingCardChargeKind,
} from '@/lib/billing/foundingCardSafeguards';

type Admin = SupabaseClient<Database>;

export async function assertConnectChargeAllowed(
  admin: Admin,
  options: {
    tenantId: string;
    customerId?: string | null;
    actorUserId?: string | null;
    kind: 'invoice_pay' | 'subscription_checkout' | 'instant_booking';
    amountCents: number;
    invoiceId?: string | null;
    ip?: string | null;
    officeStarted?: boolean;
    attemptKey: string;
    reuseKey?: string | null;
    audience?: 'customer' | 'office';
    foundingKind?: FoundingCardChargeKind;
  },
): Promise<ConnectVelocityGateResult & { reservationKey?: string | null }> {
  const access = await foundingCardsAllowConnect(admin, options.tenantId);
  if (access.founding) {
    const founding = await guardFoundingCardPayment(admin, {
      tenantId: options.tenantId,
      amountCents: options.amountCents,
      invoiceId: options.invoiceId,
      ip: options.ip,
      officeStarted: options.officeStarted,
      kind:
        options.foundingKind ??
        (options.kind === 'subscription_checkout'
          ? 'subscription_checkout'
          : options.kind === 'instant_booking'
            ? 'booking_checkout'
            : 'invoice_pay'),
      attemptKey: options.attemptKey,
      reuseKey: options.reuseKey,
      audience: options.audience,
    });
    if (!founding.ok) {
      return { ok: false, reason: 'tenant', message: founding.message };
    }
    if (founding.freeMonth) return { ok: true, reservationKey: founding.reservationKey };
  }

  return assertConnectPaymentVelocityAllowed(admin, {
    tenantId: options.tenantId,
    customerId: options.customerId,
    actorUserId: options.actorUserId,
    kind: options.kind,
  });
}

export async function foundingFreeMonthCardOnly(admin: Admin, tenantId: string): Promise<boolean> {
  const access = await foundingCardsAllowConnect(admin, tenantId);
  return Boolean(access.founding && access.freeMonth);
}
