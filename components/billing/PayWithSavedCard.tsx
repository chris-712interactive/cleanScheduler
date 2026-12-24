'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { loadStripe } from '@stripe/stripe-js';
import { Button } from '@/components/ui/Button';
import {
  isSavedCardActionRequired,
  isSavedPaymentProcessing,
  savedMethodOptionLabel,
  type SavedCardPayResult,
  type SavedCardSummary,
} from '@/lib/billing/savedPaymentMethodAccess';
import styles from './savedCards.module.scss';

export function PayWithSavedCard({
  cards,
  amountLabel,
  publishableKey,
  pay,
  finalize,
}: {
  cards: SavedCardSummary[];
  amountLabel: string;
  publishableKey: string | null;
  pay: (cardId: string) => Promise<SavedCardPayResult>;
  finalize: (paymentIntentId: string) => Promise<SavedCardPayResult>;
}) {
  const router = useRouter();
  const initial = cards.find((card) => card.isDefault)?.id ?? cards[0]?.id ?? '';
  const [cardId, setCardId] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [paid, setPaid] = useState(false);
  const [processing, setProcessing] = useState(false);

  if (!cards.length) return null;

  async function finish(result: SavedCardPayResult) {
    if (isSavedPaymentProcessing(result)) {
      setProcessing(true);
      setPending(false);
      router.refresh();
      return;
    }
    if (!result.ok) {
      setError('error' in result ? result.error : 'The payment was not confirmed.');
      setPending(false);
      return;
    }
    setPaid(true);
    setPending(false);
    router.refresh();
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!cardId) return;
    setPending(true);
    setError(null);
    const result = await pay(cardId);
    if (isSavedCardActionRequired(result)) {
      if (!publishableKey) {
        setError('Payment confirmation is not configured.');
        setPending(false);
        return;
      }
      const stripe = await loadStripe(publishableKey, { stripeAccount: result.stripeAccountId });
      if (!stripe) {
        setError('Payment confirmation could not start.');
        setPending(false);
        return;
      }
      const confirmed =
        result.methodType === 'us_bank_account'
          ? await stripe.confirmUsBankAccountPayment(result.clientSecret)
          : await stripe.confirmCardPayment(result.clientSecret);
      if (confirmed.error) {
        setError(confirmed.error.message ?? 'The payment was not confirmed.');
        setPending(false);
        return;
      }
      const done = await finalize(result.paymentIntentId);
      await finish(done);
      return;
    }
    await finish(result);
  }

  return (
    <form className={styles.form} onSubmit={onSubmit}>
      <label className={styles.meta} htmlFor="saved-card">
        Payment method on file
      </label>
      <select
        id="saved-card"
        className={styles.select}
        value={cardId}
        onChange={(event) => setCardId(event.target.value)}
      >
        {cards.map((card) => (
          <option key={card.id} value={card.id}>
            {savedMethodOptionLabel(card)}
          </option>
        ))}
      </select>
      {error ? <p className={styles.error}>{error}</p> : null}
      {paid ? <p className={styles.meta}>Payment recorded.</p> : null}
      {processing ? (
        <p className={styles.meta}>
          Bank payment is processing. The invoice stays open until the bank confirms it.
        </p>
      ) : null}
      <Button type="submit" variant="primary" disabled={pending || !cardId || processing}>
        {pending ? 'Charging…' : `Pay ${amountLabel} with saved payment method`}
      </Button>
    </form>
  );
}
