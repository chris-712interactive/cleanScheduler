import { describe, expect, it } from 'vitest';
import {
  composeBookingLeadMessage,
  formatHomeSizeLine,
  formatLeadAddress,
  formatLeadPreferredDate,
  parseBookingLeadMessage,
  splitLeadName,
} from './bookingRequestDetails';

describe('bookingRequestDetails', () => {
  it('stores preferred date and home size without concatenating service interest', () => {
    const stored = composeBookingLeadMessage({
      message: 'Need a quote for a spring clean.',
      preferredDate: '2026-04-12',
      homeSize: { bedrooms: '3', bathrooms: '2', sqft: '1400' },
    });
    expect(stored).toContain('Need a quote for a spring clean.');
    expect(stored).toContain('Preferred date: 2026-04-12');
    expect(stored).toContain('Bedrooms: 3');
    expect(stored).not.toContain('Service interest:');
  });

  it('parses legacy concatenated lead notes', () => {
    const parsed = parseBookingLeadMessage(
      [
        'Please quote a deep clean.',
        '',
        'Service interest: Deep clean',
        '',
        'Preferred date: 2026-04-12',
        '',
        'Preferred time: morning',
      ].join('\n'),
    );
    expect(parsed.customerNote).toBe('Please quote a deep clean.');
    expect(parsed.serviceInterest).toBe('Deep clean');
    expect(parsed.preferredDate).toBe('2026-04-12');
    expect(parsed.preferredTime).toBe('morning');
  });

  it('formats address, date, home size, and split names', () => {
    expect(
      formatLeadAddress({
        service_address_line1: '18 Board Street',
        service_city: 'Asheville',
        service_state: 'NC',
        service_postal_code: '28801',
      }),
    ).toBe('18 Board Street, Asheville, NC, 28801');
    expect(formatLeadPreferredDate('2026-04-12')).toBe('Apr 12, 2026');
    expect(formatHomeSizeLine({ bedrooms: '3', bathrooms: '2.5', sqft: '1400' })).toBe(
      '3 bed, 2.5 bath, 1400 sq ft',
    );
    expect(splitLeadName('Riley Example')).toEqual({ firstName: 'Riley', lastName: 'Example' });
  });
});
