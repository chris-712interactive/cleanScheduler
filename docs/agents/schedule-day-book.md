# Schedule day book, totals, and return place

Product story: [office schedule](../product/office-schedule.md).

Office schedule changes for the day an appointment is added or moved.

## Booked visits and drive gaps

`DayBookPanel` loads `GET /api/tenant/schedule/day-book` while the new-visit form or the visit time editor has a target day, and while a scheduled visit is dragged onto a day. The route uses `createTenantPortalDbClient()` after `requireTenantPortalAccess`, scoped with `membership.tenantId`, same as the schedule visit loader. It does not add a service-role call of its own.

Gaps come from `driveSecondsForOrderedStops` in `lib/routing/orderedStopDriveLegs.ts`. The same stored coordinates are `0 min drive`. Any other pair uses the existing Valhalla matrix (`sources_to_targets`) and only when that call returns a finite time. An unset engine, outbound suppression, a missing map point, or a matrix miss is `Drive time unknown`. Straight-line minutes are not shown. `tenant_applied_route_days.drive_seconds` is a whole-day total, so it is not split across gaps.

Dragging a visit shows that book. The drop does not write a new time, so it does not send the reschedule email. Saving a time still goes through `VisitScheduleEditPanel`.

## Totals

`summarizeScheduleDay` adds the portion of each non-canceled visit that falls on that workspace-local day. Local midnight is resolved once per date in that call. Repeating it per visit held the schedule server render long enough that Apply dispatch was still pending when the local-stack check looked for “Dispatch saved.” Expected revenue is counted once, on the visit’s local start day. Week and month columns use the same local date test as the day board, so a 9 p.m. visit in a US timezone stays on that evening’s column and in that week. Week and month also show the selected week, because those views already loaded that range. A day view does not invent a week total from one day of rows. Money uses `formatUsdFromCents`.

## Coming back

Date, view, employee, and location already live on the schedule URL. Visit links add `return` with that path, and the visit page’s Schedule link uses `sanitizeScheduleReturn`. Scroll is `sessionStorage` key `cleanScheduler.scheduleScroll`, restored once for the same address.

No migration.

## Repeating visit from the calendar

Day and week cards call `canEditRecurringVisitFromSchedule` (`lib/schedule/scheduleRecurringEdit.ts`): owner or admin, status scheduled, not checked in, and `recurring_rule_id` set. The button opens `ScheduleRecurringVisitEdit`, which mounts `VisitScheduleEditPanel` with `seriesVisit`. Scope, the 60-day preview, and the save stay on `updateScheduledVisitTimes` / `updateScheduledVisitAssignees`. The action error, including `seriesSlotConflictMessage`, is an alert in that form. A successful save refetches `GET /api/tenant/schedule/visits` for the date already on screen. One-off cards stay links to `/schedule/{id}`. Field employees never receive `canManageVisits`. No new route and no migration. A timeline window that ends at midnight uses the next calendar day's midnight. `T24:00` is not a local time, and treating it as one hid an evening visit after the board stretched to fit it.
