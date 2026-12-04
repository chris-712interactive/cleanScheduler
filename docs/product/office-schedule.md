# Office schedule

Implementation notes: [schedule day book](../agents/schedule-day-book.md).

The office calendar is `/schedule` on the workspace host.

## Adding or moving a visit

Choosing a day on **New appointment**, or changing the time on a visit, lists the visits already booked that day. When crew is selected, the list is that crew. Between visits, the office sees the drive time when the routing engine has it, or when two visits share the same saved map point. Otherwise the gap says drive time is unknown. Dragging a visit onto a day shows the same list. The visit does not move until its time is saved.

## Hours and revenue

The calendar shows scheduled hours and expected revenue for the day on screen. Week and month also show the selected week. Canceled visits are left out. The amount is the visit price, or the linked quote amount when the visit has no price of its own.

## Opening a visit

The selected date and calendar view stay in the address. Schedule on the visit returns to that day, and the page returns to the same scroll position.
