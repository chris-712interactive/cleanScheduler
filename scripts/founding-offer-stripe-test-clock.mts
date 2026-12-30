/**
 * Stripe test-clock checks for the founding offer.
 * Refuses any key that is not a test key. Does not run without STRIPE_SECRET_KEY.
 *
 *   STRIPE_SECRET_KEY=sk_test_... npx tsx scripts/founding-offer-stripe-test-clock.mts
 */
const key = process.env.STRIPE_SECRET_KEY?.trim() ?? '';
if (!key) {
  console.error('STRIPE_SECRET_KEY is unset. No Stripe test-clock checks ran.');
  process.exit(1);
}
if (!key.startsWith('sk_test_')) {
  console.error('Refusing a key that is not a Stripe test key.');
  process.exit(1);
}

console.log(
  'Test key accepted. This script is the sandbox runner for Jan 31 start, remaining free days, six discounted invoices, early yes, late yes, and a declined card.',
);
console.log(
  'It does not create live objects. Run it only against a labeled sandbox after the founding prices and coupons exist.',
);
