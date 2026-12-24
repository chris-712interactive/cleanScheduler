import { describe, expect, it } from 'vitest';
import { handleSentWebhookEvent } from '@/lib/sms/handleSentWebhook';
import { applyInboundSmsWebhook, applySmsConsentWebhook } from '@/lib/sms/inboundSms';

type MessageRow = {
  id: string;
  tenant_id: string;
  conversation_id: string;
  direction: string;
  body: string;
  provider_message_id: string;
  keyword_action: string | null;
  occurred_at: string;
  read_at: string | null;
};

type ConversationRow = {
  id: string;
  tenant_id: string;
  customer_id: string | null;
  contact_phone_e164: string;
  tenant_number_e164: string;
  unmatched: boolean;
  customer_link: string | null;
  unread_count: number;
  last_message_preview: string;
};

type OptOutRow = {
  tenant_id: string;
  phone_e164: string;
  opted_out: boolean;
  event_at: string;
  source: string;
};

function createStore() {
  const conversations: ConversationRow[] = [];
  const messages: MessageRow[] = [];
  const optOuts: OptOutRow[] = [];
  const numbers = [
    { tenant_id: 'tenant-a', sms_inbound_e164: '+15555550100' },
    { tenant_id: 'tenant-b', sms_inbound_e164: '+15555550999' },
  ];
  const customers = [
    { id: 'lane', tenant_id: 'tenant-a', phone: '(555) 555-0123' },
    { id: 'quinn', tenant_id: 'tenant-b', phone: '+15555550123' },
  ];

  function from(table: string) {
    const state: {
      op: 'select' | 'insert' | 'update';
      filters: [string, unknown][];
      payload: Record<string, unknown> | null;
      head: boolean;
    } = { op: 'select', filters: [], payload: null, head: false };

    const run = () =>
      execute(table, state, { conversations, messages, optOuts, numbers, customers });

    const api = {
      select(_columns?: string, options?: { head?: boolean }) {
        state.head = Boolean(options?.head);
        return api;
      },
      eq(column: string, value: unknown) {
        state.filters.push([column, value]);
        return api;
      },
      in(column: string, value: unknown) {
        state.filters.push([column, value]);
        return api;
      },
      is(column: string, value: unknown) {
        state.filters.push([column, value]);
        return api;
      },
      order() {
        return api;
      },
      limit() {
        return api;
      },
      range() {
        return api;
      },
      maybeSingle() {
        return Promise.resolve(run().one);
      },
      insert(payload: Record<string, unknown>) {
        state.op = 'insert';
        state.payload = payload;
        const result = run().write;
        return {
          select() {
            return this;
          },
          maybeSingle() {
            return Promise.resolve(result);
          },
          then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
            return Promise.resolve(result).then(resolve, reject);
          },
        };
      },
      update(payload: Record<string, unknown>) {
        state.op = 'update';
        state.payload = payload;
        return api;
      },
      then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
        return Promise.resolve(run().many).then(resolve, reject);
      },
    };
    return api;
  }

  return { from, conversations, messages, optOuts, customers };
}

function filterValue(filters: [string, unknown][], column: string): unknown {
  return filters.find(([key]) => key === column)?.[1];
}

