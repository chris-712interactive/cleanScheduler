/** Format a stored invoice due timestamp as a calendar date in the workspace timezone. */
export function formatInvoiceDueDate(
  dueDate: string | null | undefined,
  timeZone: string | null | undefined,
): string | null {
  const raw = dueDate?.trim() ?? '';
  if (!raw) return null;
  const ymd = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymd) {
    const date = new Date(Date.UTC(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3])));
    if (Number.isNaN(date.getTime())) return raw;
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(date);
  }
  const instant = new Date(raw);
  if (Number.isNaN(instant.getTime())) return raw;
  const zone = timeZone?.trim() || 'America/New_York';
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: zone,
    }).format(instant);
  } catch {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'America/New_York',
    }).format(instant);
  }
}
