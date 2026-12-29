# Employee CSV import

Owners and admins import the team at `/employees/import`. The page is linked from Team and from schedule import. Field employees never reach `/employees`. The server action checks the membership role (`admin` or higher) and `team.invite`. Assigning imported visits also needs `schedule.manage`. The tenant id always comes from that membership.

Writes use `createAdminClient()` after that check. Every insert filters `tenant_id` from the membership. Import calls `issueEmployeeInvite` with the field employee role and ignores role columns. Outbound suppression keeps the pending invite and reports that mail did not leave. One failed invite is reported on that row; the rest continue.

Dedupe order is imported employee id, then email (case-insensitive), then exact full name, across members, pending invites, and `tenant_imported_employees`. Existing people are not overwritten. Deactivated members stay deactivated. A re-upload of the same file sends no new invites.

Apply `0182_employee_import.sql` by hand. Do not apply it from an agent. Until it is applied, employee import fails closed. Schedule import, invite acceptance, and the nightly materializer keep working: schedule import retries without the new columns, acceptance ignores a missing roster table, and the materializer skips imported assignees when those columns are absent.

The roster stores name, email, encrypted phone, imported employee id, source, invite token, and the membership after join. RLS is forced. Select, insert, update, and delete require `is_tenant_office_member`. Field employees and viewers cannot read the roster. There is no unique index on email or imported employee id.

Schedule import stores the original cleaner value (encrypted) and optional imported employee ids on visits and series. Collapsed series rows that named different cleaners set `imported_cleaner_conflict`. The review screen at `/employees/import/assign` lists each distinct cleaner value once. Pre-feature visits use the `Imported cleaner:` note only as a suggestion the owner confirms.

Assignment writes `tenant_scheduled_visit_assignees` directly. It does not call `queueCleanerScheduleNotice`, customer visit mail, or `emitVisitWebhookEvent`. Only future scheduled visits with no assignees are changed. `imported_assignment_applied_at` is set when assignment is applied, so a later office unassign stays unassigned.

A this-and-future split copies the imported cleaner columns from the source series. An office series crew edit replaces the stored imported assignees. The materializer copies chosen active members onto newly generated visits on every plan when no saved crew is set.

When an imported employee accepts, both acceptance paths call `onImportedEmployeeInviteAccepted`. A new account takes the imported name. An existing account keeps its display name. Visits waiting on that person are assigned once every chosen cleaner is an active member.

Local-stack coverage: `tests/local-stack/employee-import.spec.ts`.
