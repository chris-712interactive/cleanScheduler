export function isMissingCommissionSchema(
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!error) return false;
  const text = `${error.code ?? ''} ${error.message ?? ''}`.toLowerCase();
  return (
    error.code === '42P01' ||
    error.code === '42703' ||
    error.code === 'PGRST205' ||
    error.code === 'PGRST204' ||
    error.code === 'PGRST202' ||
    text.includes('could not find the table') ||
    (text.includes('could not find the') && text.includes('platform_commission')) ||
    (text.includes('could not find the function') && text.includes('commission'))
  );
}
