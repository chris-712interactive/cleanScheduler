import { describe, expect, it } from 'vitest';
import { acceptedQuotesWaitingToSchedule } from './acceptedQuoteWaiting';
import type { CustomerQuoteListRow } from './customerQuoteList';

function quote(id: string, status: CustomerQuoteListRow['status']): CustomerQuoteListRow {
  return {
    id,
    title: 'Quote',
    status,
    amount_cents: 1000,
    currency: 'usd',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    valid_until: null,
    version_number: 1,
    customer_id: 'cust',
    tenants: { name: 'Clean Co' },
  };
}

describe('acceptedQuotesWaitingToSchedule', () => {
  it('keeps an accepted quote with no scheduled or completed visit', () => {
    const rows = acceptedQuotesWaitingToSchedule(
      [quote('q1', 'accepted'), quote('q2', 'sent')],
      [{ quote_id: 'q1', status: 'cancelled' }],
    );
    expect(rows.map((row) => row.id)).toEqual(['q1']);
  });

  it('drops an accepted quote that already has a scheduled visit', () => {
    const rows = acceptedQuotesWaitingToSchedule(
      [quote('q1', 'accepted')],
      [{ quote_id: 'q1', status: 'scheduled' }],
    );
    expect(rows).toEqual([]);
  });
});
