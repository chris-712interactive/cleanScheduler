/**
 * Stripe test-clock checks for the founding offer.
 * Refuses any key that is not a test key. Does not run without STRIPE_SECRET_KEY.
 *
 *   STRIPE_SECRET_KEY=sk_test_... \
 *   STRIPE_PLATFORM_PRICE_STARTER_MONTHLY=price_... \
 *   STRIPE_PLATFORM_PRICE_BUSINESS_MONTHLY=price_... \
 *   npx tsx scripts/founding-offer-stripe-test-clock.mts
 */
import { getStripe } from '../lib/stripe/server';
import { foundingMonthlyScheduleCreateParams } from '../lib/billing/foundingSchedule';
import { ensureFoundingHalfCoupon } from '../lib/billing/foundingCoupon';
import { foundingMonthlyPriceMatches } from '../lib/billing/foundingPrices';

const key = process.env.STRIPE_SECRET_KEY?.trim() ?? '';
if (!key) {
  console.error('STRIPE_SECRET_KEY is unset. No Stripe test-clock checks ran.');
  process.exit(1);
}
if (!key.startsWith('sk_test_')) {
  console.error('Refusing a key that is not a Stripe test key.');
  process.exit(1);
}

const starterPrice = process.env.STRIPE_PLATFORM_PRICE_STARTER_MONTHLY?.trim() ?? '';
const businessPrice = process.env.STRIPE_PLATFORM_PRICE_BUSINESS_MONTHLY?.trim() ?? '';
if (!starterPrice || !businessPrice) {
  console.error(
    'Set STRIPE_PLATFORM_PRICE_STARTER_MONTHLY and STRIPE_PLATFORM_PRICE_BUSINESS_MONTHLY before the test-clock run.',
  );
  process.exit(1);
}

const stripe = getStripe();
if (!stripe) {
  console.error('Stripe is not configured. No Stripe test-clock checks ran.');
  process.exit(1);
}
const failures: string[] = [];
const clocks: string[] = [];

function assert(condition: unknown, message: string) {
  if (!condition) failures.push(message);
}

