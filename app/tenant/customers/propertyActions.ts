'use server';

import { revalidatePath } from 'next/cache';
import { createAdminClient } from '@/lib/supabase/server';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { denyUnlessMembershipPermission } from '@/lib/tenant/assertMembershipPermission';
import type { Database } from '@/lib/supabase/database.types';
import {
  CUSTOMER_PROPERTY_SELECT,
  type CustomerPropertiesPatch,
  type CustomerPropertyVM,
} from '@/lib/tenant/customerPropertyPatch';
import { resolveAssignableServiceZoneId } from '@/lib/tenant/serviceZones';
import { savePropertyAccessCodes } from '@/lib/security/propertyAccessCodeCrypto';
import { parsePropertyAccessCodesFromForm } from '@/lib/tenant/propertyAccessCodes';
import {
  addressGeocodeIsCurrent,
  addressHasText,
  storedGeocodeSource,
} from '@/lib/geo/censusGeocode';
import { BLANK_PROPERTY_GEOCODE, PENDING_PROPERTY_GEOCODE } from '@/lib/geo/propertyGeocodePatch';
import { savePropertyGeocode } from '@/lib/geo/savePropertyGeocode';
import { normalizeCommunityName } from '@/lib/tenant/communityName';
import { parseRequiredCrewSize } from '@/lib/schedule/crewSize';
import { bindSubscriptionToOriginalProperty } from '@/lib/billing/applySubscriptionCoverage';
import { propertyIdToBind } from '@/lib/billing/subscriptionCoverage';
import { loadTenantSegmentCapabilities } from '@/lib/tenant/loadTenantServiceSegment';
import {
  defaultPropertyKind,
  propertyKindWriteError,
  resolvePropertyKindWrite,
} from '@/lib/tenant/serviceSegment';

export interface PropertyFormState {
  error?: string;
  success?: boolean;
  propertiesPatch?: CustomerPropertiesPatch;
}

const KINDS = new Set<Database['public']['Enums']['customer_property_kind']>([
  'residential',
  'commercial',
  'short_term_rental',
  'other',
]);

function normalizeKind(
  raw: string,
  fallback: Database['public']['Enums']['customer_property_kind'],
): Database['public']['Enums']['customer_property_kind'] {
  return KINDS.has(raw as Database['public']['Enums']['customer_property_kind'])
    ? (raw as Database['public']['Enums']['customer_property_kind'])
    : fallback;
}

async function revalidateCustomerPaths(customerId: string) {
  revalidatePath('/tenant/customers', 'page');
  revalidatePath(`/tenant/customers/${customerId}`, 'page');
  revalidatePath('/tenant/quotes', 'page');
  revalidatePath('/tenant/schedule', 'page');
}

