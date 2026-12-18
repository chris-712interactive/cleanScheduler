'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { loadStripe, type Stripe } from '@stripe/stripe-js';
import { Button } from '@/components/ui/Button';
import styles from './savedCards.module.scss';

type BeginResult =
  { ok: true; clientSecret: string; stripeAccountId: string } | { ok: false; error: string };

type CompleteResult = { ok: true } | { ok: false; error: string };

const stripeCache = new Map<string, Promise<Stripe | null>>();

function stripeFor(publishableKey: string, stripeAccountId: string): Promise<Stripe | null> {
  const cacheKey = `${publishableKey}:${stripeAccountId}`;
  const cached = stripeCache.get(cacheKey);
  if (cached) return cached;
  const created = loadStripe(publishableKey, { stripeAccount: stripeAccountId });
  stripeCache.set(cacheKey, created);
  return created;
}

function CardSetupForm({
  complete,
  onCancel,
}: {
  complete: (setupIntentId: string) => Promise<CompleteResult>;
  onCancel: () => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!stripe || !elements) return;
    setPending(true);
    setError(null);
    const confirmed = await stripe.confirmSetup({
      elements,
      confirmParams: { return_url: window.location.href },
      redirect: 'if_required',
    });
    if (confirmed.error) {
      setError(confirmed.error.message ?? 'The card could not be saved.');
      setPending(false);
      return;
    }
    const setupIntentId = confirmed.setupIntent?.id;
    if (!setupIntentId) {
      setError('The card could not be saved.');
      setPending(false);
      return;
    }
    const saved = await complete(setupIntentId);
    if (!saved.ok) {
      setError(saved.error);
      setPending(false);
      return;
    }
    router.refresh();
    setPending(false);
    onCancel();
  }

  return (
    <form className={styles.form} onSubmit={onSubmit}>
      <PaymentElement />
      {error ? <p className={styles.error}>{error}</p> : null}
      <div className={styles.actions}>
        <Button type="submit" variant="primary" disabled={!stripe || pending}>
          {pending ? 'Saving…' : 'Save card'}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function AddSavedCard({
  publishableKey,
  begin,
  complete,
}: {
  publishableKey: string | null;
  begin: () => Promise<BeginResult>;
  complete: (setupIntentId: string) => Promise<CompleteResult>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [stripeAccountId, setStripeAccountId] = useState<string | null>(null);

  const stripePromise = useMemo(() => {
    if (!publishableKey || !stripeAccountId) return null;
    return stripeFor(publishableKey, stripeAccountId);
  }, [publishableKey, stripeAccountId]);

  async function start() {
    if (!publishableKey) {
      setError('Card saving is not configured.');
      return;
    }
    setPending(true);
    setError(null);
    const started = await begin();
    setPending(false);
    if (!started.ok) {
      setError(started.error);
      return;
    }
    setClientSecret(started.clientSecret);
    setStripeAccountId(started.stripeAccountId);
    setOpen(true);
  }

  if (!publishableKey) {
    return <p className={styles.meta}>Saving a card needs the Stripe publishable key.</p>;
  }

  return (
    <div className={styles.form}>
      {error ? <p className={styles.error}>{error}</p> : null}
      {open && clientSecret && stripePromise ? (
        <Elements stripe={stripePromise} options={{ clientSecret }}>
          <CardSetupForm
            complete={complete}
            onCancel={() => {
              setOpen(false);
              setClientSecret(null);
              router.refresh();
            }}
          />
        </Elements>
      ) : (
        <Button type="button" variant="secondary" onClick={start} disabled={pending}>
          {pending ? 'Starting…' : 'Add a card'}
        </Button>
      )}
    </div>
  );
}
