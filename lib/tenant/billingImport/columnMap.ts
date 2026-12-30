import { findHeaderIndex, headerCell } from '@/lib/csv/parseCsv';
import {
  collapseWhitespace,
  firstNormalizedPhone,
  parseEmailList,
  parsePostalCode,
  personNameFromParts,
} from '@/lib/tenant/customerImport/normalize';
import { parseStrictMoneyCents, parseStrictPercent } from '@/lib/tenant/billingImport/parseMoney';
import {
  INVOICE_IMPORT_FIELDS,
  QUOTE_IMPORT_FIELDS,
  type BillingImportColumnMap,
  type BillingImportDraft,
  type BillingImportFieldKey,
  type BillingImportFieldMapping,
  type BillingImportKind,
} from '@/lib/tenant/billingImport/types';

const QUOTE_ALIASES: Record<string, string[]> = {
  importedId: ['Quote #', 'Quote Number', 'Quote ID', 'Invoice', 'Estimate #', 'Number', 'ID'],
  customerExternalId: ['Client ID', 'Customer ID', 'Customer Id', 'J-ID'],
  fullName: ['Client name', 'Customer Name', 'Customer', 'Full Name', 'Name'],
  email: ['Client email address', 'Client email', 'Email', 'Customer Email'],
  phone: ['Client phone number', 'Client phone', 'Phone', 'Mobile Phone'],
  street: ['Service Street', 'Service Street 1', 'Service Address', 'Street', 'Address'],
  postal: ['Service ZIP', 'Service Zip', 'Postal Code', 'Zip'],
  status: ['Status', 'Quote Status', 'Estimate Status'],
  title: ['Title', 'Subject', 'Description'],
  total: ['Total ($)', 'Total', 'Amount'],
  tax: ['Tax amount ($)', 'Tax', 'Tax Amount'],
  taxPercent: ['Tax (%)', 'Tax Rate', 'Tax rate'],
  discount: ['Discount ($)', 'Discount'],
  requiredDeposit: ['Required deposit ($)', 'Required Deposit'],
  collectedDeposit: ['Collected deposit ($)', 'Collected Deposit', 'Deposit ($)'],
  validUntil: ['Expiry', 'Valid until', 'Expiration'],
  createdAt: ['Drafted date', 'Created Date', 'Created', 'Sent date'],
  currency: ['Currency'],
  lineItems: ['Line items', 'Line Items'],
};

const INVOICE_ALIASES: Record<string, string[]> = {
  importedId: ['Invoice #', 'Invoice Number', 'Invoice', 'Number', 'ID'],
  customerExternalId: ['Client ID', 'Customer ID', 'Customer Id', 'J-ID'],
  fullName: ['Client name', 'Customer Name', 'Customer', 'Full Name', 'Name'],
  email: ['Client email', 'Email', 'Customer Email'],
  phone: ['Client phone', 'Phone', 'Mobile Phone'],
  street: ['Service Street', 'Service Street 1', 'Service Address', 'Street', 'Address'],
  postal: ['Service ZIP', 'Service Zip', 'Postal Code', 'Zip'],
  status: ['Status', 'Invoice Status', 'Job Status'],
  title: ['Subject', 'Title', 'Description'],
  total: ['Total ($)', 'Total', 'Amount'],
  balance: ['Balance ($)', 'Balance', 'Remaining balance', 'Due', 'Amount Due'],
  paid: ['Paid Amount', 'Paid', 'Previous payments'],
  dueDate: ['Due date', 'Due Date'],
  tax: ['Tax amount ($)', 'Tax', 'Tax Amount'],
  discount: ['Discount ($)', 'Discount'],
  createdAt: ['Issued date', 'Created Date', 'Created', 'Invoice Date'],
  currency: ['Currency'],
  lineItems: ['Line items', 'Line Items'],
  invoiceSent: ['Invoice Sent', 'Sent'],
  jobStatus: ['Job Status'],
  finished: ['Finished'],
  paymentStatus: ['Payment', 'Payment Status'],
};

export function fieldsForKind(kind: BillingImportKind) {
  return kind === 'quote' ? QUOTE_IMPORT_FIELDS : INVOICE_IMPORT_FIELDS;
}

export function aliasesForKind(kind: BillingImportKind): Record<string, string[]> {
  return kind === 'quote' ? QUOTE_ALIASES : INVOICE_ALIASES;
}

export function suggestBillingColumnMap(
  kind: BillingImportKind,
  headers: string[],
): BillingImportColumnMap {
  const aliases = aliasesForKind(kind);
  const map: BillingImportColumnMap = {};
  const used = new Set<string>();
  for (const field of fieldsForKind(kind)) {
    for (const alias of aliases[field.key] ?? [field.label]) {
      const index = findHeaderIndex(headers, alias);
      if (index < 0) continue;
      const header = headers[index]!;
      const key = header.trim().toLowerCase();
      if (used.has(key)) continue;
      map[field.key] = header;
      used.add(key);
      break;
    }
  }
  return map;
}

