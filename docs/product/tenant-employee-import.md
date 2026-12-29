# Tenant employee import

**Status:** Implemented (2026-12-29) — employee CSV, names from a schedule export, and names from imported visits at `/employees/import`. Owners and admins with `team.invite`. Invites use the existing field-employee invite.  
**Audience:** Tenant owners and admins  
**Related:** Schedule CSV import (`/schedule/import`), team invites (`/employees`)

## Purpose

An owner or admin moving to cleanScheduler can import the team, send invites, and assign imported visits and recurring series to the right cleaners. Employees or the schedule can be imported first.

## What the office sees

1. Open **Import** on Team, or the links on schedule import.
2. Upload an employee CSV, a schedule export, or load names from visits already imported.
3. Preview every person: new people, existing matches, duplicates, invalid rows, invite count, and field seat usage. Each row can be unchecked, and a missing email can be entered.
4. Confirm. Invites go out through the existing employee invite. Re-uploading the same file sends no new invites. Confirm stays available when every selected person is already a member or already invited, so the imported employee id still saves. Existing members and pending invites that match keep their account.
5. Review each distinct imported cleaner value and assign future unassigned visits.

Required columns are a name (full name or first and last) and a valid email. Phone, employee id, and status are optional. Inactive, deactivated, archived, or deleted rows are skipped. The owner can uncheck anyone in the preview.

Role columns are ignored. Import never grants owner, admin, viewer, or a custom role.

If selected people exceed remaining field seats, confirm stays blocked until the owner deselects people or upgrades.

## Assignment

Each distinct cleaner value is listed once. Match order is imported employee id, then email, then exact full name, then a saved crew on plans that have saved crews. Ambiguous matches need a choice. There is no fuzzy matching.

If the whole value does not match, the owner can confirm a separator and split several cleaners. If any cleaner on a visit is unresolved, the visit stays unassigned.

Only future scheduled visits with nobody assigned are changed. Existing assignments stay, and that skip is recorded so a later office unassign stays unassigned. A this-and-future edit that changes the crew does not keep the old imported cleaners on the new series.

Active members are assigned immediately. Invited cleaners are assigned when they accept. With several cleaners, assignment waits until all have accepted. Recurring series remember the chosen cleaners, and the nightly materializer adds them to newly generated visits on every plan.

Assignment does not send cleaner or customer notifications and does not send webhooks.

## Out of scope

Pay rates, availability, time off, home addresses, skills, office and custom roles, payroll, creating saved crews, scheduling cleaners without logins, live integrations, Excel uploads, SMS invitations, undo, and changing seat limits.
