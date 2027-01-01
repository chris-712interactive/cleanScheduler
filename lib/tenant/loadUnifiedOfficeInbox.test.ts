import { describe, expect, it } from 'vitest';
import { loadUnifiedOfficeInbox } from './loadUnifiedOfficeInbox';

function adminClient() {
  return {
    from(table: string) {
      const chain = {
        select() {
          return chain;
        },
        eq() {
          return chain;
        },
        in() {
          return chain;
        },
        order() {
          return chain;
        },
        limit() {
          return chain;
        },
        then(
          resolve: (value: { data: unknown; error: null }) => unknown,
          reject?: (reason: unknown) => unknown,
        ) {
          return Promise.resolve(resultFor(table)).then(resolve, reject);
        },
      };
      return chain;
    },
  };
}

function resultFor(table: string): { data: unknown; error: null } {
  if (table === 'customer_support_threads') {
    return {
      data: [
        {
          id: 'thread-1',
          subject: 'Gate code',
          status: 'open',
          created_at: '2026-12-01T10:00:00.000Z',
          updated_at: '2026-12-01T10:00:00.000Z',
          customer_id: 'cust-a',
          customers: {
            customer_identities: { first_name: 'Pat', last_name: 'Lee', full_name: 'Pat Lee' },
          },
        },
      ],
      error: null,
    };
  }
  if (table === 'customer_support_messages') {
    return {
      data: [
        {
          thread_id: 'thread-1',
          body: 'What is the gate code?',
          is_from_customer: true,
          created_at: '2026-12-01T10:00:00.000Z',
        },
      ],
      error: null,
    };
  }
  if (table === 'tenant_sms_conversations') {
    return {
      data: [
        {
          id: 'conv-1',
          customer_id: 'cust-b',
          contact_phone_e164: '+15555550123',
          last_message_at: '2026-12-02T10:00:00.000Z',
          last_message_preview: 'Can you come Thursday?',
          unread_count: 1,
        },
      ],
      error: null,
    };
  }
  if (table === 'customers') {
    return {
      data: [
        {
          id: 'cust-b',
          customer_identities: {
            first_name: 'Lane',
            last_name: 'Sample',
            full_name: 'Lane Sample',
          },
        },
      ],
      error: null,
    };
  }
  return { data: [], error: null };
}

describe('loadUnifiedOfficeInbox', () => {
  it('lists portal and text rows together, newest first, with channel labels', async () => {
    const rows = await loadUnifiedOfficeInbox(adminClient() as never, 'tenant-a', {
      filter: 'open',
    });
    expect(rows.map((row) => row.channel)).toEqual(['text', 'portal']);
    expect(rows[0]?.href).toContain('conversation=conv-1');
    expect(rows[1]?.href).toContain('thread=thread-1');
  });

  it('hides text conversations from the closed filter', async () => {
    const rows = await loadUnifiedOfficeInbox(adminClient() as never, 'tenant-a', {
      filter: 'closed',
    });
    expect(rows.every((row) => row.channel === 'portal')).toBe(true);
  });
});
