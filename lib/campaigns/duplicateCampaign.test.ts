import { describe, expect, it } from 'vitest';
import { duplicateCampaignName } from '@/lib/campaigns/duplicateCampaign';

describe('duplicateCampaignName', () => {
  it('appends a copy suffix', () => {
    expect(duplicateCampaignName('Spring promo')).toBe('Spring promo (copy)');
  });

  it('keeps the name within 120 characters', () => {
    const name = 'A'.repeat(120);
    const copy = duplicateCampaignName(name);
    expect(copy.length).toBe(120);
    expect(copy.endsWith(' (copy)')).toBe(true);
  });
});
