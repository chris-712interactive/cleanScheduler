import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { readSavedCrewsGate } from '@/lib/crews/savedCrewGate';
import {
  isMissingSavedCrewsSchema,
  parseSavedCrewColor,
  type SavedCrewColor,
} from '@/lib/crews/savedCrews';

type Admin = SupabaseClient<Database>;

export type SavedCrewOption = {
  id: string;
  name: string;
  color: SavedCrewColor | null;
  memberUserIds: string[];
};

export type SavedCrewPerson = {
  membershipId: string;
  userId: string;
  label: string;
};

export type SavedCrewRecord = {
  id: string;
  name: string;
  color: SavedCrewColor | null;
  isActive: boolean;
  members: SavedCrewPerson[];
};

type CrewRow = {
  id: string;
  name: string;
  color: string | null;
  is_active: boolean;
};

type LinkRow = {
  crew_id: string;
  membership_id: string;
};

type MembershipRow = {
  id: string;
  user_id: string;
  role: string;
  is_active: boolean;
};

function colorOrNull(raw: string | null): SavedCrewColor | null {
  if (!raw) return null;
  return parseSavedCrewColor(raw);
}

async function displayNames(admin: Admin, userIds: string[]): Promise<Map<string, string | null>> {
  if (userIds.length === 0) return new Map();
  const { data } = await admin
    .from('user_profiles')
    .select('user_id, display_name')
    .in('user_id', userIds);
  return new Map((data ?? []).map((row) => [row.user_id, row.display_name]));
}

function personLabel(names: Map<string, string | null>, userId: string, role: string): string {
  const name = names.get(userId)?.trim() || 'Team member';
  return `${name} (${role})`;
}

export async function loadSavedCrewWorkspace(
  admin: Admin,
  tenantId: string,
): Promise<{ missing: boolean; crews: SavedCrewRecord[]; people: SavedCrewPerson[] }> {
  const crewsRes = await admin
    .from('tenant_crews')
    .select('id, name, color, is_active')
    .eq('tenant_id', tenantId)
    .order('name', { ascending: true });

  if (crewsRes.error) {
    if (isMissingSavedCrewsSchema(crewsRes.error)) {
      return { missing: true, crews: [], people: [] };
    }
    throw new Error(crewsRes.error.message);
  }

  const membershipsRes = await admin
    .from('tenant_memberships')
    .select('id, user_id, role, is_active')
    .eq('tenant_id', tenantId)
    .eq('is_active', true)
    .order('role', { ascending: true });

  if (membershipsRes.error) {
    throw new Error(membershipsRes.error.message);
  }

  const linksRes = await admin
    .from('tenant_crew_members')
    .select('crew_id, membership_id')
    .eq('tenant_id', tenantId);

  if (linksRes.error) {
    if (isMissingSavedCrewsSchema(linksRes.error)) {
      return { missing: true, crews: [], people: [] };
    }
    throw new Error(linksRes.error.message);
  }

  const memberships = (membershipsRes.data ?? []) as MembershipRow[];
  const names = await displayNames(
    admin,
    memberships.map((row) => row.user_id),
  );
  const people = memberships.map((row) => ({
    membershipId: row.id,
    userId: row.user_id,
    label: personLabel(names, row.user_id, row.role),
  }));
  const personByMembership = new Map(people.map((person) => [person.membershipId, person]));

  const membersByCrew = new Map<string, SavedCrewPerson[]>();
  for (const link of (linksRes.data ?? []) as LinkRow[]) {
    const person = personByMembership.get(link.membership_id);
    if (!person) continue;
    const list = membersByCrew.get(link.crew_id) ?? [];
    list.push(person);
    membersByCrew.set(link.crew_id, list);
  }

  const crews = ((crewsRes.data ?? []) as CrewRow[]).map((row) => ({
    id: row.id,
    name: row.name,
    color: colorOrNull(row.color),
    isActive: row.is_active,
    members: membersByCrew.get(row.id) ?? [],
  }));

  return { missing: false, crews, people };
}

export async function loadAssignableSavedCrews(
  admin: Admin,
  tenantId: string,
): Promise<SavedCrewOption[]> {
  const gate = await readSavedCrewsGate(admin, tenantId);
  if (!gate.enabled) return [];
  const loaded = await loadSavedCrewWorkspace(admin, tenantId);
  if (loaded.missing) return [];
  return activeSavedCrewOptions(loaded.crews);
}

export function activeSavedCrewOptions(crews: readonly SavedCrewRecord[]): SavedCrewOption[] {
  return crews
    .filter((crew) => crew.isActive)
    .map((crew) => ({
      id: crew.id,
      name: crew.name,
      color: crew.color,
      memberUserIds: crew.members.map((member) => member.userId),
    }));
}
