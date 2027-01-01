const RAW_DB_ERROR =
  /duplicate key|violates unique constraint|violates foreign key|PGRST|JWT|permission denied|column .* does not exist/i;

/** Field and office visit actions should never surface a raw Postgres/PostgREST string. */
export function plainVisitActionError(
  raw: string | null | undefined,
  fallback = 'Could not update this job. Try again.',
): string {
  const message = raw?.trim() ?? '';
  if (!message) return fallback;
  if (RAW_DB_ERROR.test(message)) return fallback;
  return message;
}