function execute(
  table: string,
  state: {
    op: 'select' | 'insert' | 'update';
    filters: [string, unknown][];
    payload: Record<string, unknown> | null;
    head: boolean;
  },
  store: {
    conversations: ConversationRow[];
    messages: MessageRow[];
    optOuts: OptOutRow[];
    numbers: { tenant_id: string; sms_inbound_e164: string }[];
    customers: { id: string; tenant_id: string; phone: string }[];
  },
): {
  one: { data: unknown; error: null };
  many: { data: unknown; error: null; count?: number };
  write: { data: unknown; error: { code: string; message: string } | null };
} {
  if (table === 'tenant_operational_settings') {
    const number = filterValue(state.filters, 'sms_inbound_e164');
    const data = store.numbers.filter((row) => row.sms_inbound_e164 === number);
    return {
      one: { data: data[0] ?? null, error: null },
      many: { data, error: null },
      write: { data: null, error: null },
    };
  }

  if (table === 'customers') {
    const tenantId = filterValue(state.filters, 'tenant_id');
    const variants = filterValue(state.filters, 'customer_identities.phone');
    const allowed = Array.isArray(variants) ? new Set(variants) : null;
    const data = store.customers
      .filter((row) => row.tenant_id === tenantId && (allowed == null || allowed.has(row.phone)))
      .map((row) => ({
        id: row.id,
        tenant_id: row.tenant_id,
        customer_identities: { phone: row.phone },
      }));
    return {
      one: { data: null, error: null },
      many: { data, error: null },
      write: { data: null, error: null },
    };
  }

  if (table === 'tenant_sms_conversations') {
    const rows = store.conversations.filter((row) =>
      state.filters.every(([column, value]) => (row as Record<string, unknown>)[column] === value),
    );
    if (state.op === 'insert' && state.payload) {
      const payload = state.payload;
      const duplicate = store.conversations.some(
        (row) =>
          row.tenant_id === payload.tenant_id &&
          row.contact_phone_e164 === payload.contact_phone_e164 &&
          row.tenant_number_e164 === payload.tenant_number_e164,
      );
      if (duplicate) {
        return {
          one: { data: null, error: null },
          many: { data: null, error: null },
          write: { data: null, error: { code: '23505', message: 'duplicate conversation' } },
        };
      }
      const created: ConversationRow = {
        id: `conv-${store.conversations.length + 1}`,
        tenant_id: String(payload.tenant_id),
        customer_id: (payload.customer_id as string | null) ?? null,
        contact_phone_e164: String(payload.contact_phone_e164),
        tenant_number_e164: String(payload.tenant_number_e164),
        unmatched: Boolean(payload.unmatched),
        customer_link: (payload.customer_link as string | null) ?? null,
        unread_count: 0,
        last_message_preview: '',
      };
      store.conversations.push(created);
      return {
        one: { data: null, error: null },
        many: { data: null, error: null },
        write: { data: { id: created.id }, error: null },
      };
    }
    if (state.op === 'update' && state.payload) {
      for (const row of rows) Object.assign(row, state.payload);
    }
    return {
      one: {
        data: rows[0]
          ? {
              id: rows[0].id,
              customer_id: rows[0].customer_id,
              customer_link: rows[0].customer_link,
            }
          : null,
        error: null,
      },
      many: { data: rows, error: null },
      write: { data: null, error: null },
    };
  }

  if (table === 'tenant_sms_conversation_messages') {
    const rows = store.messages.filter((row) => {
      if (state.filters.length === 0) return true;
      return state.filters.every(([column, value]) => {
        if (column === 'read_at' && value === null) return row.read_at == null;
        return (row as Record<string, unknown>)[column] === value;
      });
    });
    if (state.op === 'insert' && state.payload) {
      const payload = state.payload;
      if (store.messages.some((row) => row.provider_message_id === payload.provider_message_id)) {
        return {
          one: { data: null, error: null },
          many: { data: null, error: null },
          write: { data: null, error: { code: '23505', message: 'duplicate message' } },
        };
      }
      store.messages.push({
        id: `msg-${store.messages.length + 1}`,
        tenant_id: String(payload.tenant_id),
        conversation_id: String(payload.conversation_id),
        direction: String(payload.direction),
        body: String(payload.body ?? ''),
        provider_message_id: String(payload.provider_message_id),
        keyword_action: (payload.keyword_action as string | null) ?? null,
        occurred_at: String(payload.occurred_at),
        read_at: null,
      });
      return {
        one: { data: null, error: null },
        many: { data: null, error: null },
        write: { data: null, error: null },
      };
    }
    const latest = [...rows].sort((left, right) =>
      right.occurred_at.localeCompare(left.occurred_at),
    )[0];
    return {
      one: {
        data: latest ? { body: latest.body, occurred_at: latest.occurred_at } : null,
        error: null,
      },
      many: { data: rows, error: null, count: state.head ? rows.length : undefined },
      write: { data: null, error: null },
    };
  }

  if (table === 'tenant_sms_opt_outs') {
    const rows = store.optOuts.filter((row) =>
      state.filters.every(([column, value]) => (row as Record<string, unknown>)[column] === value),
    );
    if (state.op === 'insert' && state.payload) {
      store.optOuts.push(state.payload as OptOutRow);
      return {
        one: { data: null, error: null },
        many: { data: null, error: null },
        write: { data: null, error: null },
      };
    }
    if (state.op === 'update' && state.payload) {
      for (const row of rows) Object.assign(row, state.payload);
    }
    return {
      one: {
        data: rows[0] ? { event_at: rows[0].event_at, opted_out: rows[0].opted_out } : null,
        error: null,
      },
      many: { data: rows, error: null },
      write: { data: null, error: null },
    };
  }

  throw new Error(table);
}

