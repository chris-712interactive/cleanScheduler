'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Calendar } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import { markQuoteAcceptedByOffice } from './actions';

export function QuoteOfficeActions({
  tenantSlug,
  quoteId,
  status,
  scheduleHref,
  canManageQuotes,
  canManageSchedule,
}: {
  tenantSlug: string;
  quoteId: string;
  status: string;
  scheduleHref: string;
  canManageQuotes: boolean;
  canManageSchedule: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  useFeedbackToast({ error });

  const canMarkAccepted = canManageQuotes && (status === 'draft' || status === 'sent') && !pending;
  const canSchedule =
    canManageSchedule && (status === 'sent' || status === 'accepted' || status === 'draft');

  if (!canMarkAccepted && !canSchedule) return null;

  return (
    <>
      {canMarkAccepted ? (
        <Button
          type="button"
          variant="secondary"
          disabled={pending}
          onClick={() => {
            const confirmed = window.confirm(
              'Mark this quote accepted on the customer’s behalf? Use this when they agreed by phone or in person.',
            );
            if (!confirmed) return;
            setError(null);
            startTransition(async () => {
              const result = await markQuoteAcceptedByOffice(tenantSlug, quoteId);
              if (!result.ok) {
                setError(result.error);
                return;
              }
              router.refresh();
            });
          }}
        >
          {pending ? 'Saving…' : 'Mark accepted'}
        </Button>
      ) : null}
      {canSchedule ? (
        <Button as="a" href={scheduleHref} iconLeft={<Calendar size={16} />}>
          Schedule this quote
        </Button>
      ) : null}
    </>
  );
}
