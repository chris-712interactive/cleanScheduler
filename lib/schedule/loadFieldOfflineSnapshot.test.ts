import { describe, expect, it } from 'vitest';
import {
  accessNotesFromCiphertext,
  fieldOfflineVisitInWindow,
  loadFieldOfflineSnapshot,
} from '@/lib/schedule/loadFieldOfflineSnapshot';
import { propertyAccessCodeReadError } from '@/lib/security/propertyAccessCodeCrypto';

const TENANT = '11111111-1111-4111-8111-111111111111';
const CLEANER = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';
const VISIT = '44444444-4444-4444-8444-444444444444';
const LATER = '55555555-5555-4555-8555-555555555555';
const NOW = new Date('2026-06-01T15:00:00.000Z');

function visit(overrides: Record<string, unknown>) {
  return {
    id: VISIT,
    title: 'Clean',
    starts_at: '2026-06-02T15:00:00.000Z',
    ends_at: '2026-06-02T17:00:00.000Z',
    status: 'scheduled',
    notes: 'Side door',
    checked_in_at: null,
    customers: {
      customer_identities: {
        first_name: 'Ada',
        last_name: 'Lovelace',
        full_name: null,
        phone: '555-0100',
      },
      tenant_customer_profiles: { field_notes: 'Dog in the yard' },
      tenant_customer_properties: [],
    },
    tenant_customer_properties: {
      id: '66666666-6666-4666-8666-666666666666',
      label: null,
      address_line1: '1 Main St',
      address_line2: null,
      city: 'Austin',
      state: 'TX',
      postal_code: '78701',
      community_name: 'Oak Court',
      site_notes: 'Alarm is off',
      access_codes_ciphertext: 'cipher',
    },
    tenant_quotes: { title: 'Weekly clean' },
    tenant_scheduled_visit_assignees: [{ user_id: CLEANER }],
    ...overrides,
  };
}

function adminFor(input: {
  visits: unknown[];
  checklists?: { visit_id: string; items: unknown }[];
  checklistError?: string;
  failCiphertext?: boolean;
}) {
  const selects: string[] = [];
  let visitAttempts = 0;
  return {
    selects,
    from(table: string) {
      const chain = {
        select(value: string) {
          selects.push(
            `${table}:${value.includes('access_codes_ciphertext') ? 'cipher' : 'plain'}`,
          );
          return chain;
        },
        eq() {
          return chain;
        },
        gte() {
          return chain;
        },
        lte() {
          return chain;
        },
        in() {
          return chain;
        },
        order() {
          return chain;
        },
        then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
          if (table === 'tenant_scheduled_visits') {
            visitAttempts += 1;
            if (input.failCiphertext && visitAttempts === 1) {
              return Promise.resolve({
                data: null,
                error: { message: 'column access_codes_ciphertext does not exist' },
              }).then(resolve, reject);
            }
            return Promise.resolve({ data: input.visits, error: null }).then(resolve, reject);
          }
          if (input.checklistError) {
            return Promise.resolve({
              data: null,
              error: { message: input.checklistError },
            }).then(resolve, reject);
          }
          return Promise.resolve({ data: input.checklists ?? [], error: null }).then(
            resolve,
            reject,
          );
        },
      };
      return chain;
    },
  };
}

describe('loadFieldOfflineSnapshot', () => {
  it('keeps this cleaner’s upcoming jobs, notes, and checklist', async () => {
    const resolved: string[] = [];
    const admin = adminFor({
      visits: [
        visit({}),
        visit({
          id: LATER,
          starts_at: '2026-07-01T15:00:00.000Z',
          tenant_scheduled_visit_assignees: [{ user_id: CLEANER }],
        }),
        visit({
          id: '77777777-7777-4777-8777-777777777777',
          status: 'cancelled',
        }),
        visit({
          id: '88888888-8888-4888-8888-888888888888',
          tenant_scheduled_visit_assignees: [{ user_id: OTHER }],
        }),
      ],
      checklists: [
        {
          visit_id: VISIT,
          items: [{ id: 'kitchen', label: 'Kitchen', done: true }],
        },
      ],
    });
    const snapshot = await loadFieldOfflineSnapshot({
      admin: admin as never,
      tenantId: TENANT,
      userId: CLEANER,
      timeZone: 'UTC',
      now: NOW,
      decrypt: () => ({ gateCode: '1234', doorCode: '', garageCode: '' }),
      resolveChecklist: async (visitId) => {
        resolved.push(visitId);
        return [];
      },
    });

    expect(snapshot?.jobs.map((job) => job.id)).toEqual([VISIT]);
    expect(snapshot?.jobs[0]).toMatchObject({
      customerName: 'Ada Lovelace',
      serviceLabel: 'Weekly clean',
      siteLine: '1 Main St, Austin, TX, 78701',
      communityName: 'Oak Court',
      notes: 'Side door',
      customerFieldNotes: 'Dog in the yard',
      siteNotes: 'Alarm is off',
      accessNotes: 'Gate code: 1234',
      customerPhone: '555-0100',
      checklist: [{ id: 'kitchen', label: 'Kitchen', done: true }],
    });
    expect(resolved).toEqual([]);
    expect(snapshot?.tenantId).toBe(TENANT);
    expect(snapshot?.userId).toBe(CLEANER);
  });

  it('retries without the access-code column and fills a checklist when no snapshot row exists', async () => {
    const admin = adminFor({
      visits: [
        visit({
          tenant_customer_properties: {
            ...visit({}).tenant_customer_properties,
            access_codes_ciphertext: undefined,
          },
        }),
      ],
      checklistError: 'relation "public.tenant_visit_checklist_state" does not exist',
      failCiphertext: true,
    });
    const snapshot = await loadFieldOfflineSnapshot({
      admin: admin as never,
      tenantId: TENANT,
      userId: CLEANER,
      timeZone: 'UTC',
      now: NOW,
      resolveChecklist: async () => [{ id: 'floors', label: 'Floors', done: false }],
    });
    expect(admin.selects.some((select) => select.endsWith('cipher'))).toBe(true);
    expect(admin.selects.some((select) => select.endsWith('plain'))).toBe(true);
    expect(snapshot?.jobs[0]?.checklist).toEqual([{ id: 'floors', label: 'Floors', done: false }]);
    expect(snapshot?.jobs[0]?.accessNotes).toBeNull();
  });

  it('uses the read error when a saved code cannot be opened', () => {
    expect(
      accessNotesFromCiphertext({
        tenantId: TENANT,
        propertyId: '66666666-6666-4666-8666-666666666666',
        ciphertext: 'cipher',
        decrypt: () => {
          throw new Error('bad key');
        },
      }),
    ).toBe(propertyAccessCodeReadError());
    expect(fieldOfflineVisitInWindow('2026-06-14T23:00:00.000Z', 'UTC', NOW)).toBe(true);
    expect(fieldOfflineVisitInWindow('2026-06-15T00:00:00.000Z', 'UTC', NOW)).toBe(false);
  });
});
