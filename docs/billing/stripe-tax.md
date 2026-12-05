# Stripe Tax for Clean Scheduler billing

Stripe Tax applies to what a cleaning business pays Clean Scheduler: the Starter, Business, and Pro subscriptions ($39, $129, and $299 before tax) and the prepaid text packs ($15 and $35 before tax).

It does not apply to invoices a cleaning business sends to its own customers. Those stay on the connected account, without `automatic_tax`.

The app flag is **`STRIPE_AUTOMATIC_TAX`**. Set it to `true` to turn tax on for that deployment. Unset, blank, or any other value leaves it off. Turn it on in Vercel only after the Stripe account for that environment has Stripe Tax active and a registration that is collecting.

## Product tax code

Platform products use Stripe tax code **`txcd_10103001`**, category **Software as a service (SaaS) - business use**.

That id and category name are on the [Stripe product tax code list](https://docs.stripe.com/tax/tax-codes). The code is for cloud software that is not customized for one buyer and is not downloaded, sold for use by a business. The business-use versus personal-use split matters for US sales. Clean Scheduler is sold to cleaning companies, so this is the business-use SaaS code rather than `txcd_10103000` (personal use) or the generic digital code `txcd_10000000`.

Text packs are prepaid SMS segments inside that same software. Checkout writes `txcd_10103001` onto the Product behind each configured Price when the flag is on and the product does not already have that code. Price ids still come from the existing env vars (`STRIPE_PLATFORM_PRICE_*`, `STRIPE_PRICE_TEXT_PACK_1000`, `STRIPE_PRICE_TEXT_PACK_2500`). A tax advisor can choose a different code; if they do, say so before the next checkout, because checkout overwrites a different code on those products.

Prices stay **tax exclusive**: the catalog amount is before tax, and tax is a separate line. If a Price has `tax_behavior` unset, set the default tax behavior in Tax settings to exclusive so $39 / $129 / $299 and the text-pack prices stay the pre-tax amounts. Exclusive tax increases the charged total where a registration is collecting.

## What the app sends

When `STRIPE_AUTOMATIC_TAX=true`:

- Subscription Checkout and text-pack Checkout set `automatic_tax.enabled` to true.
- Checkout collects a tax ID (`tax_id_collection.enabled`). A business tax ID is what Stripe uses for cross-border business-to-business treatment. Without one, Stripe Tax can treat the sale as business-to-consumer.
- A new customer uses `billing_address_collection=auto`. Checkout collects the address Stripe Tax needs. In the United States that is a full address, not a country code alone.
- A returning customer (an existing Stripe customer id) uses `billing_address_collection=required` and `customer_update` with `address=auto` and `name=auto`, so the address and legal name entered at checkout replace the saved customer values.
- Opening **Manage plan in Stripe** is limited to an owner, an admin, or a role with `billing.manage`. It sets `automatic_tax.enabled` on that workspace's platform subscription when the subscription customer matches the tenant's Stripe customer. The update clears subscription and item tax rates and sets `proration_behavior` to `none`. A rejected update still opens the portal.
- There is no other platform `subscriptions.create` path. New subscriptions are created by Checkout, which carries automatic tax onto the subscription.

Connect invoice Checkout, customer-subscription Checkout, and guest pay are unchanged.

Plan cards, the subscribe picker, the billing plan summary, and text-pack buttons show **Subtotal** and **Tax** as separate lines when the flag is on. Tax on those screens reads "Calculated at checkout" because the amount depends on the billing address. Stripe Checkout, the billing portal, and Stripe's invoice show the calculated tax on its own line.

Text-pack credits match the pre-tax subtotal ($15 or $35). Tax can make `amount_total` larger. That still credits the pack.

## Dashboard setup

Do this in the Stripe account that matches the deployment. A sandbox (or test mode) and live mode do not share tax settings or registrations. Add the live registration before the first real charge. With no active registration, `automatic_tax` does not error: it collects no tax.

Stripe Tax only calculates tax in jurisdictions where a registration is **Collecting**. Adding a registration in Stripe records a registration the business already has with the tax authority. It does not register the business with the state. Filing a return is separate from collecting. Confirm obligations with a tax advisor. The steps below are the ones this product expects for the current origin, not a ruling about other states.

1. Open [Tax settings](https://dashboard.stripe.com/settings/tax) and enable Stripe Tax.
2. Set the head office (origin) address. Tax settings stay `pending` until that address is saved, and automatic tax does not calculate while the status is pending. Adding a registration without a head office address returns an error.
3. Open **Tax → Locations → Add registration** and add the Florida registration. Use the registration number from the Florida Department of Revenue. The registration should show as Collecting.
4. Repeat steps 1–3 in the sandbox used by local and dev, and again in live mode. Sandbox registrations do not appear in live mode.
5. On each platform Price, confirm `tax_behavior` is exclusive (or leave it unset and set the account default to exclusive).
6. On each platform Product, set the tax code to `txcd_10103001`, or leave it empty and let the first taxed checkout write it.
7. In Vercel, set `STRIPE_AUTOMATIC_TAX` to `true` for that environment only. Production uses the live Stripe account. Dev uses the sandbox. Do not put a secret in this variable.
8. Existing live subscriptions created before the flag was on do not pick up tax by themselves. Stripe's [tax migration tool](https://docs.stripe.com/billing/taxes/migration) is live mode only. **Manage plan in Stripe**, for an owner, admin, or billing manager, also turns automatic tax on for that one subscription when the flag is on and the Stripe customer matches. That update does not prorate. Exclusive tax can raise the next invoice where Florida (or another active registration) applies.

Threshold monitoring (Dashboard → Tax → Locations → Needs attention) watches live charges and can flag other jurisdictions. It does not watch sandbox payments, and it does not cover physical-presence obligations. Treat it as a prompt to talk with a tax advisor, not as a decision that a new registration is required.

## How to confirm

Use a sandbox. Do not create live tax calculations; Stripe charges for those in registered jurisdictions.

Stripe's test guide is [Testing Stripe Tax](https://docs.stripe.com/tax/testing). A Florida billing address on a taxed Checkout session should show a tax line when the Florida registration is collecting and the product code is `txcd_10103001`. Read `taxability_reason` on the line (retrieve the Checkout Session with `expand[]=line_items.data.taxes`). `not_collecting` means either no active registration in that jurisdiction or a nontaxable product code. Any other reason means the calculation ran. Zero tax can still be correct for an exemption; confirm that with a tax advisor rather than swapping the tax code to force a charge.

This repository's tests mock the Stripe client. They do not call Stripe.
