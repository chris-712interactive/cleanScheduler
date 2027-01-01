import type { CleanerPayProfile } from '@/lib/reports/cleanerPayReport';

export function cleanerPayRateMissing(profile: CleanerPayProfile | undefined): boolean {
  if (!profile) return true;
  if (profile.payType === 'hourly') return profile.hourlyRateCents <= 0;
  if (profile.payType === 'per_job') return profile.flatPerJobCents <= 0;
  if (profile.payType === 'commission') return profile.commissionBps <= 0;
  return true;
}

export function cleanerPayMissingRateUserIds(
  userIds: readonly string[],
  profiles: readonly CleanerPayProfile[],
): string[] {
  const byId = new Map(profiles.map((profile) => [profile.userId, profile]));
  return userIds.filter((userId) => cleanerPayRateMissing(byId.get(userId)));
}
