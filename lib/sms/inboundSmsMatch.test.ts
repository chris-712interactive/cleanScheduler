import { describe, expect, it } from 'vitest';
import {
  matchSmsInbound,
  nextSmsCustomerLink,
  parseSentConsentEvent,
  parseSentInboundMessage,
  phoneLookupVariants,
} from '@/lib/sms/inboundSmsMatch';
import { classifySmsKeyword, consentEventReplaces } from '@/lib/sms/smsKeywords';

const inboundBody = {
  field: 'message',
  event: 'message.received',
  timestamp: '2026-12-01T15:00:00Z',
  payload: {
    message_id: '6ba7b810-9dad-11d1-80b4-00c04fd430c8',
    updated_at: '2026-12-01T14:59:58Z',
    account_id: '7ba7b820-9dad-11d1-80b4-00c04fd430c8',
    inbound_number: '+15555550123',
    outbound_number: '+15555550100',
    text: 'Can you come Thursday?',
    channel: 'sms',
    received_at: '2026-12-01T14:59:58Z',
  },
};

describe('parseSentInboundMessage', () => {
  it('reads the published message.received fields', () => {
    expect(parseSentInboundMessage(inboundBody)).toMatchObject({
      messageId: '6ba7b810-9dad-11d1-80b4-00c04fd430c8',
      contactPhone: '+15555550123',
      tenantNumber: '+15555550100',
      text: 'Can you come Thursday?',
      channel: 'sms',
      occurredAt: '2026-12-01T14:59:58.000Z',
      envelopeTimestamp: '2026-12-01T15:00:00.000Z',
    });
  });

  it('accepts a null text and rejects a delivery event', () => {
    expect(
      parseSentInboundMessage({
        ...inboundBody,
        payload: { ...inboundBody.payload, text: null },
      })?.text,
    ).toBe('');
    expect(
      parseSentInboundMessage({
        field: 'message',
        event: 'message.delivered',
        payload: { message_id: 'x', message_status: 'DELIVERED' },
      }),
    ).toBeNull();
  });
});

describe('parseSentConsentEvent', () => {
  it('reads contact.opt_out from and to', () => {
    expect(
      parseSentConsentEvent({
        field: 'contact',
        event: 'contact.opt_out',
        timestamp: '2026-12-01T15:05:00Z',
        payload: {
          from: '+15555550123',
          to: '+15555550100',
          opt_out: true,
          text: 'STOP',
          message_id: '8ba7b830-9dad-11d1-80b4-00c04fd430c8',
        },
      }),
    ).toEqual({
      contactPhone: '+15555550123',
      tenantNumber: '+15555550100',
      optedOut: true,
      envelopeTimestamp: '2026-12-01T15:05:00.000Z',
      messageId: '8ba7b830-9dad-11d1-80b4-00c04fd430c8',
    });
  });

  it('keeps a null receiving number', () => {
    expect(
      parseSentConsentEvent({
        field: 'contact',
        event: 'contact.opt_in',
        timestamp: '2026-12-01T16:00:00Z',
        payload: { from: '+15555550123', to: null, opt_out: false, message_id: null },
      })?.tenantNumber,
    ).toBeNull();
  });
});

