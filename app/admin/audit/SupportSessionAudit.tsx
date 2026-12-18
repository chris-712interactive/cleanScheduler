import { Card } from '@/components/ui/Card';
import { Stack } from '@/components/layout/Stack';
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

export async function SupportSessionAudit() {
  const admin = createAdminClient();
  const { data: sessions, error: sessionError } = await admin
    .from('masquerade_sessions')
    .select('id, admin_user_id, target_tenant_id, started_at, ended_at, consent_grant_id')
    .order('started_at', { ascending: false })
    .limit(40);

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

  const { data: actions, error: actionError } = await admin
    .from('masquerade_session_actions')
    .select('id, tenant_id, masquerade_session_id, actor_user_id, action, detail, created_at')
    .order('created_at', { ascending: false })
    .limit(200);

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
  const { data: tenants } = tenantIds.length
    ? await admin.from('tenants').select('id, name, slug').in('id', tenantIds)
    : { data: [] };
  const tenantLabel = new Map(
    (tenants ?? []).map((tenant) => [tenant.id, `${tenant.name} (${tenant.slug})`]),
  );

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
                    {tenantLabel.get(action.tenantId) ?? action.tenantId}
                    {' · '}
                    {new Date(action.createdAt).toLocaleString()}
                    {action.detail ? ` · ${action.detail}` : ''}
                  </p>
                </div>
              </li>
            ))}
            {(sessions ?? []).map((session) => (
              <li key={session.id} className={styles.row}>
                <div>
                  <strong>
                    {tenantLabel.get(session.target_tenant_id) ?? session.target_tenant_id}
                  </strong>
                  <p className={styles.meta}>
                    Staff {session.admin_user_id}
                    {' · Started '}
                    {new Date(session.started_at).toLocaleString()}
                    {session.ended_at
                      ? ` · Ended ${new Date(session.ended_at).toLocaleString()}`
                      : ' · Open'}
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
            ))}
          </ul>
        )}
      </Card>
    </Stack>
  );
}
