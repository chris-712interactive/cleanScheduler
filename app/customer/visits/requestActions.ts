'use server';

import { revalidatePath, revalidateTag } from 'next/cache';
import { redirect } from 'next/navigation';
import { requirePortalAccess } from '@/lib/auth/portalAccess';
import { getCustomerPortalContext } from '@/lib/customer/customerContext';
import {
  createCustomerPortalRequest,
  isCustomerPortalChangeField,
  isCustomerPortalRequestKind,
} from '@/lib/customer/customerPortalRequests';
import { loadCustomerCleaningCtas } from '@/lib/customer/customerInstantBookingCta';
import { formatVisitWhenRange } from '@/lib/datetime/formatInTimeZone';
import { createAdminClient } from '@/lib/supabase/server';
import { formatPropertyAddressLine } from '@/lib/tenant/formatPropertyAddress';
import { tenantNavBadgesTag } from '@/lib/portal/cacheTags';
import { consumeRateLimit } from '@/lib/mcp/rateLimit';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type CustomerPortalRequestFormState = { error?: string };

function trimField(formData: FormData, name: string, max: number): string {
  return String(formData.get(name) ?? '')
    .trim()
    .slice(0, max);
}

export async function submitCustomerPortalRequestAction(
  _prev: CustomerPortalRequestFormState,
  formData: FormData,
): Promise<CustomerPortalRequestFormState> {
  const auth = await requirePortalAccess('customer', '/visits');
  const ctx = await getCustomerPortalContext(auth.user.id);
  if (!ctx) redirect('/access-denied?reason=no_customer_profile');

  const kindRaw = trimField(formData, 'kind', 40);
  if (!isCustomerPortalRequestKind(kindRaw)) {
    return { error: 'Choose a request type.' };
  }

  const customerId = trimField(formData, 'customer_id', 40);
  const link = ctx.links.find((row) => row.customerId === customerId);
  if (!link) {
    return { error: 'Pick a cleaning company linked to this login.' };
  }

  const details = trimField(formData, 'details', 4000);
  const admin = createAdminClient();
  const limit = await consumeRateLimit(admin, {
    scope: 'customer_portal_request',
    key: link.customerId,
    limit: 8,
    windowSeconds: 600,
  });
  if (limit !== 'ok') {
    return { error: 'Please wait a few minutes before sending another request.' };
  }

  if (kindRaw === 'cleaning') {
    const ctas = await loadCustomerCleaningCtas(admin, [link], auth.user.id);
    if (ctas[0]?.mode === 'instant') {
      return {
        error: 'This company uses instant booking. Book the cleaning from the booking page.',
      };
    }
    const propertyId = trimField(formData, 'property_id', 40);
    if (!UUID_RE.test(propertyId)) {
      return { error: 'Pick a property.' };
    }
    const { data: property } = await admin
      .from('tenant_customer_properties')
      .select(
        'id, customer_id, tenant_id, label, address_line1, address_line2, city, state, postal_code',
      )
      .eq('id', propertyId)
      .eq('customer_id', link.customerId)
      .eq('tenant_id', link.tenantId)
      .maybeSingle();
    if (!property) {
      return { error: 'Pick a property on your account.' };
    }
    const serviceLabel = trimField(formData, 'service_label', 200);
    const preferredDates = trimField(formData, 'preferred_dates', 500);
    if (!serviceLabel) return { error: 'Enter the service you want.' };
    if (!preferredDates) return { error: 'Enter preferred days or dates.' };

    const created = await createCustomerPortalRequest(admin, {
      tenantId: link.tenantId,
      customerId: link.customerId,
      userId: auth.user.id,
      kind: 'cleaning',
      propertyId: property.id,
      serviceLabel,
      preferredDates,
      details,
      propertyLabel: formatPropertyAddressLine(property) || property.label,
    });
    if ('error' in created) return created;
    revalidatePath('/visits');
    revalidatePath('/messages');
    revalidateTag(tenantNavBadgesTag(link.tenantId), 'max');
    redirect(`/messages/${created.threadId}`);
  }

  if (kindRaw === 'cancel') {
    const visitId = trimField(formData, 'visit_id', 40);
    if (!UUID_RE.test(visitId)) return { error: 'Pick a visit to cancel.' };
    const { data: visit } = await admin
      .from('tenant_scheduled_visits')
      .select(
        'id, customer_id, tenant_id, status, checked_in_at, starts_at, ends_at, title, tenants:tenants!inner ( timezone )',
      )
      .eq('id', visitId)
      .maybeSingle();
    if (!visit || visit.customer_id !== link.customerId || visit.tenant_id !== link.tenantId) {
      return { error: 'That visit is not on your account.' };
    }
    if (visit.status !== 'scheduled' || visit.checked_in_at) {
      return { error: 'That visit can no longer be cancelled from the portal.' };
    }
    if (new Date(visit.starts_at).getTime() < Date.now()) {
      return { error: 'That visit is in the past.' };
    }
    if (!details) return { error: 'Tell your provider why you want to cancel.' };
    const tenant = visit.tenants as { timezone: string } | null;
    const created = await createCustomerPortalRequest(admin, {
      tenantId: link.tenantId,
      customerId: link.customerId,
      userId: auth.user.id,
      kind: 'cancel',
      visitId: visit.id,
      details,
      visitWhen: `${visit.title || 'Visit'} · ${formatVisitWhenRange(visit.starts_at, visit.ends_at, tenant?.timezone)}`,
    });
    if ('error' in created) return created;
    revalidatePath('/visits');
    revalidatePath('/messages');
    revalidateTag(tenantNavBadgesTag(link.tenantId), 'max');
    redirect(`/messages/${created.threadId}`);
  }

  const changeFieldRaw = trimField(formData, 'change_field', 40);
  const changeField = isCustomerPortalChangeField(changeFieldRaw) ? changeFieldRaw : 'other';
  if (!details) return { error: 'Describe the change you need.' };

  let propertyId: string | null = null;
  let propertyLabel: string | null = null;
  if (kindRaw === 'property_change') {
    const rawProperty = trimField(formData, 'property_id', 40);
    if (!UUID_RE.test(rawProperty)) return { error: 'Pick a property.' };
    const { data: property } = await admin
      .from('tenant_customer_properties')
      .select(
        'id, customer_id, tenant_id, label, address_line1, address_line2, city, state, postal_code',
      )
      .eq('id', rawProperty)
      .eq('customer_id', link.customerId)
      .eq('tenant_id', link.tenantId)
      .maybeSingle();
    if (!property) return { error: 'Pick a property on your account.' };
    propertyId = property.id;
    propertyLabel = formatPropertyAddressLine(property) || property.label;
  }

  const created = await createCustomerPortalRequest(admin, {
    tenantId: link.tenantId,
    customerId: link.customerId,
    userId: auth.user.id,
    kind: kindRaw,
    propertyId,
    changeField: kindRaw === 'profile_change' ? changeField : null,
    details,
    propertyLabel,
  });
  if ('error' in created) return created;
  revalidatePath('/settings');
  revalidatePath('/properties');
  revalidatePath('/messages');
  revalidateTag(tenantNavBadgesTag(link.tenantId), 'max');
  redirect(`/messages/${created.threadId}`);
}
