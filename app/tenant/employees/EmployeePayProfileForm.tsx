'use client';

import { useActionState } from 'react';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import { saveMemberPayProfileAction, type PayProfileActionState } from './payProfileActions';
import type { CleanerPayType } from '@/lib/reports/cleanerPayReport';
import { formatCentsAsDollars } from '@/lib/billing/parseMoney';
import styles from './employeeEdit.module.scss';

const initial: PayProfileActionState = {};

export function EmployeePayProfileForm({
  tenantSlug,
  targetUserId,
  payType,
  hourlyRateCents,
  flatPerJobCents,
  commissionBps,
}: {
  tenantSlug: string;
  targetUserId: string;
  payType: CleanerPayType;
  hourlyRateCents: number;
  flatPerJobCents: number;
  commissionBps: number;
}) {
  const [state, formAction, pending] = useActionState(saveMemberPayProfileAction, initial);
  useFeedbackToast({ error: state.error, success: state.success, pending });

  return (
    <form action={formAction} className={styles.payForm}>
      <input type="hidden" name="tenant_slug" value={tenantSlug} />
      <input type="hidden" name="user_id" value={targetUserId} />
      <label className={styles.fieldLabel} htmlFor="pay_type">
        Pay type
        <select id="pay_type" name="pay_type" className={styles.select} defaultValue={payType}>
          <option value="hourly">Hourly</option>
          <option value="per_job">Per job</option>
          <option value="commission">Commission</option>
        </select>
      </label>
      <label className={styles.fieldLabel} htmlFor="hourly_dollars">
        Hourly rate (USD)
        <input
          id="hourly_dollars"
          name="hourly_dollars"
          className={styles.input}
          inputMode="decimal"
          defaultValue={formatCentsAsDollars(hourlyRateCents)}
        />
      </label>
      <label className={styles.fieldLabel} htmlFor="flat_dollars">
        Per job (USD)
        <input
          id="flat_dollars"
          name="flat_dollars"
          className={styles.input}
          inputMode="decimal"
          defaultValue={formatCentsAsDollars(flatPerJobCents)}
        />
      </label>
      <label className={styles.fieldLabel} htmlFor="commission_percent">
        Commission (%)
        <input
          id="commission_percent"
          name="commission_percent"
          className={styles.input}
          inputMode="decimal"
          defaultValue={(commissionBps / 100).toFixed(2)}
        />
      </label>
      <p className={styles.fieldHint}>
        The cleaner pay report uses the rate that matches the pay type, plus compensation rules and
        the cleaner’s share of tips. An approved period keeps the amounts from the day you approved
        it.
      </p>
      <Button type="submit" disabled={pending}>
        {pending ? 'Saving…' : 'Save pay profile'}
      </Button>
    </form>
  );
}
