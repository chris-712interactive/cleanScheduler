'use client';

import { useActionState } from 'react';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import {
  setCleanerPayPeriodStatusAction,
  type CleanerPayPeriodActionState,
} from './cleanerPayActions';
import type { CleanerPayPeriodState } from '@/lib/reports/cleanerPayReport';
import styles from './reports.module.scss';

const initial: CleanerPayPeriodActionState = {};

export function CleanerPayPeriodActions({
  tenantSlug,
  period,
  canManage,
}: {
  tenantSlug: string;
  period: CleanerPayPeriodState;
  canManage: boolean;
}) {
  const [state, formAction, pending] = useActionState(setCleanerPayPeriodStatusAction, initial);
  useFeedbackToast({ error: state.error, success: state.success, pending });

  if (!canManage || !period.periodStart || !period.periodEnd) return null;

  return (
    <form action={formAction} className={styles.exportActions}>
      <input type="hidden" name="tenant_slug" value={tenantSlug} />
      <input type="hidden" name="period_start" value={period.periodStart} />
      <input type="hidden" name="period_end" value={period.periodEnd} />
      {period.status === 'paid' ? (
        <p className={styles.hint}>This period is paid and read-only.</p>
      ) : (
        <>
          {period.status !== 'approved' ? (
            <Button type="submit" name="period_action" value="approve" disabled={pending}>
              {pending ? 'Saving…' : 'Approve period'}
            </Button>
          ) : (
            <Button type="submit" name="period_action" value="mark_paid" disabled={pending}>
              {pending ? 'Saving…' : 'Mark paid'}
            </Button>
          )}
        </>
      )}
    </form>
  );
}
