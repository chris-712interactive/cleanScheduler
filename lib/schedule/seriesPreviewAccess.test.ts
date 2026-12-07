import { describe, expect, it } from 'vitest';
import { mayReadSeriesPreview } from '@/lib/schedule/seriesPreviewAccess';

describe('mayReadSeriesPreview', () => {
  it('lets owners and admins preview a series they are not assigned to', () => {
    expect(mayReadSeriesPreview('owner', false)).toBe(true);
    expect(mayReadSeriesPreview('admin', false)).toBe(true);
  });

  it('gives a removed or unassigned field employee no series preview', () => {
    expect(mayReadSeriesPreview('employee', false)).toBe(false);
    expect(mayReadSeriesPreview('employee', true)).toBe(true);
  });

  it('does not give viewers another cleaner’s series', () => {
    expect(mayReadSeriesPreview('viewer', false)).toBe(false);
    expect(mayReadSeriesPreview('viewer', true)).toBe(false);
  });
});
