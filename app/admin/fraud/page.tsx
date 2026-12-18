import Link from 'next/link';
import { PageHeader } from '@/components/portal/PageHeader';
import { Container } from '@/components/layout/Container';
import { Card } from '@/components/ui/Card';
import { Stack } from '@/components/layout/Stack';
import { StatusPill } from '@/components/ui/StatusPill';
import { EmptyState } from '@/components/ui/EmptyState';
import { Button } from '@/components/ui/Button';
import { createAdminClient } from '@/lib/supabase/server';
import { loadAdminFraudAlerts, type FraudAlertKind } from '@/lib/admin/loadAdminFraudAlerts';
import { loadOpenFraudSignals, refreshFraudInboxSignals } from '@/lib/admin/fraudPhase2';
import { reviewFraudSignalAction } from '@/lib/admin/fraudPhase2Actions';
import { requirePlatformAdmin } from '@/lib/auth/portalAccess';
import styles from '../tenants/tenants.module.scss';

export const dynamic = 'force-dynamic';

function toneForKind(kind: FraudAlertKind): 'danger' | 'warning' | 'neutral' {
  switch (kind) {
    case 'dispute':
    case 'velocity_blocked':
    case 'high_risk':
    case 'connect_enforced':
      return 'danger';
    case 'access_suspended':
    case 'connect_frozen':
    case 'playbook':
      return 'warning';
    default:
      return 'neutral';
  }
}

function labelForKind(kind: FraudAlertKind): string {
  switch (kind) {
    case 'dispute':
      return 'Dispute';
    case 'velocity_blocked':
      return 'Velocity';
    case 'access_suspended':
      return 'Suspended';
    case 'connect_frozen':
      return 'Frozen';
    case 'high_risk':
      return 'High risk';
    case 'playbook':
      return 'Playbook';
    case 'connect_enforced':
      return 'Stripe';
    default:
      return kind;
  }
}

export default async function AdminFraudAlertsPage({
  searchParams,
}: {
  searchParams: Promise<{ review?: string | string[] }>;
}) {
  await requirePlatformAdmin('/fraud');
  const sp = await searchParams;
  const review = Array.isArray(sp.review) ? sp.review[0] : sp.review;
  const admin = createAdminClient();
  const alerts = await loadAdminFraudAlerts(admin, { limit: 100 });
  await refreshFraudInboxSignals(admin);
  const signals = await loadOpenFraudSignals(admin, 50);
  const reviewMessage =
    review === 'confirmed'
      ? 'Signal confirmed. The high-risk flag is on and Connect velocity is tighter.'
      : review === 'dismissed'
        ? 'Signal dismissed for this window.'
        : review === 'failed'
          ? 'That review did not save. Check that the signal is still open for this workspace.'
          : null;

  return (
    <>
      <PageHeader
        title="Fraud alerts"
        description="Connect velocity blocks, disputes, open risk signals, and recent admin risk actions (last 30 days)."
      />

      <Container size="lg">
        <p className={styles.backWrap}>
          <Link href="/fraud/signup-blocks" className={styles.backLink}>
            Manage signup email blocks →
          </Link>
        </p>
        {reviewMessage ? <p className={styles.empty}>{reviewMessage}</p> : null}
        <Card
          title="Open risk signals"
          description="Scored from disputes, velocity blocks, and checkout activity. Confirming sets the high-risk flag."
        >
          {signals.length === 0 ? (
            <p className={styles.empty}>
              No open signals. A missing phase 2 migration also leaves this list empty.
            </p>
          ) : (
            <Stack gap={2}>
              {signals.map((signal) => (
                <div key={signal.id}>
                  <div className={styles.meta}>
                    <StatusPill tone={signal.severity === 'high' ? 'danger' : 'warning'}>
                      {signal.severity === 'high' ? 'High' : 'Watch'} · {signal.score}
                    </StatusPill>
                    <span className={styles.alertKind}>
                      {signal.tenantName ?? signal.tenantSlug ?? signal.tenantId}
                    </span>
                  </div>
                  <p className={styles.name}>{signal.title}</p>
                  <p className={styles.empty}>{signal.detail}</p>
                  {signal.tenantSlug ? (
                    <p className={styles.backWrap}>
                      <Link href={`/tenants/${signal.tenantSlug}`} className={styles.backLink}>
                        Open tenant →
                      </Link>
                    </p>
                  ) : null}
                  <form action={reviewFraudSignalAction} className={styles.riskForm}>
                    <input type="hidden" name="signal_id" value={signal.id} />
                    <input type="hidden" name="tenant_id" value={signal.tenantId} />
                    <input type="hidden" name="tenant_slug" value={signal.tenantSlug ?? ''} />
                    <label className={styles.riskReasonLabel} htmlFor={`note-${signal.id}`}>
                      Review note
                    </label>
                    <input
                      id={`note-${signal.id}`}
                      name="note"
                      className={styles.riskReasonInput}
                      maxLength={500}
                    />
                    <div className={styles.meta}>
                      <Button type="submit" name="decision" value="confirm" variant="danger">
                        Confirm high risk
                      </Button>
                      <Button type="submit" name="decision" value="dismiss" variant="secondary">
                        Dismiss
                      </Button>
                    </div>
                  </form>
                </div>
              ))}
            </Stack>
          )}
        </Card>
        {alerts.length === 0 ? (
          <EmptyState
            title="No recent alerts"
            description="Velocity blocks, Connect disputes, and admin freeze/suspend actions will appear here."
          />
        ) : (
          <Stack gap={2}>
            {alerts.map((alert) => (
              <Card
                key={alert.id}
                title={alert.title}
                description={new Date(alert.createdAt).toLocaleString()}
              >
                <div className={styles.meta}>
                  <StatusPill tone={toneForKind(alert.kind)}>{labelForKind(alert.kind)}</StatusPill>
                  <span className={styles.alertKind}>
                    {alert.tenantSlug ?? alert.tenantId ?? 'Unknown tenant'}
                  </span>
                </div>
                {alert.tenantName ? <p className={styles.name}>{alert.tenantName}</p> : null}
                <p className={styles.empty}>{alert.detail}</p>
                {alert.href ? (
                  <p className={styles.backWrap}>
                    <Link href={alert.href} className={styles.backLink}>
                      Open tenant →
                    </Link>
                  </p>
                ) : null}
              </Card>
            ))}
          </Stack>
        )}
      </Container>
    </>
  );
}
