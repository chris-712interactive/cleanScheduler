import { findHeaderIndex, normalizeHeaderName } from '@/lib/csv/parseCsv';
import {
  collapseWhitespace,
  firstNormalizedPhone,
  isTruthyFlag,
  joinUniqueNotes,
  parseEmailList,
  parsePostalCode,
  parseServiceState,
  personNameFromParts,
} from '@/lib/tenant/customerImport/normalize';
import {
  columnReport,
  fieldMappings,
  suggestColumnMap,
} from '@/lib/tenant/customerImport/columnMap';
import type {
  CustomerImportColumnMap,
  CustomerImportDraft,
  CustomerImportFieldMapping,
  CustomerImportPropertyDraft,
} from '@/lib/tenant/customerImport/types';

/**
 * Column names published by ServiceTitan for the Housecall Pro customers export
 * (help.servicetitan.com/docs/export-your-housecall-pro-data, updated 2026-10-15).
 * Housecall Pro's own help article describes the export steps and does not list headers.
 */
const ADDRESS_LINE_1 = /^address_(\d+) street line 1$/i;

export function isHousecallJobsExport(headers: string[]): boolean {
  return findHeaderIndex(headers, 'Invoice') >= 0 && findHeaderIndex(headers, 'HCP Id') >= 0;
}

export function isHousecallCustomerExport(headers: string[]): boolean {
  if (isHousecallJobsExport(headers)) return false;
  return (
    findHeaderIndex(headers, 'Mobile Number') >= 0 &&
    findHeaderIndex(headers, 'Address_1 Street Line 1') >= 0
  );
}

export function suggestHousecallColumnMap(headers: string[]): CustomerImportColumnMap {
  return {
    ...suggestColumnMap(headers),
    externalId: findHeaderIndex(headers, 'ID') >= 0 ? 'ID' : undefined,
    firstName: findHeaderIndex(headers, 'First Name') >= 0 ? 'First Name' : undefined,
    lastName: findHeaderIndex(headers, 'Last Name') >= 0 ? 'Last Name' : undefined,
    email: findHeaderIndex(headers, 'Email') >= 0 ? 'Email' : undefined,
    phone: findHeaderIndex(headers, 'Mobile Number') >= 0 ? 'Mobile Number' : undefined,
    company: findHeaderIndex(headers, 'Company') >= 0 ? 'Company' : undefined,
    street:
      findHeaderIndex(headers, 'Address_1 Street Line 1') >= 0
        ? 'Address_1 Street Line 1'
        : undefined,
    street2:
      findHeaderIndex(headers, 'Address_1 Street Line 2') >= 0
        ? 'Address_1 Street Line 2'
        : undefined,
    city: findHeaderIndex(headers, 'Address_1 City') >= 0 ? 'Address_1 City' : undefined,
    state: findHeaderIndex(headers, 'Address_1 State') >= 0 ? 'Address_1 State' : undefined,
    postal:
      findHeaderIndex(headers, 'Address_1 Postal Code') >= 0 ? 'Address_1 Postal Code' : undefined,
    notes: findHeaderIndex(headers, 'Notes') >= 0 ? 'Notes' : undefined,
  };
}

export function housecallFieldMap(headers: string[]): CustomerImportFieldMapping[] {
  return fieldMappings(suggestHousecallColumnMap(headers));
}

export function housecallColumnReport(headers: string[]): {
  mappedColumns: string[];
  ignoredColumns: string[];
} {
  const report = columnReport(headers, suggestHousecallColumnMap(headers));
  const extra = new Set(report.mappedColumns.map((header) => header.toLowerCase()));
  for (const header of headers) {
    const normalized = normalizeHeaderName(header);
    if (
      ADDRESS_LINE_1.test(normalized) ||
      /^address_\d+ (street line 2|city|state|postal code|billing\?|notes)$/i.test(normalized) ||
      normalized === 'work number' ||
      normalized === 'tags' ||
      normalized === 'job title'
    ) {
      extra.add(header.trim().toLowerCase());
    }
  }
  const mappedColumns: string[] = [];
  const ignoredColumns: string[] = [];
  for (const header of headers) {
    const label = header.trim();
    if (!label) continue;
    if (extra.has(label.toLowerCase())) mappedColumns.push(label);
    else ignoredColumns.push(label);
  }
  return { mappedColumns, ignoredColumns };
}

type AddressGroup = {
  index: number;
  line1: number;
  line2: number;
  city: number;
  state: number;
  postal: number;
  billing: number;
  notes: number;
};

function headerIndex(headers: string[], name: string, occurrence: number): number {
  const target = normalizeHeaderName(name);
  let seen = 0;
  for (let index = 0; index < headers.length; index += 1) {
    if (normalizeHeaderName(headers[index]!) !== target) continue;
    if (seen === occurrence) return index;
    seen += 1;
  }
  return -1;
}

