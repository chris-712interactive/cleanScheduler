import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/portal/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { FeedbackToasts } from '@/components/ui/FeedbackToast';
import { FormField } from '@/components/ui/FormField';
import { Input } from '@/components/ui/Input';
import { Stack } from '@/components/layout/Stack';
import { StatusPill } from '@/components/ui/StatusPill';
import { createAdminClient } from '@/lib/supabase/server';
import {
  addCommissionAdjustmentAction,
  approveCommissionStatementAction,
  markCommissionStatementPaidAction,
  requireCommissionViewer,
} from '@/lib/commissions/actions';
import { formatCommissionUsd, loadCommissionStatementDetail } from '@/lib/commissions/queries';
import { isPayable } from '@/lib/commissions/calculate';
import styles from '../commissions.module.scss';

export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function firstParam(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

export default async function CommissionStatementPage({ params, searchParams }: PageProps) {
  const { id } = await params;
  const viewer = await requireCommissionViewer(`/commissions/${id}`);
  const sp = await searchParams;
  const detail = await loadCommissionStatementDetail(createAdminClient(), id, {
    viewerUserId: viewer.repUserId,
    isAdmin: viewer.isAdmin,
  });
  if (!detail) notFound();
  const { statement, lines } = detail;
  const err = firstParam(sp.error);
  const notice = firstParam(sp.notice);

  return (
    <>
      <PageHeader
        title={`Statement ${statement.period_year}-${String(statement.period_month).padStart(2, '0')}`}
        description="Company, date, payment, rate, and commission. Pending rows become payable 30 days after the Stripe payment."
        actions={
          <>
            <Button as={Link} href="/commissions" variant="secondary">
              All statements
            </Button>
            <Button as={Link} href={`/commissions/${statement.id}/export`} variant="secondary">
              Export CSV
            </Button>
          </>
        }
      />
      <FeedbackToasts
        messages={[
          err ? { title: err, variant: 'danger' } : null,
          notice ? { title: notice, variant: 'success' } : null,
        ]}
      />
      <Stack gap={6}>
        <Card title="Status">
          <p>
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
            </StatusPill>{' '}
            {formatCommissionUsd(statement.total_cents)}
          </p>
          {statement.payment_reference ? (
            <p className={styles.muted}>Paid reference {statement.payment_reference}</p>
          ) : null}
          {viewer.isAdmin && statement.status === 'owed' ? (
            <form action={approveCommissionStatementAction}>
              <input type="hidden" name="statementId" value={statement.id} />
              <Button type="submit" variant="primary">
                Approve
              </Button>
            </form>
          ) : null}
          {viewer.isAdmin && statement.status === 'approved' ? (
            <form action={markCommissionStatementPaidAction} className={styles.form}>
              <input type="hidden" name="statementId" value={statement.id} />
              <FormField label="Payment date" htmlFor="paidAt">
                <Input id="paidAt" name="paidAt" type="date" />
              </FormField>
              <FormField label="Payment reference" htmlFor="paymentReference">
                <Input id="paymentReference" name="paymentReference" required />
              </FormField>
              <Button type="submit" variant="primary">
                Mark paid
              </Button>
            </form>
          ) : null}
        </Card>
        <Card title="Lines">
          {lines.length === 0 ? (
            <p>No lines on this statement.</p>
          ) : (
            <ul className={styles.list}>
              {lines.map((line) => (
                <li key={line.id} className={styles.row}>
                  <div>
                    <strong>{line.company_name ?? 'Company'}</strong>
                    <p className={styles.muted}>
                      {line.earned_at.slice(0, 10)} · {line.kind}
                      {line.rate_bps != null ? ` · ${(line.rate_bps / 100).toFixed(2)}%` : ''}
                      {isPayable(line.payable_at) ? ' · payable' : ' · pending'}
                    </p>
                    {line.reason ? <p className={styles.muted}>{line.reason}</p> : null}
                  </div>
                  <span>{formatCommissionUsd(line.amount_cents)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        {viewer.isAdmin && statement.status !== 'paid' ? (
          <Card title="Adjustment">
            <form action={addCommissionAdjustmentAction} className={styles.form}>
              <input type="hidden" name="statementId" value={statement.id} />
              <FormField label="Amount (USD)" htmlFor="amount">
                <Input id="amount" name="amount" required />
              </FormField>
              <FormField label="Reason" htmlFor="reason">
                <Input id="reason" name="reason" required />
              </FormField>
              <Button type="submit" variant="secondary">
                Add adjustment
              </Button>
            </form>
          </Card>
        ) : null}
      </Stack>
    </>
  );
}
