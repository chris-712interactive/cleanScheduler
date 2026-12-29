import type { CustomerPropertyKind } from '@/lib/tenant/propertyKindLabels';
import type { QuoteLineFrequency } from '@/lib/tenant/quoteLineFrequency';

export const SERVICE_IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const SERVICE_IMPORT_MAX_ROWS = 10_000;
export const SERVICE_IMPORT_CUSTOM_LIMIT = 50;
export const SERVICE_IMPORT_DEFAULT_MINUTES = 120;

export type ServiceImportSource = 'jobber' | 'housecall' | 'generic';
export type ServiceImportSourceChoice = 'auto' | ServiceImportSource;
export type ServiceImportMappingMode = 'preset' | 'custom';
export type ServiceImportPricing = 'flat' | 'hourly' | 'per_sqft' | 'beds_baths';

export const SERVICE_IMPORT_FIELDS = [
  { key: 'name', label: 'Name', required: true },
  { key: 'importedId', label: 'Previous system ID', required: false },
  { key: 'description', label: 'Description', required: false },
  { key: 'propertyKind', label: 'Property kind', required: false },
  { key: 'duration', label: 'Duration', required: false },
  { key: 'crewSize', label: 'Crew size', required: false },
  { key: 'pricingType', label: 'Pricing type', required: false },
  { key: 'unit', label: 'Unit', required: false },
  { key: 'price', label: 'Price', required: false },
  { key: 'sqftRate', label: 'Square foot rate', required: false },
  { key: 'bedroomRate', label: 'Bedroom rate', required: false },
  { key: 'bathroomRate', label: 'Bathroom rate', required: false },
  { key: 'frequency', label: 'Frequency', required: false },
  { key: 'category', label: 'Category', required: false },
] as const;

export type ServiceImportFieldKey = (typeof SERVICE_IMPORT_FIELDS)[number]['key'];
export type ServiceImportColumnMap = Partial<Record<ServiceImportFieldKey, string>>;

export type ServiceImportFieldMapping = {
  key: ServiceImportFieldKey;
  label: string;
  header: string | null;
};

export type ServiceImportDraft = {
  sourceRow: number;
  selected: boolean;
  name: string;
  importedId: string | null;
  description: string | null;
  propertyKind: CustomerPropertyKind;
  durationMinutes: number;
  durationDefaulted: boolean;
  crewSize: number;
  pricingMethod: ServiceImportPricing;
  amountCents: number | null;
  perSqftCents: number;
  perBedroomCents: number;
  perBathroomCents: number;
  frequency: QuoteLineFrequency | null;
  category: string | null;
  warnings: string[];
  error: string | null;
};

export type ExistingServiceTemplate = {
  id: string;
  name: string;
  serviceLabel: string;
  jobType: CustomerPropertyKind;
  isActive: boolean;
  isSystemDefault: boolean;
  amountCents: number | null;
  importedServiceId: string | null;
  importedServiceSource: string | null;
};

export type ExistingServiceOffer = {
  id: string;
  name: string;
  audience: string;
  serviceTemplateId: string | null;
  isActive: boolean;
  importedServiceId: string | null;
  importedServiceSource: string | null;
};

export type ServiceImportAction = 'create' | 'link' | 'offer_only' | 'skip';

export type ServiceImportDisposition = {
  draft: ServiceImportDraft;
  action: ServiceImportAction;
  skipReason: string | null;
  matchedTemplateId: string | null;
  matchedOfferId: string | null;
  createJobType: boolean;
  createOffer: boolean;
};

export type ServiceImportIssue = {
  sourceRow: number | null;
  name: string;
  reason: string;
};

export type ServiceImportPreview = {
  source: ServiceImportSource;
  mappingMode: ServiceImportMappingMode;
  mappingNote: string;
  headers: string[];
  fieldMap: ServiceImportFieldMapping[];
  ignoredColumns: string[];
  rows: ServiceImportDisposition[];
  counts: {
    create: number;
    link: number;
    offerOnly: number;
    skip: number;
    invalid: number;
  };
  customSlotsRemaining: number;
  customLimit: number;
  customTypesEnabled: boolean;
  defaultPropertyKind: CustomerPropertyKind;
};

export type ServiceImportPreviewResult =
  ({ ok: true } & ServiceImportPreview) | { ok: false; error: string };

export type ServiceImportCommitResult = {
  ok: boolean;
  createdJobTypes: number;
  createdOffers: number;
  linked: number;
  skipped: number;
  issues: ServiceImportIssue[];
  error?: string;
};

export type ParsedServiceCsv = {
  source: ServiceImportSource;
  drafts: ServiceImportDraft[];
  headers: string[];
  fieldMap: ServiceImportFieldMapping[];
  ignoredColumns: string[];
  mappingNote: string;
  mappingMode: ServiceImportMappingMode;
};
