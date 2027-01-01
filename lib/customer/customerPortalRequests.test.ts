import { describe, expect, it } from 'vitest';
import { customerPortalRequestBody, customerPortalRequestSubject } from './customerPortalRequests';

describe('customer portal request copy', () => {
  it('uses inbox subjects the office can scan', () => {
    expect(customerPortalRequestSubject({ kind: 'cleaning' })).toBe('Request: cleaning');
    expect(customerPortalRequestSubject({ kind: 'cancel' })).toBe('Request: cancel visit');
    expect(customerPortalRequestSubject({ kind: 'profile_change', changeField: 'phone' })).toBe(
      'Request: change phone number',
    );
    expect(customerPortalRequestSubject({ kind: 'property_change' })).toBe(
      'Request: change property details',
    );
  });

  it('puts structured details in the thread body', () => {
    const body = customerPortalRequestBody({
      kind: 'cleaning',
      propertyLabel: '12 Oak St',
      serviceLabel: 'Standard clean',
      preferredDates: 'Tuesday mornings',
      details: 'Please bring extra cloths.',
    });
    expect(body).toContain('Property: 12 Oak St');
    expect(body).toContain('Service: Standard clean');
    expect(body).toContain('Preferred days or dates: Tuesday mornings');
    expect(body).toContain('Please bring extra cloths.');
  });
});
