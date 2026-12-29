# Implementation status summary

> **Current matrix:** [`docs/product/feature-roadmap.md`](./feature-roadmap.md) is the scannable feature status (shipped, partial, and planned). Use that file. This page is narrative history.

**Last updated:** 2026-12-29  
**Branch:** `dev`

Portal hosts match one label under the apex. `admin.evil.<apex>` and `admin.<apex>.evil.com` are not the admin portal, and post-login `next` values that leave the destination host are dropped. See `docs/security/iam-architecture.md`.

**Latest polish:** Owners and admins can import employees at `/employees/import` from a CSV, a schedule export, or names already stored on imported visits. Preview shows new people, existing matches, duplicates, invalid rows, invite count, and field seats. Confirm sends field-employee invites through the existing invite flow. Re-upload sends no new invites. `/employees/import/assign` matches each imported cleaner value and assigns future unassigned visits immediately for active cleaners, or when invited cleaners accept. Assignment sends no email, SMS, or webhooks. Apply migration **`0182`** by hand. See `docs/product/tenant-employee-import.md` and `docs/agents/employee-csv-import.md`. Owners and admins can import upcoming visits and recurring series at `/schedule/import` from a Jobber Visits report, a Jobber Recurring jobs report, a Housecall Pro jobs CSV, or a mapped spreadsheet. Preview lists creates, skips, unmatched customers, and duplicates. Import matches existing customers, does not send email, SMS, or webhooks, and a re-upload creates nothing. Reminders stay off unless the office turns them on. Apply migration **`0181`** by hand. See `docs/product/tenant-schedule-import.md` and `docs/agents/schedule-csv-import.md`. Recurring visit series are no longer capped by plan. Starter, Business, Pro, and the free trial can keep any number of active series. `/schedule/recurring` no longer shows an automation usage line, and the pricing comparison table no longer lists a recurring-rule cap. The nightly materializer pages every active rule and batches related reads and inserts, so more than 1,000 series still generate visits. No migration. See `docs/agents/recurring-visit-materialize.md`. `/book` shows a confirmation summary after a quote request, required fields are marked, and leads show the street address with **Create quote**. Quote create reuses an existing customer email, saves a draft when consultation blocks send, and the sent quote page can copy the customer link. Customer invoice detail lists line items and due date, and hides promotions when online payment is unavailable. See `docs/agents/booking-to-payment-ux.md`. Customer overview no longer shows the raw customer UUID. Checklist preview lists service types that have items and collapses empty combinations. QuickBooks connection metadata is labeled rows. The billing **Online payments** card separates the label from the Connect status. The portal header host uses the workspace text color. See `docs/agents/app-ui-polish.md`. The office schedule header keeps **New appointment**, **Day map**, and **Fill schedule**, and puts the other schedule links under **More**. Day-view routing helpers and **Review miles** sit in a collapsed strip above the calendar. The quotes board places a sent quote in **Expired** when `valid_until` has passed. **Back** is hidden on the first New quote step. See `docs/product/office-schedule.md`, `docs/product/quote-pipeline-stages.md`, and `docs/agents/schedule-quotes-ux-polish.md`. Scheduling start and end date fields use the workspace text color so native date controls stay readable in light and dark theme. See `docs/product/office-schedule.md`. The public marketing footer groups links into Product, Solutions, Resources, and Trust & security. The left brand column has the logo, a trial button, a sign-in link, and an “As featured on” row with the iTechGuides badge at 200×40 and a same-height text pill linking to G2 reviews. The bottom bar puts the copyright and Casper address on one line at the left, and Privacy Policy, Terms of Service, and SMS Terms at the right. See `docs/product/marketing-footer.md` and `docs/product/marketing-review-badges.md`. The New Business Launch Program (name in `NEW_BUSINESS_LAUNCH_PROGRAM_NAME`) adds a public page at `/programs/new-business-launch`, an application form, Official Rules, platform-admin review, a six-month Starter coupon, and an impact CSV. Apply migration **`0147`** by hand. The terms page is the Official Rules for a skill-based award. See `docs/product/new-business-launch-program.md`. An assigned field employee can choose **I can't take this visit**. That removes only that person. The visit stays scheduled, and the office gets one email with the window in the workspace timezone. A failed send does not put them back on the visit. No new migration. See `docs/product/cleaner-schedule-email.md`. Editing a repeating visit from the schedule asks "This visit only" or "This and future visits." One visit stays an exception. This and future ends the old series before that visit and starts a new series, without rewriting completed or invoiced visits. No new migration. See `docs/product/recurring-series-email.md`. Approving a customer reschedule request names the previous and new visit window in the workspace timezone. Cancelling one date on a series names that full window the same way. No new migration. The local stack seeds `qa-paused`, a synthetic Pro workspace with mapped `active` and raw `stripe_subscription_status = paused`. Authenticated Playwright signs in there, checks that routing is locked with the paused sentence, and checks that **Manage plan in Stripe** is on `/billing` without submitting it. No new migration and no Stripe call. Changing one office visit's time, deleting a visit that is not part of a series, and moving one series occurrence each send one customer email. A save that does not change the start or end does not send. Owners and admins only. No new migration. See `docs/product/recurring-series-email.md`. The office one-off visit, a repeating instant booking, a single skipped series date, an hour-change decision, and a cleaner cancelling their own time off each send one email. Concurrent saves of the same series share one primary key inside a two-minute window, so only one row and one email are created. No new migration. A customer gets one email when a repeating visit series is created, changed (frequency, time, or cleaner), or cancelled. Generated occurrences are not emailed. A time-off decision emails the person who asked. No new migration. See `docs/product/recurring-series-email.md` and `docs/product/time-off-notifications.md`. Suggest dispatch respects each cleaner’s max jobs per day from the scheduling profile. Jobs that stay on that cleaner count toward the cap. A blank cap is the only no-limit value. The employee form rejects any other value that is not a whole number from 1 to 20. A team visit counts for every assignee, and the suggestion says so when that fills the cap. Visits that do not fit stay unassigned, with a count and the reason. Apply checks the cap again before it saves. No new migration. A paused Stripe subscription keeps portal access and locks day map, stop order, dispatch, re-optimize, start locations, and drive time. The screen says the subscription is paused and links to Billing. The trial still has the day map and one-cleaner stop order. The raw status is the column from migration `0132`; this change does not add a migration. `past_due` keeps the paid plan. The local stack seeds `qa-trial` (`trialing`) and `qa-past-due` (Pro, `past_due`). A start-location save note stays on the place that was just submitted. Opening Edit on another place does not show that note. The office can edit a saved start place's name and address. A changed address is looked up again. If that lookup fails, the place stays as it was. The membership check answers only for an office of that workspace. Cleaners who already use that place keep it. Migration **`0135`** stops an office write that names someone who is not an active member. This change does not apply `0135`. `0134` is already on shared dev and production and is not edited. See `docs/product/pro-routing.md`. Pro includes re-optimize, extra start and end places, and a drive-time report built from the miles saved at Apply. Starter, Business, and the trial see the upgrade sentence. Field employees do not see another cleaner's home. Nothing applies itself. Apply migration **`0134`** by hand. See `docs/product/pro-routing.md`. A cleaner gets one Resend email when their assignments change (dispatch Apply, stop order, manual crew or time edits, a deleted visit, Fill schedule, an accepted quote that assigns them, or a confirmed instant booking). The note lists what changed and the updated day in the workspace timezone, with a link to `/schedule?date=…&view=day&employee=me` on the tenant host. The person who saved is skipped when nobody else's day changed. Inactive members and members with no login email are skipped. The save does not wait on the send and does not fail if mail fails. `OUTBOUND_SUPPRESSED=1` does not open a socket. No new migration. See `docs/product/cleaner-schedule-email.md`. Schedule → day view and Schedule → Day map can suggest a dispatch for the whole day on Business and Pro. The office reviews the cleaner lists and applies them in one step. Starter and the trial see the upgrade sentence. Field employees do not see it. Apply emails the cleaners whose day changed and does not send SMS. Apply migrations **`0130`** and **`0133`** by hand. See `docs/product/dispatch.md`. Member deactivation, reactivation, and role changes recompute `current_tenant_id` and `tenant_role` from active memberships and retry when a concurrent Auth write wins. GoTrue merges `app_metadata`, so a clear sends JSON null. No new migration. See `docs/agents/tenant-claim-sync-race.md`. Text packs are the only prepaid extra: 1,000 SMS segments for $15 or 2,500 for $35, used after the monthly allowance, carried until used, and credited from the Stripe webhook. Business can text job applicants up to 100 segments a month. Pro applicant texts use the Pro allowance. Customer texting stays on Pro. Texting and pack purchases require `tenant_billing_accounts.status = active`. Apply migration **`0131`** by hand. Schedule → day view and Schedule → Day map can suggest a stop order for one cleaner. With `ROUTING_ENGINE_URL` and `ROUTING_ENGINE_TOKEN` the suggestion uses the self-hosted Valhalla and VROOM engine and shows drive time and miles. When those are unset, or the engine is suppressed, slow, or down, the same screen shows the straight-line estimate. Apply saves `route_sequence` when migration **`0130`** is applied. Until then the schedule still loads and Apply stays off. Visits without a map point stay off the route and use the day map's reason text. Owner and admin only. Stop order is included on every plan, so this screen is not gated. Apply migration **`0130`** by hand. See `docs/product/stop-order.md` and `infra/routing/README.md`. Schedule → Day map (`/schedule/map`) shows one day's visits as pins colored by the assigned cleaner. Visits with no map point are listed with the geocode reason. Tiles come from MapLibre and `NEXT_PUBLIC_MAP_STYLE_URL` (blank uses OpenFreeMap). Field employees do not get this page. No new migration. See `docs/product/day-map.md`. Public booking has three modes — off, request only, and instant. Existing workspaces stay on request only unless the form was already turned off, which becomes off. Instant booking creates a real visit from crew availability only after a deposit or a saved card. With both off, `/book` takes a quote request. One email can hold one time. Cloudflare Turnstile runs when both Turnstile env vars are set. Apply migration **`0119`**. See `docs/product/instant-online-booking.md`. A confirmed mileage day needs no office approval while reimbursement is off. From Review miles, a person downloads that calendar year as CSV or PDF, one line per drive with the odometer when it was entered. Suggested driving miles come from Mapricot when `MAPRICOT_API_KEY` is set. A pair this company has already confirmed is reused and is not looked up again. Field employees and admins confirm a day of miles from the schedule. Reimbursement and odometer readings stay off until Settings → Operations turns them on. A company van keeps miles and pays nothing. Apply migration **`0118`**. See `docs/product/mileage-tracking.md`. A customer subscription can include a fixed number of cleans per charge. A paid Stripe invoice opens that coverage, visit completion skips a second invoice for those cleans, and a failed or paused charge shows on the schedule. Apply migration **`0117`**. See `docs/product/subscription-visit-coverage.md`. The tenant Messages inbox is a card with a segmented filter, customer initials on each conversation, and an empty state that matches the open, closed, or all filter. A thread that still needs a reply is marked Needs reply. The notification prompt uses a button. Founder support shares that inbox stylesheet, so ticket rows stay a vertical stack inside the same list button. See `docs/product/customer-support-messaging.md`. Platform admins can set a workspace to an active Starter, Business, or Pro plan from Admin → Tenants without Stripe Checkout, and return it to the free trial so Checkout works again. A workspace with a Stripe subscription is unchanged. Apply migration **`0116`**. See `docs/billing/free-trial-spec.md`. The hiring opening page shows an applicant path — waiting, hold sent, confirmed, showed, hired — with a count on each step, and lists people who left that path only when someone is there. Applicants and published interview times share the main column as tabs. The application link and the form to add a time sit beside that column. Pay and questions stay inside a Role section. Hiring desk phase 1 lets a Business or Pro company publish interview slots, screen applicants, and hire into the existing team invite. Apply migration **`0115`**. See `docs/product/hiring-desk.md`. Outbound email uses the cleaning company’s logo, color, and address when the message is from that company, and the Clean Scheduler mark when the message is from the product. See `docs/product/email-branding.md`. A field employee saves a home address from inside Home. Settings → Operations can require an admin to approve a field employee's hour change before the schedule uses it, or turn off self-service hours entirely. Pending changes are reviewed at Schedule → Hour changes. Apply migration **`0114`**. A field employee can read experience, daily limits, skills, and places on Account. An owner or admin sets those, and sets who should be paired. Pairing stays off the field employee account. Fill schedule keeps a crew it has already chosen when the drive time is a fraction of a minute, and saves that start at the nearest minute. A pair starts when the later person can arrive, instead of leaving the visit open because the first minute only fits one of them. Fill schedule assigns the cleaners who can reach a job and leaves the visit short-staffed when the rest live too far away, instead of assigning nobody. The visit's assign list marks those far cleaners as too far from the location. Accepting a quote looks up a map point for that service location before anyone is scheduled, and Fill schedule does the same lookup before it assigns a crew. A location added on the quote is geocoded when the quote is saved. An open quotes board moves a card into Accepted or Declined as soon as the customer responds, and the open quote page refreshes with it. Apply migration **`0113`**. Each customer invoice keeps the service location it bills. Apply migration **`0112`**. The location is copied from the visit or quote, or from the customer's only property, and it shows on the invoice list. Customer invoices are separate cards on the page background. Page controls appear only when a second page exists, with space above them. A search box filters by invoice number, customer name, email, phone, property address, status, or amount. Today on the dashboard lists a job only while it is still scheduled. A day that is already finished stays off that list, and the jobs chart keeps the completed count. The global 404 stylesheet is part of the main CSS, so the browser no longer warns that it was preloaded and never used. Saving a job type’s schedule role as Standard keeps Standard. Trial, plan-limit, and card-payment reminders sit in one header chip instead of stacked bars. The chip shows the most urgent item, and a count opens the rest. A paused workspace and a staff masquerade session still use a full-width bar. Fill schedule keeps a biweekly clean off the day of an initial deep clean at the same street, even when the deep clean is renamed or stored on a second property record. A biweekly clean starts two weeks after that initial clean. Settings → Job types lists each property type on its own row. The closed row shows duration, minimum crew, and schedule role; opening it edits those fields and the checklists. Job types have a minimum crew. Deep cleaning starts at 2 people, and the day planner uses the higher of that minimum and the location’s crew size. Apply migration **`0111`**. Fill schedule shows the street on each visit and on anything left off, and a recurring clean follows that property's own last visit. Another property no longer makes a biweekly house look like it is not due. On Scheduling logic, the starting point you click stays filled in and a note confirms the weights below updated. Customers can open **Properties** in the portal to read the locations on their account and request another. A request creates the location and starts a consultation for that address: the office dashboard and the customer record ask to schedule the walkthrough, and a quote for that location waits until the consultation is complete when consultations are required before quotes. Apply migration **`0110`**. A home, service location, or business address with no map point is tagged in the office. When the lookup found no match, the service location says **Couldn't locate this address**. Older rows can still name a Google key error, a limit, an address outside the US, or a short address. Apply migration **`0129`** for geocode status, source, accuracy, and timestamp on service locations. See `docs/product/address-geocoding.md`. Apply migration **`0109`** for the earlier reason column. Saving a service location stores the address first, then looks the point up with the US Census geocoder. Geocodio runs only when `GEOCODIO_API_KEY` is set and Census misses. An unchanged address keeps its saved point and does not call the geocoder again. A failed lookup does not block the save. Fill schedule prefers a field employee who lives in the job’s town over one who lives in another state, using the saved city, state, and postal code when map coordinates are missing. A field employee’s Account page is one column of sections — name, hours, scheduling limits, skills, places, teammates, home, sign-in, appearance, and workspace — each closed to a one-line summary until opened. The tenant dashboard draws donut charts under the numbers: quotes by status, money collected in the last 30 days next to what is still outstanding, and today's jobs split into scheduled and completed when there are visits. A chart stays off the page when every slice is zero. The tenant dashboard shows quotes, jobs, invoices, revenue, and customers in one strip. Desktop keeps them in a single row, tablet puts money on a second row, and the phone stacks one figure per row. Today stays a short list and appears only when something needs attention. Office scheduling preferences on a customer use the same day buttons and time choices, grouped into sections that stay collapsed until opened. Customer portal Settings shows visit days as a week of buttons and time of day as choices, and the saved time stays selected. Custom scheduling for one service location lives inside that location and stays hidden until its checkbox is on. Customer scheduling preferences stay on the customer. Crew size lives on each service location. Consultations ask for it on every property type, and quotes collect it beside the priced lines. Saving either one writes the number onto that location, and the day planner assigns that many people. Apply migration **`0108`**. See `docs/product/schedule-optimizer.md` and `docs/product/quotes-line-items.md`. Fill schedule assigns crew to a visit whose preferred start was clipped to the end of the workday, when those people are free at the time already on the visit. Owners and admins can opt out of jobs, consultations, or both. Apply migration **`0107`**. Checking both hides availability and the scheduling profile. Checking only jobs leaves a shorter consultation profile. See `docs/product/schedule-optimizer.md`. Customers can set preferred days and a time of day (morning, afternoon, or evening) in portal Settings, and the office can set the same fields on the customer record. Fill schedule aims for those days inside the usual gap and uses that time of day when no tighter arrival window is saved. Apply migration **`0106`**. See `docs/product/schedule-optimizer.md`. Portal messages show the person who sent each reply, appear in the thread as soon as you send them (⌘/Ctrl + Enter also sends), notify the other side while they are signed in, and email the customer when staff replies. Apply migration **`0105`** for sender names. See `docs/product/customer-support-messaging.md`. Fill schedule places accepted quotes across a day, week, month, or date range at the customer's cadence, books consultations for new website leads, leaves a completed one-time job off the left-off list, and starts recurring cleans one full cycle after an initial one-time clean. Scheduling those visits opens a live status screen, finishes with a summary of what was placed, and can undo that run while the visits are still scheduled. Crew still comes from Scheduling logic.

