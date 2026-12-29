import { employeeSkipReasonLabel } from '@/lib/tenant/employeeImport/matchExisting';
import {
  EMPLOYEE_IMPORT_PREVIEW_ROWS,
  type EmployeeImportDisposition,
  type EmployeeImportPreview,
  type ParsedEmployeeCsv,
} from '@/lib/tenant/employeeImport/types';

export function remainingFieldSeats(fieldUsed: number, fieldLimit: number | null): number | null {
  if (fieldLimit == null) return null;
  return Math.max(0, fieldLimit - fieldUsed);
}

export function employeeImportExceedsSeats(
  inviteCount: number,
  fieldUsed: number,
  fieldLimit: number | null,
): boolean {
  const remaining = remainingFieldSeats(fieldUsed, fieldLimit);
  return remaining != null && inviteCount > remaining;
}

export function buildEmployeeImportPreview(params: {
  parsed: ParsedEmployeeCsv;
  dispositions: EmployeeImportDisposition[];
  fieldUsed: number;
  fieldLimit: number | null;
  derived?: boolean;
}): EmployeeImportPreview {
  const invites = params.dispositions.filter((row) => row.willInvite).length;
  const remaining = remainingFieldSeats(params.fieldUsed, params.fieldLimit);
  return {
    ok: true,
    headers: params.parsed.headers,
    fieldMap: params.parsed.fieldMap,
    mappedColumns: params.parsed.mappedColumns,
    ignoredColumns: params.parsed.ignoredColumns,
    counts: {
      newPeople: params.dispositions.filter((row) => row.action === 'invite').length,
      existing: params.dispositions.filter(
        (row) => row.skipReason === 'existing_member' || row.skipReason === 'pending_invite',
      ).length,
      duplicates: params.dispositions.filter((row) => row.skipReason === 'duplicate').length,
      invalid: params.dispositions.filter(
        (row) =>
          row.skipReason === 'invalid' ||
          row.skipReason === 'missing_email' ||
          row.skipReason === 'name_email_conflict',
      ).length,
      invites,
      skipped: params.dispositions.filter((row) => row.action === 'skip').length,
    },
    seats: {
      fieldUsed: params.fieldUsed,
      fieldLimit: params.fieldLimit,
      remaining,
      blocked: employeeImportExceedsSeats(invites, params.fieldUsed, params.fieldLimit),
    },
    rows: params.dispositions.slice(0, EMPLOYEE_IMPORT_PREVIEW_ROWS).map((row) => ({
      sourceRow: row.draft.sourceRow,
      name: row.draft.fullName ?? '',
      email: row.draft.email ?? '',
      action: row.action,
      skipReason: row.skipReason,
      reason:
        row.skipDetail ?? (row.action === 'skip' ? employeeSkipReasonLabel(row.skipReason) : null),
      selected: row.draft.selected,
    })),
    derived: Boolean(params.derived),
    totalDrafts: params.dispositions.length,
  };
}
