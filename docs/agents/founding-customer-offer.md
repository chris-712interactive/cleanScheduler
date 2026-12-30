# Founding-customer offer

Migration `0187_founding_offers.sql` is not applied from an agent. Until it is applied, existing billing, trials, launch awards, and purge stay as they were. Mark, checkout, yes, reminders, and 90-day retention fail closed.

## Decisions

- Cap of 5 is `mark_founding_offer`, which takes `pg_advisory_xact_lock(87187001)` and counts rows. Unmark deletes the row only when `paid_started_at`, payment intent, and subscription id are empty.
- Launch award and founding mark refuse each other in the mark function, a trigger on `launch_program_awards`, and `awardLaunchWinner`.
- Free month uses `extendTenantTrial`. `setFoundingThirtyDayTrialAction` computes the days so the trial ends 30 days after signup. Other workspaces keep the old extension form.
- Monthly choice collects a card with Checkout in setup mode. The server then creates one subscription schedule with idempotency key `founding-schedule-` plus the tenant id. The paid phase starts at the end of the free days, or now if they are over, carries the 50% coupon for that phase only, lasts `duration` 6 months, and uses `end_behavior: cancel`. A retry looks up the existing schedule and does not cancel a good subscription.
- Prepaid Checkout is `mode: payment` with `STRIPE_FOUNDING_PREPAID_PRICE_STARTER` ($97.50) and `STRIPE_FOUNDING_PREPAID_PRICE_BUSINESS` ($322.50). No subscription is created.
- Early choice sets monthly `trial_end` to the free-day end. Prepaid stays trialing until that date, then the daily expire-stale-trials cron promotes it. `expireStaleDbOnlyTrials` skips paid founding rows so the free-day end does not cancel a prepaid workspace that already paid.
- Access overlay in `foundingAccess.ts` locks at `offer_ends_at` even if the cron has not run. `canAccessStripeConnect` still blocks trials.
- Yes is claimed with `claim_founding_yes`. Incomplete subscriptions do not record `continue_yes_at`. The shown price, actor, and time are stored when checkout starts; the webhook sets `continue_yes_at` only after Stripe confirms `active` or `trialing`.
- Reminders at 21 and 3 days go through `sendTransactionalEmail`, so `OUTBOUND_SUPPRESSED` skips the provider. Failures stay on the founding row and show on the admin tenant page. The same cron retries.
- Purge uses 90 days when `paid_started_at` is set, otherwise 30.
- During paid founding months the billing portal needs `STRIPE_FOUNDING_BILLING_PORTAL_CONFIGURATION_ID` with plan changes off. If that id is missing, the portal stays closed.

## Stripe setup (sandbox and live, separately)

Create or confirm, by name only:

- Existing monthly prices: `STRIPE_PLATFORM_PRICE_STARTER_MONTHLY`, `STRIPE_PLATFORM_PRICE_BUSINESS_MONTHLY`
- Coupons created on first use: `cs_founding_starter_half_6mo`, `cs_founding_business_half_6mo`
- One-time prices: `STRIPE_FOUNDING_PREPAID_PRICE_STARTER`, `STRIPE_FOUNDING_PREPAID_PRICE_BUSINESS`
- Portal configuration: `STRIPE_FOUNDING_BILLING_PORTAL_CONFIGURATION_ID`

Do not create live objects from an agent. Label any sandbox object as test-only.

## Tests

No sandbox Stripe key was present in this environment. `scripts/founding-offer-stripe-test-clock.mts` runs the test-clock checks only with an `sk_test_` key. Local-stack CI runs `supabase/tests/rls/founding_offers.sql` and `scripts/local-stack/founding-offer-db.mjs` against disposable Postgres.
