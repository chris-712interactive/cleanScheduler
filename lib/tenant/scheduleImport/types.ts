export const SCHEDULE_IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const SCHEDULE_IMPORT_MAX_ROWS = 10_000;
export const SCHEDULE_IMPORT_PREVIEW_ROWS = 50;
export const SCHEDULE_IMPORT_DEFAULT_START = '09:00';
export const SCHEDULE_IMPORT_DEFAULT_DURATION_MINUTES = 120;

export type ScheduleImportSource =
  'jobber_visits' | 'jobber_recurring' | 'housecall_jobs' | 'generic';

export type ScheduleImportFieldKey =
  | 'externalId'
  | 'customerExternalId'
  | 'firstName'
  | 'lastName'
  | 'fullName'
  | 'email'
  | 'phone'
  | 'street'
  | 'city'
  | 'state'
  | 'postal'
  | 'title'
  | 'date'
  | 'startTime'
  | 'endTime'
  | 'duration'
  | 'amount'
  | 'assignedTo'
  | 'assignedEmployeeId'
  | 'status'
  | 'completed'
  | 'frequency'
  | 'scheduleStart'
  | 'scheduleEnd'
  | 'jobType'
  | 'notes';

export const SCHEDULE_IMPORT_FIELDS: Array<{ key: ScheduleImportFieldKey; label: string }> = [
  { key: 'externalId', label: 'Job or visit id' },
  { key: 'customerExternalId', label: 'Customer id' },
  { key: 'firstName', label: 'First name' },
  { key: 'lastName', label: 'Last name' },
  { key: 'fullName', label: 'Full name' },
  { key: 'email', label: 'Email' },
  { key: 'phone', label: 'Phone' },
  { key: 'street', label: 'Street' },
  { key: 'city', label: 'City' },
  { key: 'state', label: 'State' },
  { key: 'postal', label: 'Postal code' },
  { key: 'title', label: 'Visit title' },
  { key: 'date', label: 'Date' },
  { key: 'startTime', label: 'Start time' },
  { key: 'endTime', label: 'End time' },
  { key: 'duration', label: 'Duration' },
  { key: 'amount', label: 'Amount' },
  { key: 'assignedTo', label: 'Assigned to' },
  { key: 'assignedEmployeeId', label: 'Assigned employee id' },
  { key: 'status', label: 'Status' },
  { key: 'completed', label: 'Completed' },
  { key: 'frequency', label: 'Frequency' },
  { key: 'scheduleStart', label: 'Schedule start' },
  { key: 'scheduleEnd', label: 'Schedule end' },
  { key: 'jobType', label: 'Job type' },
  { key: 'notes', label: 'Notes' },
];

export type ScheduleImportColumnMap = Partial<Record<ScheduleImportFieldKey, string>>;

export type ScheduleImportMappingMode = 'preset' | 'custom';

export type ScheduleImportKind = 'visit' | 'series';

export type ScheduleImportSkipReason =
  | 'unmatched_customer'
  | 'ambiguous_customer'
  | 'unmatched_property'
  | 'ambiguous_property'
  | 'duplicate'
  | 'past'
  | 'completed'
  | 'cancelled'
  | 'invalid'
  | 'unrecognized_frequency'
  | 'missing_date'
  | 'series_covers_date';

export type ScheduleImportDraft = {
  source: ScheduleImportSource;
  sourceRow: number;
  kind: ScheduleImportKind;
  externalRef: string | null;
  customerExternalRef: string | null;
  firstName: string | null;
  lastName: string | null;
  fullName: string | null;
  email: string | null;
  phone: string | null;
  street: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  title: string;
  dateRaw: string | null;
  startTimeRaw: string | null;
  endTimeRaw: string | null;
  durationRaw: string | null;
  amountRaw: string | null;
  assignedTo: string | null;
  assignedEmployeeIds: string[];
  cleanerConflict: boolean;
  statusRaw: string | null;
  completedRaw: string | null;
  frequencyRaw: string | null;
  scheduleStartRaw: string | null;
  scheduleEndRaw: string | null;
  jobType: string | null;
  notes: string | null;
  defaultedStartTime: boolean;
  warnings: string[];
  skipReason?: ScheduleImportSkipReason;
  skipDetail?: string;
};

export type ScheduleImportOptions = {
  source: 'auto' | ScheduleImportSource;
  mappingMode: ScheduleImportMappingMode;
  columnMap: ScheduleImportColumnMap | null;
  sendReminders: boolean;
};

export type ScheduleImportFieldMapping = {
  key: ScheduleImportFieldKey;
  label: string;
  header: string;
};

export type ExistingScheduleCustomer = {
  customerId: string;
  externalRef: string | null;
  email: string | null;
  phone: string | null;
  firstName: string | null;
  lastName: string | null;
  properties: Array<{
    propertyId: string;
    addressLine1: string | null;
    postalCode: string | null;
    isPrimary: boolean;
  }>;
};

export type ExistingScheduleVisit = {
  visitId: string;
  customerId: string;
  propertyId: string | null;
  startsAt: string;
  externalRef: string | null;
  recurringRuleId: string | null;
  status: string;
};

export type ExistingScheduleSeries = {
  ruleId: string;
  customerId: string;
  propertyId: string | null;
  rruleDefinition: string;
  anchorStartsAt: string;
  externalRef: string | null;
  importedAt: string | null;
  isActive: boolean;
};

export type ScheduleImportAction = 'create' | 'skip';

export type ScheduleImportDisposition = {
  draft: ScheduleImportDraft;
  action: ScheduleImportAction;
  skipReason: ScheduleImportSkipReason | null;
  skipDetail: string | null;
  matchedCustomerId: string | null;
  matchedPropertyId: string | null;
  startsAt: string | null;
  endsAt: string | null;
  durationMinutes: number | null;
  amountCents: number | null;
  rruleDefinition: string | null;
  notes: string | null;
};

export type ScheduleImportPreviewRow = {
  sourceRow: number;
  kind: ScheduleImportKind;
  customer: string;
  title: string;
  when: string;
  action: ScheduleImportAction;
  skipReason: ScheduleImportSkipReason | null;
  reason: string | null;
  warnings: string[];
};

export type ScheduleImportPreview = {
  ok: true;
  source: ScheduleImportSource;
  sourceLabel: string;
  mappedColumns: string[];
  ignoredColumns: string[];
  headers: string[];
  fieldMap: ScheduleImportFieldMapping[];
  mappingNote: string | null;
  mappingMode: ScheduleImportMappingMode;
  counts: {
    visits: number;
    series: number;
    skipped: number;
    unmatched: number;
    duplicates: number;
    warnings: number;
  };
  rows: ScheduleImportPreviewRow[];
  totalDrafts: number;
};

export type ScheduleImportPreviewResult = ScheduleImportPreview | { ok: false; error: string };

export type ScheduleImportIssue = {
  sourceRow: number | null;
  customer: string;
  title: string;
  reason: string;
};

export type ScheduleImportCommitResult = {
  ok: boolean;
  error?: string;
  warning?: string;
  visitsCreated?: number;
  seriesCreated?: number;
  seriesVisitsCreated?: number;
  skipped?: number;
  failed?: number;
  issues?: ScheduleImportIssue[];
};

export type ParsedScheduleCsv = {
  source: ScheduleImportSource;
  drafts: ScheduleImportDraft[];
  mappedColumns: string[];
  ignoredColumns: string[];
  headers: string[];
  fieldMap: ScheduleImportFieldMapping[];
  mappingNote: string | null;
  mappingMode: ScheduleImportMappingMode;
};
