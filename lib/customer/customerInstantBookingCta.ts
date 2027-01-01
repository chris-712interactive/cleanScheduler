import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { callerMayUseInstantBooking } from '@/lib/booking/hybridInstantBooking';
import { publicBookingModeFromRow, type PublicBookingMode } from '@/lib/booking/publicBookingMode';
import { getPublicOrigin } from '@/lib/portal/publicOrigin';
import type { CustomerTenantLink } from '@/lib/customer/customerContext';

type AdminClient = SupabaseClient<Database>;

export type CustomerCleaningCta = {
  tenantId: string;
  customerId: string;
  tenantName: string;
  tenantSlug: string;
  mode: PublicBookingMode;
  instantBooking: boolean;
  href: string;
  label: string;
};

/**
 * Instant mode shows `/book` to every visitor, so a cross-host link is enough.
 * Hybrid `/book` reads the session on the tenant host. Customer cookies stay on
 * `my.<apex>`, so the portal sends hybrid customers through a handoff route
 * instead of a bare tenant `/book` URL.
 */
export function customerCleaningCtaTarget(input: {
  mode: PublicBookingMode;
  instantAllowed: boolean;
  tenantSlug: string;
  customerId: string;
  tenantBookOrigin?: string;
}): { href: string; label: string; instantBooking: boolean } {
  if (input.mode === 'instant') {
    const origin = input.tenantBookOrigin ?? getPublicOrigin(input.tenantSlug);
    return {
      href: `${origin}/book`,
      label: 'Book a cleaning',
      instantBooking: true,
    };
  }
  if (input.mode === 'hybrid' && input.instantAllowed) {
    return {
      href: `/visits/book?customer=${input.customerId}`,
      label: 'Book a cleaning',
      instantBooking: true,
    };
  }
  return {
    href: `/visits/request-cleaning?customer=${input.customerId}`,
    label: 'Request a cleaning',
    instantBooking: false,
  };
}

export async function loadCustomerCleaningCtas(
  admin: AdminClient,
  links: CustomerTenantLink[],
  userId: string,
): Promise<CustomerCleaningCta[]> {
  const ctas: CustomerCleaningCta[] = [];
  for (const link of links) {
    const { data } = await admin
      .from('tenant_operational_settings')
      .select('public_booking_mode')
      .eq('tenant_id', link.tenantId)
      .maybeSingle();
    const mode = publicBookingModeFromRow(data);
    const instant = await callerMayUseInstantBooking(admin, {
      mode,
      tenantId: link.tenantId,
      actor: { userId, appRole: 'customer' },
    });
    const target = customerCleaningCtaTarget({
      mode,
      instantAllowed: instant.allowed,
      tenantSlug: link.tenantSlug,
      customerId: link.customerId,
    });
    ctas.push({
      tenantId: link.tenantId,
      customerId: link.customerId,
      tenantName: link.tenantName,
      tenantSlug: link.tenantSlug,
      mode,
      ...target,
    });
  }
  return ctas;
}
