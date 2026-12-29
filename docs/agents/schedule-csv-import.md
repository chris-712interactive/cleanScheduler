# Schedule CSV import

Owners and admins import upcoming visits and recurring series at `/schedule/import`. The page is linked from Schedule → More and from the customer import result. Field employees are redirected by `enforceFieldEmployeeRouteAccess`. The server action checks the membership role (`admin` or higher), `schedule.manage`, and `customers.manage`. The tenant id always comes from that membership.

Writes use `createAdminClient()` after that check. Every insert filters `tenant_id` from the membership. Import does not call `notifyCustomerOfficeVisitCreated`, `notifyCustomerRecurringSeries`, cleaner schedule mail, or `emitVisitWebhookEvent`. It does not create customers, properties, invoices, or portal invites.

Customer match order is `customers.external_ref`, then email, then phone plus last name, then full name plus service street. If more than one customer matches at that step, the row is skipped as ambiguous. Property match is street plus ZIP when both sides have a ZIP. If the row has no street and the customer has exactly one property, that property is used. Unmatched rows are skipped. Past, completed, and cancelled rows are skipped.

A visits file creates one-off visits. A recurring file builds an RRULE from frequency and the start date, stores `UNTIL` when a schedule end date is present, and calls `materializeRecurringVisitsForRuleIds` for that tenant and those new series only. Unrecognized frequency values are skipped. A date with no start time uses 9:00 AM in the workspace timezone and is flagged in preview. Many generic appointment rows with the same customer, address, and frequency collapse to one series. Cancelled and completed rows are left out of that collapse. The series starts from the earliest upcoming usable row, even when an earlier past row appears first in the file. Cleaner names go into visit notes and series `import_notes`. Visits stay unassigned. Notes go through `createAdminClient()`, so `COLUMN_ENCRYPTION_KEY` encrypts visit notes and `import_notes`.

Dedupe: a one-off matches an existing visit with the same customer, property, and start. Start times compare as instants, so a stored `+00:00` value still matches the preview ISO. A series matches an active series with the same customer, property, and RRULE. A one-off is skipped when an imported series already covers that local date. Source job or visit ids go in `external_ref`. Unique indexes on imported one-off slots and imported series stop two simultaneous commits from inserting the same file twice. The series index includes the anchor and ignores inactive series, so a this-and-future split can keep both series. The one-off index ignores cancelled visits. A null property id is coalesced so it still participates in the unique key. Re-uploading the same file creates nothing.

Reminders default off for imported visits (`visit_reminders_enabled`). The import checkbox turns them on. The nightly materializer copies `imported_at`, `import_notes`, and `visit_reminders_enabled` onto later visits for an imported series. Visit reminders skip rows with `visit_reminders_enabled = false`. Until `0181` is applied, reminder reads fall back to the old query, and import writes fail closed.

Imported Saturday or other non-preset RRULEs stay on **Keep current pattern** in the series editor. The recurring list shows `describeRecurringRrule` so the cadence is readable. Recurring series are not a plan limit.

`/schedule/import` renders one `#schedule-import-file`. The card description and the wizard hint both say import does not send email, text messages, or webhooks. The local-stack spec uses the visible input inside `#main` and the first matching disclaimer inside `#main`.

Apply `0181_schedule_csv_import.sql` by hand. Do not apply it from an agent.