describe('matchSmsInbound', () => {
  const numbers = [
    { tenantId: 'tenant-a', phoneE164: '+15555550100' },
    { tenantId: 'tenant-b', phoneE164: '+15555550999' },
  ];
  const customers = [
    { tenantId: 'tenant-a', customerId: 'lane', phone: '(555) 555-0123' },
    { tenantId: 'tenant-b', customerId: 'quinn', phone: '+15555550123' },
  ];

  it('matches the sender only inside the workspace that owns the receiving number', () => {
    expect(
      matchSmsInbound({
        contactPhone: '+1 555 555 0123',
        tenantNumber: '5555550100',
        inboundNumbers: numbers,
        customers,
      }),
    ).toEqual({
      status: 'matched',
      tenantId: 'tenant-a',
      customerId: 'lane',
      contactPhone: '+15555550123',
      tenantNumber: '+15555550100',
    });
  });

  it('stores an unknown sender on that workspace and ignores a tied number', () => {
    expect(
      matchSmsInbound({
        contactPhone: '+15555550198',
        tenantNumber: '+15555550100',
        inboundNumbers: numbers,
        customers,
      }).status,
    ).toBe('unmatched');

    expect(
      matchSmsInbound({
        contactPhone: '+15555550123',
        tenantNumber: '+15555550100',
        inboundNumbers: [
          { tenantId: 'tenant-a', phoneE164: '+15555550100' },
          { tenantId: 'tenant-b', phoneE164: '+15555550100' },
        ],
        customers,
      }).status,
    ).toBe('no_tenant');
  });

  it('does not attach the first customer when two customers share the phone', () => {
    const match = matchSmsInbound({
      contactPhone: '+15555550123',
      tenantNumber: '+15555550100',
      inboundNumbers: numbers,
      customers: [...customers, { tenantId: 'tenant-a', customerId: 'other', phone: '5555550123' }],
    });
    expect(match.status).toBe('ambiguous');
    expect(match).not.toMatchObject({ customerId: 'lane' });
    expect(match).not.toMatchObject({ customerId: 'other' });
  });
});

describe('sms keywords and consent order', () => {
  it('matches Sent default keywords exactly', () => {
    expect(classifySmsKeyword(' stop ')).toBe('opt_out');
    expect(classifySmsKeyword('UNSUBSCRIBE')).toBe('opt_out');
    expect(classifySmsKeyword('Start')).toBe('opt_in');
    expect(classifySmsKeyword('HELP')).toBe('help');
    expect(classifySmsKeyword('INFO')).toBe('help');
    expect(classifySmsKeyword('Please stop')).toBeNull();
  });

  it('replaces consent only when the envelope time is later', () => {
    expect(consentEventReplaces(null, '2026-12-01T15:00:00Z')).toBe(true);
    expect(consentEventReplaces('2026-12-01T15:00:00Z', '2026-12-01T15:00:00Z')).toBe(false);
    expect(consentEventReplaces('2026-12-01T15:00:00Z', '2026-12-01T14:00:00Z')).toBe(false);
    expect(consentEventReplaces('2026-12-01T15:00:00Z', 'not-a-time')).toBe(false);
  });

  it('keeps a staff choice on a later message only while the match stays that one customer', () => {
    const matched = {
      status: 'matched' as const,
      tenantId: 'tenant-a',
      customerId: 'lane',
      contactPhone: '+15555550123',
      tenantNumber: '+15555550100',
    };
    const ambiguous = {
      status: 'ambiguous' as const,
      tenantId: 'tenant-a',
      contactPhone: '+15555550123',
      tenantNumber: '+15555550100',
    };
    const unknown = {
      status: 'unmatched' as const,
      tenantId: 'tenant-a',
      contactPhone: '+15555550123',
      tenantNumber: '+15555550100',
    };

    expect(
      nextSmsCustomerLink({
        match: matched,
        currentCustomerId: 'lane',
        currentLink: 'staff',
      }),
    ).toEqual({ customerId: 'lane', unmatched: false, link: 'staff' });

    expect(
      nextSmsCustomerLink({
        match: ambiguous,
        currentCustomerId: 'lane',
        currentLink: 'staff',
      }),
    ).toEqual({ customerId: null, unmatched: true, link: null });

    expect(
      nextSmsCustomerLink({
        match: ambiguous,
        currentCustomerId: 'lane',
        currentLink: 'match',
      }),
    ).toEqual({ customerId: null, unmatched: true, link: null });

    expect(
      nextSmsCustomerLink({
        match: unknown,
        currentCustomerId: 'lane',
        currentLink: 'staff',
      }),
    ).toEqual({ customerId: 'lane', unmatched: false, link: 'staff' });
  });

  it('builds lookup variants without dropping the E.164 form', () => {
    expect(phoneLookupVariants('+15555550123')).toContain('+15555550123');
    expect(phoneLookupVariants('+15555550123')).toContain('5555550123');
  });
});