Hosted dev checks live in `docs/ops/hosted-dev-tests.md`. `npm run test:hosted-dev` is the read-only smoke for `dev.cleanscheduler.com`. Authenticated reads and cross-tenant RLS stay opt-in. Writes, payments, refunds, bank linking, sends, and cron batches stay blocked until the dev deployment reports `outboundSuppressed: true`. That switch is `OUTBOUND_SUPPRESSED=1` on the Vercel dev environment only. See `docs/ops/outbound-suppression.md`. Smoke runs for a successful Vercel deployment whose GitHub environment name is exactly `dev`. QA secrets are not repository secrets. They belong on the `hosted-dev-isolated` Actions environment, and that environment's deployment branch policy must allow only `main`. A condition inside the workflow file is not the secret boundary, because `deployment_status` executes the file from the deployed `dev` commit. `HOSTED_DEV_ISOLATED` stays unset. The isolated job also reads the repository variable `HOSTED_DEV_BOOKING_URL` and the environment secret `QA_DEV_DATABASE_URL`. Direct SQL connects only to the dev Supabase project `khodybakkdpheqkoycgi`. The `psql` child drops inherited libpq `PG*` variables, including `PGHOSTADDR` and `PGSERVICE`, and does not keep `PGCONNECT_TIMEOUT`. The residential customer mutation looks for the directory row named `View {marker}`. The customer list renders that name twice, and an exact text match hits both. The workflow file and the isolated suite run from `main`, so this isolated behavior starts only after that port.

