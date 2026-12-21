'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import { quoteCanResend, quoteCanSendDraft } from '@/lib/tenant/quoteSendEligibility';
import { resendTenantQuote, sendDraftTenantQuote } from './actions';
import styles from './quotes.module.scss';

export function QuoteDeliveryActions({
  tenantSlug,
  quoteId,
  status,
  isLocked,
  supersededByQuoteId,
  returnToBoardOnSuccess = false,
  size = 'md',
}: {
  tenantSlug: string;
  quoteId: string;
  status: string;
  isLocked: boolean;
  supersededByQuoteId?: string | null;
  returnToBoardOnSuccess?: boolean;
  size?: 'sm' | 'md';
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const canSend = quoteCanSendDraft({ status, isLocked, supersededByQuoteId });
  const canResend = quoteCanResend({ status, isLocked, supersededByQuoteId });

  useFeedbackToast({
    error,
    success,
    pending,
  });

  if (!canSend && !canResend) return null;

  const run = (kind: 'send' | 'resend') => {
    setError(null);
    setSuccess(null);
    startTransition(async () => {
      const result =
        kind === 'send'
          ? await sendDraftTenantQuote(tenantSlug, quoteId)
          : await resendTenantQuote(tenantSlug, quoteId);
      if (!result.ok) {
        setError(result.error);
        router.refresh();
        return;
      }
      const message =
        kind === 'send' ? 'Quote sent to the customer.' : 'Quote resent to the customer.';
      setSuccess(message);
      if (returnToBoardOnSuccess) {
        router.push('/quotes');
        router.refresh();
        return;
      }
      router.refresh();
    });
  };

  return (
    <div className={styles.quoteDeliveryActions}>
      {canSend ? (
        <Button
          type="button"
          variant="primary"
          size={size}
          loading={pending}
          disabled={pending}
          onClick={() => run('send')}
          onPointerDown={(event) => event.stopPropagation()}
        >
          {pending ? 'Sending…' : 'Send to customer'}
        </Button>
      ) : null}
      {canResend ? (
        <Button
          type="button"
          variant="secondary"
          size={size}
          loading={pending}
          disabled={pending}
          onClick={() => run('resend')}
          onPointerDown={(event) => event.stopPropagation()}
        >
          {pending ? 'Resending…' : 'Resend quote'}
        </Button>
      ) : null}
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
