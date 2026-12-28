# Tier Entitlements: Build Contract

This file defines the canonical entitlement payload and API/server-action checks
for `Starter`, `Business`, and `Pro`.

## Canonical shape

Use `lib/billing/entitlements.ts` as the source of truth.

```ts
type EntitlementFeature =
  | 'rolePermissions'
  | 'jobCosting'
  | 'customerPortal'
  | 'campaigns'
  | 'advancedAnalytics'
  | 'salesTaxSummary'
  | 'payrollExports'
  | 'forecasting'
  | 'fullApiWebhooks'
  | 'multiLocationControls'
  | 'dedicatedOnboarding'
  | 'plaidReconciliation'
  | 'quickbooksSync'
  | 'smsCommunication'
  | 'whiteLabelCustomerPortal'
  | 'proofOfServicePhotos'
  | 'gpsVerifiedCheckIn'
  | 'invoiceReminderEmail'
  | 'emailVisitReminders'
  | 'emailOnMyWay'
  | 'emailReviewRequest'
  | 'clientVisitRatings'
  | 'publicBookingRequest'
  | 'hiringDesk'
  | 'visitChecklists'
  | 'proofOfServicePortalShare';

type EntitlementLimitKey =
  | 'includedOfficeSeats'
  | 'includedFieldSeats'
  | 'maxActiveCustomers'
  | 'includedSmsCreditsMonthly'
  | 'includedEmailCreditsMonthly'
  | 'includedIntegrations'
  | 'maxCampaignSendsMonthly'
  | 'maxConcurrentActiveCampaigns'
  | 'maxCampaignAudienceSize'
  | 'maxCampaignDrafts';

interface PlanEntitlements {
  plan: 'starter' | 'business' | 'pro';
  displayName: string;
  monthlyPriceUsd: number; // 39, 129, 299
  annualEffectiveMonthlyUsd: number; // 31, 103, 239
  features: Record<EntitlementFeature, boolean>;
  limits: Record<EntitlementLimitKey, number> & {
    /** `null` = unlimited field seats (Pro). */
    includedFieldSeats: number | null;
  };
}
```

## Price points

- Starter: `$39/mo` (`$31` annual-effective)
- Business: `$129/mo` (`$103` annual-effective)
- Pro: `$299/mo` (`$239` annual-effective)

## Team seats (office vs field)

Office seats count **owner**, **admin**, and **viewer** logins. Field seats count **employee** logins only.

| Tier     | Office seats | Field seats |
| -------- | ------------ | ----------- |
| Starter  | 2            | 6           |
| Business | 2            | 10          |
| Pro      | 10           | Unlimited   |

Implementation: `lib/billing/teamSeats.ts` (`countTeamSeatUsage`, `assertCanAssignTeamSeat`).

Seat and customer caps are hard limits. An invite or a new customer past the cap does not save. The message names the plan cap and tells the owner to upgrade. There is no $9-per-seat charge and no $5 charge per 100 customers. Office seats stay 2 on Starter and Business, and 10 on Pro. Business stays at 10 field seats. Pro field seats stay unlimited. The trial stays at 8 field seats.

Enforcement (active memberships + pending invites):

- `app/tenant/employees/employeeInviteActions.ts` — before creating an invite
- `app/tenant/employees/employeeMemberActions.ts` — role changes and reactivation
- `app/marketing/complete-employee-invite/actions.ts` — before accepting an invite

Inactive members do not consume seats. Pending invites reserve a seat until accepted, expired, or revoked.

## SMS and text packs

| Tier     | Customer texts (`smsCommunication`) | Applicant texts | Monthly allowance                              |
| -------- | ----------------------------------- | --------------- | ---------------------------------------------- |
| Starter  | No                                  | No              | 0                                              |
| Business | No                                  | Yes             | 100 applicant SMS segments                     |
| Pro      | Yes                                 | Yes             | 25,000 SMS segments, including applicant texts |

Text packs are the only prepaid extra. They are not called add-ons. A pack adds 1,000 segments for $15 or 2,500 segments for $35. Pack segments are used only after that month's allowance is exhausted, do not expire at month end, and belong to the tenant. Owners and admins buy them with a one-time Stripe Checkout payment. The segments are credited from `checkout.session.completed`, matched on the Checkout session id. Price IDs are `STRIPE_PRICE_TEXT_PACK_1000` and `STRIPE_PRICE_TEXT_PACK_2500`. When either is unset, or migration `0131` is not applied, the buy buttons stay hidden and the screen says text packs are not available yet. Plan allowance texting still works.

