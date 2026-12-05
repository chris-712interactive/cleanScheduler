import type Stripe from 'stripe';

/**
 * Software as a service (SaaS) - business use.
 * Category name and id are from the Stripe product tax code list:
 * https://docs.stripe.com/tax/tax-codes
 */
export const PLATFORM_SAAS_TAX_CODE = 'txcd_10103001';

/** `true` turns tax on. Anything else, including unset, stays off. */
export function isPlatformAutomaticTaxEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env as { STRIPE_AUTOMATIC_TAX?: string | undefined }).STRIPE_AUTOMATIC_TAX;
  return raw?.trim().toLowerCase() === 'true';
}

type CheckoutTaxParams = Pick<
  Stripe.Checkout.SessionCreateParams,
  'automatic_tax' | 'billing_address_collection' | 'customer_update' | 'tax_id_collection'
>;

/**
 * Checkout params for cleanScheduler's own subscription and text-pack charges.
 * Existing customers save the address and name entered at checkout. New customers
 * let Checkout collect the address Stripe Tax needs.
 */
export function platformCheckoutTaxParams(existingCustomerId: string | null): CheckoutTaxParams {
  if (!isPlatformAutomaticTaxEnabled()) return {};
  if (existingCustomerId) {
    return {
      automatic_tax: { enabled: true },
      tax_id_collection: { enabled: true },
      billing_address_collection: 'required',
      customer_update: { address: 'auto', name: 'auto' },
    };
  }
  return {
    automatic_tax: { enabled: true },
    tax_id_collection: { enabled: true },
    billing_address_collection: 'auto',
  };
}

function taxCodeId(taxCode: string | Stripe.TaxCode | null | undefined): string | null {
  if (!taxCode) return null;
  if (typeof taxCode === 'string') return taxCode;
  return taxCode.id;
}

/**
 * Writes the SaaS business-use tax code onto the Product behind a configured Price.
 * Price ids come from env vars at the call site. Skips the write when the code already matches.
 */
export async function ensurePlatformPriceTaxCode(
  stripe: Pick<Stripe, 'prices' | 'products'>,
  priceId: string,
): Promise<void> {
  const price = await stripe.prices.retrieve(priceId, { expand: ['product'] });
  const expanded = price.product;
  if (!expanded) return;
  const product =
    typeof expanded === 'string' ? await stripe.products.retrieve(expanded) : expanded;
  if ('deleted' in product && product.deleted === true) return;
  const current = 'tax_code' in product ? taxCodeId(product.tax_code) : null;
  if (current === PLATFORM_SAAS_TAX_CODE) return;
  await stripe.products.update(product.id, { tax_code: PLATFORM_SAAS_TAX_CODE });
}

function subscriptionCustomerId(
  customer: Stripe.Subscription['customer'] | null | undefined,
): string | null {
  if (!customer) return null;
  if (typeof customer === 'string') return customer;
  if ('id' in customer && typeof customer.id === 'string') return customer.id;
  return null;
}

/**
 * Turns automatic tax on for one platform subscription.
 * Clears subscription and item tax rates without a proration.
 * Skips the write when the flag is off, tax is already on, or the subscription
 * customer is not the tenant's Stripe customer.
 */
export async function enableAutomaticTaxOnPlatformSubscription(
  stripe: Pick<Stripe, 'subscriptions'>,
  subscriptionId: string,
  expectedCustomerId: string,
): Promise<void> {
  if (!isPlatformAutomaticTaxEnabled()) return;
  const id = subscriptionId.trim();
  const expectedCustomer = expectedCustomerId.trim();
  if (!id || !expectedCustomer) return;
  const current = await stripe.subscriptions.retrieve(id);
  if (subscriptionCustomerId(current.customer) !== expectedCustomer) return;
  if (current.automatic_tax?.enabled) return;
  const items = current.items?.data ?? [];
  await stripe.subscriptions.update(id, {
    automatic_tax: { enabled: true },
    default_tax_rates: '',
    proration_behavior: 'none',
    ...(items.length > 0 ? { items: items.map((item) => ({ id: item.id, tax_rates: '' })) } : {}),
  });
}
