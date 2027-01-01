/**
 * Stripe test-clock checks for the founding offer.
 * Refuses any key that is not a test key. Does not run without STRIPE_SECRET_KEY.
 *
 *   STRIPE_SECRET_KEY=sk_test_... \
 *   STRIPE_PLATFORM_PRICE_STARTER_MONTHLY=price_... \
 *   STRIPE_PLATFORM_PRICE_BUSINESS_MONTHLY=price_... \
 *   npx tsx scripts/founding-offer-stripe-test-clock.mts
 *
 *   npx tsx scripts/founding-offer-stripe-test-clock.mts --remaining
 */
import { getStripe } from '../lib/stripe/server';
import {
  foundingMonthlyScheduleCreateParams,
  releaseFoundingScheduleForYes,
} from '../lib/billing/foundingSchedule';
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
const remainingOnly = process.argv.includes('--remaining');
const PAYMENT_SETTLE_SECONDS = 2 * 60 * 60;
function plusTwoMonths(unix: number): number {
  const date = new Date(unix * 1000);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + 2);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return Math.floor(date.getTime() / 1000);
}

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
  const clock = await waitForClock(clockId);
  let current = clock.frozen_time;
  while (current < unix) {
    const next = Math.min(unix, plusTwoMonths(current));
    await stripe.testHelpers.testClocks.advance(clockId, { frozen_time: next });
    const ready = await waitForClock(clockId);
    current = ready.frozen_time;
  }
}

async function invoicesFor(customerId: string) {
  const list = await stripe.invoices.list({ customer: customerId, limit: 20 });
  return list.data
    .filter((invoice) => invoice.status === 'paid' || invoice.status === 'open')
    .sort((a, b) => (a.created ?? 0) - (b.created ?? 0));
}

async function waitForPaidInvoice(customerId: string, count: number) {
  for (let i = 0; i < 20; i += 1) {
    const paid = (await invoicesFor(customerId)).filter(
      (invoice) => invoice.status === 'paid' && (invoice.amount_paid ?? 0) > 0,
    );
    if (paid.length >= count) return paid;
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  return (await invoicesFor(customerId)).filter(
    (invoice) => invoice.status === 'paid' && (invoice.amount_paid ?? 0) > 0,
  );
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

  await advance(clock.id, freeEnds + PAYMENT_SETTLE_SECONDS);
  const paidAfterStart = await waitForPaidInvoice(customer.id, 1);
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
    await advance(clock.id, Math.floor(Date.parse(iso) / 1000) + PAYMENT_SETTLE_SECONDS);
  }
  const six = await waitForPaidInvoice(customer.id, 6);
  assert(six.length === 6, `${plan}: expected 6 paid invoices, got ${six.length}`);
  for (const invoice of six) {
    assert(
      invoice.amount_paid === expectedCents,
      `${plan}: invoice ${invoice.id} was ${invoice.amount_paid}, expected ${expectedCents}`,
    );
  }

  await advance(
    clock.id,
    Math.floor(Date.parse('2026-09-02T12:00:00.000Z') / 1000) + PAYMENT_SETTLE_SECONDS,
  );
  const afterSeventh = (await invoicesFor(customer.id)).filter(
    (invoice) => invoice.status === 'paid' && (invoice.amount_paid ?? 0) > 0,
  );
  assert(afterSeventh.length === 6, `${plan}: a seventh paid invoice was created`);
}