Texting requires `tenant_billing_accounts.status = 'active'`. Trial, missing, `past_due` (Stripe `past_due` or `unpaid`), and `canceled` (Stripe `canceled` or `incomplete_expired`) cannot text or buy a pack. Stripe `incomplete` is stored as `trialing`. The screen says "Texting unlocks once your subscription starts" and links to `/billing`.

A warning appears at 80% of the monthly allowance and again at 100%, with a link to buy a text pack.

**Implemented (Pro + sent.dm configured):**

- Quote SMS (customer sent; team accept/decline) — `lib/sms/quoteNotificationSms.ts`
- Visit reminder SMS (~24h before) — daily cron `/api/cron/visit-sms-reminders`
- Metering via `tenant_sms_messages.segment_count` — `lib/billing/smsCredits.ts`
- Settings toggles — Settings → Operations (Pro only)

**Implemented (Pro, after migration `0142`):** customer replies land on `/messages/texts`. See `docs/product/two-way-sms.md`.

**Not yet built:** SMS marketing campaigns.

## API & webhooks (Pro)

| Tier     | `fullApiWebhooks` | `includedIntegrations` |
| -------- | ----------------- | ---------------------- |
| Starter  | No                | 1                      |
| Business | No                | 5                      |
| Pro      | Yes               | 20                     |

**Not available during the free trial** — requires paid subscription (`canUsePaidSubscriptionFeatures`).

**Implemented:**

- REST API v1 routes — `/api/v1/customers`, `/quotes`, `/visits`, `/invoices` (GET on every key; writes when the key allows)
- API key management — Settings → Integrations
- Outbound webhooks — quote sent/accepted/declined; HMAC-signed delivery + retry cron
- Enforcement — `lib/integrations/integrationLimits.ts`, `authenticateTenantApiRequest.ts`

See `docs/product/tenant-api-webhooks.md`.

## Invoice, visit, on-my-way & review emails (email all plans / SMS Pro)

| Tier     | Invoice overdue email | Visit reminder email | On-my-way email | Review-request email | SMS visit / invoice  |
| -------- | --------------------- | -------------------- | --------------- | -------------------- | -------------------- |
| Starter  | Yes                   | Yes (opt-in)         | Yes (opt-in)    | Yes (opt-in)         | No                   |
| Business | Yes                   | Yes (opt-in)         | Yes (opt-in)    | Yes (opt-in)         | No                   |
| Pro      | Yes                   | Yes (opt-in)         | Yes (opt-in)    | Yes (opt-in)         | Yes (paid + sent.dm) |
| Trial    | Yes                   | Yes (opt-in)         | Yes (opt-in)    | Yes (opt-in)         | No                   |

- Invoice overdue: daily cron `/api/cron/invoice-reminders` (11:00 UTC). Respects check holds. Settings → Operations.
- Visit reminders (~24h before): cron `/api/cron/visit-reminders` (10:00 UTC). Migration `0083_email_visit_reminders.sql`.
- On-my-way: fires from `checkInToVisitAction` when enabled (not on silent check-in at complete). Migration `0085_starter_value_pack.sql`.
- Review request: fires after service visit complete when enabled **and** `tenants.customer_review_url` is set. Skips consultations. Same migration. The public review link is included for every recipient. A client rating does not hide it and does not change who receives the email.

## Client visit ratings (all plans)

| Tier     | `clientVisitRatings` | Per-cleaner rating averages |
| -------- | -------------------- | --------------------------- |
| Starter  | Yes                  | Yes (quality and profit)    |
| Business | Yes                  | Yes (quality and profit)    |
| Pro      | Yes                  | Yes (quality and profit)    |
| Trial    | Yes                  | Yes (quality and profit)    |

Collecting a 1–5 rating is on for every plan. The averages and the recent low-rating list are on Reports → Quality and profit, which owners and admins can open on every tier. That is the same access as the rest of that report.

Settings → Operations: `client_ratings_enabled` (default on) and `client_rating_low_score_threshold` (default 3). Migration `0149_visit_ratings.sql`. Product notes: `docs/product/visit-ratings.md`.

