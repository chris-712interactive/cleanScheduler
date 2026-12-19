import { describe, expect, it } from 'vitest';
import { selectCreatedReferralRewardTemplate } from '@/lib/referrals/selectCreatedReferralReward';

describe('selectCreatedReferralRewardTemplate', () => {
  it('selects the new template on every empty visible reward side', () => {
    expect(
      selectCreatedReferralRewardTemplate({
        createdId: 'promo-new',
        rewardSideMode: 'double_sided',
        referrerPromotionId: '',
        refereePromotionId: '',
      }),
    ).toEqual({
      referrerPromotionId: 'promo-new',
      refereePromotionId: 'promo-new',
    });
  });

  it('fills only the empty referee side when the referrer is already chosen', () => {
    expect(
      selectCreatedReferralRewardTemplate({
        createdId: 'promo-new',
        rewardSideMode: 'double_sided',
        referrerPromotionId: 'promo-old',
        refereePromotionId: '',
      }),
    ).toEqual({
      referrerPromotionId: 'promo-old',
      refereePromotionId: 'promo-new',
    });
  });

  it('replaces the referrer selection when both sides already have a template', () => {
    expect(
      selectCreatedReferralRewardTemplate({
        createdId: 'promo-new',
        rewardSideMode: 'double_sided',
        referrerPromotionId: 'promo-old',
        refereePromotionId: 'promo-other',
      }),
    ).toEqual({
      referrerPromotionId: 'promo-new',
      refereePromotionId: 'promo-other',
    });
  });
});
