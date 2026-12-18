# Hiring shadow record

Phase 2 of the hiring desk. A field opening whose interview kind is `paid_shadow` can store one shadow on the applicant. The office edits it on `/hiring` for someone who is holding a time, confirmed, showed, hired, or a no-show.

## Data

Migration `0157_hiring_shadow_records.sql` adds `tenant_hiring_shadows`. Do not apply it from an agent. `0156_saved_payment_methods.sql` is saved cards and is not this file. `0155_campaign_scheduled_status.sql` is scheduled campaign status and is unrelated.

One row per application. Columns: optional visit in the same workspace, accompanying member, office-written `meeting_text`, `customer_site`, `background_check_attested_at` and `background_check_attested_by`, agreed duration and `agreed_pay_cents`, and outcome (`pending`, `completed`, `applicant_no_show`, `company_canceled`). A recorded outcome cannot return to `pending`.

`enforce_hiring_shadow_scope` is security definer with `search_path` pinned to `public`. It rejects a visit, slot, application, or member from another workspace, an opening that is not a field paid shadow, a meeting point that equals the visit property's `address_line1`, and a return to `pending`. The app also refuses that address copy in `resolveShadowMeetingText`. The address is never written into `meeting_text`.

RLS is enabled and forced. Authenticated can select when `can_read_hiring_desk` is true (owner, admin, `hiring.view`, `hiring.manage`, or platform staff with a live support session). Authenticated cannot insert, update, or delete. `anon` and `public` have no grants. The office action uses the service role after `hiring.manage`, still filtered by `tenant_id`. Triggers run for that role, so a cross-tenant id cannot be stored. `user_metadata` is not read.

Until `0157` is applied, the shadow form says the database update is required. Hand-written rows in `lib/supabase/database.types.ts` match the table. Regenerate with `npm run db:types` only after `0157` is applied.

## What it does not do

The applicant is not inserted into `tenant_scheduled_visit_assignees` and does not become a member. Agreed pay is not read by `lib/reports/cleanerPayReport.ts`. There is no Checkr client, no consumer report, and no visit-page note. The lead's visit page does not show the applicant's phone or email.
