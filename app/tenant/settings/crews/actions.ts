'use server';

import { revalidatePath } from 'next/cache';
import { readSavedCrewsGate } from '@/lib/crews/savedCrewGate';
import {
  SAVED_CREWS_UNAVAILABLE,
  isMissingSavedCrewsSchema,
  isSavedCrewUuid,
  parseSavedCrewColor,
  parseSavedCrewName,
  savedCrewColorIsKnown,
} from '@/lib/crews/savedCrews';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { canManageTeamInvitesAndRoles } from '@/lib/tenant/employeePermissions';
import { createAdminClient } from '@/lib/supabase/server';

export interface SavedCrewActionState {
  error?: string;
  success?: boolean;
}

function revalidateCrewPaths() {
  revalidatePath('/settings/crews');
  revalidatePath('/settings');
  revalidatePath('/schedule');
}

function slugFrom(formData: FormData): string {
  return String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
}

function membershipIdsFrom(formData: FormData): string[] {
  const ids = formData
    .getAll('membership_id')
    .map((value) => String(value).trim())
    .filter(isSavedCrewUuid);
  return [...new Set(ids)];
}

async function officeGate(slug: string): Promise<{ error: string } | { tenantId: string }> {
  if (!slug) return { error: 'Workspace is required.' };
  const membership = await requireTenantPortalAccess(slug, '/settings/crews');
  if (!canManageTeamInvitesAndRoles(membership.role)) {
    return { error: 'Only owners and admins can manage saved crews.' };
  }
  const admin = createAdminClient();
  const gate = await readSavedCrewsGate(admin, membership.tenantId);
  if (!gate.enabled) return { error: gate.message };
  return { tenantId: membership.tenantId };
}

async function membershipsInTenant(
  tenantId: string,
  membershipIds: string[],
): Promise<{ error: string } | { ids: string[] }> {
  if (membershipIds.length === 0) return { ids: [] };
  const admin = createAdminClient();
  const { data, error } = await admin
    .from('tenant_memberships')
    .select('id')
    .eq('tenant_id', tenantId)
    .eq('is_active', true)
    .in('id', membershipIds);
  if (error) return { error: error.message };
  const found = new Set((data ?? []).map((row) => row.id));
  if (membershipIds.some((id) => !found.has(id))) {
    return { error: 'Choose active people from this workspace.' };
  }
  return { ids: membershipIds };
}

export async function createSavedCrewAction(
  _prev: SavedCrewActionState,
  formData: FormData,
): Promise<SavedCrewActionState> {
  const name = parseSavedCrewName(String(formData.get('name') ?? ''));
  if (!name) return { error: 'Enter a crew name up to 80 characters.' };
  const colorRaw = String(formData.get('color') ?? '');
  if (!savedCrewColorIsKnown(colorRaw)) return { error: 'Choose a crew color from the list.' };
  const color = parseSavedCrewColor(colorRaw);

  const gate = await officeGate(slugFrom(formData));
  if ('error' in gate) return { error: gate.error };

  const members = await membershipsInTenant(gate.tenantId, membershipIdsFrom(formData));
  if ('error' in members) return members;

  const admin = createAdminClient();
  const inserted = await admin
    .from('tenant_crews')
    .insert({
      tenant_id: gate.tenantId,
      name,
      color,
      is_active: true,
    })
    .select('id')
    .maybeSingle();

  if (inserted.error) {
    if (isMissingSavedCrewsSchema(inserted.error)) return { error: SAVED_CREWS_UNAVAILABLE };
    if (inserted.error.code === '23505') {
      return { error: 'An active crew already uses that name.' };
    }
    return { error: inserted.error.message };
  }
  const crewId = inserted.data?.id;
  if (!crewId) return { error: 'The crew could not be saved.' };

  if (members.ids.length > 0) {
    const linked = await admin.from('tenant_crew_members').insert(
      members.ids.map((membershipId) => ({
        crew_id: crewId,
        membership_id: membershipId,
        tenant_id: gate.tenantId,
      })),
    );
    if (linked.error) {
      if (isMissingSavedCrewsSchema(linked.error)) return { error: SAVED_CREWS_UNAVAILABLE };
      return { error: linked.error.message };
    }
  }

  revalidateCrewPaths();
  return { success: true };
}

