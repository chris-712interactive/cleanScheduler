# Viewer schedule and billing write UI

Quotes, Schedule, and invoice screens now hide write controls unless the member holds the matching permission key.

- `/quotes` hides **Schedule consultation** without `schedule.manage`. Quote detail hides **Schedule visit** and the consultation schedule CTA on the same key. Create and edit quote consultation prompts keep the copy and hide **Schedule consultation**.
- Schedule **More** hides **Schedule consultation** without `schedule.manage`. `createScheduledVisit` already denies that key, including consultation and quote-prefilled visits.
- `/billing/invoices` hides **New invoice** and the empty-state **Create invoice** without `invoices.manage` or `billing.manage`. `/billing/invoices/new` redirects to the list. Invoice detail hides **Send invoice email** and **Record payment** on the same keys, and **Open payment setup** without `billing.manage`.
- `createTenantInvoiceAction` checks `invoices.manage` or `billing.manage`. Send email and record payment use the same invoice keys.

No migration. Customer-page consultation banners are unchanged.
