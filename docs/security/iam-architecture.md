# IAM Architecture

**Last updated:** November 18, 2026

## Identity types

| Type           | Store                                    | Used for                                         |
| -------------- | ---------------------------------------- | ------------------------------------------------ |
| Platform user  | Supabase Auth `app_metadata.app_role`    | Founder admin, sales closer, cross-portal access |
| Tenant member  | `tenant_memberships` + JWT `tenant_role` | Workspace operations portal                      |
| Customer user  | Supabase Auth + `customer_identities`    | Branded customer portal                          |
| Machine (API)  | `tenant_api_keys` (hashed)               | Tenant REST API (Pro plan)                       |
| Machine (cron) | `CRON_SECRET` env                        | Scheduled maintenance routes                     |

## Host classification

Portal identity is one label directly under the apex (`admin.example.com`), shared by `proxy.ts`, `lib/portal.ts`, SEO host classification, the theme script, and post-login routing (`platformHostLabel`). `admin.evil.example.com` and `admin.example.com.evil.com` are not the admin host. Password sign-in keeps a `next` path only when `sanitizeAuthenticationNext` accepts it, and `resolvePostLoginDestination` does not follow that path onto a different host. The auth cookie domain is not widened. `user_metadata` is not a source for authorization.

## Authentication flow

1. User signs in via Supabase Auth (password, passkey, or Google OAuth). A passkey is checked by Clean Scheduler, then a Supabase session is issued.
2. Middleware refreshes session cookies on each request.
3. Portal layout calls `requirePortalAccess` and `requireTenantPortalAccess`.
4. Tenant workspaces enforce `tenant_operational_settings` passkey and 2FA policy (`lib/auth/enforceTenantAuthPolicy.ts`).
5. Server actions enforce role and feature gates before mutations.

## Authorization layers

1. **Middleware** — session presence for protected portals.
2. **Portal guards** — `lib/auth/portalAccess.ts`, `lib/auth/tenantAccess.ts`.
3. **Role helpers** — `lib/auth/tenantRoleAccess.ts`, `lib/tenant/employeePermissions.ts`.
4. **Postgres RLS** — `has_tenant_membership()`, `is_platform_admin()`, `has_live_support_session()` in migrations. `has_tenant_membership(uuid)` is `security definer` with `search_path = public` (`0125_tenant_membership_rls_helpers.sql`). It is still true only when `auth.uid()` has an active row in `tenant_memberships` for that tenant. `authenticated` is not granted `SELECT` on `tenant_memberships`; the membership read policy calls the helper, so a table grant would recurse. `is_platform_admin()` and `current_app_role()` only read the JWT and stay invoker. `has_live_support_session(uuid)` (`0126_support_session_tenant_rls.sql`) is stable, security definer, and `search_path = public`. It is true only when `auth.uid()` has an open `masquerade_sessions` row for that tenant, `started_at` is not more than 60 seconds in the future, and the row is inside the one-hour TTL. From `0158_masquerade_consent_audit.sql`, that row must also point at an unrevoked, unexpired `tenant_support_access_grants` row for the same tenant. The one-hour session TTL is unchanged. Tenant-scoped policies require that session in addition to `is_platform_admin()`. Platform console tables (the tenant list, audit log, marketing inquiries, platform support, SEO tasks, rate-limit buckets, and `user_profiles`) stay on `is_platform_admin()` alone. The admin console reads them with the service role. `can_read_hiring_desk(uuid)` is definer for the same reason as membership: hiring tables are readable by `authenticated`. Its membership and permission branch is unchanged. Its platform-admin branch also requires a live support session. Staff cannot insert or update `masquerade_sessions` with their own JWT. Job type and booking offer writes (`tenant_service_templates`, `tenant_instant_booking_offers`) require `is_tenant_office_member` or a live support session (`0184_job_type_booking_offer_write_rls.sql`). Member reads on those tables are unchanged. Quote, quote line, invoice, payment, service zone, booking zone coverage, and operational settings writes use the same office-or-support rule (`0186_quote_invoice_settings_write_rls.sql`). Member reads stay the same, including customer invoice and payment reads. App writes of those tables already use the service role after the matching permission check.
5. **Feature entitlements** — plan tier gates in `lib/billing/tenantFeatureGate.ts`.

