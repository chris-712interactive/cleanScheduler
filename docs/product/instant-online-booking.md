# Instant online booking

**Status:** Shipped  
**Tier:** All plans that include `publicBookingRequest` (Starter and above)  
**Migration:** `0119_instant_online_booking.sql`, then `0120_instant_booking_qa_fixes.sql`, then `0121_instant_booking_round2.sql`, then `0122_instant_booking_paid_failure.sql`, then `0136_instant_booking_size_safeguards.sql`

## What it is

`https://{tenant-slug}.{apex}/book` (also `/request`) follows one tenant setting with four modes:

| Mode            | Public page                                                                                                                                    | What gets created                                                                                                                                                                                        |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Off             | Friendly “Online booking is unavailable right now.” page. Marketing-site buttons and nav items that point at `/book` or `/request` are hidden. | Nothing                                                                                                                                                                                                  |
| Request only    | The existing quote request form                                                                                                                | A `tenant_marketing_leads` row (`source = quote_request`) and an office email                                                                                                                            |
| Instant booking | Service, home details, live times, price, then confirm                                                                                         | A customer (matched by email), a residential property, a `tenant_scheduled_visits` row, an assignee, and a `recurring_appointment_rules` row when the customer picks weekly, every two weeks, or monthly |
| Hybrid          | The quote request form for visitors. A signed-in customer of that company whom the office allowed sees instant booking.                        | Request rows for everyone else. Instant booking records only for an allowed signed-in customer of that tenant.                                                                                           |

Existing workspaces stay on their current behavior. A form that was turned off becomes **Off**. Everyone else stays **Request only**. Instant booking and hybrid are opt-in.

The mode is enforced on the page and on every public submit action. An instant booking posted while the mode is request or off is rejected. A quote request posted while the mode is instant is rejected too, except when instant booking is on and neither a deposit nor a saved card is required. In that case the public page takes a quote request and does not place a visit.

Hybrid keeps the request form for unauthenticated visitors, customers of that company who are not allowed, and customers of another company. Instant preview, confirm, and the property-record lookup reject those callers with the same unavailable message. The page does not look up an email to decide who may instant book. Owners and admins set **Allow this customer to instant book** on the customer record (`tenant_customer_profiles.instant_booking_allowed`, default off). Customers and cleaners cannot change that flag.

## Tenant setup

Settings → **Online booking**

The page is a section list beside the settings on a wide screen: Mode, then Availability, Payment, Repeats, and Areas when instant booking is selected, then Services once instant booking is saved. On a narrow screen those same links sit in a row above the cards. Each service is its own card. Price fields that do not apply to the selected pricing method stay on the form so a save does not wipe them.

- Mode: Off, Request only, Instant booking, or Hybrid
- Instant policy: lead time, how far ahead customers can book, buffer between jobs, slot step (15/30/60), flat deposit, optional “save a card” when the deposit is $0, travel speed used for the gap between jobs, and which repeat frequencies are offered
- ZIP codes on service zones. If none are set, every address is in range. If any zone lists ZIP codes, other ZIPs are declined. An offer can be limited to a subset of those zones. Database writes to zone coverage are limited to owners and admins of that workspace. Every active member can still read them. Apply migration **`0186`**.
- Bookable services: name, duration, price (flat, base + per sq ft, or base + beds and baths), optional link to a service plan or service template, and zones. The template menu groups each job type under its property type, because the same name is stored once for a home, an office, a short-term rental, and other. Owners and admins change those offers. Database writes to booking offers are limited to owners and admins of that workspace. Every active member can still read them. Apply migration **`0184`**.

Linking a plan or template does **not** start a Stripe subscription. The price the customer sees is the offer price. A repeat choice creates a recurring visit rule, the same records Schedule → Recurring uses. The first visit is staffed. Later occurrences are materialized by the existing recurring job and are not auto-assigned.

Booking eligibility uses the offer’s price and linked job type, not a stamped audience of `both`. Per-square-foot pricing or a commercial job type is commercial. Beds and baths or a home job type is residential. After a workspace narrows to one line, offers from the other line leave `/book`, and preview, confirm, and `prepareInstantBooking` reject them. A residential-only workspace cannot save a square-foot booking price.

## Customer flow

1. Pick a service.
2. Enter contact details and the home. Square footage is required for per-sqft pricing. Beds and baths are required for beds-and-baths pricing.
3. See a price and open times. Each day is a heading, and the open times for that day sit in a row of buttons. Times come from business hours, each crew member’s hours, approved time off, scheduled visits, and unexpired holds. The buffer and an estimated drive (straight-line minutes, or same-city / same-state fallback from `lib/schedule/optimizer/geo.ts`) must fit between jobs.
4. Choose one-time or a repeat frequency and confirm.
5. If a deposit is configured, Stripe Checkout charges it on the tenant’s Connect account. If the deposit is $0, Checkout saves a card instead. A customer who already has a card on file skips a new card setup. The visit is created only after that step (return URL and the Connect webhook both finalize, and the database function is safe to call twice). With neither a deposit nor a saved card required, the public page takes a quote request and does not place a visit.
6. The customer gets a confirmation email. When they chose a repeat, they also get the series-created email once (not once per occurrence). SMS reuses the existing visit-reminder template when visit-reminder SMS is on and a phone was entered. The office email (site contact email, otherwise the business email) is notified. The assigned cleaner gets one schedule-change email when the visit is first confirmed. A retry that finds the visit already confirmed does not send those emails again. The visit shows on the schedule.

