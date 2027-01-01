# Custom roles and permissions

**Status:** Shipped (Bucket B3, migration `0075_tenant_custom_roles.sql`; invite `role_id` in `0178_employee_invites_role_id.sql`)

Business+ workspaces (`rolePermissions` entitlement) can define custom roles at `/settings/roles`. The UI groups permissions into product areas (Quotes, Billing, Team, etc.) with plain-language summaries — not raw keys like `quotes.manage`.

## Data model

| Table                        | Purpose                                                                |
| ---------------------------- | ---------------------------------------------------------------------- |
| `tenant_roles`               | Per-tenant role definitions (`name`, `slug`, `base_role`, `is_system`) |
| `tenant_role_permissions`    | `(role_id, permission_key)` grants                                     |
| `tenant_memberships.role_id` | Links a member to their role row                                       |

Five **system roles** (Owner, Admin, Office staff, Field employee, Viewer) are seeded for every tenant. Office staff uses the viewer base role and is available on every plan. Custom roles clone a `base_role` template for seat counting and JWT `tenant_role` claims.

A trigger keeps `tenant_memberships.role` (enum) in sync with the assigned role’s `base_role` so existing RLS and auth claims continue to work.

## Permission catalog

Canonical keys live in `lib/tenant/permissionCatalog.ts` (e.g. `quotes.manage`, `team.invite`, `messages.reply`).

Resolve grants with:

- `resolveMembershipPermissions(admin, membership)` → `Set<PermissionKey>`
- `hasPermission(permissions, key)` / `assertPermission(permissions, key)`

## UI and actions

- Settings: `app/tenant/settings/roles/` — list, create, edit, delete custom roles
- Permission areas: `lib/tenant/permissionAreas.ts` — browse summaries + edit presets per area
- Server actions: `app/tenant/settings/roles/actions.ts` (gated by `team.manage_roles`)

## Enforcement (MVP)

Permissions are enforced in server actions first; RLS still uses membership + `base_role`.

Wired paths:

- Team invites / member changes → `team.invite`, `team.manage_members`
- Hiring desk → `hiring.view`, `hiring.manage` (owner and admin system roles; migration `0115`)
- Quote create, edit, send, and stage moves → `quotes.manage`
- Customer create, edit, properties, and portal invites → `customers.manage`
- Visit create, reschedule, and office checklist edits → `schedule.manage`
- Quotes **Schedule consultation** / **Schedule visit** and Schedule **More** consultation → `schedule.manage`
- Billing writes, refunds, Connect, and subscription resume → `billing.manage`
- Invoice **New invoice**, send email, and record payment → `invoices.manage` (or `billing.manage`)
- Payment setup stays on `billing.manage`
- A locked workspace keeps `/billing` as the escape path. Members with `billing.view` and not `billing.manage` see an ask-your-owner pause screen there instead of bouncing to invoices.
- Campaigns → `campaigns.view`
- Referrals → `customers.view`
- Visit quality log → `schedule.manage`
- Operational settings → `settings.operations`
- Customer message replies → `messages.reply`
- Sidebar and mobile Billing nav → view permissions per route (`buildTenantNavItems.ts`)
- Invite and member editor can assign a custom `tenant_roles` row (`0178`)

## Entitlement

`rolePermissions` on **Business** tier and above (and trial). Starter sees built-in role documentation only, including Office staff.
