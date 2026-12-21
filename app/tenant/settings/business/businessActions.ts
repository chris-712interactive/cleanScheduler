'use server';

import { unstable_rethrow } from 'next/navigation';
import { createAdminClient } from '@/lib/supabase/server';
import {
  LOGO_FILE_EXTENSIONS,
  LOGO_MAX_BYTES,
  logoObjectPath,
  siblingObjectPaths,
  uploadFailureMessage,
  versionedPublicUrl,
} from '@/lib/images/imageFiles';
import { prepareWorkspaceLogo } from '@/lib/images/prepareUploadedImage';
import {
  resolveGeocodedPoint,
  storedGeocodeSource,
  type StoredGeocode,
} from '@/lib/geo/censusGeocode';
import {
  ADDRESS_GEOCODE_METADATA_COLUMNS,
  addressGeocodeColumnsFromResult,
  errorMissesAnyColumn,
  omitColumns,
  selectWithoutColumns,
} from '@/lib/geo/geocodeMetadata';
import { geocodeNotice } from '@/lib/geo/geocodeStatus';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { canManageTeamInvitesAndRoles } from '@/lib/tenant/employeePermissions';
import { parseTenantServiceSegment } from '@/lib/tenant/serviceSegment';
import {
  legacyWorkWeekFromSchedules,
  parseBrandColor,
  parseCustomerReviewUrl,
  parseTenantTimezone,
  parseWorkDaySchedulesFromForm,
  type TenantBusinessSnapshot,
} from '@/lib/tenant/tenantBusinessSettings';

export interface BusinessSettingsActionState {
  error?: string;
  success?: string;
  businessPatch?: Partial<TenantBusinessSnapshot>;
  geocodeMessage?: string | null;
}

async function requireBusinessSettingsAccess(slug: string) {
  const membership = await requireTenantPortalAccess(slug, '/settings/business');
  if (!canManageTeamInvitesAndRoles(membership.role)) {
    throw new Error('You do not have permission to change business settings.');
  }
  return membership;
}

export async function updateBusinessProfileAction(
  _prev: BusinessSettingsActionState,
  formData: FormData,
): Promise<BusinessSettingsActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  if (!slug) return { error: 'Workspace is required.' };

  try {
    const membership = await requireBusinessSettingsAccess(slug);
    const name = String(formData.get('name') ?? '').trim();
    if (!name || name.length > 120) {
      return { error: 'Enter a business name (max 120 characters).' };
    }

    const businessEmail = String(formData.get('business_email') ?? '').trim();
    const businessPhone = String(formData.get('business_phone') ?? '').trim();
    const timezone = parseTenantTimezone(String(formData.get('timezone') ?? ''));
    const reviewUrlParsed = parseCustomerReviewUrl(
      String(formData.get('customer_review_url') ?? ''),
    );
    if (reviewUrlParsed === undefined) {
      return { error: 'Review link must be a valid https:// URL (or leave blank).' };
    }

    const admin = createAdminClient();
    const { error } = await admin
      .from('tenants')
      .update({
        name,
        business_email: businessEmail || null,
        business_phone: businessPhone || null,
        timezone,
        customer_review_url: reviewUrlParsed,
        updated_at: new Date().toISOString(),
      })
      .eq('id', membership.tenantId);

    if (error) return { error: error.message };
    return {
      success: 'Business profile saved.',
      businessPatch: {
        name,
        businessEmail,
        businessPhone,
        timezone,
        customerReviewUrl: reviewUrlParsed ?? '',
      },
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Could not save business profile.' };
  }
}