export async function addCustomerProperty(
  _prev: PropertyFormState,
  formData: FormData,
): Promise<PropertyFormState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const customerId = String(formData.get('customer_id') ?? '').trim();
  const label = String(formData.get('label') ?? '').trim();
  const postedKind = String(formData.get('property_kind') ?? '').trim();
  const line1 = String(formData.get('address_line1') ?? '').trim();
  const line2 = String(formData.get('address_line2') ?? '').trim();
  const city = String(formData.get('city') ?? '').trim();
  const state = String(formData.get('state') ?? '').trim();
  const postal = String(formData.get('postal_code') ?? '').trim();
  const siteNotes = String(formData.get('site_notes') ?? '').trim();
  const communityName = normalizeCommunityName(String(formData.get('community_name') ?? ''));
  const buildingName = String(formData.get('building_name') ?? '').trim() || null;
  const address = { line1, city, state, postalCode: postal };
  const wantPrimary = String(formData.get('set_primary') ?? '') === 'on';
  const rawZoneId = String(formData.get('service_zone_id') ?? '').trim();
  const crewSize = parseRequiredCrewSize(formData.get('required_crew_size'));
  if (!crewSize.ok) return { error: crewSize.error };

  if (!slug || !customerId) {
    return { error: 'Workspace and customer are required.' };
  }

  const membership = await requireTenantPortalAccess(slug, `/customers/${customerId}`);
  const denied = await denyUnlessMembershipPermission(membership, 'customers.manage');
  if (denied) return { error: denied };
  const admin = createAdminClient();
  const capabilities = await loadTenantSegmentCapabilities(admin, membership.tenantId);
  const kind = normalizeKind(postedKind, defaultPropertyKind(capabilities));
  const kindError = propertyKindWriteError(capabilities, kind);
  if (kindError) return { error: kindError };

  const zoneResolved = await resolveAssignableServiceZoneId(admin, membership.tenantId, rawZoneId);
  if (zoneResolved.error) {
    return { error: zoneResolved.error };
  }

  const { data: cust, error: ce } = await admin
    .from('customers')
    .select('id')
    .eq('id', customerId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();

  if (ce || !cust) {
    return { error: 'Customer not found in this workspace.' };
  }

  const { data: existingProperties } = await admin
    .from('tenant_customer_properties')
    .select('id')
    .eq('customer_id', customerId)
    .eq('tenant_id', membership.tenantId);
  const count = existingProperties?.length ?? 0;

  const isFirst = (count ?? 0) === 0;
  const makePrimary = isFirst || wantPrimary;

  if (makePrimary) {
    await admin
      .from('tenant_customer_properties')
      .update({ is_primary: false })
      .eq('customer_id', customerId)
      .eq('tenant_id', membership.tenantId);
  }

  const ins = await admin
    .from('tenant_customer_properties')
    .insert({
      tenant_id: membership.tenantId,
      customer_id: customerId,
      label: label || null,
      property_kind: kind,
      address_line1: line1 || null,
      address_line2: line2 || null,
      city: city || null,
      state: state || null,
      postal_code: postal || null,
      site_notes: siteNotes || null,
      community_name: communityName,
      building_name: buildingName,
      ...(addressHasText(address) ? PENDING_PROPERTY_GEOCODE : BLANK_PROPERTY_GEOCODE),
      service_zone_id: zoneResolved.zoneId,
      required_crew_size: crewSize.size,
      is_primary: makePrimary,
    })
    .select(CUSTOMER_PROPERTY_SELECT)
    .single();

  if (ins.error || !ins.data) {
    return { error: ins.error?.message ?? 'Could not add location.' };
  }

  const geocoded = await savePropertyGeocode(admin, {
    tenantId: membership.tenantId,
    propertyId: ins.data.id,
    address,
  });
  const savedProperty = geocoded ? { ...ins.data, ...geocoded } : ins.data;

  const originalPropertyId = propertyIdToBind(
    (existingProperties ?? []).map((row) => row.id),
    ins.data.id,
  );
  if (originalPropertyId) {
    await bindSubscriptionToOriginalProperty(admin, {
      tenantId: membership.tenantId,
      customerId,
      originalPropertyId,
    });
  }

  if (formData.get('save_access_codes') === '1') {
    const savedCodes = await savePropertyAccessCodes(
      admin,
      membership.tenantId,
      ins.data.id,
      parsePropertyAccessCodesFromForm(formData),
    );
    if (!savedCodes.ok) return { error: savedCodes.error };
  }

  await revalidateCustomerPaths(customerId);
  return {
    success: true,
    propertiesPatch: {
      op: 'add',
      property: savedProperty as CustomerPropertyVM,
    },
  };
}

