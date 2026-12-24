import { describe, expect, it } from 'vitest';
import { CAMPAIGN_AUDIENCE_QUERY_PAGE_SIZE } from '@/lib/campaigns/fetchAllCampaignAudienceRows';
import {
  countCampaignAudiencePreview,
  resolveCampaignAudience,
} from '@/lib/campaigns/resolveCampaignAudience';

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

type SuppressionRow = {
  id: string;
  email_normalized: string;
};

type InvoiceRow = {
  id: string;
  customer_id: string;
  status: 'draft' | 'open' | 'paid' | 'void';
};

function daysAgoIso(daysAgo: number): string {
  return new Date(NOW.getTime() - daysAgo * 24 * 60 * 60 * 1000).toISOString();
}

function paddedId(prefix: string, index: number): string {
  return `${prefix}-${String(index).padStart(4, '0')}`;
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

function pagedAdmin(params: {
  visits?: VisitRow[];
  rules?: RuleRow[];
  customerIds?: string[];
  customers?: ReturnType<typeof marketableCustomer>[];
  suppressions?: SuppressionRow[];
  invoices?: InvoiceRow[];
}) {
  const tenantFilters: string[] = [];
  const customers =
    params.customers ?? (params.customerIds ?? []).map((id) => marketableCustomer(id));
  const visits = params.visits ?? [];
  const rules = params.rules ?? [];
  const suppressions = params.suppressions ?? [];
  const invoices = params.invoices ?? [];

  function page<T>(rows: T[], from: number | undefined, to: number | undefined): T[] {
    if (from == null || to == null) {
      return rows.slice(0, PAGE);
    }
    return rows.slice(from, to + 1);
  }

  return {
    tenantFilters,
    client: {
      from(table: string) {
        const state: {
          tenantId?: string;
          status?: string;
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
            if (column === 'status' && typeof value === 'string') {
              state.status = value;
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
                return Promise.resolve(
                  resolve({ data: page(suppressions, state.from, state.to), error: null }),
                );
              }
              if (table === 'customers') {
                return Promise.resolve(
                  resolve({ data: page(customers, state.from, state.to), error: null }),
                );
              }
              if (table === 'tenant_invoices') {
                const openInvoices =
                  state.status === 'open'
                    ? invoices.filter((row) => row.status === 'open')
                    : invoices;
                return Promise.resolve(
                  resolve({ data: page(openInvoices, state.from, state.to), error: null }),
                );
              }
              if (table === 'tenant_scheduled_visits') {
                return Promise.resolve(
                  resolve({ data: page(visits, state.from, state.to), error: null }),
                );
              }
              if (table === 'recurring_appointment_rules') {
                return Promise.resolve(
                  resolve({ data: page(rules, state.from, state.to), error: null }),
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
      id: paddedId('visit-fill', index),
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
        id: paddedId('rule-fill', index),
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

describe('resolveCampaignAudience customer, suppression, and invoice pagination', () => {
  it('returns every marketable customer past the PostgREST page size', async () => {
    const customers = Array.from({ length: PAGE + 1 }, (_, index) =>
      marketableCustomer(paddedId('cust', index)),
    );
    const { client, tenantFilters } = pagedAdmin({ customers });

    const members = await resolveCampaignAudience({
      admin: client as never,
      tenantId: TENANT_ID,
      preset: 'all_marketable',
    });
    const previewCount = await countCampaignAudiencePreview({
      admin: client as never,
      tenantId: TENANT_ID,
      preset: 'all_marketable',
    });

    expect(members).toHaveLength(PAGE + 1);
    expect(members[0]?.customerId).toBe(paddedId('cust', 0));
    expect(members[PAGE]?.customerId).toBe(paddedId('cust', PAGE));
    expect(previewCount).toBe(PAGE + 1);
    expect(tenantFilters.every((entry) => entry.endsWith(`:${TENANT_ID}`))).toBe(true);
    expect(tenantFilters.some((entry) => entry.startsWith('customers:'))).toBe(true);
  });

  it('keeps a suppressed address excluded when it sits past the first suppression page', async () => {
    const suppressedCustomer = marketableCustomer('late-client');
    const suppressions: SuppressionRow[] = [
      ...Array.from({ length: PAGE }, (_, index) => ({
        id: paddedId('sup-fill', index),
        email_normalized: `filler-${index}@example.test`,
      })),
      {
        id: 'sup-late-client',
        email_normalized: 'late-client@example.test',
      },
    ];
    const { client, tenantFilters } = pagedAdmin({
      customers: [suppressedCustomer, marketableCustomer('open-client')],
      suppressions,
    });

    const members = await resolveCampaignAudience({
      admin: client as never,
      tenantId: TENANT_ID,
      preset: 'all_marketable',
    });

    expect(members.map((member) => member.customerId)).toEqual(['open-client']);
    expect(tenantFilters.some((entry) => entry.startsWith('tenant_email_suppressions:'))).toBe(
      true,
    );
  });

  it('includes a customer whose open invoice sits past the first invoice page', async () => {
    const invoices: InvoiceRow[] = [
      ...Array.from({ length: PAGE }, (_, index) => ({
        id: paddedId('inv-fill', index),
        customer_id: `filler-${index}`,
        status: 'open' as const,
      })),
      {
        id: 'inv-late-client',
        customer_id: 'late-client',
        status: 'open',
      },
    ];
    const { client, tenantFilters } = pagedAdmin({
      customerIds: ['late-client', 'paid-client'],
      invoices,
    });

    const members = await resolveCampaignAudience({
      admin: client as never,
      tenantId: TENANT_ID,
      preset: 'open_balance',
    });
    const previewCount = await countCampaignAudiencePreview({
      admin: client as never,
      tenantId: TENANT_ID,
      preset: 'open_balance',
    });

    expect(members.map((member) => member.customerId)).toEqual(['late-client']);
    expect(previewCount).toBe(1);
    expect(tenantFilters.some((entry) => entry.startsWith('tenant_invoices:'))).toBe(true);
  });
});
