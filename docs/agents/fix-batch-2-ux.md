# Fix Batch 2 UX

Customer and office follow-ups after live verification of booking-to-payment, quote acceptance, `/start-trial`, and unpublished `/site`. No migration.

## Customer quote acceptance

After accept, `/quotes/[id]` on `my.*` shows **What happens next**: the office confirms the visit (or Schedule may already list it when auto-schedule is on), payment timing follows the method stored on the e-signature and the workspace invoice expectation, and links go to **Schedule** (`/visits`) and **Messages**. While the signing panel is open, the status badge says **Signing to accept**. **Signing as** is a read-only name and email, not an input.

## Lead to quote

`/quotes/new?lead=` keeps the lead bedrooms, bathrooms, square feet, address, service interest, preferred date, and notes. An older consultation fills only the blanks. The first pricing line uses the lead service and a one-time cadence unless the request asked for recurring work.

Local-stack coverage inserts a finished consultation and a matching lead. That extra service location is stored with `geocode_status` `ok` so the later geocode backfill smoke still looks up only the seeded retry row.

## Consultation warning

When **Require a completed consultation before sending quotes** is on, `/quotes/new` shows the send-block warning only for a new customer or a selected customer who still needs a consultation.

## Office quote timestamps

Acceptance **Captured at** and e-signature **Signed at** use `formatDateTimeInTimeZone` with the workspace timezone, matching **Created** and **Accepted at**.

## Start trial password

Step 3 lists the 8-character and match rules before submit. Each password field has a **Show** / **Hide** button.

## Unpublished `/site`

An unpublished tenant site uses the business name in the document title and heading. When online booking is open, the page links to `/book` with **Request a quote / Book**.
