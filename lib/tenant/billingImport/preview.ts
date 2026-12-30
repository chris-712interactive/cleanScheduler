import type {
  BillingImportDisposition,
  BillingImportPreview,
  ParsedBillingCsv,
} from '@/lib/tenant/billingImport/types';

export function liveBillingImportCounts(
  rows: BillingImportDisposition[],
  overrides: Record<string, { selected?: boolean }>,
): BillingImportPreview['counts'] & { outstandingCents: number } {
  const counts = { create: 0, skip: 0, invalid: 0, outstandingCents: 0 };
  for (const row of rows) {
    if (row.draft.error) {
      counts.invalid += 1;
      continue;
    }
    const selected =
      overrides[String(row.draft.sourceRow)]?.selected ??
      (row.action === 'create' && row.draft.selected);
    if (!selected || row.action !== 'create') {
      counts.skip += 1;
      continue;
    }
    counts.create += 1;
    counts.outstandingCents += row.remainingCents ?? 0;
  }
  return counts;
}

export function buildBillingImportPreview(params: {
  parsed: ParsedBillingCsv;
  dispositions: BillingImportDisposition[];
}): BillingImportPreview {
  const live = liveBillingImportCounts(params.dispositions, {});
  return {
    kind: params.parsed.kind,
    source: params.parsed.source,
    mappingMode: params.parsed.mappingMode,
    mappingNote: params.parsed.mappingNote,
    headers: params.parsed.headers,
    fieldMap: params.parsed.fieldMap,
    ignoredColumns: params.parsed.ignoredColumns,
    rows: params.dispositions,
    counts: { create: live.create, skip: live.skip, invalid: live.invalid },
    outstandingCents: live.outstandingCents,
    needsDueDateRule: params.dispositions.some(
      (row) => row.skipReason === 'Choose a due-date rule for invoices that have no due date.',
    ),
  };
}
