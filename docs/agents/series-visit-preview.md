# Series preview and slot conflict

Product copy is `docs/product/recurring-series-preview.md`.

## Decisions

- Preview and the overlap block both call `seriesOccurrenceStarts` with the workspace timezone. The window starts at local midnight, not UTC midnight. The materializer still starts its insert window at UTC midnight; the preview matches the expansion function and the workspace clock the office reads.
- Preview is always 60 days (`SERIES_PREVIEW_DAYS`). The overlap block uses the greater of 60 and each series `horizon_days`, capped at 120 (`SERIES_SLOT_HORIZON_CAP_DAYS`), so a longer horizon cannot hide a collision the nightly job would insert.
- Intervals are half-open. Back-to-back visits do not overlap. Skips on the other series are removed before the compare. The series being edited is excluded, then a “this and future” save also compares the truncated rule that stays active (`id` suffix `:remaining`).
- The block is in `activeSeriesSlotConflict` (`lib/schedule/seriesSlotGuard.ts`), called from series create, series update, and `applyRecurringSeriesEdit` before any write. No migration. Two saves at the same moment can still both pass; the two-minute create dedupe only covers an identical rule and anchor.
- The error is `seriesSlotConflictMessage`. It includes the other series title. The recurring page redirects with that string. A future-visit save returns it as the form error.
- Create preview uses the browser offset for the anchor, the same conversion as `createRecurringVisitRuleAction`, then labels times in the workspace timezone. Edit preview uses `parseTenantDatetimeLocalToIso`. The scope dialog loads `GET /api/tenant/schedule/series-preview`.
- That route does not skip field-employee route checks. It evaluates them against `/schedule/{visitId}`. Owners and admins can preview any series. A field employee gets `{ visits: [], note: null }` unless they are an assignee of that visit right now. A cleaner removed from the visit gets no dates and no cleaner name.
- A new series preview says Unassigned. The create form does not assign a cleaner. The materializer does not either.
