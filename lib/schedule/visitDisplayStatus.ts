import type { StatusTone } from '@/components/ui/StatusPill';
import type { VisitStatus } from '@/lib/schedule/visitStatus';

export type VisitDisplayStatus = VisitStatus | 'checked_in';

export const VISIT_DISPLAY_STATUS_LABEL: Record<VisitDisplayStatus, string> = {
  scheduled: 'Scheduled',
  checked_in: 'Checked in',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export const VISIT_DISPLAY_STATUS_TONE: Record<VisitDisplayStatus, StatusTone> = {
  scheduled: 'info',
  checked_in: 'warning',
  completed: 'success',
  cancelled: 'neutral',
};

/** Checked-in visits stay `scheduled` in the database; the UI shows Checked in. */
export function visitDisplayStatus(
  status: VisitStatus,
  checkedInAt: string | null | undefined,
): VisitDisplayStatus {
  if (status === 'scheduled' && checkedInAt) return 'checked_in';
  return status;
}

export function visitDisplayStatusLabel(
  status: VisitStatus,
  checkedInAt: string | null | undefined,
): string {
  return VISIT_DISPLAY_STATUS_LABEL[visitDisplayStatus(status, checkedInAt)];
}