export async function updateWorkWeekAction(
  _prev: BusinessSettingsActionState,
  formData: FormData,
): Promise<BusinessSettingsActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  if (!slug) return { error: 'Workspace is required.' };

  try {
    const membership = await requireBusinessSettingsAccess(slug);
    const parsed = parseWorkDaySchedulesFromForm(formData);
    if (!parsed.ok) return { error: parsed.error };
    const hours = legacyWorkWeekFromSchedules(parsed.days);

    const admin = createAdminClient();
    const { error } = await admin
      .from('tenants')
      .update({
        work_week_days: hours.workWeekDays,
        work_day_start: hours.workDayStart,
        work_day_end: hours.workDayEnd,
        work_day_hours: hours.workDayHours,
        updated_at: new Date().toISOString(),
      })
      .eq('id', membership.tenantId);

    if (error) return { error: error.message };
    return {
      success: 'Hours of operation saved.',
      businessPatch: {
        workWeekDays: hours.workWeekDays,
        workDayStart: hours.workDayStart,
        workDayEnd: hours.workDayEnd,
        workDays: parsed.days,
      },
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Could not save work week.' };
  }
}

export async function updateBrandingAction(
  _prev: BusinessSettingsActionState,
  formData: FormData,
): Promise<BusinessSettingsActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  if (!slug) return { error: 'Workspace is required.' };

  try {
    const membership = await requireBusinessSettingsAccess(slug);
    const brandColor = parseBrandColor(String(formData.get('brand_color') ?? ''));
    if (!brandColor) {
      return { error: 'Enter a hex code or RGB value, such as #0D9488 or rgb(13, 148, 136).' };
    }

    const admin = createAdminClient();
    const { error } = await admin
      .from('tenants')
      .update({
        brand_color: brandColor,
        updated_at: new Date().toISOString(),
      })
      .eq('id', membership.tenantId);

    if (error) return { error: error.message };
    return {
      success: 'Branding saved.',
      businessPatch: { brandColor },
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Could not save branding.' };
  }
}

export async function uploadTenantLogoAction(
  _prev: BusinessSettingsActionState,
  formData: FormData,
): Promise<BusinessSettingsActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  if (!slug) return { error: 'Workspace is required.' };

  try {
    const membership = await requireBusinessSettingsAccess(slug);
    const file = formData.get('logo') as File | null;
    if (!file || typeof file === 'string' || file.size < 1) {
      return { error: 'Choose a logo file to upload.' };
    }
    if (file.size > LOGO_MAX_BYTES) {
      return { error: 'Logo must be 2MB or smaller.' };
    }

    const prepared = await prepareWorkspaceLogo(Buffer.from(await file.arrayBuffer()));
    if (!prepared.ok) return { error: prepared.error };

    const admin = createAdminClient();
    const path = logoObjectPath(membership.tenantId, prepared.extension);
    const { error: uploadError } = await admin.storage
      .from('tenant_logos')
      .upload(path, prepared.buffer, {
        contentType: prepared.contentType,
        upsert: true,
        cacheControl: '0',
      });
    if (uploadError) return { error: uploadError.message };

    const { data: pub } = admin.storage.from('tenant_logos').getPublicUrl(path);
    const logoUrl = versionedPublicUrl(pub.publicUrl, Date.now());
    const { error } = await admin
      .from('tenants')
      .update({
        logo_url: logoUrl,
        updated_at: new Date().toISOString(),
      })
      .eq('id', membership.tenantId);

    if (error) return { error: error.message };

    const stalePaths = siblingObjectPaths(
      (extension) => logoObjectPath(membership.tenantId, extension),
      LOGO_FILE_EXTENSIONS,
      path,
    );
    if (stalePaths.length > 0) {
      await admin.storage.from('tenant_logos').remove(stalePaths);
    }

    return {
      success: 'Logo uploaded.',
      businessPatch: { logoUrl },
    };
  } catch (err) {
    unstable_rethrow(err);
    return { error: uploadFailureMessage(err) };
  }
}

