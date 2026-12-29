'use client';

import { useState } from 'react';
import Link from 'next/link';
import { UpgradeOrAddOnModal } from '@/components/billing/UpgradeOrAddOnModal';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import { commitCustomerImport, previewCustomerImport } from '@/app/tenant/customers/importActions';
import { buildCustomerImportErrorCsv } from '@/lib/tenant/customerImport/errorCsv';
import type {
  CustomerImportColumnMap,
  CustomerImportCommitResult,
  CustomerImportDuplicateMode,
  CustomerImportFieldKey,
  CustomerImportIssue,
  CustomerImportMappingMode,
  CustomerImportPreview,
  CustomerImportSkipReason,
  CustomerImportSource,
} from '@/lib/tenant/customerImport/types';
import styles from './import.module.scss';

type SourceChoice = 'auto' | CustomerImportSource;

const SOURCES: Array<{ id: SourceChoice; label: string }> = [
  { id: 'auto', label: 'Auto-detect' },
  { id: 'jobber', label: 'Jobber' },
  { id: 'zenmaid', label: 'ZenMaid' },
  { id: 'housecall_pro', label: 'Housecall Pro' },
  { id: 'generic', label: 'Spreadsheet' },
];

function actionLabel(
  action: CustomerImportPreview['rows'][number]['action'],
  reason: CustomerImportSkipReason | null,
): string {
  if (action === 'create') return 'New customer';
  if (action === 'update') return 'Update';
  if (action === 'add_properties') return 'Add properties';
  if (reason === 'archived') return 'Skip archived';
  if (reason === 'missing_name') return 'Missing name';
  if (reason === 'duplicate') return 'Already here';
  if (reason === 'invalid') return 'Invalid row';
  if (reason === 'plan_limit') return 'Over customer limit';
  return 'Skip';
}

function downloadErrorCsv(issues: CustomerImportIssue[]) {
  const csv = buildCustomerImportErrorCsv(issues);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'customer-import-errors.csv';
  link.click();
  URL.revokeObjectURL(url);
}

