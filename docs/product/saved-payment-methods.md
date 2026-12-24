# Saved payment methods

A signed-in customer can save a card or a US bank account for each cleaning company on `/payment-methods`. The office can do the same on the customer record when the member can manage billing. Numbers stay with Stripe. The product stores the brand or bank name, last4, and whether the method is the default.

An open invoice can be paid with a saved method. A card charge records when Stripe confirms it. A bank debit can stay processing for several days; the invoice stays open until the bank confirms, and a second charge is blocked while that debit is in flight.

Apply `0156_saved_payment_methods.sql` and `0171_saved_ach_payment_methods.sql` by hand before the list is stored. See `docs/agents/saved-payment-methods.md`.
