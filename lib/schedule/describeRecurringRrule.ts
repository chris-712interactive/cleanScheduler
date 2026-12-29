import {
  RECURRING_SERIES_PRESETS,
  recurringPresetIdForRrule,
} from '@/lib/schedule/recurringPresets';

const WEEKDAY_LABEL: Record<string, string> = {
  SU: 'Sunday',
  MO: 'Monday',
  TU: 'Tuesday',
  WE: 'Wednesday',
  TH: 'Thursday',
  FR: 'Friday',
  SA: 'Saturday',
};

function part(rrule: string, key: string): string | null {
  const match = rrule
    .split(';')
    .map((item) => item.trim())
    .find((item) => item.toUpperCase().startsWith(`${key}=`));
  if (!match) return null;
  return match.slice(key.length + 1).trim() || null;
}

/** Human label for a stored RRULE, including weekdays the office form does not preset. */
export function describeRecurringRrule(rrule: string): string {
  const normalized = rrule.trim();
  const presetId = recurringPresetIdForRrule(normalized);
  if (presetId) {
    return RECURRING_SERIES_PRESETS.find((preset) => preset.id === presetId)?.label ?? normalized;
  }

  const freq = (part(normalized, 'FREQ') ?? '').toUpperCase();
  const interval = Number.parseInt(part(normalized, 'INTERVAL') ?? '1', 10);
  const byDay = (part(normalized, 'BYDAY') ?? '').toUpperCase();
  const byMonthDay = part(normalized, 'BYMONTHDAY');
  const until = part(normalized, 'UNTIL');
  const weekday = WEEKDAY_LABEL[byDay] ?? null;
  const every = Number.isFinite(interval) && interval > 1 ? interval : 1;

  let label = normalized;
  if (freq === 'WEEKLY' && weekday) {
    label = every === 1 ? `Weekly · ${weekday}` : `Every ${every} weeks · ${weekday}`;
  } else if (freq === 'MONTHLY' && byMonthDay) {
    label =
      every === 1 ? `Monthly · day ${byMonthDay}` : `Every ${every} months · day ${byMonthDay}`;
  }

  if (until) return `${label} · ends ${until}`;
  return label;
}
