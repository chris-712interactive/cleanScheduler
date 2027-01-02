/**
 * Dry-run by default. Records platform commission payments that already exist
 * in Stripe only when --apply is passed. Launch tracking starts when the
 * webhook is live; this script is for an operator, not an automatic backfill.
 *
 *   npx tsx scripts/backfill-platform-commissions.mts
 *   npx tsx scripts/backfill-platform-commissions.mts --apply
 */
import { createAdminClient } from '../lib/supabase/server';
import { getStripe } from '../lib/stripe/server';
import { recordCommissionFromInvoice } from '../lib/commissions/recordPayment';

const apply = process.argv.includes('--apply');

async function main() {
  const stripe = getStripe();
  if (!stripe) {
    throw new Error('Stripe is not configured.');
  }
  const admin = createAdminClient();
  let seen = 0;
  let recorded = 0;
  for await (const invoice of stripe.invoices.list({ status: 'paid', limit: 100 })) {
    seen += 1;
    if (!apply) {
      console.log(`dry-run invoice ${invoice.id} amount_paid=${invoice.amount_paid ?? 0}`);
      continue;
    }
    await recordCommissionFromInvoice(admin, invoice);
    recorded += 1;
  }
  console.log(
    apply
      ? `Applied commission recording for ${recorded} paid invoices (seen ${seen}).`
      : `Dry run only. ${seen} paid invoices would be considered. Re-run with --apply to write.`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
