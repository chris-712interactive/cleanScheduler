'use client';

import { useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import {
  commitServiceImportAction,
  previewServiceImport,
} from '@/app/tenant/settings/services/importActions';
import {
  buildServiceImportErrorCsv,
  buildServiceImportTemplateCsv,
} from '@/lib/tenant/serviceImport/errorCsv';
import { serviceSkipReasonLabel } from '@/lib/tenant/serviceImport/matchExisting';
import { liveServiceImportCounts } from '@/lib/tenant/serviceImport/preview';
import {
  SERVICE_IMPORT_FIELDS,
  type ServiceImportColumnMap,
  type ServiceImportCommitResult,
  type ServiceImportFieldKey,
  type ServiceImportIssue,
  type ServiceImportMappingMode,
  type ServiceImportPreview,
  type ServiceImportSourceChoice,
} from '@/lib/tenant/serviceImport/types';
import type { CustomerPropertyKind } from '@/lib/tenant/propertyKindLabels';
import { PROPERTY_KIND_OPTIONS } from '@/lib/tenant/propertyKindLabels';
import styles from './import.module.scss';

const SOURCES: Array<{ id: ServiceImportSourceChoice; label: string }> = [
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

export function ServiceImportWizard({
  tenantSlug,
  defaultPropertyKind = 'residential',
  propertyKinds,
}: {
  tenantSlug: string;
  defaultPropertyKind?: CustomerPropertyKind;
  propertyKinds?: CustomerPropertyKind[];
}) {
  const [file, setFile] = useState<File | null>(null);
  const [source, setSource] = useState<ServiceImportSourceChoice>('auto');
  const [defaultKind, setDefaultKind] = useState(defaultPropertyKind);
  const kindOptions = PROPERTY_KIND_OPTIONS.filter((option) =>
    propertyKinds ? propertyKinds.includes(option.value) : true,
  );
  const [mappingMode, setMappingMode] = useState<ServiceImportMappingMode>('preset');
  const [columnMap, setColumnMap] = useState<ServiceImportColumnMap>({});
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapDirty, setMapDirty] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, { selected?: boolean }>>({});
  const [pending, setPending] = useState<'preview' | 'commit' | null>(null);
  const commitLock = useRef(false);
  const [error, setError] = useState<string | null>(null);
  useFeedbackToast({ error, pending: pending != null });
  const [preview, setPreview] = useState<ServiceImportPreview | null>(null);
  const [result, setResult] = useState<ServiceImportCommitResult | null>(null);

  function formData(): FormData | null {
    if (!file) {
      setError('Choose a CSV file to import.');
      return null;
    }
    const data = new FormData();
    data.set('tenant_slug', tenantSlug);
    data.set('file', file);
    data.set('import_source', source);
    data.set('default_property_kind', defaultKind);
    data.set('mapping_mode', mappingMode);
    data.set('column_map', Object.keys(columnMap).length > 0 ? JSON.stringify(columnMap) : '');
    data.set('overrides', JSON.stringify(overrides));
    return data;
  }

  async function onPreview() {
    const data = formData();
    if (!data) return;
    setPending('preview');
    setError(null);
    const next = await previewServiceImport(data);
    setPending(null);
    if (!next.ok) {
      setError(next.error);
      return;
    }
    setPreview(next);
    setHeaders(next.headers);
    setMapDirty(false);
    const nextMap: ServiceImportColumnMap = {};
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
    const next = await commitServiceImportAction(data);
    setPending(null);
    commitLock.current = false;
    if (!next.ok) {
      setError(next.error ?? 'Could not import those services.');
      setResult(next);
      return;
    }
    setResult(next);
  }

  const liveCounts = preview ? liveServiceImportCounts(preview.rows, overrides) : null;

  const canCommit =
    preview != null &&
    liveCounts != null &&
    !mapDirty &&
    (liveCounts.create > 0 || liveCounts.link > 0 || liveCounts.offerOnly > 0) &&
    pending == null;

  const issues: ServiceImportIssue[] = [
    ...(preview?.rows
      .filter((row) => row.action === 'skip' || row.draft.error)
      .map((row) => ({
        sourceRow: row.draft.sourceRow,
        name: row.draft.name,
        reason: row.draft.error ?? serviceSkipReasonLabel(row.skipReason),
      })) ?? []),
    ...(result?.issues ?? []),
  ];

  return (
    <div className={styles.panel}>
      <p className={styles.hint}>
        Import does not send email, text messages, or webhooks. Booking offers stay inactive until
        you turn them on in Online booking.
      </p>
      <fieldset className={styles.sources}>
        <legend className={styles.hint}>Where the services come from</legend>
        {SOURCES.map((item) => (
          <label key={item.id} className={styles.check}>
            <input
              type="radio"
              name="service-import-source"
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
      <label className={styles.field}>
        Default property kind
        <select
          value={defaultKind}
          onChange={(event) => {
            const next = event.target.value as CustomerPropertyKind;
            setDefaultKind(next);
            setPreview(null);
          }}
        >
          {kindOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <label className={styles.field}>
        CSV file
        <input
          id="service-import-file"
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
            downloadCsv('services-import-template.csv', buildServiceImportTemplateCsv())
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
              Ignored columns: {preview.ignoredColumns.join(', ')}. Tax, cost, and category are not
              stored.
            </p>
          ) : null}
          <p className={styles.hint}>
            {preview.customTypesEnabled
              ? `${preview.customSlotsRemaining} of ${preview.customLimit} custom job type slots remain.`
              : 'This plan cannot create custom job types. Matching built-in names are linked, and other priced rows become inactive booking offers.'}
          </p>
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
              {SERVICE_IMPORT_FIELDS.map((field) => (
                <label key={field.key} className={styles.field}>
                  {field.label}
                  <select
                    value={columnMap[field.key as ServiceImportFieldKey] ?? ''}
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
              <span className={styles.countLabel}>New job types</span>
            </li>
            <li className={styles.count}>
              <span className={styles.countValue}>{liveCounts?.link ?? 0}</span>
              <span className={styles.countLabel}>Linked</span>
            </li>
            <li className={styles.count}>
              <span className={styles.countValue}>{liveCounts?.offerOnly ?? 0}</span>
              <span className={styles.countLabel}>Offers only</span>
            </li>
            <li className={styles.count}>
              <span className={styles.countValue}>
                {(liveCounts?.skip ?? 0) + (liveCounts?.invalid ?? 0)}
              </span>
              <span className={styles.countLabel}>Skipped</span>
            </li>
          </ul>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Import</th>
                  <th>Row</th>
                  <th>Name</th>
                  <th>Kind</th>
                  <th>Price</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row) => {
                  const selected =
                    overrides[String(row.draft.sourceRow)]?.selected ??
                    (row.action !== 'skip' && !row.draft.error);
                  return (
                    <tr key={row.draft.sourceRow}>
                      <td>
                        <input
                          type="checkbox"
                          checked={selected && row.action !== 'skip'}
                          disabled={row.action === 'skip' || Boolean(row.draft.error)}
                          onChange={(event) => {
                            setOverrides((current) => ({
                              ...current,
                              [String(row.draft.sourceRow)]: { selected: event.target.checked },
                            }));
                          }}
                          aria-label={`Import ${row.draft.name || `row ${row.draft.sourceRow}`}`}
                        />
                      </td>
                      <td>{row.draft.sourceRow}</td>
                      <td>
                        {row.draft.name}
                        {row.draft.warnings.map((warning) => (
                          <p key={warning} className={styles.warning}>
                            {warning}
                          </p>
                        ))}
                      </td>
                      <td>{row.draft.propertyKind}</td>
                      <td>
                        {row.draft.pricingMethod}
                        {row.draft.amountCents != null
                          ? ` $${(row.draft.amountCents / 100).toFixed(2)}`
                          : ''}
                      </td>
                      <td>
                        {row.action === 'skip'
                          ? serviceSkipReasonLabel(row.skipReason)
                          : row.action === 'create'
                            ? 'Create job type'
                            : row.action === 'link'
                              ? 'Link existing'
                              : 'Inactive offer'}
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
                  downloadCsv('service-import-errors.csv', buildServiceImportErrorCsv(issues))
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
            Created {result.createdJobTypes} job types and {result.createdOffers} inactive booking
            offers. Linked {result.linked}. Skipped {result.skipped}.
          </p>
        </div>
      ) : null}
    </div>
  );
}
