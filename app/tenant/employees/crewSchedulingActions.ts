'use server';

import { revalidatePath } from 'next/cache';
import { getAuthContext } from '@/lib/auth/session';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import {
  resolveGeocodedPoint,
  storedGeocodeSource,
  type StoredGeocode,
} from '@/lib/geo/censusGeocode';
import {
  addressGeocodeColumnsFromResult,
  errorMissesAnyColumn,
  HOME_GEOCODE_METADATA_COLUMNS,
  homeGeocodeColumns,
  omitColumns,
  selectWithoutColumns,
} from '@/lib/geo/geocodeMetadata';
import { parseDailyJobCap } from '@/lib/schedule/dailyJobCap';
import { parseTagList } from '@/lib/schedule/optimizer/preferences';
import type { Database } from '@/lib/supabase/database.types';
import { createAdminClient } from '@/lib/supabase/server';
import {
  canEditMemberAvailability,
  canSetCrewSchedulingLimits,
} from '@/lib/tenant/employeePermissions';
import type { TenantRole } from '@/lib/auth/types';
import { loadTenantSegmentCapabilities } from '@/lib/tenant/loadTenantServiceSegment';
import { mergeCrewPropertyKinds } from '@/lib/tenant/serviceSegment';

export interface CrewSchedulingActionState {
  error?: string;
  success?: boolean;
}

function optionalCap(raw: FormDataEntryValue | null, min: number, max: number): number | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const value = Number(text);
  if (!Number.isFinite(value)) return null;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function checked(formData: FormData, name: string, allowed: Set<string>): string[] {
  return [
    ...new Set(
      formData
        .getAll(name)
        .map((value) => String(value).trim())
        .filter((id) => allowed.has(id)),
    ),
  ];
}

const PROPERTY_KINDS = new Set(['residential', 'commercial', 'short_term_rental', 'other']);

const HOME_PROFILE_SELECT =
  'home_address_line1, home_city, home_state, home_postal_code, home_latitude, home_longitude, home_geocode_reason, home_geocode_status, home_geocode_source, home_geocode_accuracy, home_geocoded_at, experience_level, max_jobs_per_day, max_minutes_per_day, max_drive_minutes, skill_tags, certification_tags, equipment_tags, attribute_tags, language_codes, property_kinds, handles_pets, handles_chemical_sensitivity, preferred_zone_ids, preferred_partner_ids, avoid_partner_ids';

type HomeProfileRow = {
  home_address_line1: string | null;
  home_city: string | null;
  home_state: string | null;
  home_postal_code: string | null;
  home_latitude: number | null;
  home_longitude: number | null;
  home_geocode_reason: string | null;
  home_geocode_status: string | null;
  home_geocode_source: string | null;
  home_geocode_accuracy: string | null;
  home_geocoded_at: string | null;
  experience_level: string | null;
  max_jobs_per_day: number | null;
  max_minutes_per_day: number | null;
  max_drive_minutes: number | null;
  skill_tags: string[] | null;
  certification_tags: string[] | null;
  equipment_tags: string[] | null;
  attribute_tags: string[] | null;
  language_codes: string[] | null;
  property_kinds: string[] | null;
  handles_pets: boolean | null;
  handles_chemical_sensitivity: boolean | null;
  preferred_zone_ids: string[] | null;
  preferred_partner_ids: string[] | null;
  avoid_partner_ids: string[] | null;
};

function homeProfileFromRow(row: Partial<HomeProfileRow> | null): HomeProfileRow | null {
  if (!row) return null;
  return {
    home_address_line1: row.home_address_line1 ?? null,
    home_city: row.home_city ?? null,
    home_state: row.home_state ?? null,
    home_postal_code: row.home_postal_code ?? null,
    home_latitude: row.home_latitude ?? null,
    home_longitude: row.home_longitude ?? null,
    home_geocode_reason: row.home_geocode_reason ?? null,
    home_geocode_status: row.home_geocode_status ?? null,
    home_geocode_source: row.home_geocode_source ?? null,
    home_geocode_accuracy: row.home_geocode_accuracy ?? null,
    home_geocoded_at: row.home_geocoded_at ?? null,
    experience_level: row.experience_level ?? null,
    max_jobs_per_day: row.max_jobs_per_day ?? null,
    max_minutes_per_day: row.max_minutes_per_day ?? null,
    max_drive_minutes: row.max_drive_minutes ?? null,
    skill_tags: row.skill_tags ?? null,
    certification_tags: row.certification_tags ?? null,
    equipment_tags: row.equipment_tags ?? null,
    attribute_tags: row.attribute_tags ?? null,
    language_codes: row.language_codes ?? null,
    property_kinds: row.property_kinds ?? null,
    handles_pets: row.handles_pets ?? null,
    handles_chemical_sensitivity: row.handles_chemical_sensitivity ?? null,
    preferred_zone_ids: row.preferred_zone_ids ?? null,
    preferred_partner_ids: row.preferred_partner_ids ?? null,
    avoid_partner_ids: row.avoid_partner_ids ?? null,
  };
}

