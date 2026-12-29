'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import {
  commitImportedVisitAssignment,
  previewImportedVisitAssignment,
} from '@/app/tenant/employees/importActions';
import type {
  CleanerReviewCommitResult,
  CleanerReviewPreview,
} from '@/lib/tenant/employeeImport/types';
import styles from '../import.module.scss';

export function ImportedVisitAssignWizard({ tenantSlug }: { tenantSlug: string }) {
  const [preview, setPreview] = useState<CleanerReviewPreview | null>(null);
  const [choices, setChoices] = useState<
    Record<string, { personId?: string; crewId?: string; separator?: string }>
  >({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useFeedbackToast({ error, pending });
  const [result, setResult] = useState<CleanerReviewCommitResult | null>(null);

  useEffect(() => {
    const data = new FormData();
    data.set('tenant_slug', tenantSlug);
    void previewImportedVisitAssignment(data).then((next) => {
      if (!next.ok) {
        setError(next.error);
        return;
      }
      setPreview(next);
    });
  }, [tenantSlug]);

  async function onCommit() {
    if (!preview) return;
    setPending(true);
    setError(null);
    const payload: Record<
      string,
      {
        userIds?: string[];
        rosterIds?: string[];
        crewId?: string | null;
        separator?: string | null;
      }
    > = {};
    for (const row of preview.rows) {
      const choice = choices[row.cleanerValue] ?? {};
      const person = preview.people.find((item) => item.id === choice.personId);
      payload[row.cleanerValue] = {
        userIds: person?.kind === 'member' ? [person.id] : row.resolvedUserIds,
        rosterIds: person?.kind === 'roster' ? [person.id] : row.resolvedRosterIds,
        crewId: choice.crewId || null,
        separator: choice.separator || null,
      };
    }
    const data = new FormData();
    data.set('tenant_slug', tenantSlug);
    data.set('choices', JSON.stringify(payload));
    const next = await commitImportedVisitAssignment(data);
    setPending(false);
    if (!next.ok) {
      setError(next.error ?? 'Could not assign imported visits.');
      return;
    }
    setResult(next);
  }

  if (!preview && !error) return <p className={styles.hint}>Loading imported cleaner values…</p>;

  return (
    <div className={styles.panel}>
      {error ? <p className={styles.error}>{error}</p> : null}
      {preview ? (
        <>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Imported cleaner</th>
                  <th>Visits</th>
                  <th>Match</th>
                  <th>Assign to</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row) => (
                  <tr key={row.cleanerValue}>
                    <td>
                      {row.cleanerValue}
                      {row.fromNote ? (
                        <p className={styles.warning}>Suggested from the imported cleaner note.</p>
                      ) : null}
                      {row.conflict ? (
                        <p className={styles.warning}>
                          Collapsed series rows named different cleaners.
                        </p>
                      ) : null}
                      {row.ambiguous ? (
                        <p className={styles.warning}>More than one person matches. Choose one.</p>
                      ) : null}
                    </td>
                    <td>
                      {row.visitCount} visits, {row.seriesCount} series
                    </td>
                    <td>{row.matchLabel ?? (row.unresolved ? 'Needs a choice' : 'Matched')}</td>
                    <td>
                      <select
                        value={choices[row.cleanerValue]?.personId ?? ''}
                        onChange={(event) =>
                          setChoices((current) => ({
                            ...current,
                            [row.cleanerValue]: {
                              ...current[row.cleanerValue],
                              personId: event.target.value,
                            },
                          }))
                        }
                      >
                        <option value="">
                          {row.matchLabel ? `Keep ${row.matchLabel}` : 'Leave unassigned'}
                        </option>
                        {preview.people.map((person) => (
                          <option key={person.id} value={person.id}>
                            {person.label}
                          </option>
                        ))}
                      </select>
                      {preview.crews.length > 0 ? (
                        <select
                          value={choices[row.cleanerValue]?.crewId ?? ''}
                          onChange={(event) =>
                            setChoices((current) => ({
                              ...current,
                              [row.cleanerValue]: {
                                ...current[row.cleanerValue],
                                crewId: event.target.value,
                              },
                            }))
                          }
                        >
                          <option value="">No saved crew</option>
                          {preview.crews.map((crew) => (
                            <option key={crew.id} value={crew.id}>
                              {crew.label}
                            </option>
                          ))}
                        </select>
                      ) : null}
                      {row.unresolved ? (
                        <input
                          placeholder="Separator, such as ,"
                          value={choices[row.cleanerValue]?.separator ?? ''}
                          onChange={(event) =>
                            setChoices((current) => ({
                              ...current,
                              [row.cleanerValue]: {
                                ...current[row.cleanerValue],
                                separator: event.target.value,
                              },
                            }))
                          }
                        />
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview.rows.length === 0 ? (
            <p className={styles.hint}>No imported cleaner values need a review.</p>
          ) : (
            <Button type="button" onClick={() => void onCommit()} disabled={pending}>
              Confirm assignment
            </Button>
          )}
        </>
      ) : null}
      {result ? (
        <section className={styles.result} aria-live="polite">
          <p>
            Assigned {result.visitsAssigned ?? 0} visits and updated {result.seriesUpdated ?? 0}{' '}
            series. Left {result.leftUnassigned ?? 0} unassigned. No email, text messages, or
            webhooks were sent.
          </p>
          <Link href="/schedule">Back to schedule</Link>
        </section>
      ) : null}
    </div>
  );
}
