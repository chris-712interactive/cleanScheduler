import { findHeaderIndex, headerCell } from '@/lib/csv/parseCsv';
import {
  collapseWhitespace,
  firstNormalizedPhone,
  joinUniqueNotes,
  parseEmailList,
  parsePostalCode,
  parseServiceState,
  personNameFromParts,
  propertyAddressKey,
} from '@/lib/tenant/customerImport/normalize';
import {
  CUSTOMER_IMPORT_FIELDS,
  type CustomerImportColumnMap,
  type CustomerImportDraft,
  type CustomerImportFieldKey,
  type CustomerImportFieldMapping,
  type CustomerImportPropertyDraft,
  type CustomerImportSource,
} from '@/lib/tenant/customerImport/types';

const HEADER_ALIASES: Record<CustomerImportFieldKey, string[]> = {
  externalId: ['Customer ID', 'Client ID', 'External ID'],
  firstName: ['First Name', 'First name', 'first_name', 'Given Name'],
  lastName: ['Last Name', 'Last name', 'last_name', 'Surname'],
  fullName: ['Name', 'Full Name', 'Display Name', 'Client Name', 'Customer Name'],
  email: ['Email', 'E-mail', 'E-mails', 'Email Address', 'Emails'],
  phone: [
    'Phone',
    'Phone Number',
    'Mobile',
    'Mobile Phone',
    'Mobile Number',
    'Main Phone',
    'Main Phone #s',
  ],
  company: ['Company', 'Company Name', 'Business Name'],
  street: [
    'Address',
    'Street',
    'Address Line 1',
    'Service Street 1',
    'Address 1',
    'Service Address',
  ],
  street2: ['Address 2', 'Address Line 2', 'Service Street 2'],
  city: ['City', 'Service City'],
  state: ['State', 'Service State', 'Province'],
  postal: ['Zip', 'Postal Code', 'Service Zip', 'Zip Code', 'Service Zip code'],
  notes: ['Notes', 'Internal Notes', 'Customer Notes'],
  status: ['Status', 'Archived'],
};

export function suggestColumnMap(headers: string[]): CustomerImportColumnMap {
  const map: CustomerImportColumnMap = {};
  for (const field of CUSTOMER_IMPORT_FIELDS) {
    for (const name of HEADER_ALIASES[field.key]) {
      if (findHeaderIndex(headers, name) >= 0) {
        map[field.key] = name;
        break;
      }
    }
  }
  return map;
}

export function columnMapFromHeaders(
  headers: string[],
  map: CustomerImportColumnMap,
): CustomerImportColumnMap {
  const resolved: CustomerImportColumnMap = {};
  for (const field of CUSTOMER_IMPORT_FIELDS) {
    const chosen = map[field.key];
    if (!chosen) continue;
    if (findHeaderIndex(headers, chosen) >= 0) resolved[field.key] = chosen;
  }
  return resolved;
}

export function fieldMappings(map: CustomerImportColumnMap): CustomerImportFieldMapping[] {
  return CUSTOMER_IMPORT_FIELDS.map((field) => ({
    key: field.key,
    label: field.label,
    header: map[field.key] ?? '',
  }));
}

export function columnReport(
  headers: string[],
  map: CustomerImportColumnMap,
): { mappedColumns: string[]; ignoredColumns: string[] } {
  const used = new Set<string>();
  for (const field of CUSTOMER_IMPORT_FIELDS) {
    const name = map[field.key];
    if (!name) continue;
    const index = findHeaderIndex(headers, name);
    if (index >= 0) used.add(headers[index]!.trim().toLowerCase());
  }
  const mappedColumns: string[] = [];
  const ignoredColumns: string[] = [];
  for (const header of headers) {
    const label = header.trim();
    if (!label) continue;
    if (used.has(label.toLowerCase())) mappedColumns.push(label);
    else ignoredColumns.push(label);
  }
  return { mappedColumns, ignoredColumns };
}

export function parseColumnMap(raw: string): CustomerImportColumnMap | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const map: CustomerImportColumnMap = {};
  for (const field of CUSTOMER_IMPORT_FIELDS) {
    const header = (value as Record<string, unknown>)[field.key];
    if (typeof header === 'string' && header.trim()) map[field.key] = header.trim();
  }
  return map;
}

function readMapped(headers: string[], row: string[], headerName: string | undefined): string {
  if (!headerName) return '';
  return headerCell(headers, row, headerName);
}

function externalRefFor(source: CustomerImportSource, rawId: string): string | null {
  const trimmed = collapseWhitespace(rawId);
  if (!trimmed) return null;
  if (source === 'jobber') {
    const clientId = trimmed.split('_')[0]?.trim() ?? '';
    return clientId ? `jobber:${clientId}` : null;
  }
  if (source === 'housecall_pro') return `housecall:${trimmed}`;
  if (source === 'zenmaid') return `zenmaid:${trimmed}`;
  return `import:${trimmed}`;
}

