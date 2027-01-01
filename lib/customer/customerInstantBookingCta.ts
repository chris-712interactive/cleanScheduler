import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { callerMayUseInstantBooking } from '@/lib/booking/hybridInstantBooking';
import { publicBookingModeFromRow } from '@/lib/booking/publicBookingMode';
import { getPublicOrigin } from '@/lib/portal/publicOrigin';
import type { CustomerTenantLink } from '@/lib/customer/customerContext';

type AdminClient = SupabaseClient<Database>;

export type CustomerCleaningCta = {
  tenantId: string;
  customerId: string;
  tenantName: string;
  tenantSlug: string;
  instantBooking: boolean;
  href: string;
  label: string;
};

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
    ctas.push({
      tenantId: link.tenantId,
      customerId: link.customerId,
      tenantName: link.tenantName,
      tenantSlug: link.tenantSlug,
      instantBooking: instant.allowed,
      href: instant.allowed
        ? `${getPublicOrigin(link.tenantSlug)}/book`
        : `/visits/request-cleaning?customer=${link.customerId}`,
      label: instant.allowed ? 'Book a cleaning' : 'Request a cleaning',
    });
  }
  return ctas;
}