- Starter invoice emails omit customer-portal pay links when `customerPortal` is off (office contact copy instead).

Product notes: `docs/product/starter-customer-emails.md`.

## Multi-location (Pro)

`multiLocationControls` — Settings → Locations; schedule filter by `location_id` on visits.

Migration `0041_invoice_reminders_locations.sql`.

## White-label customer portal (Pro — paid)

`whiteLabelCustomerPortal` — Settings → Customer portal; one custom hostname per workspace.

| Tier     | Shared `my.*` portal   | Custom domain + branded shell    |
| -------- | ---------------------- | -------------------------------- |
| Starter  | No                     | No                               |
| Business | Yes (`customerPortal`) | No                               |
| Pro      | Yes                    | Yes (paid subscription required) |

Flow: tenant saves hostname → cleanScheduler registers it on the Vercel project via API → tenant adds the DNS records Vercel returns → cron `/api/cron/verify-customer-portal-domains` (every 5 min) or **Verify DNS** activates the domain → status `active`. Middleware routes the hostname to `/customer/*` scoped to that tenant. Invite links use the custom origin when active.

**Server env (platform admin, one-time):** `VERCEL_API_TOKEN`, `VERCEL_PROJECT_ID` (or `VERCEL_PROJECT_NAME`), optional `VERCEL_TEAM_ID`. On **dev** deployments only, optionally set `VERCEL_DOMAIN_GIT_BRANCH` (Preview branch) or `VERCEL_DOMAIN_CUSTOM_ENVIRONMENT_ID` (Vercel custom environment) so tenant domains attach to dev instead of Production; leave both unset on prod. `SUPABASE_ACCESS_TOKEN` (Management API, [account tokens](https://supabase.com/dashboard/account/tokens) with Auth config write) auto-adds `https://<hostname>/auth/callback` to Supabase Redirect URLs when a domain activates; optional `SUPABASE_PROJECT_REF` overrides project ref parsed from `NEXT_PUBLIC_SUPABASE_URL`.

Migrations `0042_tenant_customer_portal_domains.sql`, `0043_tenant_customer_portal_domains_vercel.sql`, `0044_tenant_customer_portal_auth_redirect.sql`, `0045_visit_proof_photos.sql`.

## Proof-of-service photos (all plans upload / Pro portal share)

| Tier     | `proofOfServicePhotos` (crew upload + tenant visit detail) | `proofOfServicePortalShare` (customer portal) |
| -------- | ---------------------------------------------------------- | --------------------------------------------- |
| Starter  | Yes                                                        | No                                            |
| Business | Yes                                                        | No                                            |
| Pro      | Yes                                                        | Yes                                           |
| Trial    | Yes                                                        | No                                            |

Crew attach up to 5 photos when completing a visit (`CompleteVisitPaymentModal` → `visitFieldActions.ts`). Tenant staff see photos on visit detail. Pro customers see recent completed visits with photos under Customer portal → Visits.

Enforcement:

- `app/tenant/schedule/visitFieldActions.ts` — `assertFeatureEnabled(tier, 'proofOfServicePhotos')` when files are uploaded
- `app/tenant/schedule/[id]/page.tsx` — hides upload UI and visit-detail photos when not entitled
- `app/customer/visits/page.tsx` — `proofOfServicePortalShare` before loading or rendering proof photos

Storage: `visit_proof_photos` bucket + `tenant_visit_proof_photos` table (migration `0045_visit_proof_photos.sql`).

## GPS-verified check-in (all plans)

| Tier     | `gpsVerifiedCheckIn` |
| -------- | -------------------- |
| Starter  | Yes                  |
| Business | Yes                  |
| Pro      | Yes                  |
| Trial    | Yes                  |

On check-in (and when office completes a visit that still needs check-in), workspaces request a **one-shot** browser location and store lat/lng + accuracy on the visit. Office staff see the proof on visit detail (Maps link when captured). Permission denied / unavailable still allows check-in — location is optional proof, not a hard gate.

This check-in proof is **not** live fleet tracking, continuous GPS, or geofencing. Stop ordering and drive-time reports are separate plan features (see Routing).

Enforcement / UI:

- `app/tenant/schedule/VisitFieldWorkPanel.tsx` — captures device location before check-in
- `app/tenant/schedule/visitFieldActions.ts` — persists fields when `gpsVerifiedCheckIn` is enabled (all current plans)
- `app/tenant/schedule/VisitDetailCard.tsx` — shows check-in location proof in the aside

Migration: `0082_visit_gps_checkin.sql`. Product notes: `docs/product/gps-verified-check-in.md`.

## Visit checklists (all plans)

| Tier     | `visitChecklists` |
| -------- | ----------------- |
| Starter  | Yes               |
| Business | Yes               |
| Pro      | Yes               |
| Trial    | Yes               |

Templates on Settings → Service types; progress on visit detail. Owners and admins can add extra tasks or replace the list for a client and for each property. The same `visitChecklists` gate covers those overrides on every tier. Does not hard-block visit complete. Field crews can attach a before or after photo to a checklist item when `proofOfServicePhotos` is on. A completed service visit can email the done items when `email_notify_visit_summary` is on. Photo links in that email require `proofOfServicePortalShare` (Pro).

Migration `0086_value_everywhere_pack.sql` / `0087_consultation_checklist_and_notes.sql`. Photo columns and the summary toggle are `0148_cleaner_pay_visit_summary_review_controls.sql`. Client and property overrides are `0150_checklist_overrides.sql`. See `docs/product/visit-checklists.md`.

## Guest invoice pay (no portal)

When `customerPortal` is off, invoice emails use `{apex}/pay/{token}` guest Checkout links. Portal tenants keep portal CTAs.

See `docs/product/guest-invoice-pay.md`.

## Hiring desk (Business and Pro)

| Tier     | `hiringDesk` | Active openings |
| -------- | ------------ | --------------- |
| Starter  | No           | 0               |
| Business | Yes          | 5               |
| Pro      | Yes          | 25              |
| Trial    | No           | 0               |

Office flow at `/hiring`. Public apply link at `{slug}.{apex}/apply/{opening-slug}` (`noindex`). Confirm is a link tap, not a text reply. SMS is not part of phase 1. Apply migration `0115`. See `docs/product/hiring-desk.md`.

## Public booking request form (all plans)

| Tier     | `publicBookingRequest` |
| -------- | ---------------------- |
| Starter  | Yes                    |
| Business | Yes                    |
| Pro      | Yes                    |
| Trial    | Yes                    |

Public booking page at `{slug}.{apex}/book` (alias `/request`). Modes: off, quote request (`tenant_marketing_leads`, `source = quote_request`), or instant visit booking. Does **not** unlock marketing CMS (`tenantMarketingSite` stays Business+). Settings → Online booking.

Migration: `0084_public_booking_request.sql`. Product notes: `docs/product/public-booking-request.md`.

## Stop order (all plans)

Suggested stop order for one cleaner's day is `singleCleanerStopOrdering`. It is included on Starter, Business, Pro, and the trial, so those workspaces do not see an upgrade sentence. The office applies it from the schedule day view or the day map. The apply action and the solver both check the flag before the engine runs. Field employees cannot apply it. With `ROUTING_ENGINE_URL` and `ROUTING_ENGINE_TOKEN` the distance is drive time from the self-hosted engine. Without them, or when that call cannot be used, it stays a straight-line estimate. Apply migration `0130_visit_route_sequence.sql` by hand. See `docs/product/stop-order.md` and `infra/routing/README.md`.

Suggest dispatch for the whole day is `multiCleanerDispatch`. Business and Pro include it. Starter and the trial see the upgrade sentence and cannot apply it. Field employees do not see it. Apply migration `0133_apply_cleaner_dispatch.sql` by hand before Apply dispatch. It is not applied to shared dev or production from the branch that adds it. See `docs/product/dispatch.md`.

## Tenant marketing website (Business CMS / Pro unified domain)

| Tier     | `tenantMarketingSite` | `tenantMarketingSiteCustomDomain` | `maxMarketingSitePages` | `maxMarketingSiteServiceAreaPages` |
| -------- | --------------------- | --------------------------------- | ----------------------- | ---------------------------------- |
| Starter  | No                    | No                                | 0                       | 0                                  |
| Business | Yes                   | No                                | 10                      | 2                                  |
| Pro      | Yes                   | Yes (paid)                        | 50                      | 25                                 |
| Trial    | Yes (preview)         | No                                | 2                       | 0                                  |

**Indexing:** Trial workspaces may preview the CMS but pages are **`noindex`** until a paid subscription is active. Paid Business+ pages are indexable when the site is published.

**Business hosting:** Public pages at `https://{slug}.{apex}/site` and `/site/{page-slug}`.

**Pro unified domain:** When `tenant_customer_portal_domains.site_mode = unified`, the custom hostname serves marketing at `/` and the customer portal at `/portal/*`. Existing `portal_only` domains are unchanged until the tenant opts into unified mode in Settings → Website.

Settings: **Website** (`/settings/website`) — CMS page editor, publish toggle, leads inbox, domain setup (Pro).

Migration `0076_tenant_marketing_site.sql`.

## Routing

Routing is included in the plan. It is not a separate purchase. Every capability below has a named flag in `lib/billing/entitlements.ts`. Server actions, the drive-time export, and the solvers check that flag before they run. The schedule and day map show `featureUpgradeMessage` when the flag is off. `/schedule/map` checks `dayMap` before it loads pins. Starter, Business, Pro, and the trial all include the day map, so that page does not show an upgrade sentence today.

| Capability                   | Feature key                 | Starter | Business | Pro | Trial |
| ---------------------------- | --------------------------- | ------- | -------- | --- | ----- |
| Day map                      | `dayMap`                    | Yes     | Yes      | Yes | Yes   |
| Single-cleaner stop ordering | `singleCleanerStopOrdering` | Yes     | Yes      | Yes | Yes   |
| Multi-cleaner dispatch       | `multiCleanerDispatch`      | No      | Yes      | Yes | No    |
| Re-optimization              | `routeReoptimization`       | No      | No       | Yes | No    |
| Multiple start locations     | `multipleStartLocations`    | No      | No       | Yes | No    |
| Drive-time reports           | `driveTimeReports`          | No      | No       | Yes | No    |

Prices stay $39 / $129 / $299. A trial (`status = trialing`) uses `TRIAL_ENTITLEMENTS` even when a legacy `platform_plan` is set, so trial routing matches Starter. `past_due` keeps the paid tier. A canceled or inactive workspace is locked by portal access before these actions run. Stripe `paused` is stored as mapped `active`, so the portal stays open. Routing reads the raw `stripe_subscription_status` and turns off every routing flag while that value is `paused`. The screen says the subscription is paused and links to Billing. Saved home and named start locations are read by the solver only when `multipleStartLocations` is on. Otherwise the day starts at the office, then the first stop, with no return. See `docs/agents/routing-entitlements.md` and `docs/product/pro-routing.md`.

Blocked features use `This feature is included in the <Plan> plan. Upgrade your plan to use it.` Limit errors name the current plan and say to upgrade the plan. There is no add-on SKU, add-on flag, or add-on grant.

## Required API/server-action checks

### 1) Hard gates (feature flags)

Before premium operations run, call `assertFeatureEnabled(planTier, feature)`.

Recommended first checks to implement:

- ~~API integrations / webhooks endpoints -> `fullApiWebhooks`~~ (shipped — see Integrations settings + `/api/v1`)
- analytics/reporting endpoints -> `advancedAnalytics` (Phase 1.5 tenant reports: reconciliation, revenue breakdowns, MRR, employee performance — see `docs/product/tenant-reports.md`)
- forecast endpoints -> `forecasting`
- onboarding concierge flows -> `dedicatedOnboarding`
- multi-location management routes -> `multiLocationControls` (Settings → Locations; schedule filter)
- `/campaigns` routes and campaign send actions -> `campaigns`

### Tenant Reports (implemented — see `docs/product/tenant-reports.md`)

| Reports capability                                                                                | Starter | Business                | Pro                       |
| ------------------------------------------------------------------------------------------------- | ------- | ----------------------- | ------------------------- |
| Hub + Phase 1 core (AR aging, invoice audit, field checks read-only, collections, quote pipeline) | Yes     | Yes                     | Yes                       |
| CSV/PDF export (all implemented report slugs)                                                     | Yes     | Yes                     | Yes                       |
| Phase 1.5 analytics (reconciliation, revenue by customer/service, MRR, employee performance)      | No      | No                      | Yes (`advancedAnalytics`) |
| Sales tax summary                                                                                 | No      | Yes (`salesTaxSummary`) | Yes                       |
| Payroll export report (generic + ADP/Gusto/QBO CSV)                                               | No      | Yes (`payrollExports`)  | Yes                       |
| Cleaner pay report (hours, rates, tips, approve / mark paid)                                      | No      | Yes (`payrollExports`)  | Yes                       |
| Tips & commissions (rules directory)                                                              | No      | Yes (`jobCosting`)      | Yes                       |
| Crew utilization + on-time arrival                                                                | No      | No                      | Yes (`advancedAnalytics`) |
| Cohort / LTV (Phase 3)                                                                            | No      | No                      | Yes (`forecasting`)       |

Enforcement:

- `lib/reports/reportCatalog.ts` — per-report `ReportGate`
- Pages: `app/tenant/reports/*` — `isReportEnabled(tier, slug)` on hub cards and `/reports/[slug]`
- Exports: `isReportEnabled` on `app/api/tenant/reports/export` and `export/pdf`
- **Reports nav stays visible** on all tiers (unlike campaigns); locked reports show upgrade panel → `/billing`
- Cache: `report_runs` via service role (`lib/reports/reportRunCache.ts`, migration `0034_report_runs.sql`)

### Email campaigns (implemented)

See `docs/product/email-campaigns.md`.

- `app/tenant/campaigns/*` — `assertFeatureEnabled(tier, 'campaigns')` on pages and actions
- Before send: `maxCampaignSendsMonthly`, `includedEmailCreditsMonthly`, `maxCampaignAudienceSize`, `maxConcurrentActiveCampaigns`
- Marketing sends only; transactional Resend mail is not metered

### 2) Soft limits (metered caps)

Before creating or triggering resource-heavy actions, call:

`assertLimitNotExceeded(planTier, limitKey, currentValue)`

Current implementation:

- `app/tenant/customers/actions.ts`
  - checks `maxActiveCustomers` before creating a customer
- `app/tenant/campaigns/campaignActions.ts`
  - checks campaign send limits before broadcast send
- `app/admin/tenants/page.tsx`
  - shows plan label + monthly price from canonical entitlement config
- `app/admin/tenants/[slug]/page.tsx`
  - shows per-tenant hard-gated feature list and soft-limit values
- `lib/billing/teamSeats.ts` + employee invite/member actions
  - enforces office/field seat caps before invites, accept, role change, reactivation
- `lib/billing/tenantFeatureGate.ts` + gated routes/actions:
  - `customerPortal` — portal invites (`inviteActions.ts`)
  - `plaidReconciliation` — bank connection UI + Plaid link token
  - `quickbooksSync` — QuickBooks Online one-way sync (Business and Pro, not the trial)
  - `jobCosting` — compensation settings mutations
  - `rolePermissions` — admin/viewer team invites and role changes
  - `proofOfServicePhotos` — visit completion photo uploads (`visitFieldActions.ts`) — all plans
  - `gpsVerifiedCheckIn` — point-in-time check-in location proof (`visitFieldActions.ts`)
  - `invoiceReminderEmail` / `emailVisitReminders` / `emailOnMyWay` / `emailReviewRequest` — Operations toggles + senders
  - `clientVisitRatings` — every plan, including trial. Per-cleaner averages use the quality report, which is also every tier for owners and admins.
  - `publicBookingRequest` — `/book` page + Settings → Online booking
  - `proofOfServicePortalShare` — customer portal completed-visit photos (`app/customer/visits/page.tsx`)

Recurring visit series are not a plan limit. Starter, Business, Pro, and the free trial can keep any number of active `recurring_appointment_rules`. Office create, this-and-future series splits, and repeating instant booking do not count those rows against a cap.

Next checks to add:

- ~~integration connection actions -> `includedIntegrations`~~ (shipped — API keys + webhooks count toward cap)
- SMS review-request campaigns (email `review_ask` template parity)

## Free trial (DB-only)

Workspaces on a **DB-only free trial** (`status=trialing`, `platform_plan IS NULL`, no Stripe subscription) use `TRIAL_ENTITLEMENTS` in `lib/billing/entitlements.ts` — not Starter/Business/Pro limits. All `status=trialing` rows use the trial profile until conversion.

**Stripe Connect is not available during the free trial** — `canAccessStripeConnect` / `requireConnectForOnlinePayments` require `active` or `past_due`. Manual invoicing (cash/check/Zelle) remains available.

See `docs/billing/free-trial-spec.md` for signup, conversion (tier + monthly/yearly on `/billing`), and cron behavior.

## Stripe mapping and fulfillment

- Stripe Price IDs per tier **and interval** (monthly/yearly):
  - `STRIPE_PLATFORM_PRICE_*_MONTHLY` / `STRIPE_PLATFORM_PRICE_*_YEARLY`
  - Legacy fallbacks: `STRIPE_PLATFORM_PRICE_*`, `STRIPE_PLATFORM_PRICE_*_SUBSCRIBE`
- At checkout + webhook sync, map Stripe subscription metadata to
  `tenant_billing_accounts.platform_plan` and `billing_interval`.
- Entitlement resolution: trialing → `TRIAL_ENTITLEMENTS`; active → tier from `platform_plan`.

### Platform Stripe webhook idempotency

- Migration `0008_stripe_webhook_idempotency.sql` adds `public.stripe_webhook_events` (`stripe_event_id` unique).
- `app/api/webhooks/stripe/route.ts` records each event before handling; duplicates return `200` without re-running side effects.
- On handler failure after insert, the row is deleted so Stripe retries can succeed.

### Trial end without a card (no-card checkout)

Checkout uses `payment_method_collection: 'if_required'` and Stripe can end the
subscription when the trial ends without a payment method. Webhook handler
`app/api/webhooks/stripe/route.ts` then:

- sets `tenant_billing_accounts.status` to `canceled`, sets `canceled_at`, clears
  `stripe_subscription_id` (so a later Checkout can attach a new subscription)
- sets `tenants.is_active` to `false`

**Triggers (use all three layers):**

| Layer                 | When it runs                                              | What it does                                                                                                                |
| --------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Stripe webhooks       | Trial ends on a platform subscription; ~3 days before end | `customer.subscription.updated/deleted` syncs status; `customer.subscription.trial_will_end` emails the owner (Resend)      |
| In-app                | Every tenant portal request                               | Header notice chip (`TrialSubscriptionBanner`, `lib/billing/accountNotices.ts`) with the trial countdown and subscribe link |
| Cron safety net       | Daily (`/api/cron/expire-stale-trials`)                   | Expires DB-only trials (`status=trialing`, `trial_ends_at` past, no `stripe_subscription_id`)                               |
| Auto-purge (trials)   | Daily (`/api/cron/purge-unconverted-trials`)              | Hard-deletes never-activated workspaces 30 days after trial end                                                             |
| Auto-purge (canceled) | Daily (`/api/cron/purge-canceled-tenants`)                | Hard-deletes activated workspaces 30 days after `canceled_at`                                                               |

Tenant portal access (`lib/auth/tenantAccess.ts`) blocks normal members when the
workspace is inactive, billing is `canceled`, or the trial end date has passed without
an active subscription (`trial_expired`). Users are redirected to `/billing?subscribe=required`.
Only the **workspace billing hub** (`/billing`) and **owner account settings**
(`/settings/account`, for self-service workspace deletion) stay reachable while suspended.
Customer invoice sub-routes (`/billing/invoices`, etc.) stay locked until subscribed.
Platform admins can still open the tenant for support, and may hard-delete canceled tenants
from the admin tenant detail page.

### Unconverted trial auto-purge (30-day grace)

Workspaces that **never activated** a paid subscription (`tenant_billing_accounts.activated_at`
is null) are hard-deleted **30 days after `trial_ends_at`**. This applies to trial-only
workspaces that never completed Checkout or whose Stripe subscription was canceled at trial end.

| Layer      | When it runs                                                                  | What it does                                                                                                                                          |
| ---------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Daily cron | `/api/cron/purge-unconverted-trials` (07:30 UTC, after `expire-stale-trials`) | Finds `activated_at IS NULL` rows with `trial_ends_at` at least 30 days ago; hard-deletes tenant (DB cascade); best-effort Stripe subscription cancel |
| In-app UX  | Billing page + paused banner + Account settings                               | Countdown to auto-purge date; owner can delete immediately via slug confirmation                                                                      |
| Audit      | Before delete                                                                 | `audit_log_entries` row `tenant.workspace_purged` with reason (`auto_unconverted_trial` or `owner_requested`)                                         |

### Canceled activated workspace auto-purge (30-day grace)

Workspaces that **did activate** a paid subscription and later canceled
(`status = canceled`, `activated_at` set) are hard-deleted **30 days after `canceled_at`**.

| Layer      | When it runs                                        | What it does                                                                                                 |
| ---------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Daily cron | `/api/cron/purge-canceled-tenants` (07:45 UTC)      | Finds activated + canceled rows with `canceled_at` at least 30 days ago; hard-deletes tenant                 |
| Admin UI   | Admin → Tenants → detail (`Delete canceled tenant`) | Platform admin/super_admin may hard-delete immediately when billing status is `canceled` (slug confirmation) |
| In-app UX  | Billing page + paused banner + Account settings     | Countdown to auto-purge date for canceled workspaces; owner can delete immediately                           |
| Audit      | Before delete                                       | `tenant.workspace_purged` with reason `auto_canceled_retention`, `admin_requested`, or `owner_requested`     |

Owner self-delete: **Account → Delete workspace** (`app/tenant/settings/deleteWorkspaceActions.ts`).
Only the workspace **owner** may delete; slug must be typed to confirm. Auth users are not
deleted (they may belong to other workspaces).

Configure two Stripe event destinations (see Connect section below): platform includes `customer.subscription.trial_will_end`.

## Ticket template (implementation-ready)

- Add gate check in `<route-or-action>`
- Resolve plan with `resolveTenantPlanTier(admin, tenantId)`
- Add `assertFeatureEnabled(...)` or `assertLimitNotExceeded(...)`
- Return upgrade-oriented error message on block
- Add tests:
  - Starter blocked where expected
  - Business allowed for mid-tier features
  - Pro allowed for all gates
  - limit reached path returns deterministic error

## Stripe Connect (tenant → customer payments)

**Status (2026-05-12):** MVP shipped. Tenants onboard **Stripe Connect Express** from **`/billing/payment-setup`**. Open invoices (`tenant_invoices`) can launch **Checkout** on the connected account when `tenants.stripe_connect_status = complete`. Webhook handler: `checkout.session.completed` (payment mode, `metadata.kind=tenant_invoice_pay`) and `account.updated` — see `app/api/webhooks/stripe/route.ts` and `lib/stripe/connectWebhookHandlers.ts`.

**Environment**

- `STRIPE_SECRET_KEY` — platform secret (also used to create Express accounts and Checkout on behalf of connected accounts).
- `STRIPE_AUTOMATIC_TAX` — set to `true` to calculate tax on platform plan Checkout and text-pack Checkout. Unset or any other value leaves it off. Dashboard steps: `docs/billing/stripe-tax.md`. This does not tax a cleaning business's invoices to its own customers.
- `STRIPE_WEBHOOK_SECRET` — signing secret for destination scoped to **Your account** → `POST /api/webhooks/stripe` (tenant platform subscriptions).
- `STRIPE_CONNECT_WEBHOOK_SECRET` — signing secret for destination scoped to **Connected accounts** → `POST /api/webhooks/stripe/connect` (invoice pay, customer subs, disputes, payouts). Stripe does not allow both scopes on one destination; register two destinations in the Dashboard.
- Optional `STRIPE_CONNECT_APPLICATION_FEE_BPS` — platform application fee on invoice Checkout (basis points).

**Schema** — migration `0023_tenant_billing_stripe_connect.sql`: `tenant_stripe_connect_accounts`, `tenants.stripe_connect_status`, extended `tenant_invoice_payments`, `tenant_usage_snapshots` (rollup TBD), mirror tables for refunds/disputes/payouts (webhook writers TBD).

**Gates** — `lib/billing/requireConnect.ts` requires (1) a paid platform subscription
(`active` / `past_due` — **not** free trial) and (2) `tenants.stripe_connect_status = complete`.
**New-account velocity** — for 14 days after `activated_at`, Connect Checkout is capped at
3 tenant-wide card charges/checkout starts per 24h and 2 per customer (`lib/billing/connectPaymentVelocity.ts`).
A high-risk flag (`0161`) keeps a tighter cap of 1 and 1 after that window.
Manual **card** entry on invoices is blocked (`recordInvoicePaymentAction`); use **Pay online**
only after Connect completes. The same gate applies to **subscription Checkout** (tenant customer
detail) and **customer portal invoice pay** (`createCustomerInvoicePayCheckoutSessionAction`).
Free-trial workspaces cannot start Connect onboarding (`startStripeConnectOnboardingAction`).
