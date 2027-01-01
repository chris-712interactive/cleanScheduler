import type { CustomerQuoteListRow } from '@/lib/customer/customerQuoteList';

export function acceptedQuotesWaitingToSchedule(
  quotes: CustomerQuoteListRow[],
  visits: { quote_id: string | null; status: string }[],
): CustomerQuoteListRow[] {
  const scheduledQuoteIds = new Set(
    visits
      .filter(
        (visit) => visit.quote_id && (visit.status === 'scheduled' || visit.status === 'completed'),
      )
      .map((visit) => visit.quote_id as string),
  );
  return quotes.filter((quote) => quote.status === 'accepted' && !scheduledQuoteIds.has(quote.id));
}
