import { isCalendarDateKey } from '@/lib/tenant/scheduleDateRange';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VIEWS = new Set(['day', 'week', 'month', 'today']);

export const SCHEDULE_SCROLL_KEY = 'cleanScheduler.scheduleScroll';

type ScrollMemory = {
  href: string;
  y: number;
};

/** Keep only the schedule query the calendar already understands. */
export function sanitizeScheduleReturn(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/schedule') || trimmed.startsWith('//')) return null;
  let path = trimmed;
  try {
    path = decodeURIComponent(trimmed);
  } catch {
    return null;
  }
  if (!path.startsWith('/schedule') || path.startsWith('//') || path.includes('\\')) return null;
  const queryIndex = path.indexOf('?');
  const pathname = queryIndex === -1 ? path : path.slice(0, queryIndex);
  if (pathname !== '/schedule') return null;
  const params = new URLSearchParams(queryIndex === -1 ? '' : path.slice(queryIndex + 1));
  const next = new URLSearchParams();

  const date = params.get('date')?.trim() ?? '';
  if (isCalendarDateKey(date)) next.set('date', date);

  const view = params.get('view')?.trim().toLowerCase() ?? '';
  if (VIEWS.has(view)) next.set('view', view);

  const employee = params.get('employee')?.trim() ?? '';
  if (employee === 'me' || UUID_RE.test(employee)) next.set('employee', employee);

  const location = params.get('location')?.trim() ?? '';
  if (UUID_RE.test(location)) next.set('location', location);

  const tab = params.get('tab')?.trim() ?? '';
  if (tab === 'issues' || tab === 'schedule') next.set('tab', tab);

  const query = next.toString();
  return query ? `/schedule?${query}` : '/schedule';
}

export function writeScheduleScroll(
  storage: Pick<Storage, 'setItem'>,
  href: string,
  scrollY: number,
): void {
  const payload: ScrollMemory = {
    href,
    y: Number.isFinite(scrollY) ? Math.max(0, Math.round(scrollY)) : 0,
  };
  storage.setItem(SCHEDULE_SCROLL_KEY, JSON.stringify(payload));
}

export function readScheduleScroll(storage: Pick<Storage, 'getItem'>, href: string): number | null {
  const raw = storage.getItem(SCHEDULE_SCROLL_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ScrollMemory>;
    if (parsed.href !== href || typeof parsed.y !== 'number' || !Number.isFinite(parsed.y)) {
      return null;
    }
    return Math.max(0, Math.round(parsed.y));
  } catch {
    return null;
  }
}
