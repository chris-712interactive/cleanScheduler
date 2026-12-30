'use client';

import { useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import {
  commitInvoiceImportAction,
  commitQuoteImportAction,
  previewInvoiceImport,
  previewQuoteImport,
} from '@/app/tenant/billingImportActions';
import {
  buildBillingImportErrorCsv,
  buildBillingImportTemplateCsv,
} from '@/lib/tenant/billingImport/errorCsv';
import { billingSkipReasonLabel } from '@/lib/tenant/billingImport/matchExisting';
import { liveBillingImportCounts } from '@/lib/tenant/billingImport/preview';
import { formatUsdFromCents } from '@/lib/format/money';
import {
  INVOICE_IMPORT_FIELDS,
  QUOTE_IMPORT_FIELDS,
  type BillingImportColumnMap,
  type BillingImportCommitResult,
  type BillingImportFieldKey,
  type BillingImportIssue,
  type BillingImportKind,
  type BillingImportMappingMode,
  type BillingImportPreview,
  type BillingImportSourceChoice,
} from '@/lib/tenant/billingImport/types';
import styles from '@/app/tenant/settings/services/import/import.module.scss';

const SOURCES: Array<{ id: BillingImportSourceChoice; label: string }> = [
  { id: 'auto', label: 'Auto-detect' },
  { id: 'jobber', label: 'Jobber' },
  { id: 'housecall', label: 'Housecall Pro' },
  { id: 'generic', label: 'Spreadsheet' },
];

function downloadCsv(filename: string, csv: string) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function BillingImportWizard({
  tenantSlug,
  kind,
}: {
  tenantSlug: string;
  kind: BillingImportKind;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [source, setSource] = useState<BillingImportSourceChoice>('auto');
  const [mappingMode, setMappingMode] = useState<BillingImportMappingMode>('preset');
  const [columnMap, setColumnMap] = useState<BillingImportColumnMap>({});
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapDirty, setMapDirty] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, { selected?: boolean }>>({});
  const [saveQuotesAsDrafts, setSaveQuotesAsDrafts] = useState(false);
  const [includeDraftQuotes, setIncludeDraftQuotes] = useState(false);
  const [dueDateDays, setDueDateDays] = useState('');
  const [pending, setPending] = useState<'preview' | 'commit' | null>(null);
  const commitLock = useRef(false);
  const [error, setError] = useState<string | null>(null);
  useFeedbackToast({ error, pending: pending != null });
  const [preview, setPreview] = useState<BillingImportPreview | null>(null);
  const [result, setResult] = useState<BillingImportCommitResult | null>(null);
  const fields = kind === 'quote' ? QUOTE_IMPORT_FIELDS : INVOICE_IMPORT_FIELDS;
  const fileId = kind === 'quote' ? 'quote-import-file' : 'invoice-import-file';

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
    data.set('column_map', Object.keys(columnMap).length > 0 ? JSON.stringify(columnMap) : '');
    data.set('overrides', JSON.stringify(overrides));
    if (saveQuotesAsDrafts) data.set('save_quotes_as_drafts', 'on');
    if (includeDraftQuotes) data.set('include_draft_quotes', 'on');
    if (dueDateDays.trim()) data.set('due_date_days', dueDateDays.trim());
    return data;
  }

  async function onPreview() {
    const data = formData();
    if (!data) return;
    setPending('preview');
    setError(null);
    const next =
      kind === 'quote' ? await previewQuoteImport(data) : await previewInvoiceImport(data);
    setPending(null);
    if (!next.ok) {
      setError(next.error);
      return;
    }
    setPreview(next);
    setHeaders(next.headers);
    setMapDirty(false);
    const nextMap: BillingImportColumnMap = {};
    for (const field of next.fieldMap) {
      if (field.header) nextMap[field.key] = field.header;
    }
    if (next.fieldMap.length > 0) setColumnMap(nextMap);
  }

  async function onCommit() {
    if (commitLock.current) return;
    const data = formData();
    if (!data) return;
    commitLock.current = true;
    setPending('commit');
    setError(null);
    const next =
      kind === 'quote'
        ? await commitQuoteImportAction(data)
        : await commitInvoiceImportAction(data);
    setPending(null);
    commitLock.current = false;
    if (!next.ok) {
      setError(next.error ?? 'Could not import those documents.');
      setResult(next);
      return;
    }
    setResult(next);
  }

  const liveCounts = preview ? liveBillingImportCounts(preview.rows, overrides) : null;
  const canCommit =
    preview != null &&
    liveCounts != null &&
    !mapDirty &&
    liveCounts.create > 0 &&
    pending == null &&
    !(preview.needsDueDateRule && dueDateDays.trim() === '');

  const issues: BillingImportIssue[] = [
    ...(preview?.rows
      .filter((row) => row.action === 'skip' || row.draft.error || !row.draft.selected)
      .map((row) => ({
        sourceRow: row.draft.sourceRow,
        name: row.draft.importedId ?? row.draft.title,
        reason: row.draft.error ?? billingSkipReasonLabel(row.skipReason),
      })) ?? []),
    ...(result?.issues ?? []),
  ];

  return (
    <div className={styles.panel}>
      <p className={styles.hint}>
        Import does not send email, text messages, portal invites, or webhooks. Customers and
        properties must already be in this workspace. Notes from the old system are ignored.
      </p>
      <fieldset className={styles.sources}>
        <legend className={styles.hint}>Where the {kind}s come from</legend>
        {SOURCES.map((item) => (
          <label key={item.id} className={styles.check}>
            <input
              type="radio"
              name={`${kind}-import-source`}
              checked={source === item.id}
              onChange={() => {
                setSource(item.id);
                setPreview(null);
                setResult(null);
              }}
            />
            {item.label}
          </label>
        ))}
      </fieldset>
      {kind === 'quote' ? (
        <>
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={saveQuotesAsDrafts}
              onChange={(event) => {
                setSaveQuotesAsDrafts(event.target.checked);
                setPreview(null);
              }}
            />
            Save previously sent quotes as drafts instead of showing them to customers
          </label>
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={includeDraftQuotes}
              onChange={(event) => {
                setIncludeDraftQuotes(event.target.checked);
                setPreview(null);
              }}
            />
            Include draft quotes from the file
          </label>
        </>
      ) : (
        <label className={styles.field}>
          Due-date rule for rows with no due date (days after the original date)
          <input
            type="number"
            min={0}
            max={365}
            value={dueDateDays}
            onChange={(event) => {
              setDueDateDays(event.target.value);
              setPreview(null);
            }}
          />
        </label>
      )}
      <label className={styles.field}>
        CSV file
        <input
          id={fileId}
          className={styles.fileInput}
          type="file"
          accept=".csv,text/csv,.txt,text/plain"
          onChange={(event) => {
            setFile(event.target.files?.[0] ?? null);
            setPreview(null);
            setResult(null);
            setOverrides({});
          }}
        />
      </label>
      <div className={styles.actions}>
        <Button
          type="button"
          variant="secondary"
          onClick={() =>
            downloadCsv(`${kind}-import-template.csv`, buildBillingImportTemplateCsv(kind))
          }
        >
          Download template
        </Button>
        <Button type="button" onClick={onPreview} disabled={pending != null}>
          {pending === 'preview' ? 'Previewing…' : 'Preview import'}
        </Button>
      </div>
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}

      {preview ? (
        <>
          <p className={styles.hint}>{preview.mappingNote}</p>
          {preview.ignoredColumns.length > 0 ? (
            <p className={styles.hint}>
              Ignored columns: {preview.ignoredColumns.join(', ')}. Private notes and tip details
              are not stored.
            </p>
          ) : null}
          {kind === 'invoice' ? (
            <p className={styles.hint}>
              Imported invoices stay out of QuickBooks, including later payments collected here.
              Automatic overdue reminders stay off until you turn them on. Customers can pay the
              remaining balance.
            </p>
          ) : (
            <p className={styles.hint}>
              Imported sent quotes appear in the customer portal right away unless you save them as
              drafts.
            </p>
          )}
          {preview.needsDueDateRule ? (
            <p className={styles.hint}>
              Some invoices have no due date. Choose a due-date rule, then refresh the preview.
            </p>
          ) : null}
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={mappingMode === 'custom'}
              onChange={(event) => {
                setMappingMode(event.target.checked ? 'custom' : 'preset');
                setMapDirty(true);
              }}
            />
            Map columns myself
          </label>
          {mappingMode === 'custom' ? (
            <div className={styles.mapGrid}>
              {fields.map((field) => (
                <label key={field.key} className={styles.field}>
                  {field.label}
                  <select
                    value={columnMap[field.key as BillingImportFieldKey] ?? ''}
                    onChange={(event) => {
                      setColumnMap((current) => ({
                        ...current,
                        [field.key]: event.target.value || undefined,
                      }));
                      setMapDirty(true);
                    }}
                  >
                    <option value="">Not in this file</option>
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
          <ul className={styles.counts}>
            <li className={styles.count}>
              <span className={styles.countValue}>{liveCounts?.create ?? 0}</span>
              <span className={styles.countLabel}>Ready to import</span>
            </li>
            <li className={styles.count}>
              <span className={styles.countValue}>
                {(liveCounts?.skip ?? 0) + (liveCounts?.invalid ?? 0)}
              </span>
              <span className={styles.countLabel}>Skipped</span>
            </li>
            <li className={styles.count}>
              <span className={styles.countValue}>
                {formatUsdFromCents(liveCounts?.outstandingCents ?? 0)}
              </span>
              <span className={styles.countLabel}>
                {kind === 'invoice' ? 'Outstanding balance' : 'Quoted total'}
              </span>
            </li>
          </ul>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Import</th>
                  <th>Row</th>
                  <th>Number</th>
                  <th>Customer</th>
                  <th>Status</th>
                  <th>Total</th>
                  {kind === 'invoice' ? <th>Paid</th> : null}
                  {kind === 'invoice' ? <th>Balance</th> : null}
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row) => {
                  const selected =
                    overrides[String(row.draft.sourceRow)]?.selected ??
                    (row.action === 'create' && row.draft.selected);
                  return (
                    <tr key={row.draft.sourceRow}>
                      <td>
                        <input
                          type="checkbox"
                          checked={selected && row.action === 'create'}
                          disabled={row.action !== 'create' || Boolean(row.draft.error)}
                          onChange={(event) => {
                            setOverrides((current) => ({
                              ...current,
                              [String(row.draft.sourceRow)]: { selected: event.target.checked },
                            }));
                          }}
                          aria-label={`Import ${row.draft.importedId || `row ${row.draft.sourceRow}`}`}
                        />
                      </td>
                      <td>{row.draft.sourceRow}</td>
                      <td>
                        {row.draft.importedId}
                        {row.draft.warnings.map((warning) => (
                          <p key={warning} className={styles.warning}>
                            {warning}
                          </p>
                        ))}
                      </td>
                      <td>{row.matchedCustomerName ?? '—'}</td>
                      <td>{row.importStatus ?? row.draft.statusRaw}</td>
                      <td>
                        {row.draft.totalCents != null
                          ? formatUsdFromCents(row.draft.totalCents)
                          : '—'}
                      </td>
                      {kind === 'invoice' ? (
                        <td>{row.paidCents != null ? formatUsdFromCents(row.paidCents) : '—'}</td>
                      ) : null}
                      {kind === 'invoice' ? (
                        <td>
                          {row.remainingCents != null
                            ? formatUsdFromCents(row.remainingCents)
                            : '—'}
                        </td>
                      ) : null}
                      <td>
                        {row.action === 'skip'
                          ? billingSkipReasonLabel(row.skipReason)
                          : selected
                            ? `Import as ${row.importStatus}`
                            : billingSkipReasonLabel(row.skipReason)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className={styles.actions}>
            <Button
              type="button"
              variant="secondary"
              onClick={onPreview}
              disabled={pending != null}
            >
              Refresh preview
            </Button>
            <Button type="button" onClick={onCommit} disabled={!canCommit}>
              {pending === 'commit' ? 'Importing…' : 'Confirm import'}
            </Button>
            {issues.length > 0 ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  downloadCsv(`${kind}-import-errors.csv`, buildBillingImportErrorCsv(issues))
                }
              >
                Download error CSV
              </Button>
            ) : null}
          </div>
        </>
      ) : null}

      {result?.ok ? (
        <div className={styles.result} role="status">
          <p>
            Imported {result.created} {kind}
            {result.created === 1 ? '' : 's'}. Skipped {result.skipped}.
          </p>
        </div>
      ) : null}
    </div>
  );
}