## Concurrency and security

Database writes to instant bookings and slot tokens are limited to owners and admins of that workspace. Public booking, checkout, and review still write through the service role. Every active member can still read them. Apply migration **`0189`**. `hold_instant_booking` takes a transaction advisory lock per tenant and crew member, deletes expired holds, rejects overlaps with scheduled visits (including the buffer), and inserts a slot lock. `tenant_booking_slot_locks` has a GiST exclusion constraint so two overlapping locks for the same person cannot commit. `finalize_instant_booking` creates the visit, assignee, and optional recurring rule in that same locked transaction, then drops the hold.

Both functions are `security definer`, revoked from `anon` and `authenticated`, and granted to `service_role` only. New tables use the same member RLS policy as the rest of the tenant data. Public routes never use the anon key.

Preview is rate-limited per IP. Confirm is rate-limited per IP and per email. A second hold from the same email is refused while the first hold is still open. A honeypot field drops bot posts. When `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` are both set, seeing times, confirming a time, and sending a quote request require a Cloudflare Turnstile check. The action also checks that the host tenant matches the submitted slug.

## Key files

| Layer               | Path                                                        |
| ------------------- | ----------------------------------------------------------- |
| Public page         | `app/book/page.tsx`                                         |
| Request action      | `app/book/actions.ts`                                       |
| Instant actions     | `app/book/instantActions.ts`                                |
| Slot math           | `lib/booking/computeInstantSlots.ts`                        |
| Booking transaction | `lib/booking/confirmInstantBooking.ts`                      |
| Checkout            | `lib/booking/instantBookingCheckout.ts`                     |
| Person check        | `lib/booking/turnstile.ts`, `app/book/BookingTurnstile.tsx` |
| Settings            | `app/tenant/settings/booking-requests/`                     |

## Home-size safeguards

`0136_instant_booking_size_safeguards.sql` extends the same booking. It does not add a second public flow.

- After the address is entered, the page asks the server to prefill bedrooms, bathrooms, and square feet. The server calls RentCast only when `RENTCAST_API_KEY` is set, stores the result for that tenant and address, and falls back to empty fields when the key is missing, the lookup fails, or the monthly cap (50 remote calls) is used up. The customer can edit the prefilled numbers.
- The booking stores the customer’s numbers and the record’s numbers. A bedroom or bathroom count below the record, or square feet more than 15% below the record, flags the booking for the office. The visit still confirms. The customer sees: “We'll confirm the home details when we arrive.”
- Confirming requires the price-adjustment terms. The office can edit that text under Online booking → Home details. The acceptance stores the time, the text, and the version.
- **Authorize the quoted price** is off until the office turns it on, so existing deposit and saved-card checkout stays as it is. When it is on, a visit within six days places a manual-capture card hold for the quoted price on the connected account. A later visit saves the card, and a daily job authorizes it once the visit is inside six days (card holds generally last about seven days). After the visit the office captures the final amount. If the corrected price is higher than the hold, the hold is captured and the difference is charged on the saved card. If that second charge fails, the hold stays captured and the difference remains due. If the card is declined, the office sees the declined amount and what is still due, and the charge button stays on that remainder. If the bank asks the customer to confirm the charge, the office sees that it needs customer authentication instead of a decline.
- On the visit, the cleaner (or the office) confirms or corrects beds, baths, and square feet. The price is recalculated from the bookable service. The change records who saved it and when, updates the property for the next booking, and resolves the mismatch flag.
- Two optional gates stay off: require photos at booking, and hold a first-time home at or above a square-foot threshold for office approval. Repeat customers are not held. Pending bookings keep the time reserved and are not on the calendar until someone approves them at Settings → Online booking → Review bookings. Decline claims the booking before it refunds a captured deposit, releases a card hold, or detaches a card that was only saved for later. While that claim is fresh, the review page says the booking is being processed and asks the office to try again in a few minutes. A claim older than 10 minutes can be taken over. A completed card setup is not canceled. If the refund or release does not go through, the booking stays on the review list. A failed deposit refund is saved on the booking and stays visible after a refresh, with **Retry refund**. That retry sums the refunds Stripe already completed, sends only the remaining amount, and uses an idempotency key for that remainder, so a partial refund is not treated as a full one and the deposit is not refunded twice. A refund that is still processing stays on the review list as still processing after a refresh. Capture and Decline cannot run at the same time. If a charge lands after the booking was declined, that charge is refunded, including a new charge on a saved card. A declined booking does not show a charge button. The capture form says the booking was declined and the card was not charged.

## Out of scope

- Embeddable widget
- Multi-person crews on the public slot (one available person is assigned; default crew size is 1)
- Stripe subscription billing for the recurring choice
- A dedicated sent.dm template (confirmation SMS uses the visit reminder template)
- Automatic refunds if a paid hold expires before finalize
- Commercial booking questions (suite, after-hours). The segment now filters which offers can be booked; those extra questions are still not on the form.
