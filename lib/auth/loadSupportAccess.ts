import type { SupabaseClient } from '@supabase/supabase-js';
import {
  describeSupportAccess,
  supportConsentGrantIsLive,
  supportSchemaMissing,
  supportSessionClockOpen,
  type SupportAccessKind,
  type SupportConsentGrantClock,
} from '@/lib/auth/supportConsent';
import type { Database } from '@/lib/supabase/database.types';

type Db = SupabaseClient<Database>;

export type SupportSessionActionRow = {
  id: string;
  masqueradeSessionId: string | null;
  actorUserId: string | null;
  action: string;
  detail: string | null;
  createdAt: string;
};

export type SupportSessionAuditRow = {
  id: string;
  adminUserId: string;
  startedAt: string;
  endedAt: string | null;
  actions: SupportSessionActionRow[];
};

export type SupportAccessSnapshot = {
  schemaReady: boolean;
  status: SupportAccessKind | 'unavailable';
  grant: (SupportConsentGrantClock & { grantedAt: string; grantedByUserId: string }) | null;
  grantedByName: string | null;
  sessionOpen: boolean;
  canRevoke: boolean;
  sessions: SupportSessionAuditRow[];
  consentActions: SupportSessionActionRow[];
};

const EMPTY: SupportAccessSnapshot = {
  schemaReady: false,
  status: 'unavailable',
  grant: null,
  grantedByName: null,
  sessionOpen: false,
  canRevoke: false,
  sessions: [],
  consentActions: [],
};

export async function loadSupportAccessSnapshot(
  admin: Db,
  tenantId: string,
  nowMs = Date.now(),
): Promise<SupportAccessSnapshot> {
  const { data: grantRow, error: grantError } = await admin
    .from('tenant_support_access_grants')
    .select(
      'id, tenant_id, granted_by_user_id, granted_at, expires_at, revoked_at, duration_minutes',
    )
    .eq('tenant_id', tenantId)
    .order('granted_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (grantError) {
    if (supportSchemaMissing(grantError)) return EMPTY;
    return { ...EMPTY, schemaReady: true, status: 'none' };
  }

  const { data: sessionRows, error: sessionError } = await admin
    .from('masquerade_sessions')
    .select('id, admin_user_id, started_at, ended_at, consent_grant_id')
    .eq('target_tenant_id', tenantId)
    .order('started_at', { ascending: false })
    .limit(20);

  if (sessionError && supportSchemaMissing(sessionError)) return EMPTY;

  const sessions = sessionRows ?? [];
  const sessionOpen = sessions.some((row) => supportSessionClockOpen(row, nowMs));
  const grant: SupportConsentGrantClock | null = grantRow
    ? {
        id: grantRow.id,
        tenant_id: grantRow.tenant_id,
        expires_at: grantRow.expires_at,
        revoked_at: grantRow.revoked_at,
      }
    : null;
  const status = describeSupportAccess({
    grant,
    sessionOpen,
    tenantId,
    nowMs,
  });
  const live = supportConsentGrantIsLive(grant, { tenantId, nowMs });

  let grantedByName: string | null = null;
  if (grantRow?.granted_by_user_id) {
    const { data: profile } = await admin
      .from('user_profiles')
      .select('display_name')
      .eq('user_id', grantRow.granted_by_user_id)
      .maybeSingle();
    grantedByName = profile?.display_name?.trim() || null;
  }

  const { data: actionRows } = await admin
    .from('masquerade_session_actions')
    .select('id, masquerade_session_id, actor_user_id, action, detail, created_at')
    .eq('tenant_id', tenantId)
    .order('created_at', { ascending: false })
    .limit(200);

  const actions = (actionRows ?? []).map((row) => ({
    id: row.id,
    masqueradeSessionId: row.masquerade_session_id,
    actorUserId: row.actor_user_id,
    action: row.action,
    detail: row.detail,
    createdAt: row.created_at,
  }));

  const bySession = new Map<string, SupportSessionActionRow[]>();
  const consentActions: SupportSessionActionRow[] = [];
  for (const action of actions) {
    if (!action.masqueradeSessionId) {
      consentActions.push(action);
      continue;
    }
    const list = bySession.get(action.masqueradeSessionId) ?? [];
    list.push(action);
    bySession.set(action.masqueradeSessionId, list);
  }

  return {
    schemaReady: true,
    status: live && sessionOpen ? 'in_session' : status,
    grant: grantRow
      ? {
          id: grantRow.id,
          tenant_id: grantRow.tenant_id,
          expires_at: grantRow.expires_at,
          revoked_at: grantRow.revoked_at,
          grantedAt: grantRow.granted_at,
          grantedByUserId: grantRow.granted_by_user_id,
        }
      : null,
    grantedByName,
    sessionOpen,
    canRevoke: sessionOpen || live,
    sessions: sessions.map((row) => ({
      id: row.id,
      adminUserId: row.admin_user_id,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      actions: bySession.get(row.id) ?? [],
    })),
    consentActions,
  };
}
