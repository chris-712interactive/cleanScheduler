import Link from 'next/link';
import {
  qualityEventKindLabel,
  type QualityEventLoadStatus,
  type QualityEventRecord,
} from '@/lib/visits/visitQualityEvents';
import styles from './VisitQualityEventList.module.scss';

import { formatDateTimeInTimeZone } from '@/lib/datetime/formatInTimeZone';

function formatWhen(iso: string, timeZone?: string | null): string {
  return formatDateTimeInTimeZone(iso, timeZone, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function VisitQualityEventList({
  events,
  status,
  empty,
  linkVisits = false,
}: {
  events: QualityEventRecord[];
  status: QualityEventLoadStatus;
  empty: string;
  linkVisits?: boolean;
}) {
  if (status === 'missing') {
    return (
      <p className={styles.alert} role="alert">
        Complaints are not available yet. The quality log has not been set up.
      </p>
    );
  }
  if (status === 'error') {
    return (
      <p className={styles.alert} role="alert">
        Could not load complaints.
      </p>
    );
  }
  if (events.length === 0) {
    return <p className={styles.empty}>{empty}</p>;
  }

  return (
    <ul className={styles.list}>
      {events.map((event) => {
        const when = formatWhen(event.occurredAt);
        const place = [event.propertyLabel, event.visitTitle].filter(Boolean).join(' · ');
        return (
          <li key={event.id} className={styles.item}>
            <p className={styles.title}>
              <span className={styles.kind}>{qualityEventKindLabel(event.kind)}</span>
              {when ? <span className={styles.when}>{when}</span> : null}
            </p>
            <p className={styles.note}>{event.note?.trim() || 'No note'}</p>
            <p className={styles.meta}>
              {linkVisits ? (
                <Link href={`/schedule/${event.visitId}`}>{place || 'Visit'}</Link>
              ) : (
                place
              )}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
