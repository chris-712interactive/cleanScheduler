export const BILLING_IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const BILLING_IMPORT_MAX_ROWS = 10_000;
export const BILLING_IMPORT_BATCH_SIZE = 500;

export type BillingImportKind = 'quote' | 'invoice';
export type BillingImportSource = 'jobber' | 'housecall' | 'generic';
export type BillingImportSourceChoice = 'auto' | BillingImportSource;
export type BillingImportMappingMode = 'preset' | 'custom';

export const QUOTE_IMPORT_FIELDS = [
  { key: 'importedId', label: 'Quote number or ID', required: true },
  { key: 'customerExternalId', label: 'Customer ID', required: false },
  { key: 'fullName', label: 'Customer name', required: false },
  { key: 'email', label: 'Customer email', required: false },
  { key: 'phone', label: 'Customer phone', required: false },
  { key: 'street', label: 'Service street', required: false },
  { key: 'postal', label: 'Service ZIP', required: false },
  { key: 'status', label: 'Status', required: true },
  { key: 'title', label: 'Title', required: false },
  { key: 'total', label: 'Total', required: true },
  { key: 'tax', label: 'Tax', required: false },
  { key: 'taxPercent', label: 'Tax percent', required: false },
  { key: 'discount', label: 'Discount', required: false },
  { key: 'requiredDeposit', label: 'Required deposit', required: false },
  { key: 'collectedDeposit', label: 'Collected deposit', required: false },
  { key: 'validUntil', label: 'Expiry', required: false },
  { key: 'createdAt', label: 'Created date', required: false },
  { key: 'currency', label: 'Currency', required: false },
  { key: 'lineItems', label: 'Line items', required: false },
] as const;

export const INVOICE_IMPORT_FIELDS = [
  { key: 'importedId', label: 'Invoice number or ID', required: true },
  { key: 'customerExternalId', label: 'Customer ID', required: false },
  { key: 'fullName', label: 'Customer name', required: false },
  { key: 'email', label: 'Customer email', required: false },
  { key: 'phone', label: 'Customer phone', required: false },
  { key: 'street', label: 'Service street', required: false },
  { key: 'postal', label: 'Service ZIP', required: false },
  { key: 'status', label: 'Status', required: true },
  { key: 'title', label: 'Title', required: false },
  { key: 'total', label: 'Total', required: true },
  { key: 'balance', label: 'Remaining balance', required: false },
  { key: 'paid', label: 'Previous payments', required: false },
  { key: 'dueDate', label: 'Due date', required: false },
  { key: 'tax', label: 'Tax', required: false },
  { key: 'discount', label: 'Discount', required: false },
  { key: 'createdAt', label: 'Created or issued date', required: false },
  { key: 'currency', label: 'Currency', required: false },
  { key: 'lineItems', label: 'Line items', required: false },
  { key: 'invoiceSent', label: 'Invoice sent', required: false },
  { key: 'jobStatus', label: 'Job status', required: false },
  { key: 'finished', label: 'Finished', required: false },
  { key: 'paymentStatus', label: 'Payment status', required: false },
] as const;

export type QuoteImportFieldKey = (typeof QUOTE_IMPORT_FIELDS)[number]['key'];
export type InvoiceImportFieldKey = (typeof INVOICE_IMPORT_FIELDS)[number]['key'];
export type BillingImportFieldKey = QuoteImportFieldKey | InvoiceImportFieldKey;
export type BillingImportColumnMap = Partial<Record<BillingImportFieldKey, string>>;

export type BillingImportFieldMapping = {
  key: BillingImportFieldKey;
  label: string;
  header: string | null;
};

export type BillingImportDraft = {
  sourceRow: number;
  selected: boolean;
  explicitSelected?: boolean;
  importedId: string | null;
  customerExternalId: string | null;
  fullName: string | null;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  street: string | null;
  postalCode: string | null;
  statusRaw: string;
  title: string;
  totalCents: number | null;
  balanceCents: number | null;
  paidCents: number | null;
  taxCents: number | null;
  taxPercent: number | null;
  discountCents: number | null;
  requiredDepositCents: number | null;
  collectedDepositCents: number | null;
  validUntil: string | null;
  dueDate: string | null;
  createdAt: string | null;
  currency: string | null;
  lineItemsText: string | null;
  invoiceSent: string | null;
  jobStatus: string | null;
  finished: string | null;
  paymentStatus: string | null;
  warnings: string[];
  error: string | null;
};

export type ExistingImportedQuote = {
  id: string;
  importedQuoteId: string;
  importedSource: string;
  amountCents: number | null;
  customerId: string;
  title: string;
  status: string;
};

export type ExistingImportedInvoice = {
  id: string;
  importedInvoiceId: string;
  importedSource: string;
  amountCents: number;
  amountPaidCents: number;
  customerId: string;
  title: string;
  dueDate: string | null;
  status: string;
};

export type ExistingNativeQuote = {
  id: string;
  customerId: string;
  amountCents: number | null;
  title: string;
  validUntil: string | null;
};

export type ExistingNativeInvoice = {
  id: string;
  customerId: string;
  amountCents: number;
  title: string;
  dueDate: string | null;
};

export type BillingImportAction = 'create' | 'skip';

export type BillingImportDisposition = {
  draft: BillingImportDraft;
  action: BillingImportAction;
  skipReason: string | null;
  matchedCustomerId: string | null;
  matchedCustomerName: string | null;
  matchedPropertyId: string | null;
  importStatus: 'draft' | 'sent' | 'open' | null;
  remainingCents: number | null;
  paidCents: number | null;
};

export type BillingImportIssue = {
  sourceRow: number | null;
  name: string;
  reason: string;
};

export type BillingImportPreview = {
  kind: BillingImportKind;
  source: BillingImportSource;
  mappingMode: BillingImportMappingMode;
  mappingNote: string;
  headers: string[];
  fieldMap: BillingImportFieldMapping[];
  ignoredColumns: string[];
  rows: BillingImportDisposition[];
  counts: {
    create: number;
    skip: number;
    invalid: number;
  };
  outstandingCents: number;
  needsDueDateRule: boolean;
};

export type BillingImportPreviewResult =
  ({ ok: true } & BillingImportPreview) | { ok: false; error: string };

export type BillingImportCommitResult = {
  ok: boolean;
  created: number;
  skipped: number;
  issues: BillingImportIssue[];
  error?: string;
};

export type ParsedBillingCsv = {
  kind: BillingImportKind;
  source: BillingImportSource;
  drafts: BillingImportDraft[];
  headers: string[];
  fieldMap: BillingImportFieldMapping[];
  ignoredColumns: string[];
  mappingNote: string;
  mappingMode: BillingImportMappingMode;
};

export type BillingImportPlanOptions = {
  saveQuotesAsDrafts: boolean;
  includeDraftQuotes: boolean;
  dueDateDays: number | null;
};
