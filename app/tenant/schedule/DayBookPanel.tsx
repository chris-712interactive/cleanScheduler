'use client';

import { useEffect, useState } from 'react';
import styles from './schedule.module.scss';

type DayBookResponse = {
  visits: { id: string; label: string; timeLabel: string }[];
  gaps: { fromId: string; toId: string; label: string }[];
};

export function DayBookPanel({
  dateKey,
  crewUserIds,
  excludeVisitId = null,
}: {
  dateKey: string | null;
  crewUserIds: readonly string[];
  excludeVisitId?: string | null;
}) {
  const crewKey = crewUserIds.join(',');
  const [book, setBook] = useState<DayBookResponse | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');

  useEffect(() => {
    if (!dateKey) {
      setBook(null);
      setStatus('idle');
      return;
    }

    const crewIds = crewKey ? crewKey.split(',') : [];
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setStatus('loading');
      try {
        const params = new URLSearchParams({ date: dateKey });
        if (excludeVisitId) params.set('exclude', excludeVisitId);
        for (const id of crewIds) {
          if (id) params.append('crew', id);
        }
        const response = await fetch(`/api/tenant/schedule/day-book?${params}`, {
          signal: controller.signal,
        });
        if (!response.ok) {
          setBook(null);
          setStatus('error');
          return;
        }
        const json = (await response.json()) as DayBookResponse;
        setBook({
          visits: json.visits ?? [],
          gaps: json.gaps ?? [],
        });
        setStatus('idle');
      } catch {
        if (!controller.signal.aborted) {
          setBook(null);
          setStatus('error');
        }
      }
    }, 250);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [crewKey, dateKey, excludeVisitId]);

  if (!dateKey) return null;

  return (
    <section className={styles.dayBook} aria-label="Already booked this day">
      <h2 className={styles.dayBookTitle}>Already booked this day</h2>
      {status === 'loading' && !book ? (
        <p className={styles.dayBookEmpty}>Loading this day…</p>
      ) : null}
      {status === 'error' ? (
        <p className={styles.dayBookEmpty}>Could not load this day’s visits.</p>
      ) : null}
      {book && book.visits.length === 0 ? (
        <p className={styles.dayBookEmpty}>No other visits are booked.</p>
      ) : null}
      {book && book.visits.length > 0 ? (
        <ol className={styles.dayBookList}>
          {book.visits.map((visit, index) => {
            const gap = index > 0 ? book.gaps[index - 1] : null;
            return (
              <li key={visit.id}>
                {gap ? <p className={styles.dayBookGap}>{gap.label}</p> : null}
                <p className={styles.dayBookVisit}>
                  <span>{visit.label}</span>
                  <span>{visit.timeLabel}</span>
                </p>
              </li>
            );
          })}
        </ol>
      ) : null}
    </section>
  );
}

export function dateKeyFromDatetimeLocal(value: string): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
  return match?.[1] ?? null;
}
