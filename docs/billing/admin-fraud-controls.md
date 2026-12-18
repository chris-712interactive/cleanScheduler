# Admin fraud controls (Phase 1)

**Status:** Implemented 2026-09-16

Platform admins can respond to Connect fraud without waiting for Stripe Dashboard alone.

## Capabilities

| Control                    | Where                             | Effect                                                                                                                                   |
| -------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Suspend portal access**  | Admin → Tenants → tenant detail   | Sets `tenants.admin_access_suspended_at`; members hit `/access-denied?reason=workspace_suspended`. Platform admins can still masquerade. |
| **Freeze Connect charges** | Same                              | Sets `tenants.connect_charges_frozen_at`; `requireConnectForOnlinePayments` blocks all Connect Checkout even if Connect is `complete`.   |
| **Block signup email**     | Tenant risk card or Signup blocks | Adds email to `platform_signup_email_blocks` (no tenant FK). Blocks `/start-trial` even after purge.                                     |
| **Fraud alerts inbox**     | Admin → Fraud alerts (`/fraud`)   | Velocity blocks, disputes (30d), and recent suspend/freeze audit events.                                                                 |
| **Signup email blocks**    | Admin → Signup blocks             | List / add / remove platform-wide signup bans.                                                                                           |
| **Connect strip**          | Tenant detail risk card           | Connect `acct_…`, status, charges/payouts, dispute + velocity counts.                                                                    |
| **Tenant search**          | Admin → Tenants                   | Search by Connect `acct_…`, platform `cus_`/`sub_`, tenant UUID, slug, or name.                                                          |

## Schema

Migration `0089_admin_tenant_fraud_controls.sql`:

- `tenants.admin_access_suspended_at` / `admin_access_suspended_reason`
- `tenants.connect_charges_frozen_at` / `connect_charges_frozen_reason`

Migration `0090_platform_signup_email_blocks.sql`:

- `platform_signup_email_blocks` — normalized email, reason, source (`manual` / `admin_tenant` / `fraud`), optional non-FK provenance (`source_tenant_id` / `source_tenant_slug`)
- Enforced in `createTenantAndOwner` against owner email and company email

Billing webhooks (`syncTenantPlatformSubscription`) will not clear admin suspension or re-activate `is_active` while suspended.

## Audit actions

- `tenant.admin_access_suspended` / `tenant.admin_access_unsuspended`
- `connect.charges_frozen` / `connect.charges_unfrozen`
- `signup.email_blocked` / `signup.email_unblocked`
- (existing) `connect.velocity_blocked`
- **Account creation (IP / UA fingerprint):**
  - `account.tenant_owner_created` — self-serve trial signup (`/start-trial`)
  - `account.customer_portal_created` — customer finishes portal invite with a new login
  - `account.customer_portal_linked` — existing login linked to a portal invite
  - `account.customer_referral_created` — customer portal signup via referral join

Payload fields for account-creation events include `client_ip`, `user_agent`, `accept_language`, email, and related ids (`slug` / `customer_id`). Viewable under Admin → Audit log.

## Stripe identifiers

| Stripe value                                | Table / column                                     |
| ------------------------------------------- | -------------------------------------------------- |
| Connect Express `acct_…`                    | `tenant_stripe_connect_accounts.stripe_account_id` |
| Platform customer `cus_…`                   | `tenant_billing_accounts.stripe_customer_id`       |
| Platform subscription `sub_…`               | `tenant_billing_accounts.stripe_subscription_id`   |
| Account / subscription `metadata.tenant_id` | Our `tenants.id` UUID                              |

Search helper: `lib/admin/searchAdminTenants.ts`.

## Key files

- `lib/admin/tenantRiskControls.ts`, `lib/admin/tenantRiskActions.ts`
- `lib/admin/platformSignupEmailBlocks.ts`, `lib/admin/signupEmailBlockActions.ts`
- `lib/admin/loadAdminFraudAlerts.ts`, `lib/admin/searchAdminTenants.ts`
- `lib/audit/accountCreationAudit.ts`, `lib/audit/requestFingerprint.ts`
- `app/admin/tenants/AdminTenantRiskPanel.tsx`
- `app/admin/fraud/page.tsx`, `app/admin/fraud/signup-blocks/page.tsx`
- Enforcement: `lib/auth/tenantAccess.ts`, `lib/billing/requireConnect.ts`, `app/marketing/onboarding/actions.ts`

## Phase 2

Migration `0161_platform_fraud_phase_2.sql` is applied by hand. Until then, the fraud inbox still lists phase 1 alerts and the tenant risk card says the phase 2 controls are waiting on that migration. Checkout keeps the phase 1 velocity caps.

| Control                       | Where                                 | Effect                                                                                                                                                                                                                     |
| ----------------------------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **High-risk flag**            | Tenant risk card, or confirm a signal | `tenants.fraud_high_risk_at`. Connect velocity stays on after the 14-day window and drops to 1 tenant charge or checkout start per 24 hours, and 1 per customer. Clearing the flag does not unsuspend or unfreeze.         |
| **Risk signals**              | Admin → Fraud alerts                  | Scores disputes (30d), velocity blocks (7d), checkout bursts, card-payment bursts, and checkout attempts with no card payments. Unknown counts are skipped. Confirm sets high risk. Dismiss leaves that UTC-day row alone. |
| **Incident playbook**         | Tenant risk card                      | One action sets high risk, suspends portal access, freezes Connect charges, and can block the owner email. Stripe restrict or reject is optional. A failed step does not skip the others.                                  |
| **Express restrict / reject** | Playbook or the Stripe-only form      | Restrict sets manual payouts and `metadata.cs_fraud_restricted`. Reject calls Stripe `accounts.reject` with reason `fraud`. Charges are frozen locally first.                                                              |

Stripe is not called when `OUTBOUND_SUPPRESSED` is on. A Stripe error is stored as a short redacted note on `tenants.connect_enforcement_error` and audited as `connect.enforcement_failed`. The local freeze still stands.

Signals and playbook runs are readable by a platform-admin JWT only. Tenant members and sales have no policies that match. Authenticated cannot insert or update. The app writes with the service role after `requirePlatformAdmin`.

### Phase 2 audit actions

- `fraud.high_risk_set` / `fraud.high_risk_cleared`
- `fraud.signal_confirmed` / `fraud.signal_dismissed`
- `fraud.playbook_ran`
- `connect.account_restricted` / `connect.account_rejected` / `connect.enforcement_failed`

A high-risk lookup that fails for a reason other than a missing column blocks Checkout and audits `connect.velocity_blocked` with `reason: high_risk_lookup_failed`. A missing `0161` column leaves the phase 1 caps in place.

Phase 2 code: `lib/admin/fraudSignals.ts`, `lib/admin/fraudPlaybook.ts`, `lib/admin/fraudPhase2.ts`, `lib/admin/connectAccountEnforcement.ts`, `lib/billing/connectPaymentVelocity.ts`. Notes: `docs/agents/platform-fraud-phase-2.md`.

Hosted databases still need `0161` applied by a person. Do not apply it from an agent.
