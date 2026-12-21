import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  customerQuoteVersionsForViewer,
  pendingQuoteEditCreatesVersion,
  pendingQuoteRevisionNotifyNotice,
  QUOTE_REVISION_NOTIFY_NOTICE,
} from '@/lib/tenant/pendingQuoteRevision';
import { quoteSaveNotice } from '@/lib/tenant/quoteStructuredFields';

describe('pending quote save QA fixes', () => {
  it('returns a board notice when revision delivery fails instead of dropping the result', () => {
    const source = readFileSync(new URL('./actions.ts', import.meta.url), 'utf8');
    expect(source).toContain('const delivered = await resendQuoteDelivery');
    expect(source).toContain('pendingQuoteRevisionNotifyNotice(delivered)');
    expect(source).toContain('warning: revisionNotifyNotice');
    expect(pendingQuoteRevisionNotifyNotice({ ok: false, error: 'suppressed' })).toBe(
      QUOTE_REVISION_NOTIFY_NOTICE,
    );
    expect(quoteSaveNotice(QUOTE_REVISION_NOTIFY_NOTICE)).toMatch(/Resend quote/);
    expect(quoteSaveNotice(QUOTE_REVISION_NOTIFY_NOTICE)).toMatch(/replaced the previous version/);
  });

  it('updates a sent quote in place when Status changes away from sent', () => {
    const source = readFileSync(new URL('./actions.ts', import.meta.url), 'utf8');
    expect(source).toContain('pendingQuoteEditCreatesVersion(priorStatus, status)');
    expect(pendingQuoteEditCreatesVersion('sent', 'draft')).toBe(false);
    expect(pendingQuoteEditCreatesVersion('sent', 'declined')).toBe(false);
    expect(pendingQuoteEditCreatesVersion('sent', 'sent')).toBe(true);
  });

  it('filters customer version history to the viewed quote customer', () => {
    const page = readFileSync(
      new URL('../../customer/quotes/[id]/page.tsx', import.meta.url),
      'utf8',
    );
    expect(page).toContain(".eq('customer_id', customerId)");
    expect(page).toContain('customerQuoteVersionsForViewer');
    const visible = customerQuoteVersionsForViewer(
      [
        { id: 'v1', customer_id: 'riley', title: 'Weekly' },
        { id: 'v2', customer_id: 'casey', title: 'Moved' },
      ],
      'riley',
    );
    expect(visible).toEqual([{ id: 'v1', customer_id: 'riley', title: 'Weekly' }]);
  });
});
