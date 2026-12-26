import { describe, expect, it } from 'vitest';
import {
  BOOKING_PREFERRED_TIME_OPTIONS,
  bookingPreferredTimeLabelsAreUnique,
} from './preferredTimeOptions';

describe('BOOKING_PREFERRED_TIME_OPTIONS', () => {
  it('lists Flexible once for the public booking request form', () => {
    const flexible = BOOKING_PREFERRED_TIME_OPTIONS.filter(
      (option) => option.label.trim().toLowerCase() === 'flexible',
    );
    expect(flexible).toHaveLength(1);
    expect(bookingPreferredTimeLabelsAreUnique()).toBe(true);
  });
});
