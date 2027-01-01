# Customer portal home

The signed-in customer home lists the next visit, a quote waiting for review, an accepted quote that is waiting to be scheduled, a cleaning request or instant-book button, and recent invoices for every cleaning company linked to that login. See `docs/product/customer-portal-visits-requests.md`.

## Amount due

The amount due is the remaining balance on invoices loaded for those linked companies. Remaining balance is `amount_cents - amount_paid_cents`. Paid invoices, void invoices, and invoices already paid down to zero are left out. A partial payment counts as the unpaid remainder. Draft invoices with a remainder are included, because they are not paid or void.

One currency shows a single total. More than one currency shows a total for each code. When the open invoices belong to more than one company, the caption says the total is combined across those companies. **Pay now** opens the open invoice with the earliest due date.

The invoice detail page lists line items and the due date when those values are stored. **Promotions & credit** appears only when the customer can pay that invoice online. If card payment is unavailable, the page names the cleaning company's phone or email when the business profile has them.
