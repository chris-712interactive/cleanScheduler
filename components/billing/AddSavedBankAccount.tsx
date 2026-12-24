'use client';

import { AddSavedCard } from '@/components/billing/AddSavedCard';

export function AddSavedBankAccount({
  publishableKey,
  begin,
  complete,
}: {
  publishableKey: string | null;
  begin: () => Promise<
    { ok: true; clientSecret: string; stripeAccountId: string } | { ok: false; error: string }
  >;
  complete: (setupIntentId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
}) {
  return (
    <AddSavedCard
      publishableKey={publishableKey}
      begin={begin}
      complete={complete}
      startLabel="Add a bank account"
      saveLabel="Save bank account"
      missingKeyLabel="Saving a bank account needs the Stripe publishable key."
      startErrorLabel="Bank account saving is not configured."
      failLabel="The bank account could not be saved."
    />
  );
}
