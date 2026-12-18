import { describe, expect, it } from 'vitest';
import { isoToLocalDatetimeLocalValue } from '@/lib/datetime/isoToLocalDatetimeLocalValue';
import { resolveCampaignScheduleIso } from '@/lib/campaigns/campaignSchedule';

const NOW = new Date('2026-06-15T15:00:00.000Z');
const ZONE = 'America/New_York';

function localAt(iso: string): string {
  return isoToLocalDatetimeLocalValue(iso, ZONE);
}

describe('resolveCampaignScheduleIso', () => {
  it('rejects an empty value', () => {
    expect(resolveCampaignScheduleIso('  ', ZONE, NOW)).toEqual({
      ok: false,
      error: 'Choose a date and time to schedule this campaign.',
    });
  });

  it('rejects a value that is not a date', () => {
    expect(resolveCampaignScheduleIso('tomorrow', ZONE, NOW).ok).toBe(false);
  });

  it('rejects a time less than a minute ahead', () => {
    const soon = localAt(new Date(NOW.getTime() + 30_000).toISOString());
    const result = resolveCampaignScheduleIso(soon, ZONE, NOW);
    expect(result).toEqual({
      ok: false,
      error: 'Schedule the send at least one minute from now.',
    });
  });

  it('accepts a future workspace-local time and stores UTC', () => {
    const target = new Date(NOW.getTime() + 2 * 60 * 60 * 1000).toISOString();
    const result = resolveCampaignScheduleIso(localAt(target), ZONE, NOW);
    expect(result).toEqual({ ok: true, iso: target });
  });

  it('rejects a time more than a year ahead', () => {
    const far = localAt(new Date(NOW.getTime() + 400 * 24 * 60 * 60 * 1000).toISOString());
    const result = resolveCampaignScheduleIso(far, ZONE, NOW);
    expect(result).toEqual({
      ok: false,
      error: 'Schedule the send within the next year.',
    });
  });
});