async function waitForClock(clockId: string) {
  for (let i = 0; i < 40; i += 1) {
    const clock = await stripe.testHelpers.testClocks.retrieve(clockId);
    if (clock.status === 'ready') return clock;
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  throw new Error(`Test clock ${clockId} did not become ready.`);
}

async function advance(clockId: string, unix: number) {
  await stripe.testHelpers.testClocks.advance(clockId, { frozen_time: unix });
  await waitForClock(clockId);
}

async function invoicesFor(customerId: string) {
  const list = await stripe.invoices.list({ customer: customerId, limit: 20 });
  return list.data
    .filter((invoice) => invoice.status === 'paid' || invoice.status === 'open')
    .sort((a, b) => (a.created ?? 0) - (b.created ?? 0));
}

async function attachCard(customerId: string, token: string) {
  const method = await stripe.paymentMethods.create({
    type: 'card',
    card: { token },
  });
  await stripe.paymentMethods.attach(method.id, { customer: customerId });
  await stripe.customers.update(customerId, {
    invoice_settings: { default_payment_method: method.id },
  });
  return method.id;
}

async function runPlan(plan: 'starter' | 'business', priceId: string, expectedCents: number) {
  const price = await stripe.prices.retrieve(priceId);
  if (
    !foundingMonthlyPriceMatches(
      {
        id: price.id,
        unit_amount: price.unit_amount,
        currency: price.currency,
        type: price.type,
        recurring: price.recurring,
      },
      plan,
    )
  ) {
    throw new Error(`${plan} monthly price is not the expected recurring USD amount.`);
  }
  const coupon = await ensureFoundingHalfCoupon(stripe, { plan, monthlyPriceId: priceId });
  if (!coupon.ok) throw new Error(coupon.error);

  const start = Math.floor(Date.parse('2026-01-31T12:00:00.000Z') / 1000);
  const freeEnds = Math.floor(Date.parse('2026-03-02T12:00:00.000Z') / 1000);
  const clock = await stripe.testHelpers.testClocks.create({
    frozen_time: start,
    name: `founding-${plan}-jan31`,
  });
  clocks.push(clock.id);
  const customer = await stripe.customers.create({
    test_clock: clock.id,
    email: `founding-${plan}-${clock.id}@example.test`,
    name: `Founding ${plan} test clock`,
  });
  const paymentMethodId = await attachCard(customer.id, 'tok_visa');
  const params = foundingMonthlyScheduleCreateParams({
    customerId: customer.id,
    plan,
    priceId,
    paymentMethodId,
    tenantId: `clock-${plan}`,
    tenantSlug: `clock-${plan}`,
    freeEndsAt: new Date(freeEnds * 1000).toISOString(),
    now: new Date(start * 1000),
  });
  assert(params.start_date === freeEnds, `${plan}: paid phase should start when free days end`);
  const schedule = await stripe.subscriptionSchedules.create(params, {
    idempotencyKey: `founding-clock-${plan}-${clock.id}`,
  });
  assert(schedule.end_behavior === 'cancel', `${plan}: schedule end_behavior should be cancel`);

  const beforeFreeEnd = (await invoicesFor(customer.id)).filter(
    (invoice) => (invoice.amount_paid ?? 0) > 0,
  );
  assert(beforeFreeEnd.length === 0, `${plan}: nothing should be charged before the free days end`);

  await advance(clock.id, freeEnds + 60);
  const afterStart = await invoicesFor(customer.id);
  const paidAfterStart = afterStart.filter((invoice) => invoice.status === 'paid');
  assert(paidAfterStart.length >= 1, `${plan}: first paid invoice missing after free days`);
  if (paidAfterStart[0]) {
    assert(
      paidAfterStart[0].amount_paid === expectedCents,
      `${plan}: first invoice was ${paidAfterStart[0].amount_paid}, expected ${expectedCents}`,
    );
  }

  const monthEnds = [
    '2026-04-02T12:00:00.000Z',
    '2026-05-02T12:00:00.000Z',
    '2026-06-02T12:00:00.000Z',
    '2026-07-02T12:00:00.000Z',
    '2026-08-02T12:00:00.000Z',
  ];
  for (const iso of monthEnds) {
    await advance(clock.id, Math.floor(Date.parse(iso) / 1000) + 60);
  }
  const six = (await invoicesFor(customer.id)).filter(
    (invoice) => invoice.status === 'paid' && (invoice.amount_paid ?? 0) > 0,
  );
  assert(six.length === 6, `${plan}: expected 6 paid invoices, got ${six.length}`);
  for (const invoice of six) {
    assert(
      invoice.amount_paid === expectedCents,
      `${plan}: invoice ${invoice.id} was ${invoice.amount_paid}, expected ${expectedCents}`,
    );
  }

  await advance(clock.id, Math.floor(Date.parse('2026-09-02T12:00:00.000Z') / 1000) + 60);
  const afterSeventh = (await invoicesFor(customer.id)).filter(
    (invoice) => invoice.status === 'paid' && (invoice.amount_paid ?? 0) > 0,
  );
  assert(afterSeventh.length === 6, `${plan}: a seventh paid invoice was created`);
}

async function runEarlyAndLateYes() {
  const priceId = businessPrice;
  const start = Math.floor(Date.parse('2026-01-31T12:00:00.000Z') / 1000);
  const freeEnds = Math.floor(Date.parse('2026-03-02T12:00:00.000Z') / 1000);
  const offerEnds = Math.floor(Date.parse('2026-09-02T12:00:00.000Z') / 1000);

  const earlyClock = await stripe.testHelpers.testClocks.create({
    frozen_time: start,
    name: 'founding-early-yes',
  });
  clocks.push(earlyClock.id);
  const earlyCustomer = await stripe.customers.create({
    test_clock: earlyClock.id,
    email: `founding-early-${earlyClock.id}@example.test`,
  });
  const earlyPm = await attachCard(earlyCustomer.id, 'tok_visa');
  const earlySchedule = await stripe.subscriptionSchedules.create(
    foundingMonthlyScheduleCreateParams({
      customerId: earlyCustomer.id,
      plan: 'business',
      priceId,
      paymentMethodId: earlyPm,
      tenantId: 'clock-early',
      tenantSlug: 'clock-early',
      freeEndsAt: new Date(freeEnds * 1000).toISOString(),
      now: new Date(start * 1000),
    }),
  );
  await advance(earlyClock.id, freeEnds + 60);
  await stripe.subscriptionSchedules.release(earlySchedule.id);
  await advance(earlyClock.id, offerEnds + 86400);
  const earlyPaid = (await invoicesFor(earlyCustomer.id)).filter(
    (invoice) => invoice.status === 'paid' && (invoice.amount_paid ?? 0) > 0,
  );
  assert(earlyPaid.length >= 7, 'early yes should keep billing after the founding months');
  const lastEarly = earlyPaid[earlyPaid.length - 1];
  assert(lastEarly?.amount_paid === 12900, 'early yes should charge the regular Business price');

  const lateClock = await stripe.testHelpers.testClocks.create({
    frozen_time: start,
    name: 'founding-late-yes',
  });
  clocks.push(lateClock.id);
  const lateCustomer = await stripe.customers.create({
    test_clock: lateClock.id,
    email: `founding-late-${lateClock.id}@example.test`,
  });
  const latePm = await attachCard(lateCustomer.id, 'tok_visa');
  await stripe.subscriptionSchedules.create(
    foundingMonthlyScheduleCreateParams({
      customerId: lateCustomer.id,
      plan: 'business',
      priceId,
      paymentMethodId: latePm,
      tenantId: 'clock-late',
      tenantSlug: 'clock-late',
      freeEndsAt: new Date(freeEnds * 1000).toISOString(),
      now: new Date(start * 1000),
    }),
  );
  await advance(lateClock.id, offerEnds + 86400);
  const lateBeforeYes = (await invoicesFor(lateCustomer.id)).filter(
    (invoice) => invoice.status === 'paid' && (invoice.amount_paid ?? 0) > 0,
  );
  assert(lateBeforeYes.length === 6, 'late yes path should stop after six founding invoices');
  await stripe.subscriptions.create({
    customer: lateCustomer.id,
    items: [{ price: priceId }],
    default_payment_method: latePm,
  });
  const lateAfterYes = (await invoicesFor(lateCustomer.id)).filter(
    (invoice) => invoice.status === 'paid' && (invoice.amount_paid ?? 0) > 0,
  );
  assert(lateAfterYes.length === 7, 'late yes should create the first regular invoice');
  assert(
    lateAfterYes[6]?.amount_paid === 12900,
    'late yes first regular invoice should be the Business price',
  );
}

async function runDeclinedCard() {
  const start = Math.floor(Date.parse('2026-01-31T12:00:00.000Z') / 1000);
  const clock = await stripe.testHelpers.testClocks.create({
    frozen_time: start,
    name: 'founding-declined-card',
  });
  clocks.push(clock.id);
  const customer = await stripe.customers.create({
    test_clock: clock.id,
    email: `founding-decline-${clock.id}@example.test`,
  });
  const paymentMethodId = await attachCard(customer.id, 'tok_chargeCustomerFail');
  const schedule = await stripe.subscriptionSchedules.create(
    foundingMonthlyScheduleCreateParams({
      customerId: customer.id,
      plan: 'starter',
      priceId: starterPrice,
      paymentMethodId,
      tenantId: 'clock-decline',
      tenantSlug: 'clock-decline',
      freeEndsAt: null,
      now: new Date(start * 1000),
    }),
  );
  await waitForClock(clock.id);
  const subscriptionId =
    typeof schedule.subscription === 'string'
      ? schedule.subscription
      : (schedule.subscription?.id ?? null);
  if (subscriptionId) {
    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    assert(
      subscription.status === 'incomplete' || subscription.status === 'past_due',
      `declined card should not leave an active subscription, got ${subscription.status}`,
    );
  } else {
    const invoices = await invoicesFor(customer.id);
    assert(
      invoices.every((invoice) => invoice.status !== 'paid'),
      'declined card should not produce a paid invoice',
    );
  }
  const declinedPaid = (await invoicesFor(customer.id)).filter(
    (invoice) => invoice.status === 'paid' && (invoice.amount_paid ?? 0) > 0,
  );
  assert(declinedPaid.length === 0, 'declined first payment should not grant a paid invoice');
}

async function deleteClocks() {
  for (const clockId of clocks) {
    try {
      await stripe.testHelpers.testClocks.del(clockId);
    } catch (error) {
      console.error(
        `Could not delete test clock ${clockId}: ${error instanceof Error ? error.message : error}`,
      );
    }
  }
}

try {
  await runPlan('business', businessPrice, 6450);
  await runPlan('starter', starterPrice, 1950);
  await runEarlyAndLateYes();
  await runDeclinedCard();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  await deleteClocks();
  process.exit(1);
}

await deleteClocks();

if (failures.length > 0) {
  for (const failure of failures) console.error(failure);
  process.exit(1);
}
console.log('Founding test-clock checks passed.');
