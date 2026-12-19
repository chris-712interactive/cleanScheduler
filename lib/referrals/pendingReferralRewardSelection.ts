import type { PromotionListEntry } from '@/lib/promotions/promotionTypes';

export type PendingReferralRewardSelection = {
  referrerPromotionId: string;
  refereePromotionId: string;
  promotions: PromotionListEntry[];
};

function storageKey(tenantSlug: string): string {
  return `cs-referral-pending-reward:${tenantSlug}`;
}

export function readPendingReferralRewardSelection(
  tenantSlug: string,
): PendingReferralRewardSelection | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(storageKey(tenantSlug));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingReferralRewardSelection;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      referrerPromotionId:
        typeof parsed.referrerPromotionId === 'string' ? parsed.referrerPromotionId : '',
      refereePromotionId:
        typeof parsed.refereePromotionId === 'string' ? parsed.refereePromotionId : '',
      promotions: Array.isArray(parsed.promotions) ? parsed.promotions : [],
    };
  } catch {
    return null;
  }
}

export function writePendingReferralRewardSelection(
  tenantSlug: string,
  value: PendingReferralRewardSelection,
): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.setItem(storageKey(tenantSlug), JSON.stringify(value));
}

export function clearPendingReferralRewardSelection(tenantSlug: string): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.removeItem(storageKey(tenantSlug));
}

export function mergeReferralRewardPromotions(
  serverPromotions: PromotionListEntry[],
  pendingPromotions: PromotionListEntry[],
): PromotionListEntry[] {
  const seen = new Set(serverPromotions.map((entry) => entry.id));
  const extras = pendingPromotions.filter((entry) => !seen.has(entry.id));
  return [...extras, ...serverPromotions];
}
