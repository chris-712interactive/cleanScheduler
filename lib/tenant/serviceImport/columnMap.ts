import { findHeaderIndex, headerCell } from '@/lib/csv/parseCsv';
import {
  SERVICE_IMPORT_FIELDS,
  type ServiceImportColumnMap,
  type ServiceImportDraft,
  type ServiceImportFieldKey,
  type ServiceImportFieldMapping,
  type ServiceImportSource,
} from '@/lib/tenant/serviceImport/types';
import {
  isJobberMaterialCategory,
  isJobberServiceOrLabor,
  parseServiceCrewSize,
  parseServiceDurationMinutes,
  parseServiceFrequency,
  parseServiceMoney,
  parseServicePricing,
  parseServicePropertyKind,
} from '@/lib/tenant/serviceImport/parseValues';
import type { CustomerPropertyKind } from '@/lib/tenant/propertyKindLabels';
import { SERVICE_IMPORT_DEFAULT_MINUTES } from '@/lib/tenant/serviceImport/types';
import { instantPricingMethodAllowed } from '@/lib/booking/bookingAudience';
import type { TenantServiceSegment } from '@/lib/tenant/serviceSegment';
import { propertyKindWriteError, capabilitiesForSegment } from '@/lib/tenant/serviceSegment';

const HEADER_ALIASES: Record<ServiceImportFieldKey, string[]> = {
  name: ['Name', 'Service', 'Service name', 'Item name', 'Title'],
  importedId: ['uuid', 'UUID', 'Id', 'ID', 'Previous system ID', 'Service ID', 'Item ID'],
  description: ['Description', 'Service description', 'Details'],
  propertyKind: ['Property kind', 'Property type', 'Job type'],
  duration: ['Duration Minutes', 'Duration', 'Duration minutes', 'Estimated duration'],
  crewSize: ['Crew size', 'Crew', 'Minimum crew'],
  pricingType: ['Pricing type', 'Pricing', 'Price type'],
  unit: ['unit_of_measure', 'Unit', 'Unit of measure', 'UOM'],
  price: ['Unit Price', 'Price', 'Unit price', 'Rate'],
  sqftRate: ['Square foot rate', 'Per sqft', 'Sq ft rate'],
  bedroomRate: ['Bedroom rate', 'Per bedroom'],
  bathroomRate: ['Bathroom rate', 'Per bathroom'],
  frequency: ['Frequency', 'Visit frequency'],
  category: ['Category', 'Type'],
};

const IGNORED_HEADERS = [
  'Taxable',
  'Tax',
  'Unit Cost',
  'Cost',
  'Quantity Enabled',
  'Minimum Quantity',
  'Maximum Quantity',
  'Subcategory_1',
  'Subcategory',
  'Visibility',
  'Online booking',
  'Active',
  'Industry',
];

export function suggestServiceColumnMap(headers: string[]): ServiceImportColumnMap {
  const map: ServiceImportColumnMap = {};
  for (const field of SERVICE_IMPORT_FIELDS) {
    for (const name of HEADER_ALIASES[field.key]) {
      if (findHeaderIndex(headers, name) >= 0) {
        map[field.key] = name;
        break;
      }
    }
  }
  return map;
}

export function parseServiceColumnMap(raw: string): ServiceImportColumnMap | null {
  if (!raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const map: ServiceImportColumnMap = {};
    for (const field of SERVICE_IMPORT_FIELDS) {
      const value = parsed[field.key];
      if (typeof value === 'string' && value.trim()) map[field.key] = value.trim();
    }
    return map;
  } catch {
    return null;
  }
}

export function fieldMapFor(
  headers: string[],
  map: ServiceImportColumnMap,
): ServiceImportFieldMapping[] {
  return SERVICE_IMPORT_FIELDS.map((field) => ({
    key: field.key,
    label: field.label,
    header:
      map[field.key] && findHeaderIndex(headers, map[field.key]!) >= 0 ? map[field.key]! : null,
  }));
}

export function ignoredColumnsFor(headers: string[]): string[] {
  return headers.filter((header) =>
    IGNORED_HEADERS.some((ignored) => ignored.toLowerCase() === header.trim().toLowerCase()),
  );
}

function cell(headers: string[], row: string[], header: string | undefined): string {
  if (!header) return '';
  return headerCell(headers, row, header);
}

