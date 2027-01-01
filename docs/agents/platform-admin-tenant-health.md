# Platform admin tenant health

Founder console health view. No migration. Do not change a tenant's billing or trial status from this work.

## Decisions

- Overdue trials are flagged on the founder dashboard. `expireStaleDbOnlyTrials` is unchanged.
- MRR and the paying count use `monthlyRecurringCentsForAccount`: `active`, no `admin_granted_at`, a Stripe subscription id, and not an unpaid or still-open founding offer.
- Admin grants show **Free (admin grant)** on the tenant list, tenant detail, and accounting list.
- Pipeline **Granted** is a display label from `admin_granted_at`. `platform_sales_leads.stage` still cannot store `granted` without a migration. Granting a plan writes a sales activity note. Existing grants still stored as `trial` are listed on `/pipeline` for review and are not updated.
- Tenant detail reads memberships, profiles, Auth last sign-in, audit rows, and support actions with the service role after `requirePlatformAdmin`.
- Audit log labels live in `lib/admin/auditLogDisplay.ts`. Support session **Open** uses `supportSessionClockOpen` and `supportConsentGrantIsLive`. Access rules are unchanged.

## Files

- `lib/admin/platformStats.ts`, `app/admin/page.tsx`, `app/admin/accounting/page.tsx`
- `app/admin/tenants/page.tsx`, `app/admin/tenants/[slug]/page.tsx`, `lib/admin/loadAdminTenantHealth.ts`
- `app/admin/pipeline/page.tsx`, `lib/admin/loadGrantedPipelineLeads.ts`, `lib/admin/grantTenantSubscriptionAction.ts`
- `app/admin/audit/page.tsx`, `app/admin/audit/SupportSessionAudit.tsx`

## Pitfalls

- Tenant user lists page at 25. Granted-label lookups chunk `.in()` ids and surface errors. Overdue trials stop at 50. A founding-offers read failure hides MRR instead of counting those workspaces.
- Do not auto-close overdue trials.
- Do not add a `granted` pipeline stage without a CHECK migration.
- Do not treat a missing `ended_at` as Open after the one-hour session clock.
- Sales users can open `/pipeline`. The Granted label reads billing with the service role after portal access, same as other pipeline loaders.
