export const CUSTOMER_IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const CUSTOMER_IMPORT_MAX_ROWS = 10_000;
export const CUSTOMER_IMPORT_PREVIEW_ROWS = 50;

export type CustomerImportSource = 'jobber' | 'zenmaid' | 'housecall_pro' | 'generic';

export type CustomerImportFieldKey =
  | 'externalId'
  | 'firstName'
  | 'lastName'
  | 'fullName'
  | 'email'
  | 'phone'
  | 'company'
  | 'street'
  | 'street2'
  | 'city'
  | 'state'
  | 'postal'
  | 'notes'
  | 'status';

export const CUSTOMER_IMPORT_FIELDS: Array<{ key: CustomerImportFieldKey; label: string }> = [
  { key: 'externalId', label: 'Customer id' },
  { key: 'firstName', label: 'First name' },
  { key: 'lastName', label: 'Last name' },
  { key: 'fullName', label: 'Full name' },
  { key: 'email', label: 'Email' },
  { key: 'phone', label: 'Phone' },
  { key: 'company', label: 'Company' },
  { key: 'street', label: 'Street' },
  { key: 'street2', label: 'Address line 2' },
  { key: 'city', label: 'City' },
  { key: 'state', label: 'State' },
  { key: 'postal', label: 'Postal code' },
  { key: 'notes', label: 'Notes' },
  { key: 'status', label: 'Status' },
];

export type CustomerImportColumnMap = Partial<Record<CustomerImportFieldKey, string>>;

export type CustomerImportDuplicateMode = 'skip' | 'update';

export type CustomerImportMappingMode = 'preset' | 'custom';

export type CustomerImportPropertyDraft = {
  label: string | null;
  kind: 'residential' | 'commercial' | 'short_term_rental' | 'other';
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  siteNotes: string | null;
  isPrimary: boolean;
};

export type CustomerImportSkipReason =
  'missing_name' | 'archived' | 'duplicate' | 'invalid' | 'plan_limit';

export type CustomerImportDraft = {
  source: CustomerImportSource;
  sourceRow?: number;
  externalRef: string | null;
  firstName: string;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  companyName: string | null;
  internalNotes: string | null;
  status: 'active' | 'inactive';
  properties: CustomerImportPropertyDraft[];
  warnings: string[];
  skipReason?: CustomerImportSkipReason;
};

export type CustomerImportOptions = {
  skipArchived: boolean;
  includeUnmatchedCustomFields: boolean;
  duplicateMode: CustomerImportDuplicateMode;
  source: 'auto' | CustomerImportSource;
  mappingMode: CustomerImportMappingMode;
  columnMap: CustomerImportColumnMap | null;
};

export type ExistingCustomerRecord = {
  customerId: string;
  externalRef: string | null;
  email: string | null;
  phone: string | null;
  firstName?: string | null;
  lastName: string | null;
  companyName?: string | null;
  internalNotes?: string | null;
  status?: 'active' | 'inactive' | null;
  properties: Array<{ addressLine1: string | null; postalCode: string | null }>;
};

export type CustomerImportAction = 'create' | 'update' | 'add_properties' | 'skip';

export type CustomerImportDisposition = {
  draft: CustomerImportDraft;
  action: CustomerImportAction;
  matchedCustomerId: string | null;
  /** Status of the matched workspace customer, when this row updates one. */
  matchedStatus?: 'active' | 'inactive' | null;
  propertiesToAdd: CustomerImportPropertyDraft[];
  skipReason: CustomerImportSkipReason | null;
};

export type CustomerImportFieldMapping = {
  key: CustomerImportFieldKey;
  label: string;
  header: string;
};

export type CustomerImportPreviewRow = {
  name: string;
  email: string | null;
  phone: string | null;
  propertyCount: number;
  propertySummary: string;
  status: 'active' | 'inactive';
  action: CustomerImportAction;
  skipReason: CustomerImportSkipReason | null;
  warnings: string[];
};

export type CustomerImportPreview = {
  ok: true;
  source: CustomerImportSource;
  sourceLabel: string;
  mappedColumns: string[];
  ignoredColumns: string[];
  headers: string[];
  fieldMap: CustomerImportFieldMapping[];
  mappingNote: string | null;
  mappingMode: CustomerImportMappingMode;
  counts: {
    newCustomers: number;
    updated: number;
    properties: number;
    duplicates: number;
    skipped: number;
    warnings: number;
  };
  plan: {
    used: number;
    limit: number | null;
    blocked: boolean;
    message: string | null;
  };
  rows: CustomerImportPreviewRow[];
  totalDrafts: number;
};

export type CustomerImportPreviewResult = CustomerImportPreview | { ok: false; error: string };

export type CustomerImportInviteSummary = {
  emailed: number;
  skippedNoEmail: number;
  alreadyLinked: number;
  failed: number;
  error?: string;
};

export type CustomerImportIssue = {
  sourceRow: number | null;
  name: string;
  email: string | null;
  reason: string;
};

export type CustomerImportCommitResult = {
  ok: boolean;
  error?: string;
  limitExceeded?: boolean;
  created?: number;
  updated?: number;
  propertiesAdded?: number;
  skipped?: number;
  failed?: number;
  segmentSkipSummary?: string | null;
  loginDetailsSummary?: string | null;
  issues?: CustomerImportIssue[];
};

export type ParsedCustomerCsv = {
  source: CustomerImportSource;
  drafts: CustomerImportDraft[];
  mappedColumns: string[];
  ignoredColumns: string[];
  headers: string[];
  fieldMap: CustomerImportFieldMapping[];
  mappingNote: string | null;
  mappingMode: CustomerImportMappingMode;
};
