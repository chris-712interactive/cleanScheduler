# Founding-customer offer

Migration `0187_founding_offers.sql` is not applied from an agent. Until it is applied, existing billing, trials, launch awards, and purge stay as they were. Mark, checkout, yes, reminders, and 90-day retention fail closed.

## Decisions

- Cap of 5 is `mark_founding_offer`, which takes `pg_advisory_xact_lock(87187001)` and counts rows. Unmark deletes the row only when `paid_started_at`, payment intent, and subscription id are empty.
- Launch award and founding mark refuse each other in the mark function, a trigger on `launch_program_awards`, and `awardLaunchWinner`.
- Free month uses `extendTenantTrial`. `setFoundingThirtyDayTrialAction` computes the days so the trial ends 30 days after signup. Other workspaces keep the old extension form.
- Monthly choice collects a card with Checkout in setup mode. The server then creates one subscription schedule with idempotency key `founding-schedule-` plus the tenant id. The paid phase starts at the end of the free days, or now if they are over, carries the 50% coupon for that phase only, lasts `duration` 6 months, and uses `end_behavior: cancel`. A retry looks up the existing schedule by stored id or customer metadata. Schedule creation failure throws so Stripe retries the webhook.
- Saving the card does not grant paid founding access. `first_paid_at` is set only by a confirmed paid invoice. `invoice.paid` finds the offer by subscription id, continue subscription id, `invoice.parent.subscription_details.metadata`, or customer when the subscription id is not stored yet. A continue invoice, or an invoice for the recorded continue subscription, is acknowledged without throwing. If a paid first founding monthly invoice cannot be matched yet, the handler throws so Stripe retries. The handler writes `stripe_subscription_id` only when the stored value is still null. A failed first payment leaves the normal trial-expired path, except purge waits while that first payment is pending or being retried. Until `first_paid_at`, founding monthly subscription sync does not grant active, trialing, or past_due access. Later failed payments keep the normal past_due behavior.
- Missing founding RPCs still count as missing schema, so mark, checkout, and yes report that migration `0187` is required. `loadFoundingOffer` treats only a missing table or column as no schema.
- A late monthly yes keeps the new continue subscription. A second continue subscription is canceled only when a different continue subscription is already recorded and still live. The original founding subscription, and a continue subscription that expired while incomplete, are not treated as duplicates.
- Unmark retrieves each checkout session and clears ids only after Stripe confirms the session is expired. A complete session, a retrieve or expire failure, or an existing schedule refuses the unmark.
- Early yes confirms the saved card with a SetupIntent before the schedule is released. After a confirmed release, the subscription is retrieved and updated only if a cancellation remains, with one of `cancel_at` or `cancel_at_period_end`. The yes is recorded only after that succeeds. A retry succeeds when Stripe already shows no cancellation on a live subscription. A `canceled` or `incomplete_expired` subscription fails and does not record the yes. A failed clear leaves the yes unrecorded and can be retried, including when the schedule is already released.
- An existing founding coupon is retrieved with `expand: ['applies_to']`. Without that expand, Stripe omits `applies_to` and a valid coupon is rejected. A schedule that has not started yet is kept and switched to `end_behavior: release` with a regular-price phase, because releasing it would drop the subscription that has not been created. A successful card check cannot guarantee a later charge. A later failed charge follows the normal failed-payment path. The regular price applies from the first invoice after the six discounted months.
- Checkout and yes idempotency keys include the claim token. An open session is reused only when the requested option and plan match.
- Prepaid Checkout is `mode: payment` with `STRIPE_FOUNDING_PREPAID_PRICE_STARTER` ($97.50) and `STRIPE_FOUNDING_PREPAID_PRICE_BUSINESS` ($322.50). No subscription is created.
- Early choice sets monthly `trial_end` to the free-day end. Prepaid stays trialing until that date, then the daily expire-stale-trials cron promotes it. `expireStaleDbOnlyTrials` skips paid founding rows so the free-day end does not cancel a prepaid workspace that already paid.
- Access overlay in `foundingAccess.ts` locks at `offer_ends_at` even if the cron has not run. `canAccessStripeConnect` still blocks trials.
- Yes is claimed with `claim_founding_yes`. Incomplete subscriptions do not record `continue_yes_at`. The shown price, actor, and time are stored when checkout starts; the webhook sets `continue_yes_at` only after Stripe confirms `active` or `trialing`.
- Reminders at 21 and 3 days go through `sendTransactionalEmail`, so `OUTBOUND_SUPPRESSED` skips the provider. Failures stay on the founding row and show on the admin tenant page. The same cron retries.
- Purge uses 90 days when `first_paid_at` is set, otherwise 30. After a continue, retention counts from the later of `offer_ends_at` and cancellation.
- During paid founding months the billing portal needs `STRIPE_FOUNDING_BILLING_PORTAL_CONFIGURATION_ID` with plan changes off. If that id is missing, the portal stays closed.
- Free-month customer card payments stay off until verification and the admin switch in `0188`. Details: `docs/agents/founding-card-safeguards.md`.

## Stripe setup (sandbox and live, separately)

Create or confirm, by name only:

- Existing monthly prices: `STRIPE_PLATFORM_PRICE_STARTER_MONTHLY`, `STRIPE_PLATFORM_PRICE_BUSINESS_MONTHLY`
- Coupons created on first use: `cs_founding_starter_half_6mo`, `cs_founding_business_half_6mo`
- One-time prices: `STRIPE_FOUNDING_PREPAID_PRICE_STARTER`, `STRIPE_FOUNDING_PREPAID_PRICE_BUSINESS`
- Portal configuration: `STRIPE_FOUNDING_BILLING_PORTAL_CONFIGURATION_ID`

Do not create live objects from an agent. Label any sandbox object as test-only.

## Tests

No sandbox Stripe key was present in this environment. `scripts/founding-offer-stripe-test-clock.mts` runs the test-clock checks only with an `sk_test_` key, advances a clock by at most two months at a time and at least two hours past each billing time before asserting payment, and deletes its clocks even after an exception. Early-yes cancellation checks re-retrieve the schedule after the first invoice. The declined-card check advances the clock until Stripe attempts payment. `--remaining` runs only early yes, late yes, and the declined card. Local-stack CI runs the founding SQL, a concurrent cap check on separate connections, and handler checks against disposable Postgres.
