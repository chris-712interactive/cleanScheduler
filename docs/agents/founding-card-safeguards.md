# Founding free-month card safeguards

Migration `0188_founding_card_safeguards.sql` is not applied from an agent. Until it is applied, founding card enable, reserve, pause, and restore fail closed. Existing paid Connect charges keep the previous gate. Booking holds and captures now call `requireConnectForOnlinePayments` and the velocity check for every workspace.

## Decisions

- Free-month cards stay off until a platform admin records verification and turns the per-workspace switch on.
- During the free month the limits are $20–$500 per payment, $1,000 or 6 payments per rolling 24 hours, and $1,500 or 24 payments for the free month. Those limits replace the old 3-per-day velocity check. High-risk paid rules still apply after conversion.
- Failed cards: 3 per invoice lock that invoice, 4 per IP stop that IP, 5 per workspace pause payments. Office-started failures do not count against the office IP.
- Invoice creation alerts at 10 per hour or 20 per day, and pauses cards at 40 per day. Imported batches send one alert and do not pause by themselves.
- The first dispute or early fraud warning pauses the workspace.
- Subscriptions and bank payments stay off during the free month.
- An unverified founding workspace that starts paying still cannot take cards until verified.
- Refunds work while paused for a verified founding workspace.
- If `requireConnectForOnlinePayments` cannot read founding status, it checks `founding_offers` once. No offer row means the workspace is not founding and the normal Connect gate continues. An offer row, or a second read error, fails closed as paused. Refunds stay on `foundingRefundsAllowed` and are not blocked by that payment gate.
- Only a platform admin can restore. Restore starts a fresh failure count and does not erase successful usage. A used-up monthly cap stays blocked.
- Conversion happens only after `first_paid_at`. Conversion does not clear a pause.
- Counting is `reserve_founding_card_payment`, which locks `founding_card_controls` and inserts a reservation before Stripe.
- A capture that reuses a hold reservation returns and tags that hold key. A `capture_and_extra` difference uses its own reservation key. Completion and expiry match only the metadata key or an exact Stripe id.
- `reserve_founding_card_payment` reuses an existing capture attempt key before a hold reuse key. The app returns and tags that same row. Collapse runs only when capturing that hold authorization: an open leftover hold is released through `release_founding_card_reservation`. A succeeded hold is never released; if the duplicate capture row is still open, that capture row is released instead. A retry of that same capture then reuses the kept hold, whether it is still open or already succeeded, and does not call reserve with the released capture key. An open hold stays counted. Remaining-balance retries and separate deposits do not collapse. A retry of the same capture reuses that row and does not insert another. Lookup errors use the row already known to be the SQL reuse, and fail closed when that row cannot be determined.

## Files

- Limits: `lib/billing/foundingCardLimits.ts`
- Gate and reservations: `lib/billing/foundingCardSafeguards.ts`, `lib/billing/connectChargeGuard.ts`
- Booking holds and captures: `lib/billing/bookingCardGate.ts`
- Pause cleanup: `lib/billing/foundingCardShutdown.ts`
- Webhooks: `lib/billing/foundingCardWebhooks.ts`
- Admin: `lib/admin/foundingCardActions.ts`, `app/admin/tenants/AdminFoundingCardPanel.tsx`

Subscribe the connected-account webhook to `payment_intent.payment_failed`, `setup_intent.setup_failed`, `radar.early_fraud_warning.created`, and `checkout.session.expired`. Do not apply `0188` from an agent.