function inactiveStatus(raw: string): boolean {
  const value = raw.trim().toLowerCase();
  if (!value) return false;
  return (
    value === 'true' ||
    value === 'yes' ||
    value === 'y' ||
    value === '1' ||
    value === 'inactive' ||
    value === 'archived' ||
    value.includes('former')
  );
}

function draftFromRow(
  headers: string[],
  row: string[],
  rowNumber: number,
  map: CustomerImportColumnMap,
  source: CustomerImportSource,
): CustomerImportDraft {
  const named = personNameFromParts({
    firstName: readMapped(headers, row, map.firstName),
    lastName: readMapped(headers, row, map.lastName),
    displayName: readMapped(headers, row, map.fullName),
    companyName: readMapped(headers, row, map.company),
  });
  const emails = parseEmailList(readMapped(headers, row, map.email));
  const street = collapseWhitespace(readMapped(headers, row, map.street));
  const city = collapseWhitespace(readMapped(headers, row, map.city));
  const state = parseServiceState(readMapped(headers, row, map.state));
  const postal = parsePostalCode(readMapped(headers, row, map.postal));
  const company = collapseWhitespace(readMapped(headers, row, map.company));
  const notes = collapseWhitespace(readMapped(headers, row, map.notes));
  const statusRaw = readMapped(headers, row, map.status);
  const warnings: string[] = [];
  if (emails.extras.length > 0) warnings.push('Extra emails saved in notes');
  if (statusRaw.trim() && !inactiveStatus(statusRaw)) {
    warnings.push(`Contact type: ${collapseWhitespace(statusRaw)}`);
  }

  const properties: CustomerImportPropertyDraft[] = [];
  if (street) {
    properties.push({
      label: street,
      kind: 'residential',
      addressLine1: street,
      addressLine2: collapseWhitespace(readMapped(headers, row, map.street2)) || null,
      city: city || null,
      state: state.state,
      postalCode: postal.postalCode,
      siteNotes: joinUniqueNotes([state.note, postal.note]),
      isPrimary: true,
    });
  }

  return {
    source,
    sourceRow: rowNumber,
    externalRef: externalRefFor(source, readMapped(headers, row, map.externalId)),
    firstName: named.firstName,
    lastName: named.lastName || null,
    email: emails.primary,
    phone: firstNormalizedPhone([readMapped(headers, row, map.phone)]),
    companyName: company || null,
    internalNotes: joinUniqueNotes([
      notes,
      emails.extras.length > 0 ? `Other emails: ${emails.extras.join(', ')}` : null,
      inactiveStatus(statusRaw)
        ? `Marked inactive from status "${collapseWhitespace(statusRaw)}"`
        : null,
    ]),
    status: inactiveStatus(statusRaw) ? 'inactive' : 'active',
    properties,
    warnings,
    ...(named.firstName ? {} : { skipReason: 'missing_name' as const }),
  };
}

export function mapRowsWithColumnMap(
  headers: string[],
  rows: string[][],
  map: CustomerImportColumnMap,
  source: CustomerImportSource,
): CustomerImportDraft[] {
  const groups = new Map<string, CustomerImportDraft>();
  const order: string[] = [];

  rows.forEach((row, index) => {
    const draft = draftFromRow(headers, row, index + 2, map, source);
    const key = draft.externalRef ?? `row:${index}`;
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, draft);
      order.push(key);
      return;
    }
    mergeDraft(existing, draft);
  });

  return order.map((key) => groups.get(key)!);
}

function mergeDraft(into: CustomerImportDraft, extra: CustomerImportDraft): void {
  if (!into.firstName && extra.firstName) {
    into.firstName = extra.firstName;
    into.lastName = extra.lastName;
    delete into.skipReason;
  }
  into.email = into.email ?? extra.email;
  into.phone = into.phone ?? extra.phone;
  into.companyName = into.companyName ?? extra.companyName;
  into.internalNotes = joinUniqueNotes([into.internalNotes, extra.internalNotes]);
  if (extra.status === 'inactive') into.status = 'inactive';
  into.warnings = [...new Set([...into.warnings, ...extra.warnings])];
  if (into.sourceRow == null || (extra.sourceRow != null && extra.sourceRow < into.sourceRow)) {
    into.sourceRow = extra.sourceRow;
  }
  for (const property of extra.properties) {
    const key = propertyAddressKey(property.addressLine1, property.postalCode);
    const match = into.properties.find(
      (candidate) => propertyAddressKey(candidate.addressLine1, candidate.postalCode) === key,
    );
    if (!match) {
      into.properties.push({ ...property, isPrimary: into.properties.length === 0 });
    }
  }
}
