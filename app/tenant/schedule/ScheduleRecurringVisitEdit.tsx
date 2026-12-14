'use client';

import { useEffect, useId, useRef } from 'react';
import { formatVisitTime } from '@/lib/datetime/formatInTimeZone';
import { visitWindowHours } from '@/lib/schedule/scheduleRecurringEdit';
import type { ScheduleVisitVM } from '@/lib/tenant/scheduleVisitTypes';
import { VisitScheduleEditPanel } from './VisitScheduleEditPanel';
import type { SavedCrewOption } from '@/lib/crews/loadSavedCrews';
import type { EmployeeOption } from './ScheduleVisitForm';
import styles from './schedule.module.scss';

export function ScheduleRecurringVisitEdit({
  visit,
  tenantSlug,
  tenantTimezone,
  employeeOptions,
  savedCrews = [],
  onClose,
  onSaved,
}: {
  visit: ScheduleVisitVM;
  tenantSlug: string;
  tenantTimezone: string;
  employeeOptions: EmployeeOption[];
  savedCrews?: SavedCrewOption[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const titleId = useId();
  const closeButton = useRef<HTMLButtonElement>(null);
  const timeLabel = `${formatVisitTime(visit.starts_at, tenantTimezone)} – ${formatVisitTime(visit.ends_at, tenantTimezone)}`;

  useEffect(() => {
    closeButton.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className={styles.scheduleEditBackdrop} onClick={onClose}>
      <aside
        className={styles.scheduleEditPanel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
      >
        <div className={styles.scheduleEditHeader}>
          <div>
            <h2 id={titleId} className={styles.scopeTitle}>
              Edit visit
            </h2>
            <p className={styles.scopeCopy}>
              {visit.customerName} · {timeLabel}
            </p>
          </div>
          <button ref={closeButton} type="button" className={styles.scopeCancel} onClick={onClose}>
            Close
          </button>
        </div>
        <VisitScheduleEditPanel
          tenantSlug={tenantSlug}
          tenantTimezone={tenantTimezone}
          visitId={visit.id}
          startsAtIso={visit.starts_at}
          endsAtIso={visit.ends_at}
          durationHours={visitWindowHours(visit.starts_at, visit.ends_at)}
          durationSourceLabel="This visit"
          currentAssigneeUserIds={visit.assigneeUserIds}
          employeeOptions={employeeOptions}
          savedCrews={savedCrews}
          isConsultation={visit.visitPurpose === 'consultation'}
          seriesVisit
          onSaved={onSaved}
        />
      </aside>
    </div>
  );
}
