export function quoteDurationMinutes(
  lines: Array<{ estimated_hours?: number | null }>,
  fallbackMinutes = 120,
): number {
  const hours = lines.reduce((sum, line) => {
    const value = Number(line.estimated_hours);
    return Number.isFinite(value) && value > 0 ? sum + value : sum;
  }, 0);
  if (hours <= 0) return fallbackMinutes;
  return Math.max(15, Math.round(hours * 60));
}

export function quoteSchedulePrefillSearch(input: {
  customerId: string | null;
  propertyId: string | null;
  quoteId: string;
  title: string;
  amountCents: number | null;
  jobTypeLabel: string | null;
  durationMinutes: number;
}): string {
  const params = new URLSearchParams({
    customer_id: input.customerId ?? '',
    quote_id: input.quoteId,
    title: input.title,
  });
  if (input.propertyId) params.set('property_id', input.propertyId);
  if (input.amountCents != null && input.amountCents > 0) {
    params.set('amount_dollars', (input.amountCents / 100).toFixed(2));
  }
  if (input.jobTypeLabel?.trim()) params.set('job_type', input.jobTypeLabel.trim());
  if (input.durationMinutes > 0) params.set('duration_minutes', String(input.durationMinutes));
  return params.toString();
}