export async function updateCustomerProperty(
  _prev: PropertyFormState,
  formData: FormData,
): Promise<PropertyFormState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const customerId = String(formData.get('customer_id') ?? '').trim();
  const propertyId = String(formData.get('property_id') ?? '').trim();
  const label = String(formData.get('label') ?? '').trim();
  const postedKind = String(formData.get('property_kind') ?? '').trim();
  const line1 = String(formData.get('address_line1') ?? '').trim();
  const line2 = String(formData.get('address_line2') ?? '').trim();
  const city = String(formData.get('city') ?? '').trim();
  const state = String(formData.get('state') ?? '').trim();
  const postal = String(formData.get('postal_code') ?? '').trim();
  const siteNotes = String(formData.get('site_notes') ?? '').trim();
  const communityName = normalizeCommunityName(String(formData.get('community_name') ?? ''));
  const buildingName = String(formData.get('building_name') ?? '').trim() || null;
  const rawZoneId = String(formData.get('service_zone_id') ?? '').trim();
  const crewSize = parseRequiredCrewSize(formData.get('required_crew_size'));
  if (!crewSize.ok) return { error: crewSize.error };

  if (!slug || !customerId || !propertyId) {
    return { error: 'Workspace, customer, and property are required.' };
  }

  const membership = await requireTenantPortalAccess(slug, `/customers/${customerId}`);
  const denied = await denyUnlessMembershipPermission(membership, 'customers.manage');
  if (denied) return { error: denied };
  const admin = createAdminClient();

  const { data: row, error: fe } = await admin
    .from('tenant_customer_properties')
    .select(
      'id, property_kind, service_zone_id, address_line1, city, state, postal_code, latitude, longitude, geocode_status, geocode_source, geocode_accuracy, geocoded_at, geocode_reason',
    )
    .eq('id', propertyId)
    .eq('customer_id', customerId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();

  if (fe || !row) {
    return { error: 'Property not found for this customer.' };
  }

  const capabilities = await loadTenantSegmentCapabilities(admin, membership.tenantId);
  const kind = normalizeKind(postedKind, defaultPropertyKind(capabilities));
  const resolvedKind = resolvePropertyKindWrite({
    capabilities,
    postedKind: kind,
    existingKind: row.property_kind,
    explicitChange: String(formData.get('property_kind_explicit') ?? '') === '1',
  });
  if (!resolvedKind.ok) return { error: resolvedKind.error };
  const kindToSave = resolvedKind.kind;

  const address = { line1, city, state, postalCode: postal };
  const previous = {
    line1: row.address_line1,
    city: row.city,
    state: row.state,
    postalCode: row.postal_code,
    latitude: row.latitude,
    longitude: row.longitude,
    geocodeStatus: row.geocode_status,
    geocodeSource: storedGeocodeSource(row.geocode_source),
    geocodeAccuracy: row.geocode_accuracy,
    geocodedAt: row.geocoded_at,
    reason: row.geocode_reason,
  };
  const keepGeocode = addressGeocodeIsCurrent(address, previous);

  const zoneResolved = await resolveAssignableServiceZoneId(admin, membership.tenantId, rawZoneId, {
    allowInactiveIfCurrent: row.service_zone_id,
  });
  if (zoneResolved.error) {
    return { error: zoneResolved.error };
  }

  const upd = await admin
    .from('tenant_customer_properties')
    .update({
      label: label || null,
      property_kind: kindToSave,
      address_line1: line1 || null,
      address_line2: line2 || null,
      city: city || null,
      state: state || null,
      postal_code: postal || null,
      site_notes: siteNotes || null,
      community_name: communityName,
      building_name: buildingName,
      ...(keepGeocode
        ? {}
        : addressHasText(address)
          ? PENDING_PROPERTY_GEOCODE
          : BLANK_PROPERTY_GEOCODE),
      service_zone_id: zoneResolved.zoneId,
      required_crew_size: crewSize.size,
    })
    .eq('id', propertyId)
    .eq('tenant_id', membership.tenantId)
    .select(CUSTOMER_PROPERTY_SELECT)
    .single();

  if (upd.error || !upd.data) {
    return { error: upd.error?.message ?? 'Could not update location.' };
  }

  const geocoded = keepGeocode
    ? null
    : await savePropertyGeocode(admin, {
        tenantId: membership.tenantId,
        propertyId,
        address,
        previous,
      });
  const savedProperty = geocoded ? { ...upd.data, ...geocoded } : upd.data;

  if (formData.get('save_access_codes') === '1') {
    const savedCodes = await savePropertyAccessCodes(
      admin,
      membership.tenantId,
      propertyId,
      parsePropertyAccessCodesFromForm(formData),
    );
    if (!savedCodes.ok) return { error: savedCodes.error };
  }

  await revalidateCustomerPaths(customerId);
  return {
    success: true,
    propertiesPatch: {
      op: 'update',
      property: savedProperty as CustomerPropertyVM,
    },
  };
}

