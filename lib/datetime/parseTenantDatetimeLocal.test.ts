import { describe, expect, it } from 'vitest';
import { isoToLocalDatetimeLocalValue } from './isoToLocalDatetimeLocalValue';
import { parseTenantDatetimeLocalToIso } from './parseTenantDatetimeLocal';

function legacyParse(raw: string, timeZone: string): string | null {
  const t = raw.trim().slice(0, 16);
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(t);
  if (!match) return null;
  const naiveUtcMs = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    0,
  );
  for (let deltaMin = -16 * 60; deltaMin <= 16 * 60; deltaMin += 1) {
    const candidate = new Date(naiveUtcMs + deltaMin * 60_000);
    if (isoToLocalDatetimeLocalValue(candidate.toISOString(), timeZone) === t) {
      return candidate.toISOString();
    }
  }
  return null;
}

describe('parseTenantDatetimeLocalToIso', () => {
  it('round-trips Chicago civil times', () => {
    const timeZone = 'America/Chicago';
    const local = '2026-06-03T16:00';
    const iso = parseTenantDatetimeLocalToIso(local, timeZone);
    expect(iso).toBeTruthy();
    expect(isoToLocalDatetimeLocalValue(iso!, timeZone)).toBe(local);
  });

  it('round-trips New York civil times', () => {
    const timeZone = 'America/New_York';
    const local = '2026-06-03T16:00';
    const iso = parseTenantDatetimeLocalToIso(local, timeZone);
    expect(iso).toBeTruthy();
    expect(isoToLocalDatetimeLocalValue(iso!, timeZone)).toBe(local);
  });

  it('matches the previous minute scan across DST gaps and overlaps', () => {
    const samples = [
      ['America/New_York', '2026-03-08T01:30'],
      ['America/New_York', '2026-03-08T02:30'],
      ['America/New_York', '2026-03-08T03:30'],
      ['America/New_York', '2026-11-01T01:30'],
      ['America/New_York', '2027-06-15T10:00'],
      ['America/Chicago', '2026-06-03T16:00'],
      ['Pacific/Auckland', '2026-04-05T02:30'],
      ['UTC', '2027-01-01T00:00'],
    ] as const;
    for (const [timeZone, local] of samples) {
      expect(parseTenantDatetimeLocalToIso(local, timeZone)).toBe(legacyParse(local, timeZone));
    }
  });
});
