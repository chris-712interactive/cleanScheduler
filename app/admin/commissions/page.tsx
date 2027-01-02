import Link from 'next/link';
import { PageHeader } from '@/components/portal/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Stack } from '@/components/layout/Stack';
import { StatusPill } from '@/components/ui/StatusPill';
import { createAdminClient } from '@/lib/supabase/server';
import { requireCommissionViewer } from '@/lib/commissions/actions';
import {
  formatCommissionUsd,
  listCommissionStatements,
  loadCommissionMonthSummary,
} from '@/lib/commissions/queries';
import { refreshOpenCommissionStatements } from '@/lib/commissions/statements';
import styles from './commissions.module.scss';

export const dynamic = 'force-dynamic';

export default async function CommissionsPage() {
  const viewer = await requireCommissionViewer('/commissions');
  const admin = createAdminClient();
  await refreshOpenCommissionStatements(admin);
  const statements = await listCommissionStatements(admin, {
    isAdmin: viewer.isAdmin,
    repUserId: viewer.isAdmin ? null : viewer.repUserId,
  });
  const summary = await loadCommissionMonthSummary(admin, {
    repUserId: viewer.repUserId,
    isAdmin: viewer.isAdmin,
  });

  return (
    <>
      <PageHeader
        title="Commissions"
        description="Year-one 25% of actual platform payments, plus a monthly residual. Amounts stay pending for 30 days. Payouts are manual."
        actions={
          <Button as={Link} href="/commissions/export" variant="secondary">
            Export CSV
          </Button>
        }
      />
      <Stack gap={6}>
        <Card title="This month">
          <p className={styles.summary}>
            Pending {formatCommissionUsd(summary.pendingCents)} · Payable{' '}
            {formatCommissionUsd(summary.payableCents)}
          </p>
        </Card>
        <Card title="Statements">
          {statements.length === 0 ? (
            <p>No commission statements yet.</p>
          ) : (
            <ul className={styles.list}>
              {statements.map((statement) => (
                <li key={statement.id} className={styles.row}>
                  <div>
                    <Link href={`/commissions/${statement.id}`} className={styles.link}>
                      {statement.period_year}-{String(statement.period_month).padStart(2, '0')}
                    </Link>
                    {viewer.isAdmin ? (
                      <p className={styles.muted}>Rep {statement.rep_user_id}</p>
                    ) : null}
                  </div>
                  <div className={styles.meta}>
                    <span>{formatCommissionUsd(statement.total_cents)}</span>
                    <StatusPill
                      tone={
                        statement.status === 'paid'
                          ? 'success'
                          : statement.status === 'approved'
                            ? 'brand'
                            : 'warning'
                      }
                    >
                      {statement.status}
                    </StatusPill>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </Stack>
    </>
  );
}
