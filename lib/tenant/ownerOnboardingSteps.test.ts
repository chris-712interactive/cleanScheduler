import { describe, expect, it } from 'vitest';
import {
  OWNER_ONBOARDING_OPTIONAL_STEP_IDS,
  OWNER_ONBOARDING_SKIPPABLE_STEP_IDS,
} from '@/lib/tenant/ownerOnboardingSteps';

describe('OWNER_ONBOARDING_SKIPPABLE_STEP_IDS', () => {
  it('includes required and optional getting-started steps', () => {
    for (const id of [
      'business',
      'customer',
      'consultation',
      'quote',
      'visit',
      'connect',
      'invoice',
      'team',
    ]) {
      expect(OWNER_ONBOARDING_SKIPPABLE_STEP_IDS.has(id)).toBe(true);
    }
    for (const id of OWNER_ONBOARDING_OPTIONAL_STEP_IDS) {
      expect(OWNER_ONBOARDING_SKIPPABLE_STEP_IDS.has(id)).toBe(true);
    }
  });

  it('rejects unknown step ids', () => {
    expect(OWNER_ONBOARDING_SKIPPABLE_STEP_IDS.has('subscribe')).toBe(false);
  });
});
