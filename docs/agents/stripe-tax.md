# Platform Stripe Tax

`STRIPE_AUTOMATIC_TAX=true` turns on Stripe Tax for Clean Scheduler's own Checkout only: plan subscriptions and text packs. Unset or any value other than `true` (case-insensitive, trimmed) is off. Connect invoice and customer-subscription Checkout are unchanged.

Code: `lib/billing/platformAutomaticTax.ts`. Display lines: `lib/billing/platformTaxLines.ts` and `components/billing/PlatformTaxLines.tsx`. Dashboard steps for the owner: `docs/billing/stripe-tax.md`. Product copy: `docs/product/platform-stripe-tax.md`.

Tax code `txcd_10103001` is **Software as a service (SaaS) - business use** on [docs.stripe.com/tax/tax-codes](https://docs.stripe.com/tax/tax-codes). Checkout writes it onto the Product for the env-configured Price when the flag is on and the current code differs. A failed product write does not block Checkout.

Returning customers get `customer_update.address=auto`, `customer_update.name=auto`, `billing_address_collection=required`, and `tax_id_collection.enabled`. New customers get `billing_address_collection=auto` plus tax ID collection. Do not send `customer_update` without a customer id. Do not set `payment_method_types`.

`openPlatformBillingPortal` is limited to owners, admins, and roles with `billing.manage`. It calls `enableAutomaticTaxOnPlatformSubscription` only when the subscription's Stripe customer matches the tenant row. That update sets `automatic_tax.enabled`, clears `default_tax_rates` and each item's `tax_rates`, and uses `proration_behavior: 'none'`. The portal URL redirect stays outside the `try` that creates the session. There is no platform `subscriptions.create` outside Checkout.

Text-pack crediting uses `amount_subtotal` when present so tax does not reject a $15 or $35 pack. See `docs/agents/text-packs.md`.

Do not call live Stripe from tests or from an agent. Sandbox registrations are not live registrations. Without a collecting registration, Stripe Tax returns no error and collects nothing.
