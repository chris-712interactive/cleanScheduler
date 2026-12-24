import { describe, expect, it } from 'vitest';
import {
  CAMPAIGN_AUDIENCE_QUERY_PAGE_SIZE,
  fetchAllCampaignAudienceRows,
} from '@/lib/campaigns/fetchAllCampaignAudienceRows';

describe('fetchAllCampaignAudienceRows', () => {
  it('keeps reading until a short page', async () => {
    const source = Array.from(
      { length: CAMPAIGN_AUDIENCE_QUERY_PAGE_SIZE + 3 },
      (_, index) => index,
    );
    const ranges: Array<[number, number]> = [];

    const rows = await fetchAllCampaignAudienceRows(async (from, to) => {
      ranges.push([from, to]);
      return { data: source.slice(from, to + 1), error: null };
    });

    expect(rows).toEqual(source);
    expect(ranges).toEqual([
      [0, CAMPAIGN_AUDIENCE_QUERY_PAGE_SIZE - 1],
      [CAMPAIGN_AUDIENCE_QUERY_PAGE_SIZE, CAMPAIGN_AUDIENCE_QUERY_PAGE_SIZE * 2 - 1],
    ]);
  });
});
