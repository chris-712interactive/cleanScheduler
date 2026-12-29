'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import { commitScheduleImport, previewScheduleImport } from '@/app/tenant/schedule/importActions';
import { buildScheduleImportErrorCsv } from '@/lib/tenant/scheduleImport/errorCsv';
import { skipReasonLabel } from '@/lib/tenant/scheduleImport/matchExisting';
import {
  SCHEDULE_IMPORT_FIELDS,
  type ScheduleImportColumnMap,
  type ScheduleImportCommitResult,
  type ScheduleImportFieldKey,
  type ScheduleImportIssue,
  type ScheduleImportMappingMode,
  type ScheduleImportPreview,
  type ScheduleImportSource,
} from '@/lib/tenant/scheduleImport/types';
import styles from './import.module.scss';

type SourceChoice = 'auto' | ScheduleImportSource;

const SOURCES: Array<{ id: SourceChoice; label: string }> = [
  { id: 'auto', label: 'Auto-detect' },
  { id: 'jobber_visits', label: 'Jobber Visits' },
  { id: 'jobber_recurring', label: 'Jobber Recurring jobs' },
  { id: 'housecall_jobs', label: 'Housecall Pro jobs' },
  { id: 'generic', label: 'Spreadsheet' },
];

function downloadErrorCsv(issues: ScheduleImportIssue[]) {
  const csv = buildScheduleImportErrorCsv(issues);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'schedule-import-errors.csv';
  link.click();
  URL.revokeObjectURL(url);
}

