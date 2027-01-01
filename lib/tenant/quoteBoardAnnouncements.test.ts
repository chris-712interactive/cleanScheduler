import { describe, expect, it } from 'vitest';
import { quoteBoardDragAnnouncement } from '@/lib/tenant/quoteBoardAnnouncements';

describe('quoteBoardDragAnnouncement', () => {
  it('uses the quote title and stage name instead of ids', () => {
    expect(
      quoteBoardDragAnnouncement({
        quoteTitle: 'SWEEP Jane Test cleaning',
        stageName: 'Declined',
        phase: 'end',
      }),
    ).toBe('Moved SWEEP Jane Test cleaning to Declined.');
  });
});
