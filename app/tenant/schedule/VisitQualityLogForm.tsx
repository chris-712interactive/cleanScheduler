'use client';

import { useActionState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { logComplaintAction, logRecleanAction, type QualityLogState } from './qualityEventActions';
import styles from './schedule.module.scss';

const initial: QualityLogState = { status: 'idle' };

function Feedback({ state }: { state: QualityLogState }) {
  if (state.status === 'saved') {
    return (
      <p className={styles.qualitySaved} role="status">
        {state.message}
      </p>
    );
  }
  if (state.status === 'error') {
    return (
      <p className={styles.qualityError} role="alert">
        {state.message}
      </p>
    );
  }
  return null;
}

export function VisitQualityLogForm({
  tenantSlug,
  visitId,
  cleaners,
}: {
  tenantSlug: string;
  visitId: string;
  cleaners: { id: string; label: string }[];
}) {
  const router = useRouter();
  const [complaintState, complaintAction, complaintPending] = useActionState(
    logComplaintAction,
    initial,
  );
  const [recleanState, recleanAction, recleanPending] = useActionState(logRecleanAction, initial);
  const pending = complaintPending || recleanPending;
  const refreshAfterSave = useRef(false);

  useEffect(() => {
    if (pending) {
      refreshAfterSave.current = true;
      return;
    }
    if (!refreshAfterSave.current) return;
    refreshAfterSave.current = false;
    if (complaintState.status === 'saved' || recleanState.status === 'saved') {
      router.refresh();
    }
  }, [pending, complaintState.status, recleanState.status, router]);

  return (
    <form action={complaintAction} className={styles.qualityLog} aria-label="Log quality">
      <input type="hidden" name="tenant_slug" value={tenantSlug} />
      <input type="hidden" name="visit_id" value={visitId} />
      <h2 className={styles.visitScheduleSectionTitle}>Quality</h2>
      <p className={styles.rowMeta}>
        Log a complaint or a re-clean against this visit. It shows on this visit, on the customer,
        and on the service location. Cleaning staff can read it on the visits they work.
      </p>
      <Feedback state={complaintState} />
      <Feedback state={recleanState} />
      <label className={styles.label}>
        Note
        <input name="note" className={styles.input} type="text" maxLength={2000} />
      </label>
      <label className={styles.label}>
        Attribute to
        <select
          name="cleaner_user_id"
          className={styles.select}
          defaultValue={cleaners[0]?.id ?? ''}
        >
          <option value="">No cleaner</option>
          {cleaners.map((cleaner) => (
            <option key={cleaner.id} value={cleaner.id}>
              {cleaner.label}
            </option>
          ))}
        </select>
      </label>
      <div className={styles.qualityActions}>
        <button
          type="submit"
          className={styles.qualitySubmit}
          disabled={pending}
          aria-busy={complaintPending}
        >
          {complaintPending ? 'Saving…' : 'Log complaint'}
        </button>
        <button
          type="submit"
          formAction={recleanAction}
          className={styles.qualitySubmit}
          disabled={pending}
          aria-busy={recleanPending}
        >
          {recleanPending ? 'Saving…' : 'Log re-clean'}
        </button>
      </div>
    </form>
  );
}
