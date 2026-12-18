# Customer home combined amount due

`lib/customer/combinedAmountDue.ts` sums remaining invoice balances per currency. The customer home passes every invoice loaded for `ctx.customerIds` (the companies linked to that login), not the four recent rows on the card.

Paid and void invoices contribute zero even if `amount_paid_cents` is behind `amount_cents`. A zero remainder contributes nothing. Draft invoices with a remainder are included. Currency codes are trimmed and lowercased so `USD` and `usd` are one bucket. An empty currency is treated as `usd`.

The home reads those invoices with the service role and filters by the signed-in customer's ids. The cookie client often presents no JWT that PostgREST will use, which would hide the rows the total is supposed to add. The pay button still opens one invoice: the open balance with the earliest due date.