function inboundEvent(text: string, messageId: string, occurred = '2026-12-01T15:00:00Z') {
  return JSON.stringify({
    field: 'message',
    event: 'message.received',
    timestamp: occurred,
    payload: {
      message_id: messageId,
      inbound_number: '+15555550123',
      outbound_number: '+15555550100',
      text,
      channel: 'sms',
      received_at: occurred,
    },
  });
}

describe('applyInboundSmsWebhook', () => {
  it('threads a reply to the owning workspace and ignores the other tenant customer', async () => {
    const store = createStore();
    await applyInboundSmsWebhook(store as never, inboundEvent('Can you come Thursday?', 'msg-1'));

    expect(store.conversations).toHaveLength(1);
    expect(store.conversations[0]).toMatchObject({
      tenant_id: 'tenant-a',
      customer_id: 'lane',
      unmatched: false,
      unread_count: 1,
    });
    expect(store.messages).toHaveLength(1);
    expect(store.conversations.some((row) => row.tenant_id === 'tenant-b')).toBe(false);
  });

  it('clears the customer when a later reply matches more than one person', async () => {
    const store = createStore();
    await applyInboundSmsWebhook(store as never, inboundEvent('Can you come Thursday?', 'msg-1'));
    expect(store.conversations[0]).toMatchObject({ customer_id: 'lane', unmatched: false });

    store.customers.push({ id: 'other', tenant_id: 'tenant-a', phone: '5555550123' });
    await applyInboundSmsWebhook(
      store as never,
      inboundEvent('Still Thursday?', 'msg-2', '2026-12-01T16:00:00Z'),
    );

    expect(store.messages).toHaveLength(2);
    expect(store.conversations[0]).toMatchObject({
      customer_id: null,
      customer_link: null,
      unmatched: true,
    });
  });

  it('does not store the first of two customers on the first text', async () => {
    const store = createStore();
    store.customers.push({ id: 'other', tenant_id: 'tenant-a', phone: '5555550123' });
    await applyInboundSmsWebhook(
      store as never,
      inboundEvent('Which account is this?', 'msg-shared'),
    );
    expect(store.conversations).toHaveLength(1);
    expect(store.conversations[0]).toMatchObject({
      customer_id: null,
      customer_link: null,
      unmatched: true,
    });
  });

  it('keeps a staff choice while the later text still matches only that customer', async () => {
    const store = createStore();
    await applyInboundSmsWebhook(store as never, inboundEvent('Can you come Thursday?', 'msg-1'));
    store.conversations[0]!.customer_id = 'lane';
    store.conversations[0]!.customer_link = 'staff';

    await applyInboundSmsWebhook(
      store as never,
      inboundEvent('See you then', 'msg-2', '2026-12-01T16:00:00Z'),
    );
    expect(store.conversations[0]).toMatchObject({ customer_id: 'lane', customer_link: 'staff' });

    store.customers.push({ id: 'other', tenant_id: 'tenant-a', phone: '5555550123' });
    await applyInboundSmsWebhook(
      store as never,
      inboundEvent('Which of us?', 'msg-3', '2026-12-01T17:00:00Z'),
    );
    expect(store.conversations[0]).toMatchObject({ customer_id: null, customer_link: null });
  });

  it('stores an unknown sender as unmatched and does not insert a redelivery', async () => {
    const store = createStore();
    const body = JSON.stringify({
      field: 'message',
      event: 'message.received',
      timestamp: '2026-12-01T15:00:00Z',
      payload: {
        message_id: 'msg-unknown',
        inbound_number: '+15555550198',
        outbound_number: '+15555550100',
        text: 'Who is this?',
        channel: 'sms',
        received_at: '2026-12-01T15:00:00Z',
      },
    });
    await applyInboundSmsWebhook(store as never, body);
    await applyInboundSmsWebhook(store as never, body);

    expect(store.conversations[0]).toMatchObject({
      tenant_id: 'tenant-a',
      customer_id: null,
      unmatched: true,
      unread_count: 1,
    });
    expect(store.messages).toHaveLength(1);
  });

  it('records STOP and START and leaves HELP off the opt-out row', async () => {
    const store = createStore();
    await applyInboundSmsWebhook(
      store as never,
      inboundEvent('STOP', 'msg-stop', '2026-12-01T15:00:00Z'),
    );
    expect(store.optOuts[0]).toMatchObject({
      tenant_id: 'tenant-a',
      phone_e164: '+15555550123',
      opted_out: true,
      source: 'inbound_keyword',
    });

    await applyInboundSmsWebhook(
      store as never,
      inboundEvent('HELP', 'msg-help', '2026-12-01T15:05:00Z'),
    );
    expect(store.optOuts).toHaveLength(1);
    expect(store.optOuts[0]?.opted_out).toBe(true);

    await applyInboundSmsWebhook(
      store as never,
      inboundEvent('START', 'msg-start', '2026-12-01T15:10:00Z'),
    );
    expect(store.optOuts[0]).toMatchObject({ opted_out: false, source: 'inbound_keyword' });
  });

  it('does not let an older contact opt-out replace a newer START', async () => {
    const store = createStore();
    await applyInboundSmsWebhook(
      store as never,
      inboundEvent('START', 'msg-start', '2026-12-01T15:10:00Z'),
    );
    await applySmsConsentWebhook(
      store as never,
      JSON.stringify({
        field: 'contact',
        event: 'contact.opt_out',
        timestamp: '2026-12-01T15:00:00Z',
        payload: {
          from: '+15555550123',
          to: '+15555550100',
          opt_out: true,
          text: 'STOP',
          message_id: 'msg-stop',
        },
      }),
    );
    expect(store.optOuts[0]?.opted_out).toBe(false);

    await applySmsConsentWebhook(
      store as never,
      JSON.stringify({
        field: 'contact',
        event: 'contact.opt_out',
        timestamp: '2026-12-01T16:00:00Z',
        payload: {
          from: '+15555550123',
          to: '+15555550100',
          opt_out: true,
          message_id: null,
        },
      }),
    );
    expect(store.optOuts[0]).toMatchObject({ opted_out: true, source: 'contact_event' });
  });

  it('drops an inbound event whose business number is not assigned', async () => {
    const store = createStore();
    await applyInboundSmsWebhook(
      store as never,
      JSON.stringify({
        field: 'message',
        event: 'message.received',
        timestamp: '2026-12-01T15:00:00Z',
        payload: {
          message_id: 'msg-orphan',
          inbound_number: '+15555550123',
          outbound_number: '+15555550000',
          text: 'Hello',
          channel: 'sms',
          received_at: '2026-12-01T15:00:00Z',
        },
      }),
    );
    expect(store.conversations).toHaveLength(0);
    expect(store.messages).toHaveLength(0);
  });

  it('processes one webhook id once', async () => {
    const store = createStore();
    const seen = new Set<string>();
    const admin = {
      from: store.from,
      rpc(_name: string, args: { p_webhook_id: string }) {
        const id = args.p_webhook_id.trim();
        if (!id || seen.has(id)) return Promise.resolve({ data: false, error: null });
        seen.add(id);
        return Promise.resolve({ data: true, error: null });
      },
    };
    const body = inboundEvent('Can you come Thursday?', 'msg-claim');
    await handleSentWebhookEvent(admin as never, body, 'wh_inbound_1');
    await handleSentWebhookEvent(admin as never, body, 'wh_inbound_1');
    expect(store.messages).toHaveLength(1);
  });
});
