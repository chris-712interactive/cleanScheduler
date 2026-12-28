# Viewer schedule and billing write UI

Quotes, Schedule, and invoice screens now hide write controls unless the member holds the matching permission key.

- `/quotes` hides **Schedule consultation** without `schedule.manage`. Quote detail hides **Schedule visit** and the consultation schedule CTA on the same key. Create and edit quote consultation prompts keep the copy and hide **Schedule consultation**.
- Schedule **More** hides **Schedule consultation** without `schedule.manage`. `createScheduledVisit` already denies that key, including consultation and quote-prefilled visits.
- `/billing/invoices` hides **New invoice** and the empty-state **Create invoice** without `billing.manage`. `/billing/invoices/new` redirects to the list. Invoice detail hides **Send invoice email**, **Open payment setup**, and **Record payment**.
- `createTenantInvoiceAction` now checks `billing.manage` instead of a minimum `employee` role, so a custom role with that key can create invoices and a role without it cannot. Send email and record payment already asserted `billing.manage`.

No migration. Customer-page consultation banners are unchanged.
