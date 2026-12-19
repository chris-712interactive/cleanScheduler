import type { ReferralRewardSideMode } from '@/lib/referrals/referralTypes';

export function selectCreatedReferralRewardTemplate(input: {
  createdId: string;
  rewardSideMode: ReferralRewardSideMode;
  referrerPromotionId: string;
  refereePromotionId: string;
}): { referrerPromotionId: string; refereePromotionId: string } {
  const showReferrer =
    input.rewardSideMode === 'referrer_only' || input.rewardSideMode === 'double_sided';
  const showReferee =
    input.rewardSideMode === 'referee_only' || input.rewardSideMode === 'double_sided';

  let referrerPromotionId = input.referrerPromotionId;
  let refereePromotionId = input.refereePromotionId;
  let selectedEmpty = false;

  if (showReferrer && !referrerPromotionId) {
    referrerPromotionId = input.createdId;
    selectedEmpty = true;
  }
  if (showReferee && !refereePromotionId) {
    refereePromotionId = input.createdId;
    selectedEmpty = true;
  }

  if (!selectedEmpty) {
    if (showReferrer) referrerPromotionId = input.createdId;
    else if (showReferee) refereePromotionId = input.createdId;
  }

  return { referrerPromotionId, refereePromotionId };
}