export function mapServiceRows(params: {
  headers: string[];
  rows: string[][];
  map: ServiceImportColumnMap;
  source: ServiceImportSource;
  defaultPropertyKind: CustomerPropertyKind;
  serviceSegment: TenantServiceSegment;
}): ServiceImportDraft[] {
  const capabilities = capabilitiesForSegment(params.serviceSegment);
  return params.rows.map((row, index) => {
    const sourceRow = index + 2;
    const warnings: string[] = [];
    const name = cell(params.headers, row, params.map.name).trim();
    const importedId = cell(params.headers, row, params.map.importedId).trim() || null;
    const description = cell(params.headers, row, params.map.description).trim() || null;
    const category = cell(params.headers, row, params.map.category).trim() || null;
    const kindParsed = parseServicePropertyKind(
      cell(params.headers, row, params.map.propertyKind),
      params.defaultPropertyKind,
    );
    const durationParsed = parseServiceDurationMinutes(
      cell(params.headers, row, params.map.duration),
    );
    const crewParsed = parseServiceCrewSize(cell(params.headers, row, params.map.crewSize));
    const pricingParsed = parseServicePricing(
      cell(params.headers, row, params.map.pricingType),
      cell(params.headers, row, params.map.unit),
    );
    const priceParsed = parseServiceMoney(cell(params.headers, row, params.map.price));
    const sqftParsed = parseServiceMoney(cell(params.headers, row, params.map.sqftRate));
    const bedParsed = parseServiceMoney(cell(params.headers, row, params.map.bedroomRate));
    const bathParsed = parseServiceMoney(cell(params.headers, row, params.map.bathroomRate));
    const frequency = parseServiceFrequency(cell(params.headers, row, params.map.frequency));

    let error: string | null = null;
    if (name.length < 2) error = 'Service name must be at least 2 characters.';
    if (params.source === 'jobber' && isJobberMaterialCategory(category)) {
      error = error ?? 'Material rows are skipped. Import Service and Labor rows.';
    } else if (params.source === 'jobber' && category && !isJobberServiceOrLabor(category)) {
      warnings.push(`Category "${category}" is not Service or Labor.`);
    }
    if (!kindParsed.ok) error = error ?? 'Property kind is not recognized.';
    const propertyKind = kindParsed.ok ? kindParsed.kind : params.defaultPropertyKind;
    const kindError = propertyKindWriteError(capabilities, propertyKind);
    if (kindError) error = error ?? kindError;
    if (!durationParsed.ok) error = error ?? 'Duration is not valid.';
    if (!crewParsed.ok) error = error ?? 'Crew size must be between 1 and 8.';
    if (!pricingParsed.ok) {
      error = error ?? `Unit "${pricingParsed.unit}" is not supported.`;
    }
    if (!priceParsed.ok || !sqftParsed.ok || !bedParsed.ok || !bathParsed.ok) {
      error = error ?? 'Price must be a dollar amount with up to two decimals.';
    }

    const durationDefaulted = durationParsed.ok && durationParsed.minutes == null;
    const durationMinutes =
      durationParsed.ok && durationParsed.minutes != null
        ? durationParsed.minutes
        : SERVICE_IMPORT_DEFAULT_MINUTES;
    if (durationDefaulted) warnings.push('Duration was blank, so 120 minutes is used.');
    if (durationMinutes > 720 && durationMinutes <= 1440) {
      warnings.push('Duration is over 12 hours, so a booking offer is not created.');
    }
    if (durationMinutes > 0 && durationMinutes < 15) {
      warnings.push('Duration is under 15 minutes, so a booking offer is not created.');
    }

    const pricingMethod = pricingParsed.ok ? pricingParsed.method : 'flat';
    const residentialKind = propertyKind === 'residential' || propertyKind === 'short_term_rental';
    if (pricingMethod === 'per_sqft') {
      if (
        !instantPricingMethodAllowed('per_sqft', params.serviceSegment) ||
        propertyKind !== 'commercial'
      ) {
        error = error ?? 'Square-foot pricing is only for commercial cleaning.';
      }
    }
    if (pricingMethod === 'beds_baths') {
      if (!instantPricingMethodAllowed('beds_baths', params.serviceSegment) || !residentialKind) {
        error = error ?? 'Beds and baths pricing is only for residential cleaning.';
      }
    }

    const amountCents = priceParsed.ok ? priceParsed.cents : null;
    let perSqftCents = sqftParsed.ok ? (sqftParsed.cents ?? 0) : 0;
    let perBedroomCents = bedParsed.ok ? (bedParsed.cents ?? 0) : 0;
    const perBathroomCents = bathParsed.ok ? (bathParsed.cents ?? 0) : 0;
    if (pricingMethod === 'per_sqft' && perSqftCents <= 0 && amountCents && amountCents > 0) {
      perSqftCents = amountCents;
    }
    if (pricingMethod === 'beds_baths' && perBedroomCents <= 0 && perBathroomCents <= 0) {
      if (amountCents && amountCents > 0) perBedroomCents = amountCents;
    }
    if (pricingMethod === 'hourly' && amountCents && amountCents > 0) {
      warnings.push('Hourly prices stay on the job type. A booking offer is not created.');
    }
    if (
      (amountCents == null || amountCents === 0) &&
      perSqftCents <= 0 &&
      perBedroomCents <= 0 &&
      perBathroomCents <= 0
    ) {
      warnings.push('No price was imported. The job type is created without a booking offer.');
    }

    return {
      sourceRow,
      selected: error == null,
      name,
      importedId,
      description,
      propertyKind,
      durationMinutes,
      durationDefaulted,
      crewSize: crewParsed.ok && crewParsed.size != null ? crewParsed.size : 1,
      pricingMethod,
      amountCents,
      perSqftCents,
      perBedroomCents,
      perBathroomCents,
      frequency,
      category,
      warnings,
      error,
    };
  });
}
