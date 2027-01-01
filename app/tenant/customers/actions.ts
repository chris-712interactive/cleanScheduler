'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { createAdminClient } from '@/lib/supabase/server';
import { isMissingColumnError } from '@/lib/supabase/optionalColumn';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { denyUnlessMembershipPermission } from '@/lib/tenant/assertMembershipPermission';
import { addressHasText } from '@/lib/geo/censusGeocode';
import { BLANK_PROPERTY_GEOCODE, PENDING_PROPERTY_GEOCODE } from '@/lib/geo/propertyGeocodePatch';
import { savePropertyGeocode } from '@/lib/geo/savePropertyGeocode';
import { normalizeCommunityName } from '@/lib/tenant/communityName';
import { sanitizeConsultationNotes } from '@/lib/visits/consultationNotes';
import { getAuthContext } from '@/lib/auth/session';
import { assertMeteredLimit, isLimitExceededError } from '@/lib/billing/checkLimit';
import type { Tables } from '@/lib/supabase/database.types';
import { syncedFullNameFromParts } from '@/lib/tenant/customerIdentityName';
import { parseCustomerPreferredPaymentMethod } from '@/lib/tenant/customerBillingPreference';
import type { TenantPaymentMethod } from '@/lib/tenant/operationalSettings';
import { ensureCustomerPortalInvite } from '@/lib/tenant/customerPortalInvite';
import {
  buildCustomerEditSnapshot,
  type CustomerEditSnapshot,
} from '@/lib/tenant/customerEditSnapshot';
import { attributeRefereeByReferrerCustomer } from '@/lib/referrals/referralAttribution';
import { resolveTenantCustomerIdByEmail } from '@/lib/referrals/loadCustomerReferralAttribution';
import { tenantReferralsNavEnabled } from '@/lib/referrals/tenantReferralsNav';
import { resolveAssignableServiceZoneId } from '@/lib/tenant/serviceZones';
import { defaultPropertyKindForTenant } from '@/lib/tenant/loadTenantServiceSegment';

export interface CustomerFormState {
  error?: string;
  success?: boolean;
  limitExceeded?: boolean;
  customerSnapshot?: CustomerEditSnapshot;
}

function normalizeContactMethod(
  raw: string,
): Tables<'tenant_customer_profiles'>['preferred_contact_method'] {
  if (raw === 'email' || raw === 'phone' || raw === 'sms') return raw;
  return null;
}