export async function updateCrewSchedulingProfileAction(
  _prev: CrewSchedulingActionState,
  formData: FormData,
): Promise<CrewSchedulingActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const targetUserId = String(formData.get('target_user_id') ?? '').trim();
  if (!slug || !targetUserId) return { error: 'Missing team member.' };

  const auth = await getAuthContext();
  if (!auth) return { error: 'Not signed in.' };

  const membership = await requireTenantPortalAccess(
    slug,
    auth.user.id === targetUserId ? '/settings/account' : `/employees/${targetUserId}`,
  );
  const admin = createAdminClient();
  const { data: target } = await admin
    .from('tenant_memberships')
    .select('role')
    .eq('tenant_id', membership.tenantId)
    .eq('user_id', targetUserId)
    .maybeSingle();
  if (!target) return { error: 'Team member not found.' };
  if (
    !canEditMemberAvailability({
      actor: membership.role,
      actorUserId: auth.user.id,
      targetUserId,
      targetRole: target.role as TenantRole,
    })
  ) {
    return { error: 'You cannot edit this scheduling profile.' };
  }

  const [{ data: members }, { data: zones }, homeLoaded] = await Promise.all([
    admin
      .from('tenant_memberships')
      .select('user_id')
      .eq('tenant_id', membership.tenantId)
      .eq('is_active', true),
    admin.from('tenant_service_zones').select('id').eq('tenant_id', membership.tenantId),
    admin
      .from('tenant_member_scheduling_profiles')
      .select(HOME_PROFILE_SELECT)
      .eq('tenant_id', membership.tenantId)
      .eq('user_id', targetUserId)
      .maybeSingle(),
  ]);
  let existingHome = homeProfileFromRow(homeLoaded.data);
  if (homeLoaded.error && errorMissesAnyColumn(homeLoaded.error, HOME_GEOCODE_METADATA_COLUMNS)) {
    const retry = await admin
      .from('tenant_member_scheduling_profiles')
      .select(selectWithoutColumns(HOME_PROFILE_SELECT, HOME_GEOCODE_METADATA_COLUMNS))
      .eq('tenant_id', membership.tenantId)
      .eq('user_id', targetUserId)
      .maybeSingle();
    existingHome = homeProfileFromRow(retry.data as Partial<HomeProfileRow> | null);
  }
  const memberIds = new Set(
    (members ?? []).map((row) => row.user_id).filter((id) => id !== targetUserId),
  );
  const zoneIds = new Set((zones ?? []).map((row) => row.id));

  const home = {
    line1: String(formData.get('home_address_line1') ?? '').trim() || null,
    city: String(formData.get('home_city') ?? '').trim() || null,
    state: String(formData.get('home_state') ?? '').trim() || null,
    postalCode: String(formData.get('home_postal_code') ?? '').trim() || null,
  };
  const previousHome: StoredGeocode | null = existingHome
    ? {
        line1: existingHome.home_address_line1,
        city: existingHome.home_city,
        state: existingHome.home_state,
        postalCode: existingHome.home_postal_code,
        latitude: existingHome.home_latitude,
        longitude: existingHome.home_longitude,
        geocodeStatus: existingHome.home_geocode_status,
        geocodeSource: storedGeocodeSource(existingHome.home_geocode_source),
        geocodeAccuracy: existingHome.home_geocode_accuracy,
        geocodedAt: existingHome.home_geocoded_at,
        reason: existingHome.home_geocode_reason,
      }
    : null;
  const recordedAt = new Date().toISOString();
  const geocoded = await resolveGeocodedPoint(home, previousHome);
  const homePoint = homeGeocodeColumns(
    addressGeocodeColumnsFromResult(geocoded, recordedAt, previousHome),
  );
  const upsertHome = async (
    row: Database['public']['Tables']['tenant_member_scheduling_profiles']['Insert'],
  ) => {
    const first = await admin.from('tenant_member_scheduling_profiles').upsert(row);
    if (!errorMissesAnyColumn(first.error, HOME_GEOCODE_METADATA_COLUMNS)) return first;
    return admin
      .from('tenant_member_scheduling_profiles')
      .upsert(omitColumns(row, HOME_GEOCODE_METADATA_COLUMNS));
  };
  const mayEditOffice = canSetCrewSchedulingLimits(membership.role as TenantRole);
  const savedTags = (value: string[] | null | undefined) => value ?? [];
  const savedIds = (value: string[] | null | undefined, allowed: Set<string>) =>
    savedTags(value).filter((id) => allowed.has(id));
  const requestedExperience = String(formData.get('experience_level') ?? 'standard');
  const parsedExperience =
    requestedExperience === 'new' || requestedExperience === 'lead'
      ? requestedExperience
      : 'standard';
  const savedExperience = existingHome?.experience_level;
  const experienceLevel = mayEditOffice
    ? parsedExperience
    : savedExperience === 'new' || savedExperience === 'lead'
      ? savedExperience
      : 'standard';
  const parsedJobs = mayEditOffice ? parseDailyJobCap(formData.get('max_jobs_per_day')) : null;
  if (parsedJobs && !parsedJobs.ok) return { error: parsedJobs.error };
  const maxJobsPerDay = parsedJobs?.ok
    ? parsedJobs.value
    : (existingHome?.max_jobs_per_day ?? null);
  const maxMinutesPerDay = mayEditOffice
    ? optionalCap(formData.get('max_minutes_per_day'), 30, 960)
    : (existingHome?.max_minutes_per_day ?? null);
  const maxDriveMinutes = mayEditOffice
    ? optionalCap(formData.get('max_drive_minutes'), 5, 180)
    : (existingHome?.max_drive_minutes ?? null);
  const languageCodes = mayEditOffice
    ? parseTagList(String(formData.get('language_codes') ?? ''))
    : savedTags(existingHome?.language_codes);
  const preferredZoneIds = mayEditOffice
    ? checked(formData, 'preferred_zone_id', zoneIds)
    : savedIds(existingHome?.preferred_zone_ids, zoneIds);

  if (formData.get('profile_scope') === 'consultation') {
    const { error } = await upsertHome({
      tenant_id: membership.tenantId,
      user_id: targetUserId,
      language_codes: languageCodes,
      experience_level: experienceLevel,
      max_jobs_per_day: maxJobsPerDay,
      max_minutes_per_day: maxMinutesPerDay,
      max_drive_minutes: maxDriveMinutes,
      preferred_zone_ids: preferredZoneIds,
      home_address_line1: home.line1,
      home_city: home.city,
      home_state: home.state,
      home_postal_code: home.postalCode,
      ...homePoint,
    });
    if (error) return { error: 'Could not save the scheduling profile.' };
    revalidatePath(`/tenant/employees/${targetUserId}`, 'page');
    revalidatePath('/tenant/settings/account', 'page');
    revalidatePath('/tenant/schedule', 'page');
    return { success: true };
  }

  const existingPropertyKinds = existingHome?.property_kinds ?? [];
  const submittedPropertyKinds = mayEditOffice
    ? mergeCrewPropertyKinds({
        capabilities: await loadTenantSegmentCapabilities(admin, membership.tenantId),
        submittedKinds: checked(formData, 'property_kind', PROPERTY_KINDS),
        existingKinds: existingPropertyKinds,
      })
    : savedIds(existingPropertyKinds, PROPERTY_KINDS);

  const row: Database['public']['Tables']['tenant_member_scheduling_profiles']['Insert'] = {
    tenant_id: membership.tenantId,
    user_id: targetUserId,
    skill_tags: mayEditOffice
      ? parseTagList(String(formData.get('skill_tags') ?? ''))
      : savedTags(existingHome?.skill_tags),
    certification_tags: mayEditOffice
      ? parseTagList(String(formData.get('certification_tags') ?? ''))
      : savedTags(existingHome?.certification_tags),
    equipment_tags: mayEditOffice
      ? parseTagList(String(formData.get('equipment_tags') ?? ''))
      : savedTags(existingHome?.equipment_tags),
    attribute_tags: mayEditOffice
      ? parseTagList(String(formData.get('attribute_tags') ?? ''))
      : savedTags(existingHome?.attribute_tags),
    language_codes: languageCodes,
    property_kinds: submittedPropertyKinds,
    handles_pets: mayEditOffice
      ? formData.get('handles_pets') === 'on'
      : (existingHome?.handles_pets ?? true),
    handles_chemical_sensitivity: mayEditOffice
      ? formData.get('handles_chemical_sensitivity') === 'on'
      : (existingHome?.handles_chemical_sensitivity ?? true),
    experience_level: experienceLevel,
    max_jobs_per_day: maxJobsPerDay,
    max_minutes_per_day: maxMinutesPerDay,
    max_drive_minutes: maxDriveMinutes,
    preferred_zone_ids: preferredZoneIds,
    preferred_partner_ids: mayEditOffice
      ? checked(formData, 'preferred_partner_id', memberIds)
      : savedIds(existingHome?.preferred_partner_ids, memberIds),
    avoid_partner_ids: mayEditOffice
      ? checked(formData, 'avoid_partner_id', memberIds)
      : savedIds(existingHome?.avoid_partner_ids, memberIds),
    home_address_line1: home.line1,
    home_city: home.city,
    home_state: home.state,
    home_postal_code: home.postalCode,
    ...homePoint,
  };

  const { error } = await upsertHome(row);
  if (error) return { error: 'Could not save the scheduling profile.' };

  revalidatePath(`/tenant/employees/${targetUserId}`, 'page');
  revalidatePath('/tenant/settings/account', 'page');
  revalidatePath('/tenant/schedule', 'page');
  return { success: true };
}
