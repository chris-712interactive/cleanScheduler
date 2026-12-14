# Saved crews

A workspace on Business or Pro can name a crew, put active members on it, and copy that crew onto one visit. The visit keeps its own assignees. Changing the crew later does not change visits that were already assigned.

## Gate

Same flag as suggest-dispatch: `multiCleanerDispatch` through `isRoutingFeatureEnabled` on `resolveTenantRoutingPlan`. Business and Pro are on. Starter and the trial are off. A paused subscription locks it with the paused routing sentence. `past_due` keeps the paid plan. Field employees are sent back to the schedule. Owners and admins write. Any other member can read the settings page.

## Data

Migration `0151_saved_crews.sql` adds `tenant_crews` and `tenant_crew_members`. Do not apply it from an agent. `0152` is reserved for QuickBooks.

`tenant_crews` is tenant-scoped: name (1–80 characters), optional color (`teal`, `amber`, `rose`, `indigo`, `green`, `slate`), `is_active`, and timestamps. An active name is unique per workspace, ignoring case and surrounding space. `is_active` false is archived. Archived crews stay in the list and can be restored. They are not offered on a visit.

`tenant_crew_members` joins a crew to `tenant_memberships`. `enforce_saved_crew_member_scope` and `enforce_saved_crew_tenant` are security definer with `search_path` pinned to `public`. The member trigger has to read `tenant_memberships`, which is not granted to `authenticated`, and `tenant_crews` while row security is forced. Execute is granted to `authenticated` and `service_role` only. A trigger rejects a membership or crew from another tenant, and a crew cannot move to another tenant. Active members are the ones whose membership `is_active` is true at the moment of assignment.

RLS is forced. `tenant_crews_select` and `tenant_crew_members_select` allow an active member (`has_tenant_membership`) or a platform admin with a live support session for that tenant. Insert, update, and delete policies (`tenant_crews_insert`, `tenant_crews_update`, `tenant_crews_delete`, and the same three on `tenant_crew_members`) allow an active owner or admin (`is_tenant_office_member`). Authenticated has select, insert, update, and delete; the policies are the restriction. Service role has the same grants and is what the app uses after the role check, still filtered by `tenant_id`. `user_metadata` is not read.

Until the migration is applied, the settings page says saved crews are not ready. The schedule and visit screens hide the picker.

## Office

Settings: `/settings/crews`, also linked from Team when the gate is on. Create, rename, recolor, replace members, archive, and restore. The settings hub card is under Your workspace.

Visit: the schedule editor’s **Assign crew** control calls `assignSavedCrewAction`. That reads the crew’s current active members and calls `applyVisitAssignees`, the same path as saving the checkbox list, including availability, overlap confirmation, and the owner or admin check. The checkboxes stay editable after that. A new appointment’s picker only fills the checkboxes; save still goes through visit create. A repeating visit is this occurrence only. The action refuses `edit_scope=future`.

Schedule: day, week, and month views that already filter by crew member gain a **Saved crew** filter when the gate is on and at least one active crew exists. A visit matches when any assignee is a current member of that crew. The filter is not stored on the visit.

## Follow-up

Recurring rules do not store a crew. “This and future” does not copy a saved crew onto the series. Routing, payroll, crew pay, and crew chat are unchanged.
