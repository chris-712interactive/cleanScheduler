export type QualityEventKind = 'complaint' | 'reclean';

export type QualityEventRecord = {
  id: string;
  kind: QualityEventKind;
  note: string | null;
  occurredAt: string;
  visitId: string;
  visitTitle: string;
  propertyId: string | null;
  propertyLabel: string | null;
  customerId: string;
};

export type QualityEventLoadStatus = 'ok' | 'missing' | 'error';

export type QualityEventLoad = {
  events: QualityEventRecord[];
  status: QualityEventLoadStatus;
};

export const QUALITY_LOG_SAVED: Record<QualityEventKind, string> = {
  complaint: 'Complaint saved.',
  reclean: 'Re-clean saved.',
};

export const QUALITY_LOG_ERRORS = {
  invalid: 'Choose Log complaint or Log re-clean, then try again.',
  forbidden: 'Only an owner or admin can log a complaint or a re-clean.',
  missingVisit: 'This visit was not found.',
  unavailable: 'Complaints are not available yet. The quality log has not been set up.',
  saveFailed: 'Could not save this. Try again.',
} as const;

type QueryError = { code?: string | null; message?: string | null };

export function isMissingQualityEventsTable(error: QueryError | null | undefined): boolean {
  if (!error) return false;
  const text = error.message?.toLowerCase() ?? '';
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    (text.includes('tenant_visit_quality_events') &&
      (text.includes('does not exist') || text.includes('schema cache')))
  );
}

export function qualityLogSaveError(kind: QualityEventKind, error: QueryError): string {
  if (isMissingQualityEventsTable(error)) return QUALITY_LOG_ERRORS.unavailable;
  if (kind === 'complaint') return 'Could not save this complaint. Try again.';
  return 'Could not save this re-clean. Try again.';
}

/** Complaints and re-cleans for the open visit, plus others at the same service location. */
export function qualityEventsForVisitView(
  events: readonly QualityEventRecord[],
  visit: { visitId: string; propertyId: string | null },
): QualityEventRecord[] {
  return events.filter((event) => {
    if (event.visitId === visit.visitId) return true;
    return visit.propertyId != null && event.propertyId === visit.propertyId;
  });
}

export function qualityEventsForProperty(
  events: readonly QualityEventRecord[],
  propertyId: string,
): QualityEventRecord[] {
  return events.filter((event) => event.propertyId === propertyId);
}

export function qualityEventsByProperty(
  events: readonly QualityEventRecord[],
): Record<string, QualityEventRecord[]> {
  const grouped: Record<string, QualityEventRecord[]> = {};
  for (const event of events) {
    if (!event.propertyId) continue;
    const list = grouped[event.propertyId] ?? [];
    list.push(event);
    grouped[event.propertyId] = list;
  }
  return grouped;
}

export function qualityEventCountLabel(
  events: readonly { kind: QualityEventKind }[],
): string | null {
  let complaints = 0;
  let recleans = 0;
  for (const event of events) {
    if (event.kind === 'complaint') complaints += 1;
    else recleans += 1;
  }
  const parts: string[] = [];
  if (complaints === 1) parts.push('1 complaint');
  else if (complaints > 1) parts.push(`${complaints} complaints`);
  if (recleans === 1) parts.push('1 re-clean');
  else if (recleans > 1) parts.push(`${recleans} re-cleans`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

export function qualityEventKindLabel(kind: QualityEventKind): string {
  return kind === 'complaint' ? 'Complaint' : 'Re-clean';
}
