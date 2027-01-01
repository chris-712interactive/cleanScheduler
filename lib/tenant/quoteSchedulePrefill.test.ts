import { describe, expect, it } from 'vitest';
import {
  quoteDurationMinutes,
  quoteSchedulePrefillSearch,
} from '@/lib/tenant/quoteSchedulePrefill';

describe('quoteDurationMinutes', () => {
  it('sums estimated hours from quote lines', () => {
    expect(quoteDurationMinutes([{ estimated_hours: 1.5 }, { estimated_hours: 0.5 }])).toBe(120);
  });

  it('falls back when lines have no duration', () => {
    expect(quoteDurationMinutes([{ estimated_hours: null }])).toBe(120);
  });
});

describe('quoteSchedulePrefillSearch', () => {
  it('includes customer, location, price, job type, and duration', () => {
    const search = quoteSchedulePrefillSearch({
      customerId: 'cust-1',
      propertyId: 'prop-1',
      quoteId: 'quote-1',
      title: 'Bi-weekly clean',
      amountCents: 15000,
      jobTypeLabel: 'Standard clean',
      durationMinutes: 120,
    });
    const params = new URLSearchParams(search);
    expect(params.get('customer_id')).toBe('cust-1');
    expect(params.get('property_id')).toBe('prop-1');
    expect(params.get('quote_id')).toBe('quote-1');
    expect(params.get('amount_dollars')).toBe('150.00');
    expect(params.get('job_type')).toBe('Standard clean');
    expect(params.get('duration_minutes')).toBe('120');
  });
});
