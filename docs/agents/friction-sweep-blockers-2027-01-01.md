# Friction sweep blockers, Jan 1 2027

Owner, cleaner, customer portal, and start-trial blockers from the Jan 1 browser sweep. No migration.

## Job completion

`applyVisitCompletionBilling` looks up an existing non-void invoice for the visit, then for the quote, and reuses the quote invoice only when its `visit_id` is null or equals this visit. A later visit of a recurring quote gets its own invoice without `quote_id`, because `tenant_invoices_tenant_quote_uidx` allows one invoice per quote. A unique-constraint race (`23505` on `tenant_invoices_tenant_quote_uidx`) does the same lookup instead of returning the raw Postgres string. Coverage `already` also reuses that invoice so a retry can mark the visit complete. Invoice email failure no longer blocks completion; the action returns a plain warning and the invoice id.

The complete-job dialog stays open until the visit is actually completed, then shows the success copy and an **Open invoice** link for office users. Location lookup times out after 4 seconds, and **Continue without location** skips the wait. Check-in uses the same timeout and skip.

Visit lists and the owner job page show **Checked in** when `checked_in_at` is set. After check-in, the owner job page explains that the appointment time cannot be changed.

## Quotes

**Mark accepted** records office acceptance (for example agreed by phone) by inserting the required e-signature row with `user_agent` `office-recorded-phone-acceptance`, then runs the same accept follow-up as the customer portal. **Schedule this quote** opens `/schedule/new` with customer, location, price, job type, and duration from the quote lines.

The quotes board asks before moving a card to Declined and offers Undo. Desktop cards have a **Move to** menu. Drag announcements use the quote title and stage name.

Any active customer can be picked and saved as a draft. When the workspace still requires a consultation before send, the banner includes **Schedule consultation**.

## Portal pay, time, and smaller bugs

When online card pay is off, the customer invoice shows the invoice number, due date, accepted payment methods, and **Message <company> about this invoice**. Payment methods does not offer card saving when Connect is unavailable.

Tenant and portal timestamps that were rendering in UTC now use `formatWorkspaceDateTime` / `formatDateTimeInTimeZone`.

Report export links set `prefetch={false}`. The PDF route runs on Node, keeps `pdfkit` external, and returns JSON on failure instead of an unhandled 500. Start-trial validates email on the details step, labels the slug **Your web address**, suggests it from the business name, and uses a valid HTML pattern. Sign-out calls the server action and then `window.location.assign('/sign-in')` so the schedule page does not land on the generic error screen.
