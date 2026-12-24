import { describe, expect, it } from 'vitest';
import { CAMPAIGN_AUDIENCE_QUERY_PAGE_SIZE } from '@/lib/campaigns/fetchAllCampaignAudienceRows';
import { resolveCampaignAudience } from '@/lib/campaigns/resolveCampaignAudience';

const TENANT_ID = 'tenant-1';
const NOW = new Date('2026-06-15T15:00:00.000Z');
const PAGE = CAMPAIGN_AUDIENCE_QUERY_PAGE_SIZE;

type VisitRow = {
  id: string;
  customer_id: string;
  starts_at: string;
  status: 'scheduled' | 'completed' | 'cancelled';
  visit_purpose: 'service' | 'consultation';
};

type RuleRow = {
  id: string;
  customer_id: string;
};

function daysAgoIso(daysAgo: number): string {
  return new Date(NOW.getTime() - daysAgo * 24 * 60 * 60 * 1000).toISOString();
}

function marketableCustomer(id: string) {
  return {
    id,
    status: 'active',
    customer_identities: {
      email: `${id}@example.test`,
      first_name: id,
      last_name: 'Client',
      full_name: `${id} Client`,
      auth_user_id: null,
    },
    tenant_customer_profiles: {
      marketing_email_opt_in: true,
      preferred_contact_method: 'email' as const,
    },
    tenant_customer_properties: [{ property_kind: 'residential', is_primary: true }],
  };
}

function pagedAdmin(params: { visits: VisitRow[]; rules: RuleRow[]; customerIds: string[] }) {
  const tenantFilters: string[] = [];

  function page<T>(rows: T[], from: number, to: number): T[] {
    return rows.slice(from, to + 1);
  }

  return {
    tenantFilters,
    client: {
      from(table: string) {
        const state: {
          tenantId?: string;
          from?: number;
          to?: number;
        } = {};
        const chain = {
          select() {
            return chain;
          },
          eq(column: string, value: string | boolean) {
            if (column === 'tenant_id' && typeof value === 'string') {
              state.tenantId = value;
              tenantFilters.push(`${table}:${value}`);
            }
            return chain;
          },
          order() {
            return chain;
          },
          range(from: number, to: number) {
            state.from = from;
            state.to = to;
            return chain;
          },
          then(
            resolve: (value: { data: unknown; error: null }) => unknown,
            reject?: (reason: unknown) => unknown,
          ) {
            try {
              if (state.tenantId !== TENANT_ID) {
                return Promise.resolve(resolve({ data: [], error: null }));
              }
              if (table === 'tenant_email_suppressions') {
                return Promise.resolve(resolve({ data: [], error: null }));
              }
              if (table === 'customers') {
                return Promise.resolve(
                  resolve({
                    data: params.customerIds.map((id) => marketableCustomer(id)),
                    error: null,
                  }),
                );
              }
              if (table === 'tenant_scheduled_visits') {
                const from = state.from ?? 0;
                const to = state.to ?? PAGE - 1;
                return Promise.resolve(
                  resolve({ data: page(params.visits, from, to), error: null }),
                );
              }
              if (table === 'recurring_appointment_rules') {
                const from = state.from ?? 0;
                const to = state.to ?? PAGE - 1;
                return Promise.resolve(
                  resolve({ data: page(params.rules, from, to), error: null }),
                );
              }
              throw new Error(table);
            } catch (error) {
              return Promise.reject(error).then(resolve, reject);
            }
          },
        };
        return chain;
      },
    },
  };
}

describe('resolveCampaignAudience rebooking pagination', () => {
  it('reads every visit and recurring-rule page before matching the audience', async () => {
    const fillerVisits: VisitRow[] = Array.from({ length: PAGE }, (_, index) => ({
      id: `visit-fill-${String(index).padStart(4, '0')}`,
      customer_id: `filler-${index}`,
      starts_at: daysAgoIso(45),
      status: 'completed',
      visit_purpose: 'service',
    }));
    const visits: VisitRow[] = [
      ...fillerVisits,
      {
        id: 'visit-repeat-a',
        customer_id: 'repeat-client',
        starts_at: daysAgoIso(45),
        status: 'completed',
        visit_purpose: 'service',
      },
      {
        id: 'visit-late',
        customer_id: 'late-client',
        starts_at: daysAgoIso(45),
        status: 'completed',
        visit_purpose: 'service',
      },
      {
        id: 'visit-repeat-b',
        customer_id: 'repeat-client',
        starts_at: daysAgoIso(10),
        status: 'scheduled',
        visit_purpose: 'service',
      },
      {
        id: 'visit-series',
        customer_id: 'series-client',
        starts_at: daysAgoIso(45),
        status: 'completed',
        visit_purpose: 'service',
      },
    ];
    const rules: RuleRow[] = [
      ...Array.from({ length: PAGE }, (_, index) => ({
        id: `rule-fill-${String(index).padStart(4, '0')}`,
        customer_id: `rule-filler-${index}`,
      })),
      { id: 'rule-series', customer_id: 'series-client' },
    ];

    const { client, tenantFilters } = pagedAdmin({
      visits,
      rules,
      customerIds: ['late-client', 'repeat-client', 'series-client'],
    });

    const members = await resolveCampaignAudience({
      admin: client as never,
      tenantId: TENANT_ID,
      preset: 'rebooking',
      now: NOW,
    });

    expect(members.map((member) => member.customerId)).toEqual(['late-client']);
    expect(tenantFilters.every((entry) => entry.endsWith(`:${TENANT_ID}`))).toBe(true);
    expect(tenantFilters.some((entry) => entry.startsWith('tenant_scheduled_visits:'))).toBe(true);
    expect(tenantFilters.some((entry) => entry.startsWith('recurring_appointment_rules:'))).toBe(
      true,
    );
  });
});
