# Booking to payment UX fixes

Office and customer fixes from the booking-to-payment audit. No migration.

## `/book` request form

`BookingRequestForm` marks Name, Email, and How can we help as required with `*` and `aria-required`. Optional bedrooms, bathrooms, and approximate square feet sit above the message. A successful submit keeps a confirmation panel with the submitted contact, service, preferred date, and home size, plus **Submit another request**. The action no longer concatenates service interest or preferred time onto `tenant_marketing_leads.message`. Those values stay on their columns. Preferred date and home size are stored as labeled lines on the message because the lead table has no columns for them. `lib/booking/bookingRequestDetails.ts` parses both new rows and older concatenated notes.

## Website leads to quote

`/settings/website/leads` shows the full street address and lists service, preferred date, preferred time, and home size apart from the homeowner note. **Create quote** opens `/quotes/new?lead=<id>` and prefills name, email, phone, address, service, date, and notes.

When quote create posts `customer_source=new` with an email that already belongs to an active customer in the same tenant (case-insensitive), `findTenantCustomerByEmail` reuses that customer. A matching address reuses the service location; a different street adds a location. The wizard shows an inline warning when the typed email matches. After a quote is saved from a lead, the lead status becomes `converted` and `customer_id` is set.

Lead home size, notes, and service interest stay ahead of an older consultation for that customer. Consultation values fill only the fields the lead left blank. The first pricing line follows the lead service and uses a one-time cadence unless the request asked for recurring work. See `docs/agents/fix-batch-2-ux.md`.

## Quote send, share, and time

When **Require a completed consultation before sending quotes** is on, `/quotes/new` shows that rule only when the selected customer (or a new customer) still needs a completed consultation. **Send to customer** still saves the quote as a draft when the consultation is incomplete, then returns to the board with `quote-consultation-draft`. The sent quote page has **Copy customer link**, which copies the customer-portal `/quotes/[id]` URL. Summary **Created** and **Accepted at**, plus acceptance **Captured at** and e-signature **Signed at**, use the workspace timezone.

## Customer invoice detail

The customer invoice page lists line items, or the invoice title and total when `line_items` is empty. Due dates format in the workspace timezone. **Promotions & credit** renders only when online card payment is available. The unavailable-payment copy includes the company phone and email when those business profile fields are set.