export function CustomerImportWizard({ tenantSlug }: { tenantSlug: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [source, setSource] = useState<SourceChoice>('auto');
  const [skipArchived, setSkipArchived] = useState(true);
  const [includeCustomFields, setIncludeCustomFields] = useState(false);
  const [duplicateMode, setDuplicateMode] = useState<CustomerImportDuplicateMode>('skip');
  const [mappingMode, setMappingMode] = useState<CustomerImportMappingMode>('preset');
  const [columnMap, setColumnMap] = useState<CustomerImportColumnMap>({});
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapDirty, setMapDirty] = useState(false);
  const [pending, setPending] = useState<'preview' | 'commit' | null>(null);
  const [error, setError] = useState<string | null>(null);
  useFeedbackToast({ error, pending: pending != null });
  const [preview, setPreview] = useState<CustomerImportPreview | null>(null);
  const [result, setResult] = useState<CustomerImportCommitResult | null>(null);
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  function formData(): FormData | null {
    if (!file) {
      setError('Choose a CSV file to import.');
      return null;
    }
    const data = new FormData();
    data.set('tenant_slug', tenantSlug);
    data.set('file', file);
    data.set('import_source', source);
    data.set('skip_archived', skipArchived ? 'on' : 'off');
    data.set('include_custom_fields', includeCustomFields ? 'on' : 'off');
    data.set('duplicate_mode', duplicateMode);
    data.set('mapping_mode', mappingMode);
    data.set('column_map', JSON.stringify(columnMap));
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
    const next = await previewCustomerImport(data);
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
      ) as CustomerImportColumnMap,
    );
    setMapDirty(false);
    if (next.plan.blocked) setUpgradeOpen(true);
  }

  async function onCommit() {
    if (!preview || preview.plan.blocked || mapDirty) {
      if (preview?.plan.blocked) setUpgradeOpen(true);
      return;
    }
    const data = formData();
    if (!data) return;
    setPending('commit');
    setError(null);
    const next = await commitCustomerImport(data);
    setPending(null);
    setResult(next);
    setPreview(null);
    if (!next.ok) {
      setError(next.error ?? 'Import failed.');
      if (next.limitExceeded) setUpgradeOpen(true);
    }
  }

  function onColumnChange(key: CustomerImportFieldKey, header: string) {
    setColumnMap((current) => ({ ...current, [key]: header }));
    setMappingMode('custom');
    setMapDirty(true);
    setPreview(null);
    setResult(null);
  }

  const canCommit = preview != null && !preview.plan.blocked && !mapDirty;
  const columnChoices = headers.filter((header) => header.trim());

  return (
    <div className={styles.panel}>
      <UpgradeOrAddOnModal
        open={upgradeOpen}
        title="Customer limit reached"
        message={
          preview?.plan.message ??
          error ??
          'Your workspace has reached its customer limit. Upgrade your plan to import more customers.'
        }
        onClose={() => setUpgradeOpen(false)}
      />

      <p className={styles.hint}>
        Import creates customers and service addresses in this workspace. It does not send email,
        text messages, or customer portal invites. After customers are in, import upcoming visits
        from Schedule.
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

      <label className={styles.hint} htmlFor="customer-import-file">
        CSV file
      </label>
      <input
        id="customer-import-file"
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
            checked={skipArchived}
            onChange={(event) => {
              setSkipArchived(event.target.checked);
              resetPreview();
            }}
          />
          <span>Skip archived or former customers</span>
        </label>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={includeCustomFields}
            onChange={(event) => {
              setIncludeCustomFields(event.target.checked);
              resetPreview();
            }}
          />
          <span>Include extra Jobber custom fields in notes</span>
        </label>
      </div>

      <fieldset className={styles.sources}>
        <legend className={styles.hint}>Duplicates</legend>
        <label className={styles.check}>
          <input
            type="radio"
            name="duplicate-mode"
            checked={duplicateMode === 'skip'}
            onChange={() => {
              setDuplicateMode('skip');
              resetPreview();
            }}
          />
          <span>Skip customers that already match by id, email, phone, or name and address</span>
        </label>
        <label className={styles.check}>
          <input
            type="radio"
            name="duplicate-mode"
            checked={duplicateMode === 'update'}
            onChange={() => {
              setDuplicateMode('update');
              resetPreview();
            }}
          />
          <span>
            Update matching customers and add service addresses that are not already saved
          </span>
        </label>
      </fieldset>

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
          <Button type="button" variant="primary" loading={pending === 'commit'} onClick={onCommit}>
            Confirm import
          </Button>
        ) : null}
      </div>

      {mapDirty ? (
        <p className={styles.hint}>
          Update the preview after you change columns. Nothing is saved yet.
        </p>
      ) : null}

      {preview ? (
        <section className={styles.panel} aria-live="polite">
          <p className={styles.hint}>{preview.mappingNote}</p>
          <div className={styles.mapGrid}>
            {preview.fieldMap.map((field) => (
              <label key={field.key} className={styles.field}>
                <span>{field.label}</span>
                <select
                  value={columnMap[field.key] ?? ''}
                  onChange={(event) => onColumnChange(field.key, event.target.value)}
                >
                  <option value="">Do not import</option>
                  {columnChoices.map((header) => (
                    <option key={`${field.key}-${header}`} value={header}>
                      {header}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <ul className={styles.counts}>
            <li className={styles.count}>
              <span className={styles.countValue}>{preview.counts.newCustomers}</span>
              <span className={styles.countLabel}>New</span>
            </li>
            <li className={styles.count}>
              <span className={styles.countValue}>{preview.counts.updated}</span>
              <span className={styles.countLabel}>Updates</span>
            </li>
            <li className={styles.count}>
              <span className={styles.countValue}>{preview.counts.duplicates}</span>
              <span className={styles.countLabel}>Duplicates</span>
            </li>
            <li className={styles.count}>
              <span className={styles.countValue}>{preview.counts.skipped}</span>
              <span className={styles.countLabel}>Skipped</span>
            </li>
          </ul>
          {preview.plan.message ? (
            <p className={styles.planNote} data-blocked={preview.plan.blocked || undefined}>
              {preview.plan.message}
            </p>
          ) : null}
          <p className={styles.columns}>
            Mapped: {preview.mappedColumns.slice(0, 12).join(', ') || 'none'}
            {preview.ignoredColumns.length > 0
              ? `. Ignored ${preview.ignoredColumns.length} other column${preview.ignoredColumns.length === 1 ? '' : 's'}.`
              : '.'}
          </p>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Phone</th>
                  <th>Properties</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row, index) => (
                  <tr key={`${row.name}-${row.email ?? ''}-${index}`}>
                    <td>{row.name}</td>
                    <td>{row.email ?? '—'}</td>
                    <td>{row.phone ?? '—'}</td>
                    <td>
                      {row.propertySummary || (row.propertyCount > 0 ? row.propertyCount : '—')}
                    </td>
                    <td>
                      {actionLabel(row.action, row.skipReason)}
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
              Showing the first {preview.rows.length} of {preview.totalDrafts} customers.
            </p>
          ) : null}
        </section>
      ) : null}

      {result ? (
        <section className={styles.result} aria-live="polite">
          <p>
            Created {result.created ?? 0}. Updated {result.updated ?? 0}. Skipped{' '}
            {result.skipped ?? 0}. Failed {result.failed ?? 0}.
            {result.propertiesAdded ? ` Added ${result.propertiesAdded} service addresses.` : ''}
            {result.segmentSkipSummary ? ` ${result.segmentSkipSummary}` : ''}
            {result.loginDetailsSummary ? ` ${result.loginDetailsSummary}` : ''} No email, text
            messages, or portal invites were sent.
          </p>
          {result.error ? <p className={styles.error}>{result.error}</p> : null}
          {result.issues && result.issues.length > 0 ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() => downloadErrorCsv(result.issues ?? [])}
            >
              Download error CSV
            </Button>
          ) : null}
          <Link href="/customers">Back to customers</Link>
          <Link href="/schedule/import">Import schedule</Link>
        </section>
      ) : null}
    </div>
  );
}
