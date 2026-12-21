import { describe, expect, it } from 'vitest';
import { mergeReferralRewardPromotions } from '@/lib/referrals/pendingReferralRewardSelection';
import type { PromotionListEntry } from '@/lib/promotions/promotionTypes';

function promotion(id: string, name: string): PromotionListEntry {
  return {
    id,
    name,
    code: name.toUpperCase(),
    promotion_type: 'account_credit',
    promotion_value: 2500,
    usage_type: 'single_use_per_customer',
    max_redemptions: null,
    max_redemptions_per_customer: 1,
    min_purchase_cents: null,
    valid_from: null,
    valid_until: null,
    is_active: true,
    is_referral_only: false,
    created_at: '2026-12-19T00:00:00.000Z',
    redemption_count: 0,
  };
}

describe('mergeReferralRewardPromotions', () => {
  it('keeps a newly created template in the list before the server refresh arrives', () => {
    const created = promotion('new-id', 'Referral credit');
    const existing = promotion('old-id', 'Spring credit');
    expect(mergeReferralRewardPromotions([existing], [created]).map((entry) => entry.id)).toEqual([
      'new-id',
      'old-id',
    ]);
  });

  it('does not duplicate a template once the server list includes it', () => {
    const created = promotion('new-id', 'Referral credit');
    expect(mergeReferralRewardPromotions([created], [created])).toHaveLength(1);
  });
});
