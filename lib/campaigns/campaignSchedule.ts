import { parseTenantDatetimeLocalToIso } from '@/lib/datetime/parseTenantDatetimeLocal';
import { DEFAULT_TENANT_TIMEZONE } from '@/lib/datetime/formatInTimeZone';

const MIN_LEAD_MS = 60 * 1000;
const MAX_LEAD_MS = 366 * 24 * 60 * 60 * 1000;

export function resolveCampaignScheduleIso(
  raw: string,
  timeZone: string | null | undefined,
  now: Date = new Date(),
): { ok: true; iso: string } | { ok: false; error: string } {
  const value = raw.trim();
  if (!value) return { ok: false, error: 'Choose a date and time to schedule this campaign.' };

  const zone = timeZone?.trim() || DEFAULT_TENANT_TIMEZONE;
  const iso = parseTenantDatetimeLocalToIso(value, zone);
  if (!iso) return { ok: false, error: 'Enter a valid date and time.' };

  const at = new Date(iso).getTime();
  if (at < now.getTime() + MIN_LEAD_MS) {
    return { ok: false, error: 'Schedule the send at least one minute from now.' };
  }
  if (at > now.getTime() + MAX_LEAD_MS) {
    return { ok: false, error: 'Schedule the send within the next year.' };
  }
  return { ok: true, iso };
}
