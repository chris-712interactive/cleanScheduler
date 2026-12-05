# Starter field seats

Owner decision: Starter includes **6** field-employee seats. Office seats stay 2 on Starter and Business, and 10 on Pro. Business stays at 10 field seats. Pro field seats stay unlimited (`null`). The free trial stays at 8 field seats.

## Where the number lives

`PLATFORM_TIER_ENTITLEMENTS.starter.limits.includedFieldSeats` in `lib/billing/entitlements.ts`. Marketing bullets and the pricing matrix read that value through `formatOfficeFieldSeatLine` and `formatFieldSeatLimit`. Compare pages that hard-code Clean Scheduler seat counts were updated to the same numbers.

Seat checks are `assertCanAssignTeamSeat` in `lib/billing/teamSeats.ts`. A Starter workspace with 6 active field employees (plus pending field invites) cannot invite another. The error is `Starter includes up to 6 field seats. Upgrade your subscription to invite more team members.` Active customers use the same hard stop in `assertLimitNotExceeded`: the create does not save, and the message says to upgrade the plan.

## What is not a platform overage

The retired $9-per-seat and $5-per-100-customer charges are not products. Do not add a Stripe price or a `tenant_addons` row for them. `service_plans.overage_amount_cents` is the optional price of one extra clean on a customer service plan (`docs/product/subscription-visit-coverage.md`). Leave that.

## Database

Seat caps are not stored on `tenants`, `tenant_billing_accounts`, or a plans table the app reads. Membership rows count usage. No migration.