export function parseBillingColumnMap(raw: string): BillingImportColumnMap {
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as BillingImportColumnMap;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const clean: BillingImportColumnMap = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string' && value.trim()) {
        clean[key as BillingImportFieldKey] = value.trim();
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function billingFieldMappings(
  kind: BillingImportKind,
  headers: string[],
  map: BillingImportColumnMap,
): BillingImportFieldMapping[] {
  return fieldsForKind(kind).map((field) => ({
    key: field.key,
    label: field.label,
    header:
      map[field.key] && findHeaderIndex(headers, map[field.key]!) >= 0 ? map[field.key]! : null,
  }));
}

function cell(headers: string[], row: string[], header: string | undefined): string {
  if (!header) return '';
  return headerCell(headers, row, header);
}

function splitName(fullName: string | null): { firstName: string | null; lastName: string | null } {
  const parts = personNameFromParts({
    firstName: '',
    lastName: '',
    displayName: fullName ?? '',
    companyName: '',
  });
  return {
    firstName: parts.firstName || null,
    lastName: parts.lastName || null,
  };
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const US_DATE_ONLY = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
const MONTH_DATE =
  /^(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2}),?\s+(\d{4})$/i;
const MONTH_INDEX: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function hasTimeComponent(value: string): boolean {
  return /(?:T|\s)\d{1,2}:\d{2}/.test(value);
}

function plausibleYear(year: number): boolean {
  return year >= 1990 && year <= 2100;
}

function noonUtc(year: number, month: number, day: number): string | null {
  if (!plausibleYear(year) || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date.toISOString();
}

export function parseDateValue(raw: string): string | null {
  const value = collapseWhitespace(raw);
  if (!value) return null;
  if (/^\d+(\.\d+)?$/.test(value)) return null;

  const isoDate = value.match(DATE_ONLY);
  if (isoDate) {
    return noonUtc(Number(isoDate[1]), Number(isoDate[2]), Number(isoDate[3]));
  }
  const usDate = value.match(US_DATE_ONLY);
  if (usDate) {
    return noonUtc(Number(usDate[3]), Number(usDate[1]), Number(usDate[2]));
  }
  const monthDate = value.match(MONTH_DATE);
  if (monthDate) {
    const month = MONTH_INDEX[monthDate[1]!.toLowerCase()];
    if (!month) return null;
    return noonUtc(Number(monthDate[3]), month, Number(monthDate[2]));
  }

  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return null;
  const date = new Date(parsed);
  if (!plausibleYear(date.getUTCFullYear())) return null;
  if (!hasTimeComponent(value)) {
    return noonUtc(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  }
  return date.toISOString();
}

export function mapBillingRows(params: {
  kind: BillingImportKind;
  headers: string[];
  rows: string[][];
  columnMap: BillingImportColumnMap;
}): BillingImportDraft[] {
  return params.rows.map((row, index) => {
    const get = (key: BillingImportFieldKey) => cell(params.headers, row, params.columnMap[key]);
    const warnings: string[] = [];
    let error: string | null = null;
    const money = (key: BillingImportFieldKey, label: string) => {
      const parsed = parseStrictMoneyCents(get(key));
      if (!parsed.ok) {
        error = error ?? parsed.error;
        return null;
      }
      if (parsed.cents != null && parsed.cents < 0) {
        error = error ?? `${label} cannot be negative.`;
      }
      return parsed.cents;
    };

    const importedId = collapseWhitespace(get('importedId')) || null;
    const fullName = collapseWhitespace(get('fullName')) || null;
    const names = splitName(fullName);
    const emails = parseEmailList(get('email'));
    const postal = parsePostalCode(get('postal'));
    const totalCents = money('total', 'Total');
    const taxPercentParsed = parseStrictPercent(get('taxPercent'));
    if (!taxPercentParsed.ok) error = error ?? taxPercentParsed.error;

    if (!importedId) error = error ?? 'A previous-system number or ID is required.';
    if (totalCents == null && !error) error = 'Total is required.';
    if (totalCents === 0) error = error ?? 'Total must be greater than zero.';

    const createdRaw = get('createdAt');
    const createdAt = parseDateValue(createdRaw);
    if (createdRaw && !createdAt)
      warnings.push('The original date could not be read. The import time will be used.');
    if (!createdRaw) warnings.push('No original date was provided. The import time will be used.');

    const currency = collapseWhitespace(get('currency')) || null;
    if (currency && !/^usd$/i.test(currency) && currency !== '$') {
      error = error ?? 'Only USD amounts can be imported.';
    }

    return {
      sourceRow: index + 2,
      selected: true,
      importedId,
      customerExternalId: collapseWhitespace(get('customerExternalId')) || null,
      fullName,
      firstName: names.firstName,
      lastName: names.lastName,
      email: emails.primary,
      phone: firstNormalizedPhone([get('phone')]),
      street: collapseWhitespace(get('street')) || null,
      postalCode: postal.postalCode,
      statusRaw: collapseWhitespace(get('status')),
      title: collapseWhitespace(get('title')),
      totalCents,
      balanceCents: params.kind === 'invoice' ? money('balance', 'Remaining balance') : null,
      paidCents: params.kind === 'invoice' ? money('paid', 'Previous payments') : null,
      taxCents: money('tax', 'Tax'),
      taxPercent: taxPercentParsed.ok ? taxPercentParsed.cents : null,
      discountCents: money('discount', 'Discount'),
      requiredDepositCents:
        params.kind === 'quote' ? money('requiredDeposit', 'Required deposit') : null,
      collectedDepositCents:
        params.kind === 'quote' ? money('collectedDeposit', 'Collected deposit') : null,
      validUntil: params.kind === 'quote' ? parseDateValue(get('validUntil')) : null,
      dueDate: params.kind === 'invoice' ? parseDateValue(get('dueDate')) : null,
      createdAt,
      currency,
      lineItemsText: collapseWhitespace(get('lineItems')) || null,
      invoiceSent:
        params.kind === 'invoice' ? collapseWhitespace(get('invoiceSent')) || null : null,
      jobStatus: params.kind === 'invoice' ? collapseWhitespace(get('jobStatus')) || null : null,
      finished: params.kind === 'invoice' ? collapseWhitespace(get('finished')) || null : null,
      paymentStatus:
        params.kind === 'invoice' ? collapseWhitespace(get('paymentStatus')) || null : null,
      warnings,
      error,
    };
  });
}
