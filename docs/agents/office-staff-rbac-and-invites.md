# Office staff RBAC and employee invites

Fix Batch 3. Migration `0178_employee_invites_role_id.sql` adds nullable `employee_invites.role_id` and tightens `tenant_roles` / `tenant_role_permissions` writes to `can_manage_tenant_roles`. Apply it by hand. Do not apply it from an agent.

## Viewer writes

Read-only Viewers keep view keys only. Server actions that mutate customers, quotes, schedule, billing, or operational settings now call `denyUnlessMembershipPermission` (or the matching `quotes.manage` / `schedule.manage` / `billing.manage` / `settings.operations` assert). Recurring series writes, fill/undo, invoice Checkout, and subscription Checkout use the same keys. Field employees can still toggle a checklist or upload proof on a visit they are assigned to. The customers and quotes boards hide **Add customer** and **Add quote** without the manage key. Schedule header write actions hide without `schedule.manage`. Quotes and Schedule hide **Schedule consultation** and quote-detail **Schedule visit** without `schedule.manage`. Invoice list **New invoice**, detail **Send invoice email**, **Open payment setup**, and **Record payment** hide without `billing.manage`. Invoice **Pay … with card** hides without `billing.manage`. See `docs/agents/viewer-schedule-billing-write-ui.md`. The mobile bottom nav hides Billing without `billing.view`. `0178` RLS also blocks PostgREST writes to the built-in Owner role and its permission rows.

## Owner role

The built-in Owner role cannot be edited, renamed, or deleted. `/settings/roles` hides Edit and Delete on that card. An Admin cannot change an Owner avatar: `uploadTeamMemberAvatarAction` uses `canEditTeamMember`. Owner membership always resolves to every permission key.

## Custom roles

Saving a custom role with no checked permissions is rejected. `resolveMembershipPermissions` treats a successful empty grant list as zero permissions. It does not fall back to the base role, which previously turned an empty admin-based role into every key.

Invite and member-editor assignment accept a `tenant_roles` id. Admins still cannot assign Owner or an admin-base role. Acceptance writes `tenant_memberships.role_id` only after the role row is confirmed to belong to the invite tenant and is not Owner. Pending invites show the custom role name when `role_id` matches.

Campaign, report, schedule-manage, team, and platform-billing guards read permission keys when they are loaded. Owner stays full-access.

## Invites

`issueEmployeeInvite` pages Auth `listUsers` until the email matches. When Resend returns `{ suppressed: true }`, or mail is otherwise unavailable in this environment, the pending `employee_invites` row stays and the UI shows **Copy invite link**. `/employees` always offers that button next to Resend and Cancel.

Local-stack coverage: `tests/local-stack/office-staff-rbac.spec.ts` on `qa-pro`, because `qa-residential` already fills both Business office seats. The invite form is filled from the visible `#main` fields so a hidden streaming copy does not fail Playwright strict mode.

The built-in Office staff role is `docs/agents/office-staff-role.md` and migration `0191`.
