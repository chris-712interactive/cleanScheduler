# Platform fraud phase 2

Phase 1 suspend, Connect charge freeze, signup blocks, and the fraud inbox stay as they are. Phase 2 adds a high-risk flag, scored signals, and a one-click incident playbook.

Migration `0161_platform_fraud_phase_2.sql` is not applied from an agent. `0156` and `0157` belong to saved cards and hiring shadow records. This file does not use `0158` through `0160`. `platform_fraud_signals` and `platform_fraud_playbook_runs` force RLS. `platform_fraud_staff_can_read()` pins `search_path` to `public` and is true only for `is_platform_admin()`. Tenant membership does not grant a read. Authenticated has `SELECT` only. Writes use the service role after the page checks a platform admin.

## Signals

`evaluateFraudSignals` scores disputes, velocity blocks, checkout bursts, card-payment bursts, and checkout attempts with zero card payments. A null count is an unknown read and does not create a signal. Confirming an open signal sets `tenants.fraud_high_risk_at`. Dismissing it does not. A dismissed or confirmed row for that UTC day is not reopened by the inbox refresh.

The fraud page refreshes at most 25 workspaces that already have a recent dispute, velocity block, high-risk flag, or open signal. It does not call a paid fraud API.

## Velocity

High risk keeps Connect caps after the 14-day new-account window. The caps are 1 tenant charge or checkout start per 24 hours and 1 per customer. If `fraud_high_risk_at` is missing, Checkout keeps the phase 1 caps. Any other lookup error fails closed, audits `high_risk_lookup_failed`, and does not email ops.

## Playbook and Stripe

The playbook always attempts high risk, suspend, charge freeze, the optional owner-email block, and the optional Stripe step. A thrown step is recorded and the next step still runs. Restrict updates the Express account to a manual payout schedule and sets `metadata.cs_fraud_restricted`. Reject calls `accounts.reject` with reason `fraud`. Both freeze charges locally first.

`OUTBOUND_SUPPRESSED` returns before `getStripe()`. The suppressed Stripe client also refuses `accounts.update` and `accounts.reject`, so a suppressed call cannot look like Stripe accepted the enforcement. The local columns store `suppressed` or a redacted error, not a live account secret.

Clearing high risk does not unsuspend the portal or unfreeze charges.
