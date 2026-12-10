import type { ScheduleVisitVM } from '@/lib/tenant/scheduleVisitTypes';
import { DEFAULT_VISIT_DURATION_HOURS } from '@/lib/schedule/visitDuration';

/** Same gate as the visit page time editor, plus a series id. */
export function canEditRecurringVisitFromSchedule(input: {
  canManage: boolean;
  status: ScheduleVisitVM['status'];
  checkedInAt: string | null;
  recurringRuleId: string | null;
}): boolean {
  return (
    input.canManage &&
    input.status === 'scheduled' &&
    !input.checkedInAt &&
    Boolean(input.recurringRuleId)
  );
}

/** Hours already saved on the visit, so changing the start keeps that length. */
export function visitWindowHours(startsAt: string, endsAt: string): number {
  const ms = new Date(endsAt).getTime() - new Date(startsAt).getTime();
  if (!Number.isFinite(ms) || ms <= 0) return DEFAULT_VISIT_DURATION_HOURS;
  return Math.round((ms / 3_600_000) * 100) / 100;
}