Use this file as the handoff snapshot for new AI sessions. Detailed specs live under `docs/product/`; YAML todos live in `.cursor/docs/plan/implementation-plan.md`.

---

## Where we are

**v1.0.0** is in PROD. **Release 1.1.0** work continues in parallel.

**Starter competitive pack (2026-07-15):**

- GPS-verified check-in on all plans (`0082`)
- Email overdue invoice + visit reminders on all plans; SMS stays Pro (`0083`, `/api/cron/visit-reminders`)
- Lite public booking request at `{slug}/book` (`0084`, `publicBookingRequest`)
- Proof-of-service photos on all plans (portal share stays Pro)
- On-my-way + post-visit review-request emails (`0085`); Starter seats 2 office / 6 field
- Visit checklists, guest invoice pay, richer `/book`, crew Today CTAs (`0086`)
- Consultation checklists per service type + consultation notes → property site notes (`0087`)
- Service zones for CRM geography on properties; directory filter/search (`0088`)

**GPS-verified check-in (MVP)** — one-shot browser location on visit check-in; office sees proof on visit detail. Not live fleet tracking.

**Bucket B — Phase 2** is **code-complete** on `feat/bucket-b-phase2`. All four slices (B1–B4) are implemented, typecheck/lint/test/build pass, and migrations **0073 → 0074 → 0075** must be applied in order on each Supabase environment.

