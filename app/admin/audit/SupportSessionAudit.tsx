import { Card } from '@/components/ui/Card';
import { Stack } from '@/components/layout/Stack';
import { personDisplayName, workspaceDisplayName } from '@/lib/admin/auditLogDisplay';
import { supportSessionDisplayStatus } from '@/lib/admin/supportSessionDisplay';
import { supportAuditActionLabel, supportSchemaMissing } from '@/lib/auth/supportConsent';
import { createAdminClient } from '@/lib/supabase/server';
import styles from '../tenants/tenants.module.scss';

type ActionRow = {
  id: string;
  tenantId: string;
  sessionId: string | null;
  action: string;
  detail: string | null;
  createdAt: string;
  actorUserId: string | null;
};

export async function SupportSessionAudit({ workspaceId }: { workspaceId?: string | null }) {
  const admin = createAdminClient();
  const nowMs = Date.now();
  let sessionQuery = admin
    .from('masquerade_sessions')
    .select('id, admin_user_id, target_tenant_id, started_at, ended_at, consent_grant_id')
    .order('started_at', { ascending: false })
    .limit(40);
  if (workspaceId) sessionQuery = sessionQuery.eq('target_tenant_id', workspaceId);
  const { data: sessions, error: sessionError } = await sessionQuery;

  if (sessionError) {
    if (supportSchemaMissing(sessionError)) {
      return (
        <Card title="Support sessions">
          <p className={styles.empty}>
            Support consent records are not available until the database update is applied.
          </p>
        </Card>
      );
    }
    return (
      <Card title="Support sessions">
        <p className={styles.empty}>{sessionError.message}</p>
      </Card>
    );
  }

  let actionQuery = admin
    .from('masquerade_session_actions')
    .select('id, tenant_id, masquerade_session_id, actor_user_id, action, detail, created_at')
    .order('created_at', { ascending: false })
    .limit(200);
  if (workspaceId) actionQuery = actionQuery.eq('tenant_id', workspaceId);
  const { data: actions, error: actionError } = await actionQuery;

  if (actionError) {
    return (
      <Card title="Support sessions">
        <p className={styles.empty}>{actionError.message}</p>
      </Card>
    );
  }

  const tenantIds = [
    ...new Set([
      ...(sessions ?? []).map((row) => row.target_tenant_id),
      ...(actions ?? []).map((row) => row.tenant_id),
    ]),
  ];
  const grantIds = [
    ...new Set(
      (sessions ?? []).map((row) => row.consent_grant_id).filter((id): id is string => Boolean(id)),
    ),
  ];
  const actorIds = [
    ...new Set(
      [
        ...(sessions ?? []).map((row) => row.admin_user_id),
        ...(actions ?? []).map((row) => row.actor_user_id),
      ].filter((id): id is string => Boolean(id)),
    ),
  ];

  const [{ data: tenants }, { data: grants }, { data: profiles }] = await Promise.all([
    tenantIds.length
      ? admin.from('tenants').select('id, name, slug').in('id', tenantIds)
      : Promise.resolve({ data: [] }),
    grantIds.length
      ? admin
          .from('tenant_support_access_grants')
          .select('id, tenant_id, expires_at, revoked_at')
          .in('id', grantIds)
      : Promise.resolve({ data: [] }),
    actorIds.length
      ? admin
          .from('user_profiles')
          .select('user_id, display_name, first_name, last_name')
          .in('user_id', actorIds)
      : Promise.resolve({ data: [] }),
  ]);

  const tenantById = new Map((tenants ?? []).map((tenant) => [tenant.id, tenant]));
  const grantById = new Map((grants ?? []).map((grant) => [grant.id, grant]));
  const profileById = new Map((profiles ?? []).map((profile) => [profile.user_id, profile]));

  const tenantLabel = (tenantId: string) => {
    const tenant = tenantById.get(tenantId);
    return workspaceDisplayName({
      name: tenant?.name,
      slug: tenant?.slug,
      fallback: tenantId,
    });
  };
  const actorLabel = (userId: string | null) => {
    if (!userId) return 'Unknown person';
    const profile = profileById.get(userId);
    return personDisplayName({
      displayName: profile?.display_name,
      firstName: profile?.first_name,
      lastName: profile?.last_name,
      fallback: userId,
    });
  };

  const mapped: ActionRow[] = (actions ?? []).map((row) => ({
    id: row.id,
    tenantId: row.tenant_id,
    sessionId: row.masquerade_session_id,
    action: row.action,
    detail: row.detail,
    createdAt: row.created_at,
    actorUserId: row.actor_user_id,
  }));
  const bySession = new Map<string, ActionRow[]>();
  const consentActions = mapped.filter((row) => !row.sessionId);
  for (const action of mapped) {
    if (!action.sessionId) continue;
    const list = bySession.get(action.sessionId) ?? [];
    list.push(action);
    bySession.set(action.sessionId, list);
  }

  return (
    <Stack gap={2}>
      <Card
        title="Support sessions"
        description="Masquerade sessions and the actions recorded during them. Entry requires a live workspace consent grant."
      >
        {!sessions?.length && consentActions.length === 0 ? (
          <p className={styles.empty}>No support sessions yet.</p>
        ) : (
          <ul className={styles.list}>
            {consentActions.map((action) => (
              <li key={action.id} className={styles.row}>
                <div>
                  <strong>{supportAuditActionLabel(action.action)}</strong>
                  <p className={styles.meta}>
                    {tenantLabel(action.tenantId)}
                    {' · '}
                    {actorLabel(action.actorUserId)}
                    {' · '}
                    {new Date(action.createdAt).toLocaleString()}
                    {action.detail ? ` · ${action.detail}` : ''}
                  </p>
                </div>
              </li>
            ))}
            {(sessions ?? []).map((session) => {
              const grant = session.consent_grant_id
                ? (grantById.get(session.consent_grant_id) ?? null)
                : null;
              const status = supportSessionDisplayStatus({
                startedAt: session.started_at,
                endedAt: session.ended_at,
                tenantId: session.target_tenant_id,
                grant,
                nowMs,
              });
              return (
                <li key={session.id} className={styles.row}>
                  <div>
                    <strong>{tenantLabel(session.target_tenant_id)}</strong>
                    <p className={styles.meta}>
                      {actorLabel(session.admin_user_id)}
                      {' · Started '}
                      {new Date(session.started_at).toLocaleString()}
                      {session.ended_at
                        ? ` · Ended ${new Date(session.ended_at).toLocaleString()}`
                        : ` · ${status}`}
                      {session.consent_grant_id ? '' : ' · No consent grant'}
                    </p>
                    <ul className={styles.list}>
                      {(bySession.get(session.id) ?? []).map((action) => (
                        <li key={action.id}>
                          {supportAuditActionLabel(action.action)}
                          {action.detail ? ` — ${action.detail}` : ''}
                          {' · '}
                          {new Date(action.createdAt).toLocaleString()}
                        </li>
                      ))}
                    </ul>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </Stack>
  );
}
