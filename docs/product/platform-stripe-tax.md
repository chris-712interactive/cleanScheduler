# Sales tax on your Clean Scheduler plan

When sales tax is turned on for a deployment, the price of a Starter, Business, or Pro plan and the price of a text pack are shown before tax. Tax is its own line. On the pricing page, the billing page, and the text-pack buttons, that line reads "Calculated at checkout" until Stripe knows the billing address.

Checkout collects the billing address and, when it applies, a tax ID. The charged total on the Stripe page includes tax. Invoices from Stripe list tax separately from the plan or text pack.

Invoices you send to your own cleaning customers are not part of this. Their totals do not change because Clean Scheduler's sales tax is on.

The switch is off until `STRIPE_AUTOMATIC_TAX` is set to `true` for that environment. Setup for the account owner is in `docs/billing/stripe-tax.md`.
