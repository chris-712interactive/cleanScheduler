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
  const activeCreates = creates.filter((row) => row.draft.status === 'active').length;
  const updated = input.dispositions.filter((row) => row.action === 'update').length;
  const properties = input.dispositions.reduce((sum, row) => sum + row.propertiesToAdd.length, 0);
  const duplicates = input.dispositions.filter((row) => row.skipReason === 'duplicate').length;
  const skipped = input.dispositions.filter((row) => row.action === 'skip').length;
  const warnings = input.dispositions.filter((row) => row.draft.warnings.length > 0).length;
  const blocked = customerImportExceedsPlan(
    input.usedCustomers,
    activeCreates,
    input.customerLimit,
  );
  const after = input.usedCustomers + activeCreates;

  let message: string | null = null;
  if (blocked && input.customerLimit != null) {
    message = `This file would add ${activeCreates} customers. Your plan allows ${input.customerLimit} and this workspace already has ${input.usedCustomers}. Upgrade to import the full file.`;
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
