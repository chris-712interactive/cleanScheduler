# Saved payment methods

A customer, or an office member with `billing.manage`, can save a card on the cleaning company's connected Stripe account and charge an open invoice with it.

## Data

Migration `0156_saved_payment_methods.sql` adds `tenant_customer_payment_methods`. Apply it by hand. Do not apply it from an agent. `0153`–`0155` are left unused so this file does not collide with other work.

The row stores `stripe_payment_method_id`, `stripe_customer_id`, brand, last4, expiration month and year, and `is_default`. Card numbers and CVCs are not columns. One default per customer. The Stripe customer must already be the row in `tenant_customer_stripe_customers` for that same customer. `recorded_via` gains `stripe_saved_card`. A Stripe payment intent id on `tenant_invoice_payments` is unique when it is set, so the same charge is not recorded twice.

RLS is forced. Owners and admins (`is_tenant_office_member`) can read and write. A platform admin can read during a live support session. The customer identity can read their own rows through `customer_owns_saved_payment_method`, which is security definer with `search_path` pinned to `public`. Customers do not get an insert policy; the app writes with the service role after it checks the portal link. Field employees and viewers do not see the rows through RLS. `user_metadata` is not read.

## App

`/payment-methods` lists cards per linked company and opens a SetupIntent in the Payment Element. The office customer page does the same when the member has `billing.view` (manage to change cards). An open invoice can be paid with a saved card from the customer invoice and from the office invoice when the member has `billing.manage`. Checkout for a new card is still there.

The charge is a PaymentIntent on the connected account with the same application fee as Checkout. The customer can finish a bank challenge in the browser. An office charge that needs the customer does not complete in the office session. `OUTBOUND_SUPPRESSED` blocks creating, changing, or charging cards and does not treat an empty Stripe list as a reason to delete saved rows.

Until `0156` is applied, the screens say saved cards are not available yet.
