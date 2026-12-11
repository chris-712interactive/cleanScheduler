import { describe, expect, it } from 'vitest';
import { parseVisitTipCents } from '@/lib/visits/visitTip';

describe('visit tip', () => {
  it('treats a blank tip as zero and rejects negatives and amounts over $10,000', () => {
    expect(parseVisitTipCents('')).toEqual({ cents: 0 });
    expect(parseVisitTipCents('   ')).toEqual({ cents: 0 });
    expect(parseVisitTipCents('0')).toEqual({ cents: 0 });
    expect(parseVisitTipCents('12.50')).toEqual({ cents: 1250 });
    expect(parseVisitTipCents('10000')).toEqual({ cents: 1_000_000 });
    expect(parseVisitTipCents('-1')).toEqual({ error: 'Enter a tip of zero or more.' });
    expect(parseVisitTipCents('10000.01')).toEqual({ error: 'Enter a tip of $10,000 or less.' });
    expect(parseVisitTipCents('1e20')).toEqual({ error: 'Enter a tip of $10,000 or less.' });
    expect(parseVisitTipCents('1e309')).toEqual({ error: 'Enter a tip of zero or more.' });
  });
});
