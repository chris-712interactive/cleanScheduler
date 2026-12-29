# Recurring visit materializer paging

The nightly job is `GET /api/cron/materialize-recurring-visits`. It calls `materializeRecurringVisitsForAllTenants` in `lib/schedule/recurringVisitMaterialize.ts`. Recurring series are not a plan limit. See `docs/agents/recurring-visit-dst.md` for the wall clock.

## Reads

PostgREST `max_rows` is 1000, so an unpaged `select` of active `recurring_appointment_rules` stopped at the first thousand. The job now pages every list read at `RECURRING_MATERIALIZE_PAGE_SIZE` (1000), ordered by `id`:

- Active rules: `.eq('is_active', true).order('id').range(...)`.
- Tenant timezones for the ids on that page, chunked `.in('id', ...)` and paged.
- Existing visits and occurrence skips for those rule ids, in the union of each rule's horizon window (`from - 2 days` through `until + 2 days`). Those lists are also ordered by `id` and paged. Each rule then keeps only the starts inside its own window, matching the previous per-rule query.

If a batched visit or skip read fails, the job falls back to the previous per-rule paged reads so one bad page does not skip every series.

## Writes

New visits for one rule insert in batches of 50. A unique `(recurring_rule_id, starts_at)` conflict, or any other batch error, retries that batch one row at a time. `23505` still counts as already materialized. Other insert errors stay on that occurrence. Saved-crew assignees insert for the successful visits in that batch, and fall back to one visit at a time if the batch write fails.

Per-rule `try/catch` is unchanged. An empty `rrule_definition` still records an error and continues. The job still does not send email and still does not update existing visits.

Schedule import calls `materializeRecurringVisitsForRuleIds` for the tenant and the series that import just created. That path uses the same occurrence planner, insert batches, and saved-crew copy. For an imported series it skips a local date that already has an imported one-off visit for that customer and property. Occupied-date lookups are batched per page of rules. A failed lookup records an error for the rule. Generated visits copy decrypted `import_notes`, plus `imported_at` and `visit_reminders_enabled`. When the series stores chosen imported cleaners and every one of them is an active member, those people are copied onto the new visit on every plan. A saved crew still wins when `saved_crew_id` is set.

## Cap removal

`maxAutomationWorkflows` is gone from `lib/billing/entitlements.ts`. Office create, this-and-future splits, and repeating instant booking no longer count active series. No database function enforced that cap. No migration.
