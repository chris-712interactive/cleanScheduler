import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPlatformSubscriptionCheckoutUrl } from '@/lib/billing/platformCheckout';
import { createTextPackCheckoutUrl } from '@/lib/billing/textPackCheckout';
import {
  PLATFORM_SAAS_TAX_CODE,
  enableAutomaticTaxOnPlatformSubscription,
  ensurePlatformPriceTaxCode,
  isPlatformAutomaticTaxEnabled,
} from '@/lib/billing/platformAutomaticTax';
import {
  PLATFORM_TAX_CHECKOUT_LINE,
  platformPriceLines,
  stripeTaxAmountLines,
} from '@/lib/billing/platformTaxLines';

const { create, retrievePrice, retrieveProduct, updateProduct, retrieveSub, updateSub } =
  vi.hoisted(() => ({
    create: vi.fn(),
    retrievePrice: vi.fn(),
    retrieveProduct: vi.fn(),
    updateProduct: vi.fn(),
    retrieveSub: vi.fn(),
    updateSub: vi.fn(),
  }));

vi.mock('@/lib/stripe/server', () => ({
  getStripe: () => ({
    checkout: { sessions: { create } },
    prices: { retrieve: retrievePrice },
    products: { retrieve: retrieveProduct, update: updateProduct },
    subscriptions: { retrieve: retrieveSub, update: updateSub },
  }),
}));

vi.mock('@/lib/billing/platformPlans', () => ({
  resolvePlatformPriceId: () => 'price_starter_monthly',
}));

const stripe = {
  checkout: { sessions: { create } },
  prices: { retrieve: retrievePrice },
  products: { retrieve: retrieveProduct, update: updateProduct },
  subscriptions: { retrieve: retrieveSub, update: updateSub },
};

function checkoutParams() {
  return {
    tenantId: '11111111-1111-4111-8111-111111111111',
    tenantSlug: 'north-star',
    customerEmail: 'owner@example.test',
    platformPlan: 'starter' as const,
    billingInterval: 'month' as const,
    successUrl: 'https://north-star.lvh.me:3000/billing',
    cancelUrl: 'https://north-star.lvh.me:3000/billing',
  };
}

