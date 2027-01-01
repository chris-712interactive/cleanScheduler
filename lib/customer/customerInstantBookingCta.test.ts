import { describe, expect, it } from 'vitest';
import { customerCleaningCtaTarget } from './customerInstantBookingCta';

describe('customerCleaningCtaTarget', () => {
  it('sends instant mode to the tenant booking page', () => {
    const target = customerCleaningCtaTarget({
      mode: 'instant',
      instantAllowed: true,
      tenantSlug: 'acme',
      customerId: 'cust-1',
      tenantBookOrigin: 'https://acme.example.test',
    });
    expect(target.label).toBe('Book a cleaning');
    expect(target.href).toBe('https://acme.example.test/book');
  });

  it('sends an allowed hybrid customer through the portal handoff route', () => {
    const target = customerCleaningCtaTarget({
      mode: 'hybrid',
      instantAllowed: true,
      tenantSlug: 'acme',
      customerId: 'cust-1',
    });
    expect(target).toEqual({
      href: '/visits/book?customer=cust-1',
      label: 'Book a cleaning',
      instantBooking: true,
    });
  });

  it('keeps Request a cleaning when hybrid booking would not recognise the customer', () => {
    const target = customerCleaningCtaTarget({
      mode: 'hybrid',
      instantAllowed: false,
      tenantSlug: 'acme',
      customerId: 'cust-1',
    });
    expect(target.label).toBe('Request a cleaning');
    expect(target.href).toBe('/visits/request-cleaning?customer=cust-1');
  });
});
