# Local-stack office flow specs

Authenticated Playwright under `tests/local-stack/` now covers three office paths on the Business seed workspace `qa-residential`.

- `customer-to-invoice.spec.ts` creates a customer on `/customers/new`, adds a service location on the customer record, schedules a priced visit, completes it with cash collected, and asserts the resulting invoice is `paid` for `$150.00`. Completing the visit is the office invoice path; the spec does not use `/billing/invoices/new`. The unpaid "send invoice" completion creates the invoice and then fails closed when Resend is unset, which is the local-stack environment.
- `campaign-schedule.spec.ts` saves a rebooking audience, drafts a campaign, schedules a future send, edits that time, cancels back to draft, and duplicates the campaign. It never clicks **Send now**. The schedule field is the visible `#campaign_scheduled_at` inside `#main`, because a leftover hidden streaming copy can share that id. The **Sends** value is the visible `dt`/`dd` pair inside `#main` for the same reason: a hidden streaming holder can repeat that row and fail Playwright strict mode.
- `hiring-desk.spec.ts` creates and publishes an opening, publishes a slot, submits `/apply/[slug]`, then marks the applicant **Showed**. The public form waits more than two seconds because `submitTooFast` rejects a quicker post.

`booking-to-payment-ux.spec.ts` submits `/book`, checks the confirmation panel, opens the lead with the street address, follows **Create quote**, saves a quote for an existing customer email without adding a second customer, checks **Copy customer link** on a sent quote, and opens the customer invoice for line items, due date, hidden promotions, and the office contact fallback.

`schedule-import.spec.ts` signs in as the residential owner, imports one upcoming visit for Riley Example at `/schedule/import`, checks the day calendar, re-uploads the same file, and confirms a second workspace cannot see that visit. The file input is the visible `#schedule-import-file` inside `#main`. A field employee is redirected away from `/schedule/import`.

`office-staff-rbac.spec.ts` invites a Viewer and a custom role on `qa-pro` (Business `qa-residential` already uses both office seats), checks the pending row and **Copy invite link**, accepts the Viewer invite, and confirms the Viewer cannot see **Add customer** or **Add quote**. On `qa-residential`, an Admin cannot open the Owner member editor, and the Owner role card has no Edit button.

These specs stay on loopback and `*.lvh.me`. They do not call Stripe, Resend, Sent, QuickBooks, or Plaid.
