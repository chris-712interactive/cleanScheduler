import { describe, expect, it } from 'vitest';
import { visitDisplayStatus, visitDisplayStatusLabel } from '@/lib/schedule/visitDisplayStatus';

describe('visitDisplayStatus', () => {
  it('shows Checked in when a scheduled visit has a check-in time', () => {
    expect(visitDisplayStatus('scheduled', '2027-01-01T19:00:00.000Z')).toBe('checked_in');
    expect(visitDisplayStatusLabel('scheduled', '2027-01-01T19:00:00.000Z')).toBe('Checked in');
  });

  it('keeps Scheduled when nobody has checked in', () => {
    expect(visitDisplayStatus('scheduled', null)).toBe('scheduled');
    expect(visitDisplayStatusLabel('scheduled', null)).toBe('Scheduled');
  });

  it('does not override completed or cancelled', () => {
    expect(visitDisplayStatus('completed', '2027-01-01T19:00:00.000Z')).toBe('completed');
    expect(visitDisplayStatus('cancelled', '2027-01-01T19:00:00.000Z')).toBe('cancelled');
  });
});
