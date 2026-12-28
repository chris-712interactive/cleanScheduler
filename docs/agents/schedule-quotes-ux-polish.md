# Schedule and quotes UX polish

Office `/schedule` and `/quotes` layout. No migration.

## Schedule toolbar

`ScheduleHeaderActions` keeps **New appointment**, **Day map**, and **Fill schedule** on the header. Day map still follows `dayMap` or a paused routing plan. **Time off requests**, **Hour changes**, **Recurring visits**, **Start locations**, **Drive time**, and **Schedule consultation** sit in a Radix **More** menu. **Recurring visits** and **Schedule consultation** hide without `schedule.manage`. The menu is keyboard-accessible and closes on Escape or an outside click. Those links keep the same routes as the old buttons.

## Day helpers

On office day view, **Suggest dispatch**, **Re-optimize**, **Suggest stop order**, and **Review miles** sit in `ScheduleDayHelpers`. The strip is collapsed by default. One tab expands that helper. Plan gates, paused copy, and apply actions stay on the existing panels. Field employees still see the miles banner and do not get the office helper strip. `/schedule/map` still stacks the routing panels.

Keep `ReoptimizePanel` mounted on office day view even after apply clears the offer. The panel shows **Re-optimize saved.** from client action state. Unmounting it when `reoptimizeOffer` is null hides that confirmation. Hide the Re-optimize tab when there is no offer, unless that helper is already open.

Local-stack specs open the matching tab before they look for a helper heading or apply control.

## Quotes board on phones

Below `md`, `QuotesBoard` shows wrapping stage tabs with counts and one stage panel at a time. Cards still use **Move to**. The desktop kanban, drag-and-drop, and horizontal columns stay unchanged.

## Quotes board expiry

`expire_sent_quotes_past_valid_until` writes `status = expired` and leaves `pipeline_stage_id` on Sent until something else moves it. `groupQuotesByStage` in `lib/tenant/quoteBoardGrouping.ts` puts a quote in the Expired column when status is `expired`, or when status is still `sent` and `valid_until` is before now. The card footnote and drag lock use the same check.

## New quote wizard

**Back** renders only after step 1. Step 1 has no previous step.
