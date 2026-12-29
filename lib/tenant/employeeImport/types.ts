export const EMPLOYEE_IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const EMPLOYEE_IMPORT_MAX_ROWS = 10_000;
export const EMPLOYEE_IMPORT_PREVIEW_ROWS = 50;

export const EMPLOYEE_IMPORT_TEMPLATE = [
  'Full name,First name,Last name,Email,Phone,Employee id,Status',
  'Alex Rivera,Alex,Rivera,alex.rivera@example.test,8285550101,E-100,Active',
].join('\n');

export type EmployeeImportFieldKey =
  'fullName' | 'firstName' | 'lastName' | 'email' | 'phone' | 'importedEmployeeId' | 'status';

export const EMPLOYEE_IMPORT_FIELDS: Array<{ key: EmployeeImportFieldKey; label: string }> = [
  { key: 'fullName', label: 'Full name' },
  { key: 'firstName', label: 'First name' },
  { key: 'lastName', label: 'Last name' },
  { key: 'email', label: 'Email' },
  { key: 'phone', label: 'Phone' },
  { key: 'importedEmployeeId', label: 'Employee id' },
  { key: 'status', label: 'Status' },
];

export type EmployeeImportColumnMap = Partial<Record<EmployeeImportFieldKey, string>>;

export type EmployeeImportSource = 'csv' | 'schedule' | 'visits';

export type EmployeeImportSkipReason =
  | 'inactive'
  | 'duplicate'
  | 'existing_member'
  | 'pending_invite'
  | 'invalid'
  | 'unchecked'
  | 'missing_email'
  | 'name_email_conflict';

export type EmployeeImportDraft = {
  sourceRow: number;
  fullName: string | null;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  importedEmployeeId: string | null;
  statusRaw: string | null;
  selected: boolean;
};

export type EmployeeImportAction = 'invite' | 'link' | 'skip';

export type EmployeeImportDisposition = {
  draft: EmployeeImportDraft;
  action: EmployeeImportAction;
  skipReason: EmployeeImportSkipReason | null;
  skipDetail: string | null;
  matchedMemberUserId: string | null;
  matchedRosterId: string | null;
  willInvite: boolean;
};

export type EmployeeImportPreviewRow = {
  sourceRow: number;
  name: string;
  email: string;
  action: EmployeeImportAction;
  skipReason: EmployeeImportSkipReason | null;
  reason: string | null;
  selected: boolean;
};

export type EmployeeImportPreview = {
  ok: true;
  headers: string[];
  fieldMap: Array<{ key: EmployeeImportFieldKey; label: string; header: string }>;
  mappedColumns: string[];
  ignoredColumns: string[];
  counts: {
    newPeople: number;
    existing: number;
    duplicates: number;
    invalid: number;
    invites: number;
    skipped: number;
  };
  seats: {
    fieldUsed: number;
    fieldLimit: number | null;
    remaining: number | null;
    blocked: boolean;
  };
  rows: EmployeeImportPreviewRow[];
  derived: boolean;
  totalDrafts: number;
};

export type EmployeeImportPreviewResult = EmployeeImportPreview | { ok: false; error: string };

export type EmployeeImportIssue = {
  sourceRow: number | null;
  name: string;
  email: string;
  reason: string;
};

export type EmployeeImportCommitResult = {
  ok: boolean;
  error?: string;
  invited?: number;
  linked?: number;
  skipped?: number;
  failed?: number;
  emailSuppressed?: boolean;
  issues?: EmployeeImportIssue[];
};

export type ParsedEmployeeCsv = {
  drafts: EmployeeImportDraft[];
  headers: string[];
  fieldMap: Array<{ key: EmployeeImportFieldKey; label: string; header: string }>;
  mappedColumns: string[];
  ignoredColumns: string[];
};

export type CleanerMatchKind = 'employee_id' | 'email' | 'name' | 'crew' | 'manual' | 'none';

export type CleanerReviewChoice = {
  rosterIds: string[];
  userIds: string[];
  crewId: string | null;
};

export type CleanerReviewRow = {
  cleanerValue: string;
  visitCount: number;
  seriesCount: number;
  importedEmployeeIds: string[];
  suggestion: string | null;
  fromNote: boolean;
  conflict: boolean;
  matchKind: CleanerMatchKind;
  matchLabel: string | null;
  ambiguous: boolean;
  candidates: Array<{ id: string; label: string; kind: 'member' | 'invite' | 'roster' | 'crew' }>;
  resolvedUserIds: string[];
  resolvedRosterIds: string[];
  unresolved: boolean;
};

export type CleanerReviewPreview = {
  ok: true;
  rows: CleanerReviewRow[];
  people: Array<{ id: string; label: string; kind: 'member' | 'invite' | 'roster' }>;
  crews: Array<{ id: string; label: string }>;
  canAssign: boolean;
};

export type CleanerReviewPreviewResult = CleanerReviewPreview | { ok: false; error: string };

export type CleanerReviewCommitResult = {
  ok: boolean;
  error?: string;
  visitsAssigned?: number;
  seriesUpdated?: number;
  leftUnassigned?: number;
};