export async function createTenantCustomer(
  _prev: CustomerFormState,
  formData: FormData,
): Promise<CustomerFormState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const firstName = String(formData.get('first_name') ?? '').trim();
  const lastName = String(formData.get('last_name') ?? '').trim();
  const email = String(formData.get('email') ?? '')
    .trim()
    .toLowerCase();
  const phone = String(formData.get('phone') ?? '').trim();
  const companyName = String(formData.get('company_name') ?? '').trim();
  const serviceAddressLine1 = String(formData.get('service_address_line1') ?? '').trim();
  const serviceAddressLine2 = String(formData.get('service_address_line2') ?? '').trim();
  const serviceCity = String(formData.get('service_city') ?? '').trim();
  const serviceState = String(formData.get('service_state') ?? '').trim();
  const servicePostalCode = String(formData.get('service_postal_code') ?? '').trim();
  const rawServiceZoneId = String(formData.get('service_zone_id') ?? '').trim();
  const preferredContactMethod = normalizeContactMethod(
    String(formData.get('preferred_contact_method') ?? '').trim(),
  );
  const preferredPaymentMethod =
    parseCustomerPreferredPaymentMethod(String(formData.get('preferred_payment_method') ?? '')) ??
    'card';
  const internalNotes = String(formData.get('internal_notes') ?? '').trim();
  const fieldNotes = sanitizeConsultationNotes(String(formData.get('field_notes') ?? ''));
  const communityName = normalizeCommunityName(String(formData.get('community_name') ?? ''));
  const marketingEmailOptIn = formData.get('marketing_email_opt_in') === 'on';
  const reviewRequestsOptOut = formData.get('review_requests_opt_out') === 'on';
  const referrerEmail = String(formData.get('referrer_email') ?? '')
    .trim()
    .toLowerCase();

  if (!slug || !firstName) {
    return { error: 'Workspace and customer first name are required.' };
  }

  const fullNameSynced = syncedFullNameFromParts(firstName, lastName);

  const membership = await requireTenantPortalAccess(slug, '/customers/new');
  const denied = await denyUnlessMembershipPermission(membership, 'customers.manage');
  if (denied) return { error: denied };

  const admin = createAdminClient();

  const zoneResolved = await resolveAssignableServiceZoneId(
    admin,
    membership.tenantId,
    rawServiceZoneId,
  );
  if (zoneResolved.error) {
    return { error: zoneResolved.error };
  }

  try {
    await assertMeteredLimit(admin, membership.tenantId, 'maxActiveCustomers', 1);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Plan limit reached.';
    return { error: message, limitExceeded: isLimitExceededError(error) };
  }

  const identityInsert = await admin
    .from('customer_identities')
    .insert({
      email: email || null,
      first_name: firstName,
      last_name: lastName || null,
      full_name: fullNameSynced,
      phone: phone || null,
    })
    .select('id')
    .single();

  if (identityInsert.error || !identityInsert.data) {
    return { error: identityInsert.error?.message ?? 'Could not create customer.' };
  }

  const identityId = identityInsert.data.id as string;

  const customerInsert = await admin
    .from('customers')
    .insert({
      tenant_id: membership.tenantId,
      customer_identity_id: identityId,
      status: 'active',
    })
    .select('id')
    .single();

  if (customerInsert.error || !customerInsert.data) {
    await admin.from('customer_identities').delete().eq('id', identityId);
    return { error: customerInsert.error?.message ?? 'Could not link customer to workspace.' };
  }

  const customerId = customerInsert.data.id as string;

  const linkInsert = await admin.from('customer_tenant_links').insert({
    customer_identity_id: identityId,
    tenant_id: membership.tenantId,
    customer_id: customerId,
    is_primary: true,
  });

  if (linkInsert.error) {
    await admin.from('customers').delete().eq('id', customerId);
    await admin.from('customer_identities').delete().eq('id', identityId);
    return { error: linkInsert.error.message };
  }

  const createdProfile = {
    tenant_id: membership.tenantId,
    customer_id: customerId,
    company_name: companyName || null,
    preferred_contact_method: preferredContactMethod,
    preferred_payment_method: preferredPaymentMethod,
    internal_notes: internalNotes || null,
    field_notes: fieldNotes || null,
    marketing_email_opt_in: marketingEmailOptIn,
    review_requests_opt_out: reviewRequestsOptOut,
  };
  let profileInsert = await admin.from('tenant_customer_profiles').insert(createdProfile);
  if (profileInsert.error && isMissingColumnError(profileInsert.error, 'review_requests_opt_out')) {
    const { review_requests_opt_out: omittedOptOut, ...legacy } = createdProfile;
    void omittedOptOut;
    profileInsert = await admin.from('tenant_customer_profiles').insert(legacy);
  }

  if (profileInsert.error) {
    await admin.from('customer_tenant_links').delete().eq('customer_id', customerId);
    await admin.from('customers').delete().eq('id', customerId);
    await admin.from('customer_identities').delete().eq('id', identityId);
    return { error: profileInsert.error.message };
  }

  const serviceAddress = {
    line1: serviceAddressLine1,
    city: serviceCity,
    state: serviceState,
    postalCode: servicePostalCode,
  };
  const propertyKind = await defaultPropertyKindForTenant(admin, membership.tenantId);
  const propertyInsert = await admin
    .from('tenant_customer_properties')
    .insert({
      tenant_id: membership.tenantId,
      customer_id: customerId,
      label: 'Primary service location',
      property_kind: propertyKind,
      address_line1: serviceAddressLine1 || null,
      address_line2: serviceAddressLine2 || null,
      city: serviceCity || null,
      state: serviceState || null,
      postal_code: servicePostalCode || null,
      community_name: communityName,
      ...(addressHasText(serviceAddress) ? PENDING_PROPERTY_GEOCODE : BLANK_PROPERTY_GEOCODE),
      service_zone_id: zoneResolved.zoneId,
      is_primary: true,
    })
    .select('id')
    .single();

  if (propertyInsert.error || !propertyInsert.data) {
    await admin.from('tenant_customer_profiles').delete().eq('customer_id', customerId);
    await admin.from('customer_tenant_links').delete().eq('customer_id', customerId);
    await admin.from('customers').delete().eq('id', customerId);
    await admin.from('customer_identities').delete().eq('id', identityId);
    return { error: propertyInsert.error?.message ?? 'Could not save the service address.' };
  }

  await savePropertyGeocode(admin, {
    tenantId: membership.tenantId,
    propertyId: propertyInsert.data.id,
    address: serviceAddress,
  });

  if (email) {
    const auth = await getAuthContext();
    const invite = await ensureCustomerPortalInvite({
      admin,
      tenantId: membership.tenantId,
      customerId,
      invitedByUserId: auth?.user.id ?? null,
      sendEmail: true,
    });
    if (!invite.ok) {
      console.warn('[createTenantCustomer] Portal invite not sent:', invite.error);
    }
  }

  if (referrerEmail) {
    const referralsEnabled = await tenantReferralsNavEnabled(admin, membership.tenantId);
    if (referralsEnabled) {
      const resolved = await resolveTenantCustomerIdByEmail(
        admin,
        membership.tenantId,
        referrerEmail,
      );
      if (resolved.ok) {
        const attribution = await attributeRefereeByReferrerCustomer(admin, {
          tenantId: membership.tenantId,
          refereeCustomerId: customerId,
          referrerCustomerId: resolved.customerId,
          referrerDisplayName: resolved.displayName,
        });
        if (!attribution.ok) {
          console.warn('[createTenantCustomer] Referral attribution failed:', attribution.error);
        } else {
          revalidatePath('/referrals', 'page');
        }
      } else {
        console.warn('[createTenantCustomer] Referrer lookup failed:', resolved.error);
      }
    }
  }

  revalidatePath('/tenant', 'page');
  revalidatePath('/tenant/customers', 'page');
  revalidatePath('/tenant/customers/new', 'page');
  redirect(`/customers/${customerId}`);
}

