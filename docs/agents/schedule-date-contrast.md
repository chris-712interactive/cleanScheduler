# Schedule start and end date contrast

Product story: [office schedule](../product/office-schedule.md).

Safari paints native `date` and `datetime-local` values in the system blue (`#007aff`). That blue is about 4.0:1 on white and about 3.8:1 on the light page canvas, so Starts / Ends and other scheduling date fields fail WCAG AA.

`styles/mixins/_date-input.scss` forces `--color-text` on the control, `-webkit-text-fill-color`, and the WebKit edit fields (`::-webkit-datetime-edit-*` and `::-webkit-date-and-time-value`). A focused segment uses `--color-brand-primary` with `--color-text-on-brand`. The mixin is applied from the scheduling SCSS modules only:

- `app/tenant/schedule/schedule.module.scss` (`.input` date types: new visit, reschedule, series)
- `app/tenant/schedule/visitDetail.module.scss` (consultation preferred start)
- `app/tenant/schedule/time-off/timeOff.module.scss`
- `app/tenant/schedule/fill/fill-schedule.module.scss` (range start and end)
- `app/tenant/schedule/map/dayMap.module.scss`
- `app/tenant/schedule/stop-order.module.scss` (drive-time from/to and route-start day)

After the change, light text is `#00353a` on `#ffffff` (13.4:1) and dark text is `#e0f5f3` on `#132e2e` (12.7:1). No new color token. Do not restyle these fields with the UA blue.