async function runEarlyYes(
  plan: 'starter' | 'business',
  priceId: string,
  halfCents: number,
  regularCents: number,
) {
  const start = Math.floor(Date.parse('2026-01-31T12:00:00.000Z') / 1000);
  const freeEnds = Math.floor(Date.parse('2026-03-02T12:00:00.000Z') / 1000);
  const clock = await stripe.testHelpers.testClocks.create({
    frozen_time: start,
    name: `founding-early-yes-${plan}`,
  });
  clocks.push(clock.id);
  const customer = await stripe.customers.create({
    test_clock: clock.id,
    email: `founding-early-${plan}-${clock.id}@example.test`,
  });
  const paymentMethodId = await attachCard(customer.id, 'tok_visa');
  const schedule = await stripe.subscriptionSchedules.create(
    foundingMonthlyScheduleCreateParams({
      customerId: customer.id,
      plan,
      priceId,
      paymentMethodId,
      tenantId: `clock-early-${plan}`,
      tenantSlug: `clock-early-${plan}`,
      freeEndsAt: new Date(freeEnds * 1000).toISOString(),
      now: new Date(start * 1000),
    }),
  );
  await advance(clock.id, freeEnds + PAYMENT_SETTLE_SECONDS);
  const firstPaid = await waitForPaidInvoice(customer.id, 1);
  assert(firstPaid.length >= 1, `${plan} early yes: first invoice should be paid before release`);
  assert(
    firstPaid[0]?.amount_paid === halfCents,
    `${plan} early yes: first invoice should be the discounted price`,
  );
  const startedSchedule = await stripe.subscriptionSchedules.retrieve(schedule.id);
  const subscriptionId =
    typeof startedSchedule.subscription === 'string'
      ? startedSchedule.subscription
      : (startedSchedule.subscription?.id ?? startedSchedule.released_subscription);
  assert(subscriptionId, `${plan} early yes: subscription missing after the first invoice`);
  await releaseFoundingScheduleForYes(stripe, schedule.id);
  if (subscriptionId) {
    const released = await stripe.subscriptions.retrieve(subscriptionId);
    assert(!released.cancel_at, `${plan} early yes: cancel_at should be cleared after release`);
    assert(
      !released.cancel_at_period_end,
      `${plan} early yes: cancel_at_period_end should be cleared after release`,
    );
  }

  const monthEnds = [
    '2026-04-02T12:00:00.000Z',
    '2026-05-02T12:00:00.000Z',
    '2026-06-02T12:00:00.000Z',
    '2026-07-02T12:00:00.000Z',
    '2026-08-02T12:00:00.000Z',
    '2026-09-02T12:00:00.000Z',
  ];
  for (const iso of monthEnds) {
    await advance(clock.id, Math.floor(Date.parse(iso) / 1000) + PAYMENT_SETTLE_SECONDS);
  }
  const paid = await waitForPaidInvoice(customer.id, 7);
  assert(paid.length >= 7, `${plan} early yes should keep billing after the founding months`);
  for (const invoice of paid.slice(0, 6)) {
    assert(
      invoice.amount_paid === halfCents,
      `${plan} early yes: founding invoice ${invoice.id} was ${invoice.amount_paid}, expected ${halfCents}`,
    );
  }
  assert(
    paid[6]?.amount_paid === regularCents,
    `${plan} early yes: the invoice after the sixth discounted one should be ${regularCents}`,
  );
}

async function runLateYes() {
  const priceId = businessPrice;
  const start = Math.floor(Date.parse('2026-01-31T12:00:00.000Z') / 1000);
  const freeEnds = Math.floor(Date.parse('2026-03-02T12:00:00.000Z') / 1000);
  const offerEnds = Math.floor(Date.parse('2026-09-02T12:00:00.000Z') / 1000);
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
  const lateBeforeYes = await waitForPaidInvoice(lateCustomer.id, 6);
  assert(lateBeforeYes.length === 6, 'late yes path should stop after six founding invoices');
  await stripe.subscriptions.create({
    customer: lateCustomer.id,
    items: [{ price: priceId }],
    default_payment_method: latePm,
  });
  const lateAfterYes = await waitForPaidInvoice(lateCustomer.id, 7);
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
  const startedSchedule = await stripe.subscriptionSchedules.retrieve(schedule.id);
  const subscriptionId =
    typeof startedSchedule.subscription === 'string'
      ? startedSchedule.subscription
      : (startedSchedule.subscription?.id ?? startedSchedule.released_subscription);
  let invoiceStatus: string | null = null;
  let subscriptionStatus: string | null = null;
  const latestAdvance = start + 60 * 24 * 60 * 60;
  for (let i = 0; i < 20; i += 1) {
    const invoices = await invoicesFor(customer.id);
    invoiceStatus = invoices[0]?.status ?? null;
    if (subscriptionId) {
      const subscription = await stripe.subscriptions.retrieve(subscriptionId);
      subscriptionStatus = subscription.status;
    }
    if (invoiceStatus === 'open' && subscriptionStatus === 'past_due') break;
    const clockNow = await waitForClock(clock.id);
    if (clockNow.frozen_time >= latestAdvance) break;
    await advance(clock.id, Math.min(latestAdvance, clockNow.frozen_time + 24 * 60 * 60));
  }
  assert(
    invoiceStatus === 'open',
    `declined card should leave the invoice open, got ${invoiceStatus}`,
  );
  assert(
    subscriptionStatus === 'past_due',
    `declined card should leave the subscription past_due, got ${subscriptionStatus}`,
  );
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
  if (!remainingOnly) {
    await runPlan('business', businessPrice, 6450);
    await runPlan('starter', starterPrice, 1950);
  }
  await runEarlyYes('business', businessPrice, 6450, 12900);
  await runEarlyYes('starter', starterPrice, 1950, 3900);
  await runLateYes();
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
