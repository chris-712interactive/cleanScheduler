# Recurring visits across DST

Product copy: `docs/product/recurring-series-email.md` (clock time of a repeating visit).

## Decision

`seriesOccurrenceStarts` expands the RRULE in the tenant IANA timezone (`tenants.timezone`), then converts each wall-clock time to UTC for `tenant_scheduled_visits.starts_at`. A 9:00 AM Monday stays 9:00 AM after a DST change. The materializer (`lib/schedule/recurringVisitMaterialize.ts`) passes that timezone and only inserts. A unique `(recurring_rule_id, starts_at)` conflict means the visit is already saved, and that row is left as it is. There is no migration.

`rrule` still runs on a floating UTC calendar: the anchor's local year, month, day, hour, and minute are the `DTSTART`. `UNTIL` stays a real UTC instant and is applied after the conversion, because comparing it to the floating dates would cut the series in the wrong place. Monthly days that do not exist (the 29th, 30th, and 31st) still clamp to the last day of that month, at the same local clock.

The series split planner uses the same list, so a "this and future" skip points at the occurrence the materializer will generate. Visits already stored on the UTC grid still count as that series (`legacyGrid` in `planRecurringSeriesSplit`), so an edit does not treat them as moved exceptions.

The materializer pages active rules, then batch-loads that page's visits and skips for the horizon, then `recurringOccurrencesToInsert` drops a wall-clock occurrence when that row or skip matches it. The match is the same occurrence index from the anchor, or the same local date when the old-grid instant is the only one that day. Rows are not updated. A fresh rule with no saved rows inserts the wall-clock instants. Paging and insert batches: `docs/agents/recurring-visit-materialize.md`.

## Missing hour and repeated hour

Same choice as `Temporal`'s `compatible` disambiguation, in `wallClockToUtcIso`:

- Spring forward, the local time does not exist (America/New_York 2027-03-14 2:30 AM). Move forward by the length of the gap. 2:30 AM becomes 3:30 AM. The visit still happens that morning.
- Fall back, the local time happens twice (America/New_York 2027-11-07 1:30 AM). Use the earlier instant, the first time that clock shows it (EDT, `2027-11-07T05:30:00.000Z`, not `06:30Z`).

An invalid timezone falls back through `safeTimeZone` to UTC. Omitted `timeZone` is UTC and keeps an absolute interval.
