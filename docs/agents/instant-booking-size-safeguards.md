# Instant booking size safeguards

Decided while extending the existing `/book` flow. Product story: `docs/product/instant-online-booking.md`. Migration: `supabase/migrations/0136_instant_booking_size_safeguards.sql`. Do not apply it from an agent.

## RentCast

`RENTCAST_API_KEY` is optional and server-only (`lib/env.ts`). `lib/booking/rentcastClient.ts` is the only caller. It sends `X-Api-Key` and returns null on a missing key, a non-200, a timeout, or an empty body. The public route is `app/book/property-record/route.ts` (not under `/api`, because `proxy.ts` does not classify `/api/*` and this path must stay on the tenant site without a sign-in redirect). The body slug must match `x-tenant-slug`. Cache key is the normalized street, city, state, and ZIP on `tenant_property_record_cache`. Cache hits do not call RentCast. Remote calls increment through `reserve_property_record_lookup`, one row lock per tenant-month, and stop at 50. A refused reserve does not call RentCast. The same tenant and IP are also limited through `consume_public_rate_limit`. A miss, cap, or error returns empty numbers so the form stays on manual entry. Tests pass a fake `fetch`. Do not point tests at `api.rentcast.io`.

## Mismatch and terms

`propertySizeMismatch` flags a bedroom or bathroom count below the record, or square feet under 85% of the record. Higher values are not flagged. Both sets of numbers are columns on `tenant_instant_bookings`. The booking still confirms. The customer copy does not say the numbers disagreed.

Price terms default to the constant in `lib/booking/bookingSafeguards.ts`. Saving a different text bumps `instant_booking_price_terms_version`. Confirm stores the timestamp, text, and version, and rejects a stale version.

## Card authorization

`instant_booking_authorize_quote` defaults off so deposit checkout and “save a card” keep working. When it is on, the deposit is not charged for that booking. A visit that starts within six days uses Checkout with `capture_method: manual` and `setup_future_usage: off_session` for the quoted amount. A later visit uses Checkout setup mode. `authorizeUpcomingQuoteHolds` (`app/api/cron/authorize-upcoming-bookings`, `0 12 * * *`) creates an off-session manual-capture PaymentIntent when a confirmed booking is inside the six-day window, and again when an existing hold expires within 36 hours. Stripe’s uncaptured hold is about seven days; the six-day lead is the buffer.

Capture is an office action on the visit and on `/settings/booking-requests/review`. `quoteCapturePlan` captures `amount_to_capture` when the final price fits in the hold. Above the hold, it captures the full hold and creates a second off-session PaymentIntent for the difference. If the second charge fails, the hold stays captured and `balance_due_cents` records the rest. Do not void a successful capture to retry the difference.

## Arrival and gates

`applyArrivalSizeCheck` recalculates with `priceInstantOffer` and the booking’s offer. It writes arrival columns, `adjusted_amount_cents`, the visit and series expected amount, and the property’s beds, baths, and square feet, then resolves the mismatch. The actor and time are `arrival_checked_by` / `arrival_checked_at`.

`instant_booking_require_photos` and `instant_booking_approve_large_first_homes` default off. Photos go to the existing `visit_proof_photos` bucket under `booking/{tenant}/{booking}/`. The approval gate uses the larger of the customer and record square feet so under-reporting does not skip it. A repeat customer is someone with a confirmed instant booking or a non-cancelled visit for that email. Pending rows stay `status = hold` with `review_status = pending_approval` and the slot lock extended to the visit start. Approve attaches the customer and property, then calls `finalize_instant_booking`. `review_status` stays `pending_approval` until that succeeds, and the slot lock stays until finalize deletes it. The approved write is the next statement after finalize returns. Folding it into `finalize_instant_booking` would need a new migration, so a crash can still leave a confirmed visit with `review_status` pending. Retrying approve calls finalize again; that function returns the existing visit when the booking is already confirmed. A deposit or saved-card Checkout also stops before the visit when approval is required.

Decline releases the card before it changes the booking. Each Decline click passes a new `attemptKey` (`randomUUID` in the server action) into the idempotency key, because Stripe replays the first response for a key for about 24 hours, including errors. Before `refunds.create`, the action lists refunds on the PaymentIntent. A `succeeded` refund, or `charge_already_refunded`, skips another refund. A `pending` refund does not count as released and does not set `deposit_refunded`; the booking stays `pending_approval` with the message that the refund is still processing. A SetupIntent in `succeeded` or `canceled` is not canceled (Checkout’s completed setup cannot be). The saved PaymentMethod is detached instead, and `resource_missing` counts as already detached. A setup still in `requires_payment_method`, `requires_confirmation`, or `requires_action` is canceled. The booking row is updated with `review_status = pending_approval` and `.select('id')`. Zero rows means Approve won the race: the action returns an error and does not cancel the visit or delete the slot lock. Only a matched row cancels the visit and drops the lock. A failed difference charge is retried for `balance_due_cents` only, with a new idempotency key per attempt. A card decline is `cardDeclineNotice`. A PaymentIntent left in `requires_action` is `cardAuthenticationNotice` (“needs customer authentication”), not a decline. `CaptureBookingForm` shows that string and keeps the `captureChargeLabel` remainder button.

## Pitfalls

- Public booking endpoints must filter `tenant_id` from the host slug. The cache is not readable across tenants (RLS select only; anon has no grant).
- Checkout completion for a manual capture must not require `payment_status = paid`. The PaymentIntent status is `requires_capture`.
- `OUTBOUND_SUPPRESSED` skips RentCast only indirectly (the route still reads the cache) and skips Stripe authorization and capture.
- Hand-written rows in `lib/supabase/database.types.ts` match this migration. Regenerate with `npm run db:types` after the migration is applied to a linked database.
