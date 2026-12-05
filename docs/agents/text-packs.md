# Text packs and applicant texting

Session notes for the prepaid text packs and the Business applicant SMS cap.

## Paid status

Texting and text pack checkout read `tenant_billing_accounts.status`.

Paid means the stored value `active` only. `canUseTexting` in `lib/billing/tenantSubscriptionAccess.ts` is that check. `canUseSmsCommunication` now calls it, so past due no longer sends texts.

Stripe still maps statuses in `mapStripeSubscriptionStatus` before they are stored:

| Stripe status                         | Stored `tenant_billing_accounts.status` | Can text                          |
| ------------------------------------- | --------------------------------------- | --------------------------------- |
| `active`                              | `active`                                | yes                               |
| `paused`                              | `active`, raw `paused`                  | no, once the raw column is filled |
| `past_due`, `unpaid`                  | `past_due`                              | no                                |
| `canceled`, `incomplete_expired`      | `canceled`                              | no                                |
| `trialing`, `incomplete`, missing row | `trialing`                              | no                                |

`mapStripeSubscriptionStatus` still stores Stripe `paused` as mapped `active`, so portal access is unchanged. Routing uses the same raw column and locks every routing tool while that value is `paused`. See `docs/agents/routing-entitlements.md`. Migration `0132_stripe_subscription_status.sql` adds nullable `tenant_billing_accounts.stripe_subscription_status`. Sync writes the raw Stripe status there. Texting and pack purchases require mapped `active` and a raw status other than `paused`. A null raw status, including rows written before the column existed, keeps the mapped-status rule. If the column is missing, selects fall back and writes drop that field.

Existing rows stay null until a later Stripe webhook. A one-time backfill would read each `stripe_subscription_id` from Stripe and set `stripe_subscription_status` to `subscription.status` without changing `status`. Do not run that against a live Stripe account from this change.

## Allowance order

`reserve_sms_segments` counts this month's sent messages and open holds, then writes the hold and any pack debit under one tenant advisory lock. A failed send, including a provider success that logs zero segments, calls `release_sms_reservation` and refunds the pack debit. Text pack purchases require Business or Pro. Starter cannot buy a pack.

A provider success that logs only some channels refunds the reserved segments of each channel that was not logged, capped at the pack amount reserved. The length of a logged body does not reduce that refund. `customer.subscription.paused` and `customer.subscription.resumed` use the same platform sync as `customer.subscription.updated`.

## Previous allowance notes

Customer texts stay on Pro and use `includedSmsCreditsMonthly` (25,000). Applicant texts on Pro use that same counter. Applicant texts on Business use `includedApplicantSmsCreditsMonthly` (100) and do not open customer texting. Starter has neither. The plan allowance is spent first. Pack segments cover only the remainder and do not reset each month.

Migration `0131_text_pack_ledger.sql` holds the ledger. Members can select their tenant. Authenticated cannot insert, update, or call `consume_text_pack_segments`. If the table is missing, monthly allowance texting still works and packs show as unavailable.

Checkout is one-time. `STRIPE_PRICE_TEXT_PACK_1000` and `STRIPE_PRICE_TEXT_PACK_2500` must both be set or the buy buttons stay hidden. Credits are inserted from `checkout.session.completed` when the pre-tax subtotal matches $15 or $35 and the session id is new. `amount_subtotal` is that check when Stripe sends it, so sales tax can raise `amount_total` without dropping the credit. Events that only have `amount_total` still have to match the pack price exactly. The browser return does not add segments.

## Copy

Say text pack. Do not say add-on for this purchase. Warnings at 80% and 100% of the monthly allowance link to `/billing#text-packs`. Owners and admins buy. The lock message is "Texting unlocks once your subscription starts" with a link to `/billing`.
