import type {
  CustomerImportDisposition,
  CustomerImportFieldMapping,
  CustomerImportMappingMode,
  CustomerImportPreview,
  CustomerImportPreviewRow,
  CustomerImportSource,
} from '@/lib/tenant/customerImport/types';
import { CUSTOMER_IMPORT_PREVIEW_ROWS } from '@/lib/tenant/customerImport/types';

export function customerImportExceedsPlan(
  used: number,
  adding: number,
  limit: number | null,
): boolean {
  if (limit == null || adding <= 0) return false;
  return used + adding >= limit;
}

export const CUSTOMER_IMPORT_PLAN_LIMIT_ERROR = 'Over the customer limit.';

/**
 * Rows that raise the customer meter. The meter counts every customer row, and
 * an inactive customer who is switched to active also takes a slot.
 */
export function customerImportConsumesCap(row: CustomerImportDisposition): boolean {
  if (row.action === 'create') return true;
  return (
    row.action === 'update' && row.draft.status === 'active' && row.matchedStatus === 'inactive'
  );
}

export function customerImportCapAdditions(dispositions: CustomerImportDisposition[]): number {
  return dispositions.filter(customerImportConsumesCap).length;
}

/** Leave rows that fit, and reject the rest with a per-row cap error. */
export function applyCustomerImportCap(
  dispositions: CustomerImportDisposition[],
  used: number,
  limit: number | null,
): CustomerImportDisposition[] {
  let accepted = 0;
  return dispositions.map((row) => {
    if (!customerImportConsumesCap(row)) return row;
    if (customerImportExceedsPlan(used, accepted + 1, limit)) {
      return {
        ...row,
        action: 'skip',
        propertiesToAdd: [],
        skipReason: 'plan_limit',
      };
    }
    accepted += 1;
    return row;
  });
}

function displayName(disposition: CustomerImportDisposition): string {
  const name = [disposition.draft.firstName, disposition.draft.lastName].filter(Boolean).join(' ');
  return name || 'Unnamed';
}

function propertySummary(disposition: CustomerImportDisposition): string {
  const properties =
    disposition.action === 'skip' ? disposition.draft.properties : disposition.propertiesToAdd;
  return properties
    .map((property) =>
      [property.addressLine1, property.city, property.state, property.postalCode]
        .filter(Boolean)
        .join(', '),
    )
    .filter(Boolean)
    .join('; ');
}

function toPreviewRow(disposition: CustomerImportDisposition): CustomerImportPreviewRow {
  const propertyCount =
    disposition.action === 'create' ||
    disposition.action === 'add_properties' ||
    disposition.action === 'update'
      ? disposition.propertiesToAdd.length
      : disposition.draft.properties.length;

  return {
    name: displayName(disposition),
    email: disposition.draft.email,
    phone: disposition.draft.phone,
    propertyCount,
    propertySummary: propertySummary(disposition),
    status: disposition.draft.status,
    action: disposition.action,
    skipReason: disposition.skipReason,
    warnings: disposition.draft.warnings,
  };
}

const SOURCE_LABEL: Record<CustomerImportSource, string> = {
  jobber: 'Jobber',
  zenmaid: 'ZenMaid',
  housecall_pro: 'Housecall Pro',
  generic: 'Spreadsheet',
};

export function buildCustomerImportPreview(input: {
  source: CustomerImportSource;
  dispositions: CustomerImportDisposition[];
  mappedColumns: string[];
  ignoredColumns: string[];
  usedCustomers: number;
  customerLimit: number | null;
  headers?: string[];
  fieldMap?: CustomerImportFieldMapping[];
  mappingNote?: string | null;
  mappingMode?: CustomerImportMappingMode;
}): CustomerImportPreview {
  const creates = input.dispositions.filter((row) => row.action === 'create');
  const newCustomers = creates.length;
  const capAdditions = customerImportCapAdditions(input.dispositions);
  const updated = input.dispositions.filter((row) => row.action === 'update').length;
  const properties = input.dispositions.reduce((sum, row) => sum + row.propertiesToAdd.length, 0);
  const duplicates = input.dispositions.filter((row) => row.skipReason === 'duplicate').length;
  const skipped = input.dispositions.filter((row) => row.action === 'skip').length;
  const warnings = input.dispositions.filter((row) => row.draft.warnings.length > 0).length;
  const overCap = input.dispositions.filter((row) => row.skipReason === 'plan_limit').length;
  const blocked = customerImportExceedsPlan(input.usedCustomers, capAdditions, input.customerLimit);
  const after = input.usedCustomers + capAdditions;

  let message: string | null = null;
  if (overCap > 0) {
    message = `${overCap} ${overCap === 1 ? 'row is' : 'rows are'} over the customer limit and will not be imported.`;
  } else if (blocked && input.customerLimit != null) {
    message = `This file would count ${capAdditions} customers toward your plan. Your plan allows ${input.customerLimit} and this workspace already has ${input.usedCustomers}. Upgrade to import the full file.`;
  } else if (input.customerLimit != null) {
    message = `${after} of ${input.customerLimit} customers after this import.`;
  }

  const sourceLabel = SOURCE_LABEL[input.source];

  return {
    ok: true,
    source: input.source,
    sourceLabel,
    mappedColumns: input.mappedColumns,
    ignoredColumns: input.ignoredColumns,
    headers: input.headers ?? [],
    fieldMap: input.fieldMap ?? [],
    mappingNote: input.mappingNote ?? null,
    mappingMode: input.mappingMode ?? 'preset',
    counts: {
      newCustomers,
      updated,
      properties,
      duplicates,
      skipped,
      warnings,
    },
    plan: {
      used: input.usedCustomers,
      limit: input.customerLimit,
      blocked,
      message,
    },
    rows: input.dispositions.slice(0, CUSTOMER_IMPORT_PREVIEW_ROWS).map(toPreviewRow),
    totalDrafts: input.dispositions.length,
  };
}
