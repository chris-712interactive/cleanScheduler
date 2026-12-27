import { describe, expect, it } from 'vitest';
import { quoteCreateShowsConsultationSendWarning } from './quoteCreateConsultationWarning';

describe('quoteCreateShowsConsultationSendWarning', () => {
  it('hides the warning when the rule is off', () => {
    expect(
      quoteCreateShowsConsultationSendWarning({
        requireConsultationBeforeQuote: false,
        customerSource: 'new',
        customerId: '',
        customersNeedingConsultation: {},
      }),
    ).toBe(false);
  });

  it('warns for a new customer and for an existing customer who still needs a consultation', () => {
    expect(
      quoteCreateShowsConsultationSendWarning({
        requireConsultationBeforeQuote: true,
        customerSource: 'new',
        customerId: '',
        customersNeedingConsultation: {},
      }),
    ).toBe(true);
    expect(
      quoteCreateShowsConsultationSendWarning({
        requireConsultationBeforeQuote: true,
        customerSource: 'existing',
        customerId: 'cust-1',
        customersNeedingConsultation: { 'cust-1': { status: 'needs_scheduling' } },
      }),
    ).toBe(true);
  });

  it('does not warn when the selected customer already completed a consultation', () => {
    expect(
      quoteCreateShowsConsultationSendWarning({
        requireConsultationBeforeQuote: true,
        customerSource: 'existing',
        customerId: 'cust-ready',
        customersNeedingConsultation: { 'cust-other': { status: 'scheduled' } },
      }),
    ).toBe(false);
  });
});
