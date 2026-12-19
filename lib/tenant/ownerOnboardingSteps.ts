/** Optional getting-started checklist step ids that owners may skip. */
export const OWNER_ONBOARDING_OPTIONAL_STEP_IDS = new Set([
  'compensation',
  'bank',
  'customer_updates',
  'review_link',
]);

/** Every getting-started checklist step id, including required steps. */
export const OWNER_ONBOARDING_SKIPPABLE_STEP_IDS = new Set([
  'business',
  'customer',
  'consultation',
  'quote',
  'visit',
  'connect',
  'invoice',
  'team',
  ...OWNER_ONBOARDING_OPTIONAL_STEP_IDS,
]);
