# Platform sales commissions

Migration `0194_platform_sales_commissions.sql` adds locked attributions, collected platform payments, an append-only ledger, and monthly statements. Apply it by hand. Do not apply it from an agent.

## Credit lock

`lock_platform_commission_attribution` inserts one row per workspace when the assignee's `user_profiles.app_role` is `sales`. A trigger on `platform_sales_leads` calls it on every move to Won. The first successful platform payment also calls it. Admin-owned or unassigned leads earn nothing. Later reassignment does not change `rep_user_id`. Admin correction is `correctCommissionCreditAction` and needs a reason.

## Payments

`lib/stripe/handleStripeWebhook.ts` records standard and founding `invoice.paid` amounts after the existing founding handler. Founding prepaid payments are recorded from `checkout.session.completed` and `checkout.session.async_payment_succeeded` before the founding early return. Unique `payment_key` is the Stripe invoice id, otherwise the payment intent. Connect events, text packs, $0 invoices, and tax are excluded. Cleaning-company customer charges stay on Connect and are ignored.

Refunds use platform `charge.refunded`. Disputes use platform `charge.dispute.created` and `charge.dispute.closed`. Store the payment intent and charge id so a later refund can find the original row.

The billing table maps paused subscriptions to active. The daily residual job reads Stripe subscription status. Save `stripe_subscription_id` on the attribution before cancellation clears the billing row.

## Access

RLS read: `is_platform_staff()` and (`is_platform_admin()` or the row belongs to `auth.uid()`). No authenticated writes. Pages and CSV exports use the service role and filter by rep unless the viewer is a platform admin. Approve, mark paid, correct, and adjust use `requirePlatformAdmin`.

Until `0194` is applied, commission writes fail closed and existing billing, founding, and pipeline flows keep working.

## Out of scope

Automatic Stripe payouts, Connect transfers, 1099 forms, split commissions, bonuses, per-rep rates, historical backfill, cleaning-company staff commissions, and changing the shared pipeline.