function addressGroups(headers: string[]): AddressGroup[] {
  const groups: AddressGroup[] = [];
  const seen = new Map<string, number>();
  headers.forEach((header, index) => {
    const match = normalizeHeaderName(header).match(ADDRESS_LINE_1);
    if (!match) return;
    const slot = match[1]!;
    const occurrence = seen.get(slot) ?? 0;
    seen.set(slot, occurrence + 1);
    const prefix = `Address_${slot}`;
    groups.push({
      index,
      line1: index,
      line2: headerIndex(headers, `${prefix} Street Line 2`, occurrence),
      city: headerIndex(headers, `${prefix} City`, occurrence),
      state: headerIndex(headers, `${prefix} State`, occurrence),
      postal: headerIndex(headers, `${prefix} Postal Code`, occurrence),
      billing: headerIndex(headers, `${prefix} Billing?`, occurrence),
      notes: headerIndex(headers, `${prefix} Notes`, occurrence),
    });
  });
  return groups;
}

function cellAt(row: string[], index: number): string {
  if (index < 0) return '';
  return row[index] ?? '';
}

export function mapHousecallRows(headers: string[], rows: string[][]): CustomerImportDraft[] {
  const groups = addressGroups(headers);
  return rows.map((row, index) => mapHousecallRow(headers, row, index + 2, groups));
}

function mapHousecallRow(
  headers: string[],
  row: string[],
  sourceRow: number,
  groups: AddressGroup[],
): CustomerImportDraft {
  const named = personNameFromParts({
    firstName: headerValue(headers, row, 'First Name'),
    lastName: headerValue(headers, row, 'Last Name'),
    displayName: headerValue(headers, row, 'Display Name'),
    companyName: headerValue(headers, row, 'Company'),
  });
  const emails = parseEmailList(headerValue(headers, row, 'Email'));
  const id = collapseWhitespace(headerValue(headers, row, 'ID'));
  const warnings: string[] = [];
  if (emails.extras.length > 0) warnings.push('Extra emails saved in notes');

  const properties: CustomerImportPropertyDraft[] = [];
  const billingNotes: string[] = [];
  for (const group of groups) {
    const street = collapseWhitespace(cellAt(row, group.line1));
    if (!street) continue;
    const state = parseServiceState(cellAt(row, group.state));
    const postal = parsePostalCode(cellAt(row, group.postal));
    const billing = isTruthyFlag(cellAt(row, group.billing));
    const siteNotes = joinUniqueNotes([
      collapseWhitespace(cellAt(row, group.notes)),
      state.note,
      postal.note,
    ]);
    const property: CustomerImportPropertyDraft = {
      label: street,
      kind: 'residential',
      addressLine1: street,
      addressLine2: collapseWhitespace(cellAt(row, group.line2)) || null,
      city: collapseWhitespace(cellAt(row, group.city)) || null,
      state: state.state,
      postalCode: postal.postalCode,
      siteNotes,
      isPrimary: false,
    };
    if (!billing) {
      properties.push(property);
      continue;
    }
    const line = [street, property.city, property.state, property.postalCode]
      .filter(Boolean)
      .join(', ');
    billingNotes.push(`Billing: ${line}`);
    if (siteNotes) billingNotes.push(siteNotes);
  }

  const usedBillingAsService = properties.length === 0 && billingNotes.length > 0;
  if (usedBillingAsService) {
    const billingProperty = groups
      .map((group) => collapseWhitespace(cellAt(row, group.line1)))
      .find(Boolean);
    if (billingProperty) {
      const group = groups.find(
        (candidate) => collapseWhitespace(cellAt(row, candidate.line1)) === billingProperty,
      );
      if (group) {
        const state = parseServiceState(cellAt(row, group.state));
        const postal = parsePostalCode(cellAt(row, group.postal));
        properties.push({
          label: billingProperty,
          kind: 'residential',
          addressLine1: billingProperty,
          addressLine2: collapseWhitespace(cellAt(row, group.line2)) || null,
          city: collapseWhitespace(cellAt(row, group.city)) || null,
          state: state.state,
          postalCode: postal.postalCode,
          siteNotes: joinUniqueNotes([
            collapseWhitespace(cellAt(row, group.notes)),
            state.note,
            postal.note,
          ]),
          isPrimary: true,
        });
        warnings.push('Billing address used as the service address');
      }
    }
  }

  if (properties[0]) properties[0].isPrimary = true;

  const tags = collapseWhitespace(headerValue(headers, row, 'Tags'));
  const jobTitle = collapseWhitespace(headerValue(headers, row, 'Job Title'));
  if (tags) warnings.push('Tags saved in notes');

  return {
    source: 'housecall_pro',
    sourceRow,
    externalRef: id ? `housecall:${id}` : null,
    firstName: named.firstName,
    lastName: named.lastName || null,
    email: emails.primary,
    phone: firstNormalizedPhone([
      headerValue(headers, row, 'Mobile Number'),
      headerValue(headers, row, 'Work Number'),
    ]),
    companyName: collapseWhitespace(headerValue(headers, row, 'Company')) || null,
    internalNotes: joinUniqueNotes([
      collapseWhitespace(headerValue(headers, row, 'Notes')),
      jobTitle ? `Job title: ${jobTitle}` : null,
      tags ? `Tags: ${tags}` : null,
      emails.extras.length > 0 ? `Other emails: ${emails.extras.join(', ')}` : null,
      ...(usedBillingAsService ? [] : billingNotes),
    ]),
    status: 'active',
    properties,
    warnings,
    ...(named.firstName ? {} : { skipReason: 'missing_name' as const }),
  };
}

function headerValue(headers: string[], row: string[], name: string): string {
  const index = findHeaderIndex(headers, name);
  if (index < 0) return '';
  return row[index] ?? '';
}