export async function updateBusinessAddressAction(
  _prev: BusinessSettingsActionState,
  formData: FormData,
): Promise<BusinessSettingsActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  if (!slug) return { error: 'Workspace is required.' };

  try {
    const membership = await requireBusinessSettingsAccess(slug);
    const addressLine1 = String(formData.get('address_line1') ?? '').trim();
    const city = String(formData.get('city') ?? '').trim();
    const state = String(formData.get('state') ?? '').trim();
    const postalCode = String(formData.get('postal_code') ?? '').trim();
    const country = String(formData.get('country') ?? 'US').trim() || 'US';
    const admin = createAdminClient();
    const businessSelect =
      'address_line1, city, state, postal_code, country, latitude, longitude, geocode_reason, geocode_status, geocode_source, geocode_accuracy, geocoded_at';
    let currentResult = await admin
      .from('tenants')
      .select(businessSelect)
      .eq('id', membership.tenantId)
      .maybeSingle();
    if (
      currentResult.error &&
      errorMissesAnyColumn(currentResult.error, ADDRESS_GEOCODE_METADATA_COLUMNS)
    ) {
      currentResult = await admin
        .from('tenants')
        .select(selectWithoutColumns(businessSelect, ADDRESS_GEOCODE_METADATA_COLUMNS))
        .eq('id', membership.tenantId)
        .maybeSingle();
    }
    const current = currentResult.data;
    const previous: StoredGeocode | null = current
      ? {
          line1: current.address_line1,
          city: current.city,
          state: current.state,
          postalCode: current.postal_code,
          country: current.country,
          latitude: current.latitude,
          longitude: current.longitude,
          geocodeStatus: 'geocode_status' in current ? current.geocode_status : null,
          geocodeSource: storedGeocodeSource(
            'geocode_source' in current ? current.geocode_source : null,
          ),
          geocodeAccuracy: 'geocode_accuracy' in current ? current.geocode_accuracy : null,
          geocodedAt: 'geocoded_at' in current ? current.geocoded_at : null,
          reason: current.geocode_reason,
        }
      : null;
    const recordedAt = new Date().toISOString();
    const geocoded = await resolveGeocodedPoint(
      { line1: addressLine1, city, state, postalCode, country },
      previous,
    );
    const point = addressGeocodeColumnsFromResult(geocoded, recordedAt, previous);
    const addressUpdate = {
      address_line1: addressLine1 || null,
      city: city || null,
      state: state || null,
      postal_code: postalCode || null,
      country,
      latitude: point.latitude,
      longitude: point.longitude,
      geocode_reason: point.geocode_reason,
      geocode_status: point.geocode_status,
      geocode_source: point.geocode_source,
      geocode_accuracy: point.geocode_accuracy,
      geocoded_at: point.geocoded_at,
      updated_at: recordedAt,
    };
    let saved = await admin.from('tenants').update(addressUpdate).eq('id', membership.tenantId);
    if (errorMissesAnyColumn(saved.error, ADDRESS_GEOCODE_METADATA_COLUMNS)) {
      saved = await admin
        .from('tenants')
        .update(omitColumns(addressUpdate, ADDRESS_GEOCODE_METADATA_COLUMNS))
        .eq('id', membership.tenantId);
    }

    if (saved.error) return { error: saved.error.message };
    return {
      success: 'Business address saved.',
      geocodeMessage: geocodeNotice({
        reason: point.geocode_reason,
        latitude: point.latitude,
        longitude: point.longitude,
        accuracy: point.geocode_accuracy,
        addressParts: [addressLine1, city, state, postalCode],
      }).note,
      businessPatch: {
        addressLine1,
        city,
        state,
        postalCode,
        country,
      },
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Could not save business address.' };
  }
}

export async function updateServiceSegmentAction(
  _prev: BusinessSettingsActionState,
  formData: FormData,
): Promise<BusinessSettingsActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  if (!slug) return { error: 'Workspace is required.' };

  try {
    const membership = await requireBusinessSettingsAccess(slug);
    const serviceSegment = parseTenantServiceSegment(formData.get('service_segment'));
    const admin = createAdminClient();
    const { error } = await admin
      .from('tenant_operational_settings')
      .update({ service_segment: serviceSegment })
      .eq('tenant_id', membership.tenantId);
    if (error) return { error: error.message };
    return { success: 'Service line saved. Refresh open pages to see the matching tools.' };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Could not save the service line.' };
  }
}
