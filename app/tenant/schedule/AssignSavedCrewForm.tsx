'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import { ScheduleOverlapConfirm } from '@/components/schedule/ScheduleOverlapConfirm';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import { useServerActionVisitPatch } from '@/lib/hooks/useServerActionVisitPatch';
import type { SavedCrewOption } from '@/lib/crews/loadSavedCrews';
import type { VisitDetailPatch } from '@/lib/tenant/visitDetailPatch';
import { assignSavedCrewAction } from './assignCrewAction';
import type { ScheduleFormState } from './actions';
import styles from './schedule.module.scss';

const initial: ScheduleFormState = {};

export function AssignSavedCrewForm({
  tenantSlug,
  visitId,
  crews,
  seriesVisit = false,
  onVisitPatch,
  onAssigned,
}: {
  tenantSlug: string;
  visitId: string;
  crews: SavedCrewOption[];
  seriesVisit?: boolean;
  onVisitPatch?: (patch: VisitDetailPatch) => void;
  onAssigned?: (assigneeUserIds: string[]) => void;
}) {
  const [state, formAction, pending] = useActionState(assignSavedCrewAction, initial);
  const [crewId, setCrewId] = useState('');
  const [confirmUnavailable, setConfirmUnavailable] = useState(false);
  const [overlapConfirm, setOverlapConfirm] = useState(false);
  useFeedbackToast({
    error: state.error,
    success: state.success,
    successMessage: 'Crew assignment saved.',
    pending,
  });
  useServerActionVisitPatch(state.success, state.visitPatch, onVisitPatch);
  const onAssignedRef = useRef(onAssigned);
  useEffect(() => {
    onAssignedRef.current = onAssigned;
  }, [onAssigned]);

  useEffect(() => {
    if (!state.success || !state.visitPatch?.assigneeUserIds) return;
    onAssignedRef.current?.(state.visitPatch.assigneeUserIds);
  }, [state.success, state.visitPatch]);

  useEffect(() => {
    setConfirmUnavailable(false);
    setOverlapConfirm(false);
  }, [state.error, state.success, state.needsOverlapConfirm, crewId]);

  if (crews.length === 0) return null;

  const conflicts = state.conflicts ?? [];
  const hasConflicts = conflicts.length > 0;

  return (
    <form action={formAction} className={styles.assignCrewForm}>
      <input type="hidden" name="tenant_slug" value={tenantSlug} />
      <input type="hidden" name="visit_id" value={visitId} />
      {confirmUnavailable ? <input type="hidden" name="confirm_unavailable" value="true" /> : null}

      <label className={styles.scheduleFilterField} htmlFor={`assign-crew-${visitId}`}>
        <span className={styles.scheduleFilterLabel}>Assign crew</span>
        <select
          id={`assign-crew-${visitId}`}
          name="crew_id"
          className={styles.filterSelect}
          value={crewId}
          onChange={(event) => setCrewId(event.target.value)}
          required
        >
          <option value="">Choose a saved crew</option>
          {crews.map((crew) => (
            <option key={crew.id} value={crew.id}>
              {crew.name}
            </option>
          ))}
        </select>
      </label>
      {state.error ? (
        <p className={styles.error} role="alert">
          {state.error}
        </p>
      ) : null}

      <p className={styles.assignCrewHint}>
        {seriesVisit
          ? 'This copies the crew onto this visit. Check the box to save that crew on the repeating series so upcoming visits and newly generated visits use its current members. Completed visits stay as they are.'
          : 'This copies the crew’s current members onto this visit. You can still change who is assigned afterward.'}
      </p>
      {seriesVisit ? (
        <label className={styles.assignCrewSeries}>
          <input type="checkbox" name="edit_scope" value="future" />
          Use this crew for the whole repeating series
        </label>
      ) : null}

      {state.needsOverlapConfirm && !confirmUnavailable && conflicts.length === 0 ? (
        <div className={styles.confirmBox} role="status">
          <p>Some selected crew are unavailable at this time.</p>
          <button
            type="button"
            className={styles.confirmBtn}
            onClick={() => setConfirmUnavailable(true)}
          >
            Assign anyway
          </button>
        </div>
      ) : null}

      <ScheduleOverlapConfirm
        conflicts={conflicts}
        showConfirmField={hasConflicts}
        confirmChecked={overlapConfirm}
        onConfirmChange={setOverlapConfirm}
      />

      <div className={styles.visitRescheduleActions}>
        <button
          type="submit"
          className={styles.submit}
          disabled={pending || !crewId || (hasConflicts && !overlapConfirm)}
        >
          {pending ? 'Assigning…' : 'Assign crew'}
        </button>
      </div>
    </form>
  );
}
