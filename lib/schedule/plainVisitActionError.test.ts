import { describe, expect, it } from 'vitest';
import { plainVisitActionError } from '@/lib/schedule/plainVisitActionError';

describe('plainVisitActionError', () => {
  it('hides unique-constraint text from job completion', () => {
    expect(
      plainVisitActionError(
        'duplicate key value violates unique constraint "tenant_invoices_tenant_quote_uidx"',
      ),
    ).toBe('Could not update this job. Try again.');
  });

  it('keeps a message that is already written for a person', () => {
    expect(plainVisitActionError('Check in at the property before completing this job.')).toBe(
      'Check in at the property before completing this job.',
    );
  });
});
