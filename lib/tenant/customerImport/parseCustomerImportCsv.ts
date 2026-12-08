import { parseCsvTable } from '@/lib/csv/parseCsv';
import { collapseImportDrafts } from '@/lib/tenant/customerImport/collapseDrafts';
import {
  columnMapFromHeaders,
  fieldMappings,
  mapRowsWithColumnMap,
} from '@/lib/tenant/customerImport/columnMap';
import {
  genericColumnReport,
  genericFieldMap,
  isGenericCustomerCsv,
  mapGenericRows,
} from '@/lib/tenant/customerImport/profiles/generic';
import {
  housecallColumnReport,
  housecallFieldMap,
  isHousecallCustomerExport,
  isHousecallJobsExport,
  mapHousecallRows,
} from '@/lib/tenant/customerImport/profiles/housecallPro';
import {
  isJobberClientExport,
  jobberColumnReport,
  mapJobberRows,
} from '@/lib/tenant/customerImport/profiles/jobber';
import {
  isZenmaidContactExport,
  mapZenmaidRows,
  ZENMAID_MAPPING_NOTE,
  zenmaidColumnReport,
  zenmaidFieldMap,
} from '@/lib/tenant/customerImport/profiles/zenmaid';
import type {
  CustomerImportOptions,
  CustomerImportSource,
  ParsedCustomerCsv,
} from '@/lib/tenant/customerImport/types';
import { CUSTOMER_IMPORT_MAX_ROWS } from '@/lib/tenant/customerImport/types';

const JOBBER_NOTE =
  'This looks like a Jobber Clients export. Columns are matched for you. If you change a column, Jobber cleanup rules (door codes, junk company names, and billing notes) are skipped. Rows that share a customer id still become one customer.';

const HOUSECALL_NOTE =
  'This looks like a Housecall Pro customer export. Address columns follow the customers file described by ServiceTitan (Address_1 Street Line 1, plus Address_2 and later groups). Housecall Pro’s own help article does not list those headers. A jobs export (Invoice and HCP Id) is not a customer list. Changing a column uses only the columns you pick, including one street.';

export function parseCustomerImportCsv(
  text: string,
  options: Pick<CustomerImportOptions, 'includeUnmatchedCustomFields'> &
    Partial<Pick<CustomerImportOptions, 'source' | 'mappingMode' | 'columnMap'>>,
): { ok: true; parsed: ParsedCustomerCsv } | { ok: false; error: string } {
  const sourceChoice = options.source ?? 'auto';
  const mappingMode = options.mappingMode ?? 'preset';
  const columnMap = options.columnMap ?? null;
  const table = parseCsvTable(text);
  if (table.headers.length === 0 || table.headers.every((header) => !header.trim())) {
    return { ok: false, error: 'That file has no header row.' };
  }
  const dataRows = table.rows.filter((row) => row.some((cell) => cell.trim()));
  if (dataRows.length === 0) {
    return { ok: false, error: 'That file has a header row but no customers.' };
  }
  if (dataRows.length > CUSTOMER_IMPORT_MAX_ROWS) {
    return {
      ok: false,
      error: `That file has ${dataRows.length} rows. Imports are limited to ${CUSTOMER_IMPORT_MAX_ROWS} rows.`,
    };
  }

  if (
    options.mappingMode !== 'custom' &&
    sourceChoice === 'jobber' &&
    !isJobberClientExport(table.headers)
  ) {
    return {
      ok: false,
      error:
        'This file does not have Jobber’s J-ID column plus a service street or E-mails column. Choose Spreadsheet and map the columns yourself.',
    };
  }
  if (
    options.mappingMode !== 'custom' &&
    sourceChoice === 'housecall_pro' &&
    !isHousecallCustomerExport(table.headers) &&
    !isHousecallJobsExport(table.headers)
  ) {
    return {
      ok: false,
      error:
        'This file does not have Housecall Pro’s Mobile Number and Address_1 Street Line 1 columns. Choose Spreadsheet and map the columns yourself.',
    };
  }

  if (isHousecallJobsExport(table.headers) && options.source !== 'generic') {
    return {
      ok: false,
      error:
        'This looks like a Housecall Pro jobs export. Open Customers, then Actions, then Export, and upload that customer file.',
    };
  }

  const source = resolveSource(table.headers, sourceChoice);
  const customMap =
    mappingMode === 'custom' ? columnMapFromHeaders(table.headers, columnMap ?? {}) : null;

  if (mappingMode === 'custom' && customMap && !customMap.firstName && !customMap.fullName) {
    return {
      ok: false,
      error: 'Choose a First name or Full name column before previewing the import.',
    };
  }

  if (customMap) {
    const drafts = collapseImportDrafts(
      mapRowsWithColumnMap(table.headers, dataRows, customMap, source),
    );
    return {
      ok: true,
      parsed: {
        source,
        drafts,
        ...columnReportFor(table.headers, source, customMap),
        headers: table.headers,
        fieldMap: fieldMappings(customMap),
        mappingNote:
          'Custom column choices are in use. Only the columns you selected are imported, and vendor cleanup rules are skipped.',
        mappingMode: 'custom',
      },
    };
  }

  const drafts = collapseImportDrafts(mapPreset(source, table.headers, dataRows, options));
  const columns = columnReportFor(table.headers, source, null);
  return {
    ok: true,
    parsed: {
      source,
      drafts,
      ...columns,
      headers: table.headers,
      fieldMap: fieldMapFor(table.headers, source),
      mappingNote: noteFor(source),
      mappingMode: 'preset',
    },
  };
}