### Uncommitted work (local only — code-complete, pre-ship checks pass)

| Change                                  | Purpose                                          |
| --------------------------------------- | ------------------------------------------------ |
| `lib/tenant/permissionAreas.ts` + tests | Group permissions by product area for Roles UI   |
| `TenantRolesSettingsPanel.tsx` + SCSS   | Area summaries (browse) + preset controls (edit) |
| Product + plan docs                     | Synced custom-roles UX and backlog snapshot      |

`0074` trigger disable during backfill (fix `QUOTE_EXPIRED_IMMUTABLE`) is already in the committed migration.

---

## Bucket B — shipped features

### B1 — Platform support ticketing (`0073`)

| Surface                | Route                              |
| ---------------------- | ---------------------------------- |
| Founder inbox          | `/support`                         |
| Tenant ticket creation | `/settings/support`                |
| Tenant detail card     | Admin tenant page — recent tickets |

**Doc:** `docs/product/platform-support-tickets.md`

### B2 — Custom quote pipeline stages (`0074`)

- Per-tenant Kanban columns in `tenant_quote_pipeline_stages`
- Quotes board refactored to stage-based columns
- Settings at `/settings/quotes-pipeline`
- Gated by Pro+ `kanbanCustomization` entitlement

**Doc:** `docs/product/quote-pipeline-stages.md`  
**Note:** `on_enter_status` is set from `/settings/quotes-pipeline` for custom stages. See `docs/product/quote-pipeline-stages.md`.

