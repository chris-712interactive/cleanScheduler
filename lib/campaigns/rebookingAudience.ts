export const REBOOKING_MIN_DAYS = 30;
export const REBOOKING_MAX_DAYS = 60;
export const REBOOKING_WINDOW_LABEL = `${REBOOKING_MIN_DAYS}–${REBOOKING_MAX_DAYS} days`;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface RebookingVisit {
  customerId: string;
  startsAt: string;
  status: 'scheduled' | 'completed' | 'cancelled';
  visitPurpose: 'service' | 'consultation';
}

export interface RebookingWindow {
  minDays: number;
  maxDays: number;
}

export function normalizeRebookingWindow(
  minDays: number | null | undefined,
  maxDays: number | null | undefined,
): RebookingWindow {
  const min = Number.isInteger(minDays) ? (minDays as number) : REBOOKING_MIN_DAYS;
  const max = Number.isInteger(maxDays) ? (maxDays as number) : REBOOKING_MAX_DAYS;
  if (min < 1 || max < 1 || min > 365 || max > 365 || max < min) {
    return { minDays: REBOOKING_MIN_DAYS, maxDays: REBOOKING_MAX_DAYS };
  }
  return { minDays: min, maxDays: max };
}

export function rebookingWindowLabel(window: RebookingWindow = defaultRebookingWindow()): string {
  return `${window.minDays}–${window.maxDays} days`;
}

export function defaultRebookingWindow(): RebookingWindow {
  return { minDays: REBOOKING_MIN_DAYS, maxDays: REBOOKING_MAX_DAYS };
}

/**
 * One-time clients whose only non-cancelled service visit started inside the
 * window, and who have no later booking and no active repeating series.
 */
export function customerIdsInRebookingWindow(params: {
  visits: RebookingVisit[];
  activeRecurringCustomerIds: Iterable<string>;
  now: Date;
  window?: RebookingWindow;
}): Set<string> {
  const window = params.window ?? defaultRebookingWindow();
  const recurring = new Set(params.activeRecurringCustomerIds);
  const visitsByCustomer = new Map<string, RebookingVisit[]>();

  for (const visit of params.visits) {
    if (visit.status === 'cancelled') continue;
    if (visit.visitPurpose !== 'service') continue;
    const list = visitsByCustomer.get(visit.customerId) ?? [];
    list.push(visit);
    visitsByCustomer.set(visit.customerId, list);
  }

  const matched = new Set<string>();
  const nowMs = params.now.getTime();
  const minMs = window.minDays * DAY_MS;
  const maxMs = window.maxDays * DAY_MS;

  for (const [customerId, visits] of visitsByCustomer) {
    if (recurring.has(customerId)) continue;
    if (visits.length !== 1) continue;
    const visit = visits[0];
    if (!visit) continue;
    const startsAtMs = Date.parse(visit.startsAt);
    if (!Number.isFinite(startsAtMs) || startsAtMs > nowMs) continue;
    const ageMs = nowMs - startsAtMs;
    if (ageMs < minMs || ageMs > maxMs) continue;
    matched.add(customerId);
  }

  return matched;
}
