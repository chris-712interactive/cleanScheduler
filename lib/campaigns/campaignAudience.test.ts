import { describe, expect, it } from 'vitest';
import { audienceChoiceValue, parseAudienceChoice } from '@/lib/campaigns/campaignAudience';

describe('parseAudienceChoice', () => {
  it('accepts the rebooking preset', () => {
    expect(parseAudienceChoice('rebooking')).toEqual({ kind: 'preset', preset: 'rebooking' });
  });

  it('accepts a saved segment id', () => {
    expect(parseAudienceChoice('segment:11111111-1111-4111-8111-111111111111')).toEqual({
      kind: 'segment',
      segmentId: '11111111-1111-4111-8111-111111111111',
    });
  });

  it('rejects an empty saved segment id', () => {
    expect(parseAudienceChoice('segment:')).toBeNull();
  });

  it('rejects an unknown preset', () => {
    expect(parseAudienceChoice('sms_blast')).toBeNull();
  });
});

describe('audienceChoiceValue', () => {
  it('prefers the saved segment id when one is attached', () => {
    expect(
      audienceChoiceValue({
        preset: 'rebooking',
        segmentId: '11111111-1111-4111-8111-111111111111',
      }),
    ).toBe('segment:11111111-1111-4111-8111-111111111111');
  });
});
