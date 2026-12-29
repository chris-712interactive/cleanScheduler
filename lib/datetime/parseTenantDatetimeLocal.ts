import { DEFAULT_TENANT_TIMEZONE } from '@/lib/datetime/formatInTimeZone';
import { isoToLocalDatetimeLocalValue } from '@/lib/datetime/isoToLocalDatetimeLocalValue';

const LOCAL_DT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/;
const SEARCH_WINDOW_MINUTES = 16 * 60;

function civilUtcMs(local: string): number | null {
  const match = LOCAL_DT_RE.exec(local);
  if (!match) return null;
  return Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    0,
  );
}

/**
 * Interprets `<input type="datetime-local">` values as civil time in the tenant's
 * IANA timezone (matching `isoToLocalDatetimeLocalValue` on display).
 *
 * A repeated fall-back hour uses the earlier instant. A missing spring-forward
 * hour returns null. The search stays inside the same ±16 hour window as the
 * previous minute scan.
 */
export function parseTenantDatetimeLocalToIso(
  raw: string,
  timeZone: string = DEFAULT_TENANT_TIMEZONE,
): string | null {
  const t = raw.trim().slice(0, 16);
  const m = LOCAL_DT_RE.exec(t);
  if (!m) return null;

  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const h = Number(m[4]);
  const min = Number(m[5]);

  if (![y, mo, d, h, min].every((n) => Number.isFinite(n))) return null;

  const naiveUtcMs = Date.UTC(y, mo - 1, d, h, min, 0);
  let guess = naiveUtcMs;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const shown = isoToLocalDatetimeLocalValue(new Date(guess).toISOString(), timeZone);
    if (shown === t) break;
    const shownMs = civilUtcMs(shown);
    if (shownMs == null) return null;
    guess += naiveUtcMs - shownMs;
  }

  if (isoToLocalDatetimeLocalValue(new Date(guess).toISOString(), timeZone) !== t) {
    return null;
  }
  if (Math.abs(guess - naiveUtcMs) > SEARCH_WINDOW_MINUTES * 60_000) {
    return null;
  }

  let earliest = guess;
  for (const deltaMin of [30, 60, 120]) {
    const candidate = guess - deltaMin * 60_000;
    if (Math.abs(candidate - naiveUtcMs) > SEARCH_WINDOW_MINUTES * 60_000) continue;
    if (isoToLocalDatetimeLocalValue(new Date(candidate).toISOString(), timeZone) === t) {
      earliest = candidate;
    }
  }

  return new Date(earliest).toISOString();
}
