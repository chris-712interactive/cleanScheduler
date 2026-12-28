# Support masquerade consent

Owner or admin consent is required before platform staff can enter a workspace. The one-hour session clock from `0126` is unchanged. Revoke and an expired grant both stop access, including for a session row that is still inside that hour.

## Data

Migration `0158_masquerade_consent_audit.sql`. Do not apply it from an agent. It does not depend on `0156` or `0157`.

`tenant_support_access_grants` stores one unrevoked window per workspace. Durations are 60, 240, or 1440 minutes, and `expires_at` cannot be more than 24 hours after `granted_at`. `grant_tenant_support_access` and `revoke_tenant_support_access` are security definer, `search_path` is `public`, and execute is `service_role` only. Both refuse an actor who is not an active owner or admin. If `auth.uid()` is set, it must be that actor, so a signed-in user cannot pass someone else's id.

`masquerade_sessions.consent_grant_id` is the grant that allowed the session. `has_live_support_session` still requires `ended_at` null, the 60-second future skew, and the one-hour TTL. It also joins the grant and requires `revoked_at` null and `expires_at > now()`. A session with a null grant is not live. Existing RLS tests that insert a session must also insert a grant.

`masquerade_session_actions` is the per-action log: `consent.grant`, `consent.revoke`, `session.start`, `session.handoff`, `session.end`, `session.revoke`, and `view`. Page views are debounced for two minutes and store only a short path. `audit_log_entries.masquerade_session_id` ties the platform ledger row to the session. Owners and admins can select support actions for their tenant. They cannot select other audit actions, such as a Connect velocity block. Employees cannot select the consent or action tables.

RLS is enabled and forced on the two new tables. `anon` and `public` have no privileges. `authenticated` can select, not write.

## App

`/settings/support` is the consent screen for owners and admins. **End support access** calls `revoke_tenant_support_access`, which ends every open session for that tenant and revokes open grants in one transaction. The action then clears `masquerade_target_tenant_id` and `current_tenant_id` on `app_metadata` only when that staff user's target is this tenant. It does not read `user_metadata`.

`startMasqueradeAction` refuses to insert a session unless a grant is live. Admission in `requireTenantPortalAccess` and handoff redeem do the same, because portal pages use the service role and would otherwise ignore RLS. A missing `0158` table fails closed: support cannot enter.

The admin tenant page hides **Enter tenant portal as support** until a grant is live. Admin `/audit` lists sessions and their actions above the flat log.

Cookie domain, `platformAdminFixtureBlock`, and `HOSTED_DEV_ISOLATED` are unchanged.

**Exit to founder admin** ends the session, clears masquerade `app_metadata`, signs out the tenant-host cookie with local scope, and returns to `/tenants/<slug>` on `admin.<apex>`. Revisiting the tenant host should not leave the staff user on `/access-denied?reason=membership`. Details: `docs/agents/site-admin-ux-audit.md`.

## Pitfall

Portal UI reads with the service role. Filtering by `tenant_id` in `loadSupportAccessSnapshot` is required. RLS is what a member JWT sees, and what `has_live_support_session` enforces on tenant tables. Do not treat a service-role read as proof that consent was checked.