### B3 — Custom roles + permissions (`0075`)

- `tenant_roles`, `tenant_role_permissions`, `tenant_memberships.role_id`
- CRUD at `/settings/roles` (Business+ `rolePermissions`)
- Permission enforcement wired in team, quotes, messages, nav, billing actions
- **UX refresh (uncommitted, ready to commit):** area-based summaries via `lib/tenant/permissionAreas.ts` — users see “Quotes · View only” instead of raw keys like `quotes.view`; two-tier areas use No access / View only / Full access presets; Team and Settings use expandable capability checklists

**Doc:** `docs/product/custom-roles-permissions.md`

### B4 — Accounting MVP

| Surface               | Route                  |
| --------------------- | ---------------------- |
| Founder summary + CSV | `/accounting` (admin)  |
| Tenant summary + CSV  | `/accounting` (tenant) |

**Doc:** `docs/product/founder-accounting.md`

---

## Migrations to apply

Apply in sequence on DEV then PROD:

1. `0073_platform_support_tickets.sql`
2. `0074_quote_pipeline_stages.sql` — disables expired-quote trigger during backfill
3. `0075_tenant_custom_roles.sql`

Regenerate `lib/supabase/database.types.ts` from the linked project after apply if preferred over manual edits.

---

## Implementation plan todo status (Phase 2)

