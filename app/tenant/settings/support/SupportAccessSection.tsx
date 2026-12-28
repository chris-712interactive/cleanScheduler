import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import {
  SUPPORT_CONSENT_DURATIONS_MINUTES,
  supportAuditActionLabel,
  supportConsentDurationLabel,
  type SupportAccessKind,
} from '@/lib/auth/supportConsent';
import type { SupportAccessSnapshot } from '@/lib/auth/loadSupportAccess';
import { formatWorkspaceDateTime } from '@/lib/datetime/formatInTimeZone';
import { grantTenantSupportAccessAction } from './supportAccessActions';
import { SupportAccessRevokeButton } from './SupportAccessRevokeButton';
import styles from './support-settings.module.scss';

function statusCopy(
  snapshot: SupportAccessSnapshot,
  timeZone: string | null,
): { title: string; body: string } {
  if (!snapshot.schemaReady || snapshot.status === 'unavailable') {
    return {
      title: 'Support access is not ready',
      body: 'This workspace cannot allow support entry until the database update is applied.',
    };
  }
  const until = snapshot.grant
    ? formatWorkspaceDateTime(snapshot.grant.expires_at, timeZone)
    : null;
  const who = snapshot.grantedByName ? ` Allowed by ${snapshot.grantedByName}.` : '';
  switch (snapshot.status as SupportAccessKind) {
    case 'in_session':
      return {
        title: 'Support is in this workspace',
        body: `A support session is open now.${until ? ` The allowance runs until ${until}.` : ''}${who}`,
      };
    case 'active':
      return {
        title: 'Support may enter',
        body: `Support can open this workspace until ${until ?? 'the allowance ends'}. No one is in it right now.${who}`,
      };
    case 'expired':
      return {
        title: 'Support cannot enter',
        body: `The last allowance ended ${until ?? 'already'}. Allow access again if you want help inside the account.`,
      };
    case 'revoked':
      return {
        title: 'Support access is off',
        body: 'The last allowance was ended. Support cannot enter until an owner or admin allows it again.',
      };
    default:
      return {
        title: 'Support cannot enter',
        body: 'Allow access for a limited time if you want Clean Scheduler support to open this workspace.',
      };
  }
}

export function SupportAccessSection({
  tenantSlug,
  snapshot,
  notice,
  timeZone,
}: {
  tenantSlug: string;
  snapshot: SupportAccessSnapshot;
  notice: string | null;
  timeZone: string | null;
}) {
  const copy = statusCopy(snapshot, timeZone);
  const showGrant = snapshot.schemaReady && !snapshot.canRevoke && snapshot.status !== 'in_session';

  return (
    <Card title="Support access" description={copy.body}>
      <div className={styles.access}>
        <p className={styles.accessTitle}>{copy.title}</p>
        {notice ? <p className={styles.notice}>{notice}</p> : null}
        {snapshot.canRevoke ? <SupportAccessRevokeButton tenantSlug={tenantSlug} /> : null}
        {showGrant ? (
          <form action={grantTenantSupportAccessAction} className={styles.form}>
            <input type="hidden" name="tenant_slug" value={tenantSlug} />
            <label className={styles.field}>
              <span>How long support may enter</span>
              <select className={styles.duration} name="duration_minutes" defaultValue="240">
                {SUPPORT_CONSENT_DURATIONS_MINUTES.map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {supportConsentDurationLabel(minutes)}
                  </option>
                ))}
              </select>
            </label>
            <Button type="submit">Allow support to enter</Button>
          </form>
        ) : null}

        {snapshot.schemaReady ? (
          <div className={styles.audit}>
            <h3 className={styles.auditHeading}>Support activity</h3>
            {snapshot.consentActions.length === 0 && snapshot.sessions.length === 0 ? (
              <p className={styles.muted}>No support sessions yet.</p>
            ) : (
              <ul className={styles.auditList}>
                {snapshot.consentActions.map((action) => (
                  <li key={action.id} className={styles.session}>
                    <strong>{supportAuditActionLabel(action.action)}</strong>
                    <span className={styles.ticketMeta}>
                      {formatWorkspaceDateTime(action.createdAt, timeZone)}
                      {action.detail ? ` · ${action.detail}` : ''}
                    </span>
                  </li>
                ))}
                {snapshot.sessions.map((session) => (
                  <li key={session.id} className={styles.session}>
                    <strong>{session.endedAt ? 'Support session ended' : 'Support session'}</strong>
                    <span className={styles.ticketMeta}>
                      Started {formatWorkspaceDateTime(session.startedAt, timeZone)}
                      {session.endedAt
                        ? ` · Ended ${formatWorkspaceDateTime(session.endedAt, timeZone)}`
                        : ' · Open'}
                    </span>
                    {session.actions.length > 0 ? (
                      <ul className={styles.actions}>
                        {session.actions.map((action) => (
                          <li key={action.id}>
                            {supportAuditActionLabel(action.action)}
                            {action.detail ? ` — ${action.detail}` : ''}
                            <span className={styles.ticketMeta}>
                              {formatWorkspaceDateTime(action.createdAt, timeZone)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className={styles.muted}>No actions recorded for this session.</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
      </div>
    </Card>
  );
}