export async function setPrimaryCustomerProperty(
  _prev: PropertyFormState,
  formData: FormData,
): Promise<PropertyFormState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const customerId = String(formData.get('customer_id') ?? '').trim();
  const propertyId = String(formData.get('property_id') ?? '').trim();

  if (!slug || !customerId || !propertyId) {
    return { error: 'Missing fields.' };
  }

  const membership = await requireTenantPortalAccess(slug, `/customers/${customerId}`);
  const denied = await denyUnlessMembershipPermission(membership, 'customers.manage');
  if (denied) return { error: denied };
  const admin = createAdminClient();

  const { data: row, error: fe } = await admin
    .from('tenant_customer_properties')
    .select('id')
    .eq('id', propertyId)
    .eq('customer_id', customerId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();

  if (fe || !row) {
    return { error: 'Property not found.' };
  }

  await admin
    .from('tenant_customer_properties')
    .update({ is_primary: false })
    .eq('customer_id', customerId)
    .eq('tenant_id', membership.tenantId);

  const pu = await admin
    .from('tenant_customer_properties')
    .update({ is_primary: true })
    .eq('id', propertyId)
    .eq('tenant_id', membership.tenantId);

  if (pu.error) {
    return { error: pu.error.message };
  }

  await revalidateCustomerPaths(customerId);
  return {
    success: true,
    propertiesPatch: { op: 'setPrimary', primaryPropertyId: propertyId },
  };
}

export async function deleteCustomerProperty(
  _prev: PropertyFormState,
  formData: FormData,
): Promise<PropertyFormState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const customerId = String(formData.get('customer_id') ?? '').trim();
  const propertyId = String(formData.get('property_id') ?? '').trim();

  if (!slug || !customerId || !propertyId) {
    return { error: 'Missing fields.' };
  }

  const membership = await requireTenantPortalAccess(slug, `/customers/${customerId}`);
  const denied = await denyUnlessMembershipPermission(membership, 'customers.manage');
  if (denied) return { error: denied };
  const admin = createAdminClient();

  const { data: victim, error: fe } = await admin
    .from('tenant_customer_properties')
    .select('id, is_primary')
    .eq('id', propertyId)
    .eq('customer_id', customerId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();

  if (fe || !victim) {
    return { error: 'Property not found.' };
  }

  const del = await admin
    .from('tenant_customer_properties')
    .delete()
    .eq('id', propertyId)
    .eq('tenant_id', membership.tenantId);

  if (del.error) {
    return { error: del.error.message };
  }

  let nextPrimaryId: string | null = null;
  if (victim.is_primary) {
    const { data: nextPrimary } = await admin
      .from('tenant_customer_properties')
      .select('id')
      .eq('customer_id', customerId)
      .eq('tenant_id', membership.tenantId)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();

    if (nextPrimary?.id) {
      nextPrimaryId = nextPrimary.id;
      await admin
        .from('tenant_customer_properties')
        .update({ is_primary: true })
        .eq('id', nextPrimary.id)
        .eq('tenant_id', membership.tenantId);
    }
  }

  await revalidateCustomerPaths(customerId);
  return {
    success: true,
    propertiesPatch: {
      op: 'delete',
      propertyId,
      primaryPropertyId: nextPrimaryId,
    },
  };
}
