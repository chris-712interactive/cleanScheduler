# Office schedule

Implementation notes: [schedule day book](../agents/schedule-day-book.md).

The office calendar is `/schedule` on the workspace host.

The header keeps **New appointment**, **Day map**, and **Fill schedule**. **Time off requests**, **Hour changes**, **Recurring visits**, **Import schedule**, **Start locations**, **Drive time**, and **Schedule consultation** are under **More**. Members without schedule manage do not see **New appointment**, **Fill schedule**, **Recurring visits**, **Import schedule**, or **Schedule consultation**. Upcoming visits and recurring series can be imported at `/schedule/import` after customers are in the workspace. See `docs/product/tenant-schedule-import.md`. On day view, **Suggest dispatch**, **Re-optimize**, **Suggest stop order**, and **Review miles** sit in a compact strip above the calendar. The strip starts collapsed; open one helper to use it. Plan gates and apply actions are unchanged.

## Adding or moving a visit

Start and end date fields use the workspace text color in light and dark theme, including the native date and date-time controls. Choosing a day on **New appointment**, or changing the time on a visit, lists the visits already booked that day. When crew is selected, the list is that crew. Between visits, the office sees the drive time when the routing engine has it, or when two visits share the same saved map point. Otherwise the gap says drive time is unknown. Dragging a visit onto a day shows the same list. The visit does not move until its time is saved.

## Hours and revenue

The calendar shows scheduled hours and expected revenue for the day on screen. Week and month also show the selected week. Canceled visits are left out. The amount is the visit price, or the linked quote amount when the visit has no price of its own.

## Opening a visit

The selected date and calendar view stay in the address. Schedule on the visit returns to that day, and the page returns to the same scroll position.

## Editing a repeating visit

On the day or week calendar, a scheduled repeating visit has **Edit** for an owner or admin. That opens the same time and crew editor as the visit page, including the choice of this visit only or this visit and every visit after it, and the next 60 days. Saving updates the calendar. A one-off visit still opens from its card, and a field employee does not get Edit. A save that would stack this client's series on another series stays on the calendar and shows that error.
