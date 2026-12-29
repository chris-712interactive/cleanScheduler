'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import {
  commitEmployeeImportAction,
  previewEmployeeImport,
} from '@/app/tenant/employees/importActions';
import {
  buildEmployeeImportErrorCsv,
  buildEmployeeImportTemplateCsv,
} from '@/lib/tenant/employeeImport/errorCsv';
import { employeeSkipReasonLabel } from '@/lib/tenant/employeeImport/matchExisting';
import {
  EMPLOYEE_IMPORT_FIELDS,
  type EmployeeImportColumnMap,
  type EmployeeImportCommitResult,
  type EmployeeImportFieldKey,
  type EmployeeImportIssue,
  type EmployeeImportPreview,
  type EmployeeImportSource,
} from '@/lib/tenant/employeeImport/types';
import styles from './import.module.scss';

function downloadCsv(filename: string, csv: string) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function EmployeeImportWizard({ tenantSlug }: { tenantSlug: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [source, setSource] = useState<EmployeeImportSource>('csv');
  const [columnMap, setColumnMap] = useState<EmployeeImportColumnMap>({});
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapDirty, setMapDirty] = useState(false);
  const [overrides, setOverrides] = useState<
    Record<string, { selected?: boolean; email?: string }>
  >({});
  const [pending, setPending] = useState<'preview' | 'commit' | null>(null);
  const commitLock = useRef(false);
  const [error, setError] = useState<string | null>(null);
  useFeedbackToast({ error, pending: pending != null });
  const [preview, setPreview] = useState<EmployeeImportPreview | null>(null);
  const [result, setResult] = useState<EmployeeImportCommitResult | null>(null);

  function formData(): FormData | null {
    if (source !== 'visits' && !file) {
      setError('Choose a CSV file to import.');
      return null;
    }
    const data = new FormData();
    data.set('tenant_slug', tenantSlug);
    if (file) data.set('file', file);
    data.set('import_source', source);
    data.set('column_map', Object.keys(columnMap).length > 0 ? JSON.stringify(columnMap) : '');
    data.set('overrides', JSON.stringify(overrides));
    return data;
  }

  function resetPreview() {
    setPreview(null);
    setResult(null);
    setError(null);
  }

  async function onPreview() {
    const data = formData();
    if (!data) return;
    setPending('preview');
    setError(null);
    const next = await previewEmployeeImport(data);
    setPending(null);
    if (!next.ok) {
      setError(next.error);
      return;
    }
    setPreview(next);
    setHeaders(next.headers);
    setMapDirty(false);
    const nextMap: EmployeeImportColumnMap = {};
    for (const field of next.fieldMap) nextMap[field.key] = field.header;
    if (next.fieldMap.length > 0) setColumnMap(nextMap);
  }

  async function onCommit() {
    if (commitLock.current) return;
    const data = formData();
    if (!data) return;
    commitLock.current = true;
    setPending('commit');
    setError(null);
    const next = await commitEmployeeImportAction(data);
    setPending(null);
    commitLock.current = false;
    if (!next.ok && !next.invited) {
      setError(next.error ?? 'Could not import those employees.');
      setResult(next);
      return;
    }
    setResult(next);
  }

  const canCommit =
    preview != null &&
    !mapDirty &&
    (preview.counts.invites > 0 || preview.counts.existing > 0) &&
    !preview.seats.blocked &&
    pending == null;

  return (
    <div className={styles.panel}>
      <fieldset className={styles.sources}>
        <legend className={styles.hint}>Where the people come from</legend>
        {(
          [
            ['csv', 'Employee CSV'],
            ['schedule', 'Names from a schedule export'],
            ['visits', 'Names from imported visits'],
          ] as Array<[EmployeeImportSource, string]>
        ).map(([id, label]) => (
          <label key={id} className={styles.check}>
            <input
              type="radio"
              name="employee-import-source"
              checked={source === id}
              onChange={() => {
                setSource(id);
                resetPreview();
              }}
            />
            {label}
          </label>
        ))}
      </fieldset>

      {source !== 'visits' ? (
        <label className={styles.field}>
          CSV file
          <input
            id="employee-import-file"
            className={styles.fileInput}
            type="file"
            accept=".csv,text/csv,text/plain"
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              resetPreview();
            }}
          />
        </label>
      ) : (
        <p className={styles.hint}>
          Cleaner names already stored on imported visits and series are listed. Enter an email for
          each person you want to invite.
        </p>
      )}

      <div className={styles.actions}>
        <Button type="button" onClick={() => void onPreview()} disabled={pending != null}>
          Preview import
        </Button>
        <Button
          type="button"
          variant="secondary"
          onClick={() =>
            downloadCsv('employee-import-template.csv', buildEmployeeImportTemplateCsv())
          }
        >
          Download template
        </Button>
      </div>

      {error ? <p className={styles.error}>{error}</p> : null}

      {headers.length > 0 && source === 'csv' ? (
        <div className={styles.mapGrid}>
          {EMPLOYEE_IMPORT_FIELDS.map((field) => (
            <label key={field.key} className={styles.field}>
              {field.label}
              <select
                value={columnMap[field.key] ?? ''}
                onChange={(event) => {
                  const value = event.target.value;
                  setColumnMap((current) => {
                    const next = { ...current };
                    if (value) next[field.key as EmployeeImportFieldKey] = value;
                    else delete next[field.key as EmployeeImportFieldKey];
                    return next;
                  });
                  setMapDirty(true);
                  setPreview(null);
                }}
              >
                <option value="">Ignore</option>
                {headers.map((header) => (
                  <option key={header} value={header}>
                    {header}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      ) : null}

      {preview ? (
        <section>
          <ul className={styles.counts}>
            <li className={styles.count}>
              <span className={styles.countValue}>{preview.counts.newPeople}</span>
              <span className={styles.countLabel}>New people</span>
            </li>
            <li className={styles.count}>
              <span className={styles.countValue}>{preview.counts.existing}</span>
              <span className={styles.countLabel}>Already here</span>
            </li>
            <li className={styles.count}>
              <span className={styles.countValue}>{preview.counts.duplicates}</span>
              <span className={styles.countLabel}>Duplicates</span>
            </li>
            <li className={styles.count}>
              <span className={styles.countValue}>{preview.counts.invalid}</span>
              <span className={styles.countLabel}>Invalid</span>
            </li>
            <li className={styles.count}>
              <span className={styles.countValue}>{preview.counts.invites}</span>
              <span className={styles.countLabel}>Invites</span>
            </li>
          </ul>
          <p className={styles.planNote} data-blocked={preview.seats.blocked ? 'true' : 'false'}>
            Field seats: {preview.seats.fieldUsed}
            {preview.seats.fieldLimit == null
              ? ' used, unlimited'
              : ` of ${preview.seats.fieldLimit}`}
            {preview.seats.blocked
              ? '. Selected people exceed the remaining seats. Deselect people or upgrade.'
              : '.'}
          </p>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Include</th>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row) => (
                  <tr key={`${row.sourceRow}-${row.name}`}>
                    <td>
                      <input
                        type="checkbox"
                        checked={overrides[String(row.sourceRow)]?.selected ?? row.selected}
                        onChange={(event) => {
                          setOverrides((current) => ({
                            ...current,
                            [String(row.sourceRow)]: {
                              ...current[String(row.sourceRow)],
                              selected: event.target.checked,
                            },
                          }));
                          setMapDirty(true);
                        }}
                      />
                    </td>
                    <td>{row.name}</td>
                    <td>
                      {preview.derived || !row.email ? (
                        <input
                          value={overrides[String(row.sourceRow)]?.email ?? row.email}
                          onChange={(event) => {
                            setOverrides((current) => ({
                              ...current,
                              [String(row.sourceRow)]: {
                                ...current[String(row.sourceRow)],
                                email: event.target.value,
                              },
                            }));
                            setMapDirty(true);
                          }}
                        />
                      ) : (
                        row.email
                      )}
                    </td>
                    <td>
                      {row.action === 'invite' ? 'Invite' : employeeSkipReasonLabel(row.skipReason)}
                      {row.reason ? <p className={styles.warning}>{row.reason}</p> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className={styles.hint}>
            {preview.totalDrafts} {preview.totalDrafts === 1 ? 'person' : 'people'} in this preview.
            Uncheck anyone who should not be imported.
          </p>
          {mapDirty ? (
            <p className={styles.hint}>
              Preview again after changing the map, emails, or checkboxes.
            </p>
          ) : null}
          {canCommit ? (
            <Button type="button" onClick={() => void onCommit()}>
              Confirm import
            </Button>
          ) : null}
        </section>
      ) : null}

      {result ? (
        <section className={styles.result} aria-live="polite">
          <p>
            Invited {result.invited ?? 0}. Already here {result.linked ?? 0}. Skipped{' '}
            {result.skipped ?? 0}. Failed {result.failed ?? 0}.
            {result.emailSuppressed ? ' Invite email is suppressed in this environment.' : ''}
          </p>
          {result.error ? <p className={styles.error}>{result.error}</p> : null}
          {result.issues && result.issues.length > 0 ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                downloadCsv(
                  'employee-import-errors.csv',
                  buildEmployeeImportErrorCsv(result.issues as EmployeeImportIssue[]),
                )
              }
            >
              Download error CSV
            </Button>
          ) : null}
          <Link href="/employees/import/assign">Review imported visit assignment</Link>
          <Link href="/employees">Back to team</Link>
        </section>
      ) : null}
    </div>
  );
}
