# Cleaner schedule email

Product copy is `docs/product/cleaner-schedule-email.md`.

## Decisions

- Mail goes through `sendTransactionalEmail` in `lib/email/resend.ts` (Resend). No new provider. The brand is `platformEmailBrand()`, same as time-off mail to staff.
- `diffCleanerScheduleChanges` in `lib/email/cleanerScheduleChange.ts` is the pure before/after diff. Kinds are `added`, `removed`, `time_changed`, `order_changed`, and `cancelled`. A visit missing from the after snapshot is cancelled for whoever was assigned. Identical instants and the same assignee set do not count. Assignee order does not count.
- `selectCleanerScheduleRecipients` drops inactive members and blank emails. The actor is included only when another cleaner's notice is in the same batch. `actorUserId` null (quote accept, instant booking) emails every affected cleaner.
- Login email comes from `auth.admin.getUserById`. Do not read `user_metadata`.
- `queueCleanerScheduleNotice` calls `after()` from `next/server` so the save returns without waiting on Resend. If `after()` cannot run, the send continues in the background. Either path catches errors and logs `[cleanerSchedule]`. A thrown send does not fail the save.
- Idempotency key is `cleaner-schedule-` plus a sha256 of tenant, user, and the change list. Resend keeps that key for 24 hours. The key is the SDK `idempotencyKey` option, not a database outbox. No migration.
- `OUTBOUND_SUPPRESSED=1` is checked inside `sendTransactionalEmail` before a client is constructed. `deliverCleanerScheduleEmails` still calls that function when the switch is on, so the suppression log line is written and Resend is not called. When Resend is unset and the switch is off, the send is skipped.
- The schedule link uses `publicEnv.NEXT_PUBLIC_APP_DOMAIN` and the tenant slug: `https://{slug}.{domain}/schedule?date={firstAffectedDay}&view=day&employee=me`. Local hosts use `http`.
- A change line names the end date when the visit crosses local midnight. The day list then shows both weekdays on the clock range (`11:30 PM Tue – 1:00 AM Wed`). Same-day windows still use one date. This is local to the cleaner email. `formatVisitWhenRange` is unchanged for the rest of the app.
- Day rows are loaded after the diff, in the deferred send, for the affected dates. A failed day load still sends the change list and tells the cleaner to open the schedule. It does not say the day is empty.
- Dispatch builds before/after from the snapshot and plan already in memory (`scheduleVisitsFromDispatch`) after `apply_cleaner_dispatch` returns. The SQL function still does not send mail.
- Stop order loads visit rows before the writes and applies the new numbers with `scheduleVisitsAfterStopOrder` only after every update succeeds.
- Quote auto-schedule and instant booking call the same queue. Instant booking sends only when `finalize_instant_booking` reports `finalized: true`.

## Cleaner drops a visit

- `dropAssignedVisitAction` in `app/tenant/schedule/visitFieldActions.ts` runs only for `tenant_memberships.role` `employee`, and only when that user is on `tenant_scheduled_visit_assignees`. The role check is before the admin client. Checked-in, completed, and cancelled visits are refused before the delete.
- The delete removes that one assignee row. When no assignees remain, `staffing_status` becomes `needs_staffing`. The visit status stays `scheduled`.
- After the delete, the action sets a 30-second httpOnly cookie `cs_visit_dropped` to that visit id and `redirect()`s to `/schedule?employee=me&view=today&dropped=1`. It does not revalidate `/schedule/[id]`. That refresh was winning the race and the visit page sent the cleaner to `access=visit` before the success note. If that page still renders, the same cookie sends this visit to the today URL. Any other visit still uses `access=visit`. The schedule page shows the success toast from `dropped=1`.
- The cookie is `Secure` on hosted dev and prod (`NODE_ENV=production` and `NEXT_PUBLIC_APP_ENV` other than `local`), and on any request whose `x-forwarded-proto` is `https`. Local HTTP leaves it non-Secure. Local-stack runs `next start` on `http://*.lvh.me:3000` with `NEXT_PUBLIC_APP_ENV=local`. A Secure cookie is not stored on that origin, and the visit page would then send the cleaner to `access=visit`. A forwarded `http` proto does not clear `Secure` on hosted dev or prod. No `domain` is set.
- `notifyOfficeOfCleanerVisitDrop` in `lib/email/timeOffNotifications.ts` runs after that delete. It uses `sendTransactionalEmail`, `platformEmailBrand()`, and the same owner/admin recipient list as a time-off request. The window is `formatVisitWindow` in `tenants.timezone`. User-supplied names and the visit title go through `escapeHtmlLite`. The idempotency key is `cleaner-visit-drop-` plus a sha256 of tenant, visit, cleaner, and recipient. No outbox table. No migration.
- A thrown send is logged and the action still returns success. `OUTBOUND_SUPPRESSED=1` still calls `sendTransactionalEmail`, which returns before a client is constructed.

## Gaps

- Recurring materialization does not assign crew.
- Time off approval does not move visits.
- Price, notes, check-in, and completion are not schedule changes.
- A stop-order loop that errors mid-way has already written some numbers and does not email.

## Tests

`lib/email/cleanerScheduleChange.test.ts` covers the diff, the actor rule, inactive and missing emails, HTML escaping, the tenant-host link, dispatch and stop-order snapshots, and a stable idempotency key.

`lib/email/notifyCleanerScheduleChanges.test.ts` covers suppression (Resend `emails.send` is not called) and a provider failure that does not throw.