export async function updateTenantCustomer(
  _prev: CustomerFormState,
  formData: FormData,
): Promise<CustomerFormState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const customerId = String(formData.get('customer_id') ?? '').trim();
  const firstName = String(formData.get('first_name') ?? '').trim();
  const lastName = String(formData.get('last_name') ?? '').trim();
  const email = String(formData.get('email') ?? '')
    .trim()
    .toLowerCase();
  const phone = String(formData.get('phone') ?? '').trim();
  const status = String(formData.get('status') ?? 'active').trim();
  const companyName = String(formData.get('company_name') ?? '').trim();
  const preferredContactMethod = normalizeContactMethod(
    String(formData.get('preferred_contact_method') ?? '').trim(),
  );
  const preferredPaymentMethod =
    parseCustomerPreferredPaymentMethod(String(formData.get('preferred_payment_method') ?? '')) ??
    'card';
  const internalNotes = String(formData.get('internal_notes') ?? '').trim();
  const fieldNotes = sanitizeConsultationNotes(String(formData.get('field_notes') ?? ''));
  const marketingEmailOptIn = formData.get('marketing_email_opt_in') === 'on';
  const reviewRequestsOptOut = formData.get('review_requests_opt_out') === 'on';

  if (!slug || !customerId || !firstName) {
    return { error: 'Workspace, customer, and first name are required.' };
  }

  const fullNameSynced = syncedFullNameFromParts(firstName, lastName);

  const membership = await requireTenantPortalAccess(slug, `/customers/${customerId}`);
  const denied = await denyUnlessMembershipPermission(membership, 'customers.manage');
  if (denied) return { error: denied };

  const admin = createAdminClient();
  const { data: row, error: fetchError } = await admin
    .from('customers')
    .select('id, customer_identity_id')
    .eq('id', customerId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();

  if (fetchError || !row) {
    return { error: 'Customer not found in this workspace.' };
  }

  const identityUpdate = await admin
    .from('customer_identities')
    .update({
      first_name: firstName,
      last_name: lastName || null,
      full_name: fullNameSynced,
      email: email || null,
      phone: phone || null,
    })
    .eq('id', row.customer_identity_id);

  if (identityUpdate.error) {
    return { error: identityUpdate.error.message };
  }

  const statusNorm = status === 'inactive' ? 'inactive' : 'active';
  const customerUpdate = await admin
    .from('customers')
    .update({ status: statusNorm })
    .eq('id', customerId);

  if (customerUpdate.error) {
    return { error: customerUpdate.error.message };
  }

  const profilePayload = {
    tenant_id: membership.tenantId,
    customer_id: customerId,
    company_name: companyName || null,
    preferred_contact_method: preferredContactMethod,
    preferred_payment_method: preferredPaymentMethod as TenantPaymentMethod,
    internal_notes: internalNotes || null,
    field_notes: fieldNotes || null,
    marketing_email_opt_in: marketingEmailOptIn,
    review_requests_opt_out: reviewRequestsOptOut,
  };
  let profileUpsert = await admin
    .from('tenant_customer_profiles')
    .upsert(profilePayload, { onConflict: 'customer_id' });
  if (profileUpsert.error && isMissingColumnError(profileUpsert.error, 'review_requests_opt_out')) {
    const { review_requests_opt_out: omittedOptOut, ...legacy } = profilePayload;
    void omittedOptOut;
    profileUpsert = await admin
      .from('tenant_customer_profiles')
      .upsert(legacy, { onConflict: 'customer_id' });
  }

  if (profileUpsert.error) {
    return { error: profileUpsert.error.message };
  }

  revalidatePath('/tenant/customers', 'page');
  revalidatePath(`/tenant/customers/${customerId}`, 'page');
  return {
    success: true,
    customerSnapshot: buildCustomerEditSnapshot({
      customerId,
      firstName,
      lastName,
      email,
      phone,
      status: statusNorm,
      companyName,
      preferredContactMethod: preferredContactMethod ?? '',
      preferredPaymentMethod,
      internalNotes,
      fieldNotes,
      marketingEmailOptIn,
      reviewRequestsOptOut,
    }),
  };
}
