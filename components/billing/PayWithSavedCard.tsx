'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { loadStripe } from '@stripe/stripe-js';
import { Button } from '@/components/ui/Button';
import {
  isSavedCardActionRequired,
  savedCardExpiryLabel,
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

  if (!cards.length) return null;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!cardId) return;
    setPending(true);
    setError(null);
    const result = await pay(cardId);
    if (isSavedCardActionRequired(result)) {
      if (!publishableKey) {
        setError('Card confirmation is not configured.');
        setPending(false);
        return;
      }
      const stripe = await loadStripe(publishableKey, { stripeAccount: result.stripeAccountId });
      if (!stripe) {
        setError('Card confirmation could not start.');
        setPending(false);
        return;
      }
      const confirmed = await stripe.confirmCardPayment(result.clientSecret);
      if (confirmed.error) {
        setError(confirmed.error.message ?? 'The card was not confirmed.');
        setPending(false);
        return;
      }
      const done = await finalize(result.paymentIntentId);
      if (!done.ok) {
        setError('error' in done ? done.error : 'The card was not confirmed.');
        setPending(false);
        return;
      }
      setPaid(true);
      setPending(false);
      router.refresh();
      return;
    }
    if (!result.ok) {
      setError(result.error);
      setPending(false);
      return;
    }
    setPaid(true);
    setPending(false);
    router.refresh();
  }

  return (
    <form className={styles.form} onSubmit={onSubmit}>
      <label className={styles.meta} htmlFor="saved-card">
        Card on file
      </label>
      <select
        id="saved-card"
        className={styles.select}
        value={cardId}
        onChange={(event) => setCardId(event.target.value)}
      >
        {cards.map((card) => (
          <option key={card.id} value={card.id}>
            {card.brandLabel} •••• {card.last4} ·{' '}
            {savedCardExpiryLabel(card.expMonth, card.expYear)}
            {card.isDefault ? ' · Default' : ''}
          </option>
        ))}
      </select>
      {error ? <p className={styles.error}>{error}</p> : null}
      {paid ? <p className={styles.meta}>Payment recorded.</p> : null}
      <Button type="submit" variant="primary" disabled={pending || !cardId}>
        {pending ? 'Charging…' : `Pay ${amountLabel} with saved card`}
      </Button>
    </form>
  );
}
