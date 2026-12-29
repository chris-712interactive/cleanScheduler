export const EMPLOYEE_IMPORT_MIGRATION_MESSAGE =
  'Employee import needs migration 0182_employee_import.sql applied on this database.';

export function isMissingEmployeeImportSchema(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  const message = error.message?.toLowerCase() ?? '';
  if (
    !message.includes('tenant_imported_employees') &&
    !message.includes('imported_cleaner_value') &&
    !message.includes('imported_employee_ids') &&
    !message.includes('imported_roster_ids') &&
    !message.includes('imported_assignee_user_ids') &&
    !message.includes('imported_assignment_applied_at') &&
    !message.includes('imported_cleaner_conflict')
  ) {
    return false;
  }
  return (
    error.code === '42P01' ||
    error.code === '42703' ||
    error.code === 'PGRST204' ||
    error.code === 'PGRST205' ||
    message.includes('does not exist') ||
    message.includes('schema cache') ||
    message.includes('column')
  );
}
