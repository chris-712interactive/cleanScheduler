# Transactional email gaps after series and time-off mail

Product copy is `docs/product/recurring-series-email.md` and `docs/product/time-off-notifications.md`.

## What shipped

- Office one-off create: `notifyCustomerOfficeVisitCreated` after `createScheduledVisit` saves a scheduled visit with no series. The visit is loaded again by `tenant_id`.
- Instant booking repeat: `finalizeInstantBookingRecord` calls `notifyCustomerRecurringSeries` with action `created` only when `finalized` is true and `recurring_rule_id` is set. The booking confirmation still sends.
- One series date: `deleteScheduledVisit` emails after the delete when `recurring_rule_id` is set. The copy is that date only. The action calls `canManageScheduledVisit(membership.role)` immediately after `requireTenantPortalAccess`, before the admin client, the delete, or the email. That role is the active `tenant_memberships.role` (owner or admin). A field employee gets "Only owners and admins can delete a visit." and nothing is written.
- Hour-change approve or deny: `notifyCleanerOfHoursChangeDecision`, Auth login email, same suppression and membership rules as a time-off decision.
- Cleaner cancels their own pending time off: `notifyOfficeOfTimeOffCancellation` after the pending row updates. Owners and admins, then the office fallback, with suppression.
- Office visit time change: `notifyCustomerOfficeVisitRescheduled` after `updateScheduledVisitTimes` saves a new start or end on a visit with no series. The same window does not send. The role check is `canManageScheduledVisit` before the admin client.
- One-off delete: `notifyCustomerOfficeVisitCancelled` after `deleteScheduledVisit` removes a visit with no series. The owner/admin check still runs first.
- One series occurrence moved: `notifyCustomerSeriesOccurrenceMoved` after that same time save when `recurring_rule_id` is set. The note is that date's old and new time. The series-changed email and the one-date cancellation email are not sent. The old start is still skipped when it changes.

## Race on series create

`seriesCreateIdempotencyId` is the insert id. It is a UUID from tenant, customer, repeat rule, anchor instant, and the two-minute bucket. Two concurrent creates collide on the primary key (`23505`) and the loser does not email. The earlier read of recent rows still covers a row that was saved with a random id. No migration and no new unique index.

## Already present (left in place)

- Office one-off create, time change, and delete already email the customer (`notifyCustomerOfficeVisitCreated`, `notifyCustomerOfficeVisitRescheduled`, `notifyCustomerOfficeVisitCancelled`) and the assigned cleaner (`queueCleanerScheduleNotice` on those same saves).
- A repeating instant booking already sends `notifyCustomerRecurringSeries` with action `created` from `finalizeInstantBookingRecord` when `finalized` is true and `recurring_rule_id` is set.
- Deleting one series date already emails the customer (`notifyCustomerSeriesOccurrenceSkipped`) and the assigned cleaner (the same schedule notice, kind `cancelled`).
- Approving or denying an hour-change request already emails the requester (`notifyCleanerOfHoursChangeDecision`).
- Approving a customer's reschedule request already sends `notifyCustomerRescheduleResolved`. The new window, and the previous window when the send site still has it, use `formatVisitWindow` in `tenants.timezone`. That path does not also send the office time-change or occurrence-move note. A skipped series date uses the same helper for the full window. A Resend failure on the approval note does not fail the request save.

## What this change added

- A field employee dropping their own assignment emails the office (`notifyOfficeOfCleanerVisitDrop`). The visit is not cancelled. See `docs/agents/cleaner-schedule-email.md`.
