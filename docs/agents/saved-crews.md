# Saved crews

A workspace on Business or Pro can name a crew, put active members on it, and copy that crew onto one visit or onto a repeating series. A single visit keeps its own assignees. Changing the crew later does not change visits that were already assigned one by one. A series stores `saved_crew_id`. Saving that crew again, or generating a new visit, uses the crew's members at that time.

## Gate

Same flag as suggest-dispatch: `multiCleanerDispatch` through `isRoutingFeatureEnabled` on `resolveTenantRoutingPlan`. Business and Pro are on. Starter and the trial are off. A paused subscription locks it with the paused routing sentence. `past_due` keeps the paid plan. Field employees are sent back to the schedule. Owners and admins write. Any other member can read the settings page.

## Data

Migration `0151_saved_crews.sql` adds `tenant_crews` and `tenant_crew_members`. Do not apply it from an agent. `0152` is reserved for QuickBooks.

Migration `0153_series_saved_crew.sql` adds `recurring_appointment_rules.saved_crew_id`. Do not apply it from an agent. The column is null when the series has no saved crew. `enforce_recurring_rule_saved_crew` is security definer with `search_path` pinned to `public`. It rejects a crew from another tenant. When `auth.uid()` is set, only an owner or admin (`is_tenant_office_member`) can change the column. Service role and cron have no `auth.uid()`, and the office action checks the role before it writes. `user_metadata` is not read. A this-and-future split copies `saved_crew_id` from the source series. The index is partial (`saved_crew_id is not null`) so the foreign key can clear the column when a crew is deleted.

`tenant_crews` is tenant-scoped: name (1–80 characters), optional color (`teal`, `amber`, `rose`, `indigo`, `green`, `slate`), `is_active`, and timestamps. An active name is unique per workspace, ignoring case and surrounding space. `is_active` false is archived. Archived crews stay in the list and can be restored. They are not offered on a visit or a series.

`tenant_crew_members` joins a crew to `tenant_memberships`. `enforce_saved_crew_member_scope` and `enforce_saved_crew_tenant` are security definer with `search_path` pinned to `public`. The member trigger has to read `tenant_memberships`, which is not granted to `authenticated`, and `tenant_crews` while row security is forced. Execute is granted to `authenticated` and `service_role` only. A trigger rejects a membership or crew from another tenant, and a crew cannot move to another tenant. Active members are the ones whose membership `is_active` is true at the moment of assignment.

RLS is forced. `tenant_crews_select` and `tenant_crew_members_select` allow an active member (`has_tenant_membership`) or a platform admin with a live support session for that tenant. Insert, update, and delete policies (`tenant_crews_insert`, `tenant_crews_update`, `tenant_crews_delete`, and the same three on `tenant_crew_members`) allow an active owner or admin (`is_tenant_office_member`). Authenticated has select, insert, update, and delete; the policies are the restriction. Service role has the same grants and is what the app uses after the role check, still filtered by `tenant_id`. `user_metadata` is not read.

Until the migration is applied, the settings page says saved crews are not ready. The schedule and visit screens hide the picker.

## Office

Settings: `/settings/crews`, also linked from Team when the gate is on. Create, rename, recolor, replace members, archive, and restore. The settings hub card is under Your workspace.

Visit: the schedule editor’s **Assign crew** control calls `assignSavedCrewAction`. That reads the crew’s current active members and calls `applyVisitAssignees`, the same path as saving the checkbox list, including availability, overlap confirmation, and the owner or admin check. The checkboxes stay editable after that. A new appointment’s picker only fills the checkboxes; save still goes through visit create. On a series visit, **Use this crew for the whole repeating series** posts `edit_scope=future` and calls `assignSavedCrewToSeries`. That stores `saved_crew_id` and replaces assignees on future scheduled visits that are not checked in. Completed and checked-in visits stay as they are.

Schedule: day, week, and month views that already filter by crew member gain a **Saved crew** filter when the gate is on and at least one active crew exists. A visit matches when any assignee is a current member of that crew. The filter is not stored on the visit.

Series: `/schedule/recurring` create and edit. Owners and admins on an enabled plan can set `saved_crew_id` or clear it (`__clear__`). Assign and clear go through `writeSeriesSavedCrew`. A single cleaner on that form still uses `replaceFutureRecurringSeriesCrew` and clears `saved_crew_id` so later generated visits do not put the saved crew back. The nightly materializer copies current active members onto each new visit when the gate is on. It does not rewrite visits that already exist. An archived crew, a crew with no active members, or a plan that does not include saved crews inserts the visit with no one assigned. Until `0153` is applied, the series picker stays hidden and a create that posts a crew fails closed.

## Follow-up

Routing, payroll, crew pay, and crew chat are unchanged. Saving a series crew does not email one message per visit. The existing series summary still sends when the cleaner names change.
