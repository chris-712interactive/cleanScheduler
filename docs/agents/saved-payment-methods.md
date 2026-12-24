# Saved payment methods

A customer, or an office member with `billing.manage`, can save a card or a US bank account on the cleaning company's connected Stripe account and charge an open invoice with it.

## Data

Migration `0156_saved_payment_methods.sql` adds `tenant_customer_payment_methods`. Migration `0171_saved_ach_payment_methods.sql` adds `method_type` (`card` or `us_bank_account`), `bank_name`, and `account_type`, and makes card expiration nullable for a bank row. Apply both by hand. Do not apply them from an agent.

The row stores `stripe_payment_method_id`, `stripe_customer_id`, display fields, and `is_default`. Card rows keep brand, last4, and expiration. Bank rows store the bank name, last4, and checking or savings. Card numbers, CVCs, and full account or routing numbers are not columns. One default per customer, shared across cards and bank accounts. The Stripe customer must already be the row in `tenant_customer_stripe_customers` for that same customer. `recorded_via` gains `stripe_saved_card` and `stripe_saved_ach`. A Stripe payment intent id on `tenant_invoice_payments` is unique when it is set, so the same charge is not recorded twice.

RLS is forced. Owners and admins (`is_tenant_office_member`) can read and write. A platform admin can read during a live support session. The customer identity can read their own rows through `customer_owns_saved_payment_method`, which is security definer with `search_path` pinned to `public`. Customers do not get an insert policy; the app writes with the service role after it checks the portal link. Field employees and viewers do not see the rows through RLS. `user_metadata` is not read.

## App

`/payment-methods` lists cards and bank accounts per linked company. A card SetupIntent stays card-only. A separate SetupIntent collects a US bank account with Financial Connections and microdeposit fallback. The office customer page does the same when the member has `billing.view` (manage to change methods). An open invoice can be paid with a saved card or bank account from the customer invoice and from the office invoice when the member has `billing.manage`. Checkout for a new card is still there.

A card charge is a PaymentIntent on the connected account with the same application fee as Checkout. The customer can finish a bank challenge in the browser. An office charge that needs the customer does not complete in the office session.

ACH is US dollars only. A confirmed bank debit usually returns `processing`. The invoice stays open, the in-flight attempt stays locked, and the payment is recorded only when `payment_intent.succeeded` arrives. `payment_intent.payment_failed` releases that lock. A second click reuses the open attempt. If that attempt already stored a PaymentIntent id, the charge path retrieves that intent and does not create another one, because Stripe idempotency keys expire after 24 hours while ACH can stay processing for several business days. A reused attempt with no PaymentIntent yet still calls create with the same idempotency key. Microdeposit setup stays unsaved until the SetupIntent succeeds; `setup_intent.succeeded` can finish that save.

`OUTBOUND_SUPPRESSED` blocks creating, changing, or charging saved methods and does not treat an empty Stripe list as a reason to delete saved rows.

Until `0156` is applied, the screens say saved cards are not available yet. Until `0171` is applied, a bank-account save fails closed on the missing columns.
