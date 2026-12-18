import type { SupabaseClient } from '@supabase/supabase-js';
import {
  sanitizeSupportAuditPath,
  shouldRecordSupportPageView,
  supportConsentGrantIsLive,
  supportSchemaMissing,
  supportSessionClockOpen,
} from '@/lib/auth/supportConsent';
import type { Database } from '@/lib/supabase/database.types';

type AdminClient = SupabaseClient<Database>;

export type MasqueradeSessionActionName =
  | 'consent.grant'
  | 'consent.revoke'
  | 'session.start'
  | 'session.handoff'
  | 'session.end'
  | 'session.revoke'
  | 'view';

export async function insertMasqueradeSessionAction(
  admin: AdminClient,
  row: {
    tenantId: string;
    sessionId: string | null;
    actorUserId: string | null;
    action: MasqueradeSessionActionName;
    detail?: string | null;
  },
): Promise<void> {
  const detail = row.detail?.slice(0, 500) ?? null;
  const { error } = await admin.from('masquerade_session_actions').insert({
    tenant_id: row.tenantId,
    masquerade_session_id: row.sessionId,
    actor_user_id: row.actorUserId,
    action: row.action,
    detail,
  });
  if (error && !supportSchemaMissing(error)) {
    console.error('[masquerade] session action was not saved');
  }
}

/**
 * Records a support page view when this staff user has a live consented session.
 * The same path is skipped for two minutes. A missing table does not throw.
 */
export async function recordMasqueradePageView(
  admin: AdminClient,
  input: { actorUserId: string; tenantId: string; path: string; nowMs?: number },
): Promise<void> {
  const path = sanitizeSupportAuditPath(input.path);
  if (!path) return;
  const nowMs = input.nowMs ?? Date.now();

  const { data: session, error: sessionError } = await admin
    .from('masquerade_sessions')
    .select('id, admin_user_id, target_tenant_id, started_at, ended_at, consent_grant_id')
    .eq('admin_user_id', input.actorUserId)
    .eq('target_tenant_id', input.tenantId)
    .is('ended_at', null)
    .order('started_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (sessionError || !session?.consent_grant_id) return;
  if (!supportSessionClockOpen(session, nowMs)) return;

  const { data: grant, error: grantError } = await admin
    .from('tenant_support_access_grants')
    .select('id, tenant_id, expires_at, revoked_at')
    .eq('id', session.consent_grant_id)
    .maybeSingle();
  if (grantError || !supportConsentGrantIsLive(grant, { tenantId: input.tenantId, nowMs })) {
    return;
  }

  const { data: latest, error: latestError } = await admin
    .from('masquerade_session_actions')
    .select('action, detail, created_at')
    .eq('masquerade_session_id', session.id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latestError) return;
  if (!shouldRecordSupportPageView(latest, path, nowMs)) return;

  await insertMasqueradeSessionAction(admin, {
    tenantId: input.tenantId,
    sessionId: session.id,
    actorUserId: input.actorUserId,
    action: 'view',
    detail: path,
  });
}
