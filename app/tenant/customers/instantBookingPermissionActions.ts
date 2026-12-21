'use server';

import { revalidatePath } from 'next/cache';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { createAdminClient } from '@/lib/supabase/server';
import { isMissingColumnError } from '@/lib/supabase/optionalColumn';
import { canChangeCustomerInstantBookingPermission } from '@/lib/tenant/instantBookingPermission';

export type InstantBookingPermissionState = {
  error?: string;
  success?: boolean;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function updateCustomerInstantBookingPermission(
  _prev: InstantBookingPermissionState,
  formData: FormData,
): Promise<InstantBookingPermissionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const customerId = String(formData.get('customer_id') ?? '').trim();
  const allowed = formData.get('instant_booking_allowed') === 'on';

  if (!slug || !UUID_RE.test(customerId)) return { error: 'Missing customer.' };

  const membership = await requireTenantPortalAccess(slug, `/customers/${customerId}`);
  if (!canChangeCustomerInstantBookingPermission(membership.role)) {
    return { error: 'Only owners and admins can change instant booking permission.' };
  }

  const admin = createAdminClient();
  const { data: customer } = await admin
    .from('customers')
    .select('id')
    .eq('id', customerId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();
  if (!customer) return { error: 'Customer not found in this workspace.' };

  const { data: existing } = await admin
    .from('tenant_customer_profiles')
    .select('id')
    .eq('tenant_id', membership.tenantId)
    .eq('customer_id', customerId)
    .maybeSingle();

  const write = existing
    ? await admin
        .from('tenant_customer_profiles')
        .update({ instant_booking_allowed: allowed })
        .eq('tenant_id', membership.tenantId)
        .eq('customer_id', customerId)
    : await admin.from('tenant_customer_profiles').insert({
        tenant_id: membership.tenantId,
        customer_id: customerId,
        instant_booking_allowed: allowed,
      });

  if (write.error && isMissingColumnError(write.error, 'instant_booking_allowed')) {
    return { error: 'Apply migration 0168 before changing instant booking permission.' };
  }
  if (write.error) return { error: write.error.message };

  revalidatePath(`/customers/${customerId}`);
  revalidatePath(`/tenant/customers/${customerId}`);
  return { success: true };
}
