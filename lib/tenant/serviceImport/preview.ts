import type {
  ServiceImportDisposition,
  ServiceImportPreview,
  ParsedServiceCsv,
} from '@/lib/tenant/serviceImport/types';
import { SERVICE_IMPORT_CUSTOM_LIMIT } from '@/lib/tenant/serviceImport/types';
import type { CustomerPropertyKind } from '@/lib/tenant/propertyKindLabels';

export function buildServiceImportPreview(params: {
  parsed: ParsedServiceCsv;
  dispositions: ServiceImportDisposition[];
  customCount: number;
  customTypesEnabled: boolean;
  defaultPropertyKind: CustomerPropertyKind;
}): ServiceImportPreview {
  const counts = {
    create: 0,
    link: 0,
    offerOnly: 0,
    skip: 0,
    invalid: 0,
  };
  for (const row of params.dispositions) {
    if (row.draft.error) counts.invalid += 1;
    else if (row.action === 'create') counts.create += 1;
    else if (row.action === 'link') counts.link += 1;
    else if (row.action === 'offer_only') counts.offerOnly += 1;
    else counts.skip += 1;
  }
  return {
    source: params.parsed.source,
    mappingMode: params.parsed.mappingMode,
    mappingNote: params.parsed.mappingNote,
    headers: params.parsed.headers,
    fieldMap: params.parsed.fieldMap,
    ignoredColumns: params.parsed.ignoredColumns,
    rows: params.dispositions,
    counts,
    customSlotsRemaining: Math.max(0, SERVICE_IMPORT_CUSTOM_LIMIT - params.customCount),
    customLimit: SERVICE_IMPORT_CUSTOM_LIMIT,
    customTypesEnabled: params.customTypesEnabled,
    defaultPropertyKind: params.defaultPropertyKind,
  };
}
