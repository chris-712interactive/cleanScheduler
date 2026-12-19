import { describe, expect, it } from 'vitest';
import {
  completionPaymentNotes,
  completionPaymentReferenceField,
  parseCompletionPaymentAmountCents,
  parseCompletionPaymentMethod,
  parseCompletionPaymentReference,
} from './visitCompletionPayment';

describe('visit completion payment', () => {
  it('accepts every on-site method, including ones that are not the customer preference', () => {
    expect(parseCompletionPaymentMethod('cash')).toBe('cash');
    expect(parseCompletionPaymentMethod('check')).toBe('check');
    expect(parseCompletionPaymentMethod('zelle')).toBe('zelle');
    expect(parseCompletionPaymentMethod('card')).toBe('card');
    expect(parseCompletionPaymentMethod('ach')).toBe('ach');
    expect(parseCompletionPaymentMethod('other')).toBe('other');
    expect(parseCompletionPaymentMethod('wire')).toBeNull();
  });

  it('requires a positive bounded amount that does not exceed the job total', () => {
    expect(parseCompletionPaymentAmountCents('165.00', 16500)).toEqual({ cents: 16500 });
    expect(parseCompletionPaymentAmountCents('0', 16500)).toEqual({
      error: 'Enter a payment amount greater than zero.',
    });
    expect(parseCompletionPaymentAmountCents('200.00', 16500)).toEqual({
      error: 'The payment cannot be more than the job amount.',
    });
    expect(parseCompletionPaymentAmountCents('100000.01', 20_000_000)).toEqual({
      error: 'Enter a payment of $100,000 or less.',
    });
  });

  it('requires a check number and caps the reference length', () => {
    expect(parseCompletionPaymentReference('', 'check')).toEqual({
      error: 'Check number is required.',
    });
    expect(parseCompletionPaymentReference('  4411  ', 'check')).toEqual({ reference: '4411' });
    expect(parseCompletionPaymentReference('ZL-99', 'zelle')).toEqual({ reference: 'ZL-99' });
    expect(parseCompletionPaymentReference('x'.repeat(201), 'other')).toEqual({
      error: 'Enter a payment reference of 200 characters or fewer.',
    });
  });

  it('labels the reference field for the selected method', () => {
    expect(completionPaymentReferenceField('check').label).toBe('Check number');
    expect(completionPaymentReferenceField('zelle').label).toBe('Zelle confirmation');
    expect(completionPaymentReferenceField('cash').label).toBe('Note');
    expect(completionPaymentNotes('zelle', 'ZL-99')).toBe('ZL-99 (collected at job completion)');
  });
});
