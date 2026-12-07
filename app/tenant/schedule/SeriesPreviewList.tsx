import type { SeriesPreviewVisit } from '@/lib/schedule/seriesVisitPreview';
import styles from './schedule.module.scss';

export function SeriesPreviewList({
  visits,
  hint,
}: {
  visits: SeriesPreviewVisit[];
  hint?: string | null;
}) {
  return (
    <div className={styles.seriesPreview} role="region" aria-label="Visits in the next 60 days">
      <p className={styles.seriesPreviewTitle}>Next 60 days</p>
      {hint ? <p className={styles.seriesPreviewHint}>{hint}</p> : null}
      {visits.length === 0 ? (
        <p className={styles.seriesPreviewHint}>No visits in the next 60 days.</p>
      ) : (
        <ul className={styles.seriesPreviewList}>
          {visits.map((visit) => (
            <li key={visit.startsAt}>
              <span>{visit.dateLabel}</span>
              <span>{visit.timeLabel}</span>
              <span>{visit.cleanerName}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
