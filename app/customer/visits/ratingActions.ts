'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requirePortalAccess } from '@/lib/auth/portalAccess';
import { getCustomerPortalContext } from '@/lib/customer/customerContext';
import { createAdminClient } from '@/lib/supabase/server';
import { saveVisitRating } from '@/lib/visits/saveVisitRating';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function saveCustomerVisitRatingAction(formData: FormData): Promise<void> {
  const auth = await requirePortalAccess('customer', '/visits');
  const ctx = await getCustomerPortalContext(auth.user.id);
  if (!ctx?.customerIds.length) redirect('/access-denied?reason=no_customer_profile');

  const visitId = String(formData.get('visit_id') ?? '').trim();
  if (!UUID_RE.test(visitId)) redirect('/visits?tab=past&rated=invalid');

  const admin = createAdminClient();
  const { data: visit } = await admin
    .from('tenant_scheduled_visits')
    .select('id, tenant_id, customer_id')
    .eq('id', visitId)
    .in('customer_id', ctx.customerIds)
    .maybeSingle();
  if (!visit) redirect('/visits?tab=past&rated=invalid');

  const saved = await saveVisitRating(admin, {
    tenantId: visit.tenant_id,
    visitId: visit.id,
    customerId: visit.customer_id,
    stars: formData.get('stars'),
    comment: String(formData.get('comment') ?? ''),
    source: 'portal',
  });
  revalidatePath('/visits');
  redirect(saved.ok ? '/visits?tab=past&rated=saved' : `/visits?tab=past&rated=${saved.reason}`);
}