| Todo ID                | Status        | Notes                                                              |
| ---------------------- | ------------- | ------------------------------------------------------------------ |
| `phase2Tickets`        | **completed** | Platform support tickets (0073)                                    |
| `phase2KanbanRoles`    | **completed** | Pipeline stages (0074) + custom roles (0075) + area-based roles UI |
| `phase2Accounting`     | **completed** | Founder + tenant accounting                                        |
| `phase2Twilio`         | **cancelled** | sent.dm transactional SMS only                                     |
| `phase2PlaidZelle`     | in_progress   | Code shipped; prod keys + QA remain                                |
| `phase2PayrollExports` | **completed** | Reports + compensation rules                                       |

---

## What's next (prioritized backlog)

See `docs/product/implementation-backlog-snapshot.md` for the living backlog. Top items:

1. **Commit + PR** — merge `feat/bucket-b-phase2` → `dev` after review
2. **Apply migrations** 0073–0075 on linked Supabase projects
3. **Plaid prod keys** + bank reports when link active
4. **Tenant customer CSV import** — shipped at `/customers/import` (Jobber, Housecall Pro, ZenMaid confirmed columns, generic map). See `docs/product/tenant-customer-import.md` and `docs/agents/customer-csv-import.md`.
5. **Customer email** when provider replies (messaging follow-up)
6. **Founder email** on new platform support ticket
7. Platform plan catalog stays in code (`lib/billing/entitlements.ts`). Features are Starter, Business, or Pro. Text packs are the only prepaid extra. Do not add another checkout extra, and do not call text packs add-ons.
8. **pgsodium / Vault** column encryption
9. RLS CI (pg_tap, ephemeral DB), Playwright in CI, Sentry sourcemaps
10. Phase 3: masquerade polish, PWA, campaign scheduled sends