describe('platform automatic tax', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    create.mockReset();
    retrievePrice.mockReset();
    retrieveProduct.mockReset();
    updateProduct.mockReset();
    retrieveSub.mockReset();
    updateSub.mockReset();
  });

  it('stays off unless the env flag is true', () => {
    expect(isPlatformAutomaticTaxEnabled({ NODE_ENV: 'test' })).toBe(false);
    expect(isPlatformAutomaticTaxEnabled({ NODE_ENV: 'test', STRIPE_AUTOMATIC_TAX: '' })).toBe(
      false,
    );
    expect(isPlatformAutomaticTaxEnabled({ NODE_ENV: 'test', STRIPE_AUTOMATIC_TAX: '1' })).toBe(
      false,
    );
    expect(isPlatformAutomaticTaxEnabled({ NODE_ENV: 'test', STRIPE_AUTOMATIC_TAX: 'false' })).toBe(
      false,
    );
    expect(
      isPlatformAutomaticTaxEnabled({ NODE_ENV: 'test', STRIPE_AUTOMATIC_TAX: ' TRUE ' }),
    ).toBe(true);
  });

  it('shows tax as its own line only when automatic tax is on', () => {
    expect(platformPriceLines('$39.00/month', false)).toEqual([]);
    expect(platformPriceLines('$39.00/month', true)).toEqual([
      { key: 'Subtotal', value: '$39.00/month' },
      { key: 'Tax', value: PLATFORM_TAX_CHECKOUT_LINE },
    ]);
    expect(
      stripeTaxAmountLines(
        { subtotalCents: 3900, taxCents: 273, totalCents: 4173 },
        (cents) => `$${(cents / 100).toFixed(2)}`,
      ),
    ).toEqual([
      { key: 'Subtotal', value: '$39.00' },
      { key: 'Tax', value: '$2.73' },
      { key: 'Total', value: '$41.73' },
    ]);
  });

  it('leaves Checkout unchanged when the flag is off', async () => {
    vi.stubEnv('STRIPE_AUTOMATIC_TAX', '');
    create.mockResolvedValue({ url: 'https://checkout.stripe.test/cs_off' });

    const url = await createPlatformSubscriptionCheckoutUrl(checkoutParams());

    expect(url).toBe('https://checkout.stripe.test/cs_off');
    expect(retrievePrice).not.toHaveBeenCalled();
    const params = create.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(params.automatic_tax).toBeUndefined();
    expect(params.customer_update).toBeUndefined();
    expect(params.tax_id_collection).toBeUndefined();
    expect(params.mode).toBe('subscription');
    expect(params).not.toHaveProperty('payment_method_types');
  });

  it('enables tax, collects a billing address, and saves customer updates', async () => {
    vi.stubEnv('STRIPE_AUTOMATIC_TAX', 'true');
    create.mockResolvedValue({ url: 'https://checkout.stripe.test/cs_on' });
    retrievePrice.mockResolvedValue({
      product: { id: 'prod_saas', tax_code: null },
    });
    updateProduct.mockResolvedValue({ id: 'prod_saas' });

    const url = await createPlatformSubscriptionCheckoutUrl({
      ...checkoutParams(),
      stripeCustomerId: 'cus_existing',
    });

    expect(url).toBe('https://checkout.stripe.test/cs_on');
    expect(updateProduct).toHaveBeenCalledWith('prod_saas', { tax_code: PLATFORM_SAAS_TAX_CODE });
    const params = create.mock.calls[0]?.[0] as {
      automatic_tax: { enabled: boolean };
      billing_address_collection: string;
      customer_update: { address: string; name: string };
      tax_id_collection: { enabled: boolean };
      customer: string;
      mode: string;
    };
    expect(params.mode).toBe('subscription');
    expect(params.customer).toBe('cus_existing');
    expect(params.automatic_tax).toEqual({ enabled: true });
    expect(params.billing_address_collection).toBe('required');
    expect(params.customer_update).toEqual({ address: 'auto', name: 'auto' });
    expect(params.tax_id_collection).toEqual({ enabled: true });
  });

  it('does not send customer_update for a new customer', async () => {
    vi.stubEnv('STRIPE_AUTOMATIC_TAX', 'true');
    create.mockResolvedValue({ url: 'https://checkout.stripe.test/cs_new' });
    retrievePrice.mockResolvedValue({
      product: { id: 'prod_saas', tax_code: PLATFORM_SAAS_TAX_CODE },
    });

    await createPlatformSubscriptionCheckoutUrl(checkoutParams());

    expect(updateProduct).not.toHaveBeenCalled();
    const params = create.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(params.billing_address_collection).toBe('auto');
    expect(params.customer_update).toBeUndefined();
    expect(params.customer_email).toBe('owner@example.test');
  });

  it('enables tax on text-pack Checkout and still returns a url if the product write fails', async () => {
    vi.stubEnv('STRIPE_AUTOMATIC_TAX', 'true');
    vi.stubEnv('STRIPE_PRICE_TEXT_PACK_1000', 'price_pack_1000');
    create.mockResolvedValue({ url: 'https://checkout.stripe.test/cs_pack' });
    retrievePrice.mockRejectedValue(new Error('stripe down'));

    const url = await createTextPackCheckoutUrl({
      tenantId: '11111111-1111-4111-8111-111111111111',
      tenantSlug: 'north-star',
      customerEmail: 'owner@example.test',
      packKey: 'pack_1000',
      successUrl: 'https://north-star.lvh.me:3000/billing',
      cancelUrl: 'https://north-star.lvh.me:3000/billing',
    });

    expect(url).toBe('https://checkout.stripe.test/cs_pack');
    const params = create.mock.calls[0]?.[0] as {
      mode: string;
      automatic_tax?: { enabled: boolean };
    };
    expect(params.mode).toBe('payment');
    expect(params.automatic_tax).toEqual({ enabled: true });
    expect(params).not.toHaveProperty('payment_method_types');
  });

  it('writes the SaaS tax code when the expanded product is only an id', async () => {
    retrievePrice.mockResolvedValue({ product: 'prod_from_id' });
    retrieveProduct.mockResolvedValue({ id: 'prod_from_id', tax_code: 'txcd_00000000' });
    updateProduct.mockResolvedValue({ id: 'prod_from_id' });

    await ensurePlatformPriceTaxCode(stripe as never, 'price_pack_1000');

    expect(retrieveProduct).toHaveBeenCalledWith('prod_from_id');
    expect(updateProduct).toHaveBeenCalledWith('prod_from_id', {
      tax_code: PLATFORM_SAAS_TAX_CODE,
    });
  });

  it('enables automatic tax, clears item tax rates, and does not prorate', async () => {
    vi.stubEnv('STRIPE_AUTOMATIC_TAX', 'true');
    retrieveSub.mockResolvedValue({
      id: 'sub_123',
      customer: 'cus_123',
      automatic_tax: { enabled: false },
      items: { data: [{ id: 'si_1', tax_rates: [{ id: 'txr_old' }] }] },
    });
    updateSub.mockResolvedValue({ id: 'sub_123' });

    await enableAutomaticTaxOnPlatformSubscription(stripe as never, 'sub_123', 'cus_123');

    expect(updateSub).toHaveBeenCalledWith('sub_123', {
      automatic_tax: { enabled: true },
      default_tax_rates: '',
      proration_behavior: 'none',
      items: [{ id: 'si_1', tax_rates: '' }],
    });

    updateSub.mockClear();
    retrieveSub.mockResolvedValue({
      id: 'sub_123',
      customer: { id: 'cus_123' },
      automatic_tax: { enabled: true },
      items: { data: [] },
    });
    await enableAutomaticTaxOnPlatformSubscription(stripe as never, 'sub_123', 'cus_123');
    expect(updateSub).not.toHaveBeenCalled();
  });

  it('skips the subscription update when the customer does not match', async () => {
    vi.stubEnv('STRIPE_AUTOMATIC_TAX', 'true');
    retrieveSub.mockResolvedValue({
      id: 'sub_123',
      customer: 'cus_other',
      automatic_tax: { enabled: false },
      items: { data: [{ id: 'si_1', tax_rates: [] }] },
    });

    await enableAutomaticTaxOnPlatformSubscription(stripe as never, 'sub_123', 'cus_123');

    expect(updateSub).not.toHaveBeenCalled();
  });

  it('does not update a subscription when the flag is off', async () => {
    vi.stubEnv('STRIPE_AUTOMATIC_TAX', '');
    await enableAutomaticTaxOnPlatformSubscription(stripe as never, 'sub_123', 'cus_123');
    expect(retrieveSub).not.toHaveBeenCalled();
  });
});