## JWT claims (app_metadata)

- `app_role` — platform role (`super_admin`, `admin`, `sales`, `employee`, `customer`)
- `tenant_role` — workspace role hint (`owner`, `admin`, `employee`, `viewer`)
- `current_tenant_id` — active workspace context
- `masquerade_target_tenant_id` — support masquerade target

`admin` and `super_admin` are platform staff only. Trial owners, invited tenant admins, and other workspace members are stored as `employee`. Their authority is `tenant_memberships.role`. A platform admin does not open a workspace they are not a member of unless `app_metadata.masquerade_target_tenant_id` is that tenant. Direct table reads of that tenant's rows also require a live `masquerade_sessions` row. Entering the tenant host uses a one-time hashed handoff (`masquerade.handoff`); the auth cookie domain is not widened. `user_metadata` is not a source for `app_role`, `tenant_role`, `current_tenant_id`, or the masquerade target. `extractClaims` reads those four fields from `app_metadata` only. Post-login routing prefers the active `tenant_memberships` row for the current host, then `app_metadata.current_tenant_id` when that id is one of the user's memberships. Postgres `current_tenant_id()` and `current_app_role()` already read `auth.jwt() -> app_metadata` only. `user_profiles.app_role` is a server-written copy of the Auth claim. It is not a source for platform identity. A signed-in user may update display name and photo columns on their own profile. They cannot update `app_role`, `user_id`, or `created_at` (`0124_user_profiles_privileged_columns.sql`).

Tenant claims are recomputed from active `tenant_memberships` by `lib/auth/syncTenantClaimsFromMemberships.ts` on role changes, deactivation, and reactivation. Each attempt reads those rows and Auth `app_metadata`, then patches only `current_tenant_id` and `tenant_role`. GoTrue merges `app_metadata`, so a clear sends JSON null for both keys. Keys left out of the patch stay stored. The sync reads the user again and retries when another update landed first, so a concurrent deactivate and add or role change on the same user ends on a membership that is still active, with that row's role. A role edit points the current tenant at the edited membership when it is still active. Reactivation uses that tenant only when the current claim is missing or inactive. Deactivation keeps the current tenant when that membership is still active, otherwise the oldest remaining active membership (`created_at`, then `tenant_id`), or clears both claims when none remain. `app_role` is not written by this sync. A workspace role edit returns the platform role already in Auth `app_metadata` (`preservePlatformRoleFromAuth`). A missing or non-staff value becomes `employee`; platform staff is kept. That value is copied to `user_profiles.app_role`. `user_metadata` is not read or written. If claim sync still fails after deactivation, the member stays inactive and signed out, and the action returns an error instead of success. Masquerade start, end, and TTL expiry patch only their own `app_metadata` keys. `lib/auth/syncUserAuthClaims.ts` is the same kind of patch for callers that already know the next values: it does not copy the rest of `app_metadata` back. No migration.

## Service role usage

`createAdminClient()` bypasses RLS. Used only in trusted server paths after application authorization. Tenant portal pages scope queries by `membership.tenantId`.

## Privileged access

- Platform admin: `admin.<domain>` portal, masquerade into one targeted workspace, audit log. Platform admin alone does not open every workspace.
- Platform sales: `admin.<domain>` portal limited to Outreach, Pipeline, and Settings. MFA required. No masquerade, tenant purge, fraud, or accounting.
- Plaid/bank: owner/admin only, MFA required, Business+ plan.
- Integrations: owner/admin for API key create/revoke (audited).

## Workforce IAM

Company personnel access to GitHub, Vercel, Supabase, Stripe, and Plaid is documented in [workforce-access-runbook.md](./workforce-access-runbook.md).
