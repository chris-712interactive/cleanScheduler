export const SERVICE_IMPORT_MIGRATION_MESSAGE =
  'Service import needs migration 0183_service_import.sql applied on this database.';

export function isMissingServiceImportSchema(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  const message = error.message?.toLowerCase() ?? '';
  if (
    !message.includes('imported_service_id') &&
    !message.includes('imported_service_source') &&
    !message.includes('imported_at') &&
    !message.includes('import_tenant_services') &&
    !message.includes('description')
  ) {
    return false;
  }
  return (
    error.code === '42P01' ||
    error.code === '42703' ||
    error.code === '42883' ||
    error.code === 'PGRST202' ||
    error.code === 'PGRST204' ||
    error.code === 'PGRST205' ||
    message.includes('does not exist') ||
    message.includes('schema cache') ||
    message.includes('column')
  );
}