export function ScheduleImportWizard({ tenantSlug }: { tenantSlug: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [source, setSource] = useState<SourceChoice>('auto');
  const [sendReminders, setSendReminders] = useState(false);
  const [mappingMode, setMappingMode] = useState<ScheduleImportMappingMode>('preset');
  const [columnMap, setColumnMap] = useState<ScheduleImportColumnMap>({});
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapDirty, setMapDirty] = useState(false);
  const [pending, setPending] = useState<'preview' | 'commit' | null>(null);
  const commitLock = useRef(false);
  const [error, setError] = useState<string | null>(null);
  useFeedbackToast({ error, pending: pending != null });
  const [preview, setPreview] = useState<ScheduleImportPreview | null>(null);
  const [result, setResult] = useState<ScheduleImportCommitResult | null>(null);

  function formData(): FormData | null {
    if (!file) {
      setError('Choose a CSV file to import.');
      return null;
    }
    const data = new FormData();
    data.set('tenant_slug', tenantSlug);
    data.set('file', file);
    data.set('import_source', source);
    data.set('mapping_mode', mappingMode);
    data.set('column_map', JSON.stringify(columnMap));
    data.set('send_reminders', sendReminders ? 'on' : 'off');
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
    setResult(null);
    const next = await previewScheduleImport(data);
    setPending(null);
    if (!next.ok) {
      setPreview(null);
      setError(next.error);
      return;
    }
    setPreview(next);
    setHeaders(next.headers);
    setMappingMode(next.mappingMode);
    setColumnMap(
      Object.fromEntries(
        next.fieldMap.map((field) => [field.key, field.header]),
      ) as ScheduleImportColumnMap,
    );
    setMapDirty(false);
  }

  async function onCommit() {
    if (!preview || mapDirty || commitLock.current || pending != null) return;
    const data = formData();
    if (!data) return;
    commitLock.current = true;
    setPending('commit');
    setError(null);
    try {
      const next = await commitScheduleImport(data);
      setResult(next);
      setPreview(null);
      if (!next.ok) {
        setError(next.error ?? 'Import failed.');
      }
    } finally {
      commitLock.current = false;
      setPending(null);
    }
  }

  function onColumnChange(key: ScheduleImportFieldKey, header: string) {
    setColumnMap((current) => ({ ...current, [key]: header }));
    setMappingMode('custom');
    setMapDirty(true);
    setPreview(null);
    setResult(null);
  }

  const canCommit =
    preview != null && !mapDirty && preview.counts.visits + preview.counts.series > 0;
  const columnChoices = headers.filter((header) => header.trim());

  return (
    <div className={styles.panel}>
      <p className={styles.hint}>
        Upload a Jobber Visits report, a Jobber Recurring jobs report, a Housecall Pro jobs CSV, or
        a spreadsheet you map yourself. Import matches customers already in this workspace. It does
        not create customers or addresses, and it does not send email, text messages, or webhooks.
      </p>

      <fieldset className={styles.sources}>
        <legend className={styles.hint}>Source</legend>
        {SOURCES.map((choice) => (
          <label key={choice.id} className={styles.check}>
            <input
              type="radio"
              name="import-source"
              checked={source === choice.id}
              onChange={() => {
                setSource(choice.id);
                setMappingMode('preset');
                setColumnMap({});
                resetPreview();
              }}
            />
            <span>{choice.label}</span>
          </label>
        ))}
      </fieldset>

      <label className={styles.hint} htmlFor="schedule-import-file">
        CSV file
      </label>
      <input
        id="schedule-import-file"
        className={styles.fileInput}
        type="file"
        accept=".csv,text/csv,text/plain"
        onChange={(event) => {
          setFile(event.target.files?.[0] ?? null);
          setMappingMode('preset');
          setColumnMap({});
          setHeaders([]);
          resetPreview();
        }}
      />

      <div className={styles.options}>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={sendReminders}
            onChange={(event) => {
              setSendReminders(event.target.checked);
              resetPreview();
            }}
          />
          <span>Send visit reminders for imported visits</span>
        </label>
      </div>

      {headers.length > 0 ? (
        <section className={styles.mapGrid}>
          {SCHEDULE_IMPORT_FIELDS.map((field) => (
            <label key={field.key} className={styles.field}>
              {field.label}
              <select
                value={columnMap[field.key] ?? ''}
                onChange={(event) => onColumnChange(field.key, event.target.value)}
              >
                <option value="">Ignore</option>
                {columnChoices.map((header) => (
                  <option key={header} value={header}>
                    {header}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </section>
      ) : null}

      <div className={styles.actions}>
        <Button
          type="button"
          variant="secondary"
          loading={pending === 'preview'}
          onClick={onPreview}
        >
          {preview || mapDirty ? 'Update preview' : 'Preview import'}
        </Button>
        {canCommit ? (
          <Button
            type="button"
            variant="primary"
            loading={pending === 'commit'}
            disabled={pending != null}
            onClick={onCommit}
          >
            Confirm import
          </Button>
        ) : null}
      </div>

      {error ? <p className={styles.error}>{error}</p> : null}

      {preview ? (
        <section>
          <p className={styles.hint}>{preview.mappingNote}</p>
          <p className={styles.columns}>
            Mapped: {preview.mappedColumns.join(', ') || 'none'}. Ignored:{' '}
            {preview.ignoredColumns.join(', ') || 'none'}.
          </p>
          <ul className={styles.counts}>
            <li className={styles.count}>
              <span className={styles.countValue}>{preview.counts.visits}</span>
              <span className={styles.countLabel}>Visits</span>
            </li>
            <li className={styles.count}>
              <span className={styles.countValue}>{preview.counts.series}</span>
              <span className={styles.countLabel}>Series</span>
            </li>
            <li className={styles.count}>
              <span className={styles.countValue}>{preview.counts.skipped}</span>
              <span className={styles.countLabel}>Skipped</span>
            </li>
            <li className={styles.count}>
              <span className={styles.countValue}>{preview.counts.unmatched}</span>
              <span className={styles.countLabel}>Unmatched</span>
            </li>
            <li className={styles.count}>
              <span className={styles.countValue}>{preview.counts.duplicates}</span>
              <span className={styles.countLabel}>Duplicates</span>
            </li>
          </ul>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Title</th>
                  <th>When</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row) => (
                  <tr key={`${row.sourceRow}-${row.title}`}>
                    <td>{row.customer}</td>
                    <td>{row.title}</td>
                    <td>{row.when}</td>
                    <td>
                      {row.action === 'create'
                        ? row.kind === 'series'
                          ? 'New series'
                          : 'New visit'
                        : skipReasonLabel(row.skipReason)}
                      {row.reason ? <p className={styles.warning}>{row.reason}</p> : null}
                      {row.warnings.slice(0, 2).map((warning) => (
                        <p key={warning} className={styles.warning}>
                          {warning}
                        </p>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview.totalDrafts > preview.rows.length ? (
            <p className={styles.hint}>
              Showing the first {preview.rows.length} of {preview.totalDrafts} rows.
            </p>
          ) : null}
        </section>
      ) : null}

      {result ? (
        <section className={styles.result} aria-live="polite">
          <p>
            Created {result.visitsCreated ?? 0} visits and {result.seriesCreated ?? 0} series
            {(result.seriesVisitsCreated ?? 0) > 0
              ? `, including ${result.seriesVisitsCreated} visits generated for those series`
              : ''}
            . Skipped {result.skipped ?? 0}. Failed {result.failed ?? 0}. No email, text messages,
            or webhooks were sent.
          </p>
          {result.error ? <p className={styles.error}>{result.error}</p> : null}
          {result.warning ? <p className={styles.warning}>{result.warning}</p> : null}
          {result.issues && result.issues.length > 0 ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() => downloadErrorCsv(result.issues ?? [])}
            >
              Download error CSV
            </Button>
          ) : null}
          <Link href="/employees/import">Import employees</Link>
          <Link href="/employees/import/assign">Assign imported visits</Link>
          <Link href="/schedule">Back to schedule</Link>
        </section>
      ) : null}
    </div>
  );
}