---

## Key product docs

| Topic                    | Path                                              |
| ------------------------ | ------------------------------------------------- |
| Master plan (YAML todos) | `.cursor/docs/plan/implementation-plan.md`        |
| Backlog snapshot         | `docs/product/implementation-backlog-snapshot.md` |
| Platform support tickets | `docs/product/platform-support-tickets.md`        |
| Quote pipeline stages    | `docs/product/quote-pipeline-stages.md`           |
| Custom roles             | `docs/product/custom-roles-permissions.md`        |
| Accounting               | `docs/product/founder-accounting.md`              |
| Platform outreach        | `docs/product/platform-outreach.md`               |
| Customer messaging       | `docs/product/customer-support-messaging.md`      |
| Tenant reports           | `docs/product/tenant-reports.md`                  |
| Service zones            | `docs/product/service-zones.md`                   |
| Scheduling logic         | `docs/product/schedule-optimizer.md`              |
| Job notes and job types  | `docs/product/job-notes-and-job-types.md`         |
| Time off notifications   | `docs/product/time-off-notifications.md`          |
| Sign-in passkeys and 2FA | `docs/product/sign-in-passkeys-and-mfa.md`        |
| Tenant customer import   | `docs/product/tenant-customer-import.md`          |
| Latency plan             | `docs/performance/interaction-latency-plan.md`    |

---

## Pre-ship checklist (last verified)

```bash
npm run format
npm run lint
npm run lint:styles
npm run typecheck
npm test
npm run build
```

All passed on 2026-06-08 after the roles UI refresh (including `lint:styles` fix for `.srOnly` mixin).