function resolveSource(
  headers: string[],
  requested: CustomerImportOptions['source'],
): CustomerImportSource {
  if (requested !== 'auto') return requested;
  if (isJobberClientExport(headers)) return 'jobber';
  if (isHousecallCustomerExport(headers)) return 'housecall_pro';
  if (isZenmaidContactExport(headers)) return 'zenmaid';
  if (isGenericCustomerCsv(headers)) return 'generic';
  return 'generic';
}

function mapPreset(
  source: CustomerImportSource,
  headers: string[],
  rows: string[][],
  options: Pick<CustomerImportOptions, 'includeUnmatchedCustomFields'>,
): ParsedCustomerCsv['drafts'] {
  if (source === 'jobber' && isJobberClientExport(headers)) {
    return mapJobberRows(headers, rows, options);
  }
  if (source === 'housecall_pro' && isHousecallCustomerExport(headers)) {
    return mapHousecallRows(headers, rows);
  }
  if (source === 'zenmaid') {
    return mapZenmaidRows(headers, rows, null);
  }
  if (source === 'jobber') {
    return mapRowsWithColumnMap(headers, rows, columnMapFromHeaders(headers, {}), 'jobber');
  }
  return mapGenericRows(headers, rows);
}

function columnReportFor(
  headers: string[],
  source: CustomerImportSource,
  columnMap: CustomerImportOptions['columnMap'],
): { mappedColumns: string[]; ignoredColumns: string[] } {
  if (columnMap) {
    return genericColumnReport(headers, columnMap);
  }
  if (source === 'jobber' && isJobberClientExport(headers)) return jobberColumnReport(headers);
  if (source === 'housecall_pro' && isHousecallCustomerExport(headers)) {
    return housecallColumnReport(headers);
  }
  if (source === 'zenmaid') return zenmaidColumnReport(headers, null);
  return genericColumnReport(headers, null);
}

function fieldMapFor(headers: string[], source: CustomerImportSource) {
  if (source === 'housecall_pro' && isHousecallCustomerExport(headers))
    return housecallFieldMap(headers);
  if (source === 'zenmaid') return zenmaidFieldMap(headers, null);
  if (source === 'jobber' && isJobberClientExport(headers)) {
    return fieldMappings({
      externalId: 'J-ID',
      firstName: 'First Name',
      lastName: 'Last Name',
      fullName: 'Display Name',
      email: 'E-mails',
      phone: 'Main Phone #s',
      company: 'Company Name',
      street: 'Service Street 1',
      street2: 'Service Street 2',
      city: 'Service City',
      state: 'Service State',
      postal: 'Service Zip',
      notes: '',
      status: 'Archived',
    });
  }
  return genericFieldMap(headers, null);
}

function noteFor(source: CustomerImportSource): string {
  if (source === 'jobber') return JOBBER_NOTE;
  if (source === 'housecall_pro') return HOUSECALL_NOTE;
  if (source === 'zenmaid') return ZENMAID_MAPPING_NOTE;
  return 'Match each column to a field. Columns you leave blank are ignored. Import does not send email, text messages, or portal invites.';
}
