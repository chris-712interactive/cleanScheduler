import { describe, expect, it } from 'vitest';
import {
  customerQuotePaymentTimingCopy,
  customerQuoteScheduleNextStepCopy,
} from './customerQuoteNextSteps';

describe('customer quote next steps', () => {
  it('explains card prepay and pay-after timing', () => {
    expect(
      customerQuotePaymentTimingCopy({ method: 'card', invoiceExpectation: 'prepay' }),
    ).toContain('pay before the visit');
    expect(
      customerQuotePaymentTimingCopy({
        method: 'card',
        invoiceExpectation: 'pay_after_service',
      }),
    ).toContain('after the visit');
  });

  it('explains cash timing from the chosen method', () => {
    expect(
      customerQuotePaymentTimingCopy({
        method: 'cash',
        invoiceExpectation: 'pay_after_service',
      }),
    ).toContain('Cash');
  });

  it('tells the customer the office will confirm the visit when auto-schedule is off', () => {
    expect(customerQuoteScheduleNextStepCopy(false)).toContain('confirm your visit time');
    expect(customerQuoteScheduleNextStepCopy(true)).toContain('Schedule');
  });
});
