import { describe, expect, it } from 'vitest';
import {
  billingStatusShowsTrialEnd,
  trialDaysRemainingForDashboard,
} from '@/lib/billing/trialCopy';

describe('billingStatusShowsTrialEnd', () => {
  it('hides trial-end copy on an active plan even when a historical trial date remains', () => {
    expect(billingStatusShowsTrialEnd('active')).toBe(false);
    expect(trialDaysRemainingForDashboard('active', 0)).toBeNull();
  });

  it('shows trial copy only while the subscription is trialing', () => {
    expect(billingStatusShowsTrialEnd('trialing')).toBe(true);
    expect(trialDaysRemainingForDashboard('trialing', 0)).toBe(0);
    expect(billingStatusShowsTrialEnd('past_due')).toBe(false);
    expect(billingStatusShowsTrialEnd('canceled')).toBe(false);
  });
});