export async function updateSavedCrewAction(
  _prev: SavedCrewActionState,
  formData: FormData,
): Promise<SavedCrewActionState> {
  const crewId = String(formData.get('crew_id') ?? '').trim();
  if (!isSavedCrewUuid(crewId)) return { error: 'Crew is required.' };
  const name = parseSavedCrewName(String(formData.get('name') ?? ''));
  if (!name) return { error: 'Enter a crew name up to 80 characters.' };
  const colorRaw = String(formData.get('color') ?? '');
  if (!savedCrewColorIsKnown(colorRaw)) return { error: 'Choose a crew color from the list.' };
  const color = parseSavedCrewColor(colorRaw);

  const gate = await officeGate(slugFrom(formData));
  if ('error' in gate) return { error: gate.error };

  const admin = createAdminClient();
  const { data, error } = await admin
    .from('tenant_crews')
    .update({ name, color })
    .eq('tenant_id', gate.tenantId)
    .eq('id', crewId)
    .select('id')
    .maybeSingle();

  if (error) {
    if (isMissingSavedCrewsSchema(error)) return { error: SAVED_CREWS_UNAVAILABLE };
    if (error.code === '23505') return { error: 'An active crew already uses that name.' };
    return { error: error.message };
  }
  if (!data) return { error: 'That saved crew was not found.' };

  revalidateCrewPaths();
  return { success: true };
}

export async function setSavedCrewMembersAction(
  _prev: SavedCrewActionState,
  formData: FormData,
): Promise<SavedCrewActionState> {
  const crewId = String(formData.get('crew_id') ?? '').trim();
  if (!isSavedCrewUuid(crewId)) return { error: 'Crew is required.' };

  const gate = await officeGate(slugFrom(formData));
  if ('error' in gate) return { error: gate.error };

  const members = await membershipsInTenant(gate.tenantId, membershipIdsFrom(formData));
  if ('error' in members) return members;

  const admin = createAdminClient();
  const crew = await admin
    .from('tenant_crews')
    .select('id')
    .eq('tenant_id', gate.tenantId)
    .eq('id', crewId)
    .maybeSingle();
  if (crew.error) {
    if (isMissingSavedCrewsSchema(crew.error)) return { error: SAVED_CREWS_UNAVAILABLE };
    return { error: crew.error.message };
  }
  if (!crew.data) return { error: 'That saved crew was not found.' };

  const removed = await admin
    .from('tenant_crew_members')
    .delete()
    .eq('tenant_id', gate.tenantId)
    .eq('crew_id', crewId);
  if (removed.error) {
    if (isMissingSavedCrewsSchema(removed.error)) return { error: SAVED_CREWS_UNAVAILABLE };
    return { error: removed.error.message };
  }

  if (members.ids.length > 0) {
    const linked = await admin.from('tenant_crew_members').insert(
      members.ids.map((membershipId) => ({
        crew_id: crewId,
        membership_id: membershipId,
        tenant_id: gate.tenantId,
      })),
    );
    if (linked.error) return { error: linked.error.message };
  }

  revalidateCrewPaths();
  return { success: true };
}

export async function setSavedCrewActiveAction(
  _prev: SavedCrewActionState,
  formData: FormData,
): Promise<SavedCrewActionState> {
  const crewId = String(formData.get('crew_id') ?? '').trim();
  if (!isSavedCrewUuid(crewId)) return { error: 'Crew is required.' };
  const isActive = String(formData.get('is_active') ?? '') === 'true';

  const gate = await officeGate(slugFrom(formData));
  if ('error' in gate) return { error: gate.error };

  const admin = createAdminClient();
  const { data, error } = await admin
    .from('tenant_crews')
    .update({ is_active: isActive })
    .eq('tenant_id', gate.tenantId)
    .eq('id', crewId)
    .select('id')
    .maybeSingle();

  if (error) {
    if (isMissingSavedCrewsSchema(error)) return { error: SAVED_CREWS_UNAVAILABLE };
    if (error.code === '23505') return { error: 'An active crew already uses that name.' };
    return { error: error.message };
  }
  if (!data) return { error: 'That saved crew was not found.' };

  revalidateCrewPaths();
  return { success: true };
}
