import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { QuotePipelineStage } from '@/lib/tenant/quotePipelineStages';

const harness = vi.hoisted(() => ({
  updates: [] as Array<Record<string, unknown>>,
  inserts: [] as Array<Record<string, unknown>>,
  redirects: [] as string[],
  stages: [] as QuotePipelineStage[],
}));

vi.mock('next/cache', () => ({
  revalidatePath: () => {},
}));

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    harness.redirects.push(url);
    throw new Error(`REDIRECT ${url}`);
  },
}));

vi.mock('@/lib/auth/tenantAccess', () => ({
  requireTenantPortalAccess: async () => ({
    tenantId: 'tenant-a',
    tenantSlug: 'acme',
    tenantName: 'Acme',
    role: 'admin',
    roleId: null,
  }),
}));

vi.mock('@/lib/billing/tenantFeatureGate', () => ({
  assertTenantFeatureEnabled: async () => {},
}));

vi.mock('@/lib/tenant/quotePipelineStages', () => ({
  loadTenantQuotePipelineStages: async () => harness.stages,
}));

vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({
    from() {
      const chain = {
        update(payload: Record<string, unknown>) {
          harness.updates.push(payload);
          return chain;
        },
        insert(payload: Record<string, unknown>) {
          harness.inserts.push(payload);
          return chain;
        },
        eq() {
          return chain;
        },
      };
      return chain;
    },
  }),
}));

import { updateQuotePipelineStagesAction } from './actions';

function stage(
  partial: Partial<QuotePipelineStage> & Pick<QuotePipelineStage, 'id'>,
): QuotePipelineStage {
  return {
    tenant_id: 'tenant-a',
    name: 'Stage',
    sort_order: 0,
    is_hidden: false,
    is_system: false,
    system_status: null,
    on_enter_status: null,
    ...partial,
  };
}

function form() {
  const data = new FormData();
  data.set('tenant_slug', 'acme');
  data.set('return_to', '/settings/quotes-pipeline');
  data.append('stage_id', 'system-sent');
  data.append('stage_id', 'custom-follow');
  data.append('stage_name', 'Sent');
  data.append('stage_name', 'Follow-up');
  data.append('stage_sort', '0');
  data.append('stage_sort', '1');
  data.append('stage_on_enter_status', 'sent');
  data.append('stage_on_enter_status', 'declined');
  data.set('new_stage_name', 'Viewed');
  data.set('new_stage_on_enter_status', 'draft');
  return data;
}

describe('updateQuotePipelineStagesAction on_enter_status', () => {
  beforeEach(() => {
    harness.updates = [];
    harness.inserts = [];
    harness.redirects = [];
    harness.stages = [
      stage({
        id: 'system-sent',
        name: 'Sent',
        is_system: true,
        system_status: 'sent',
        on_enter_status: 'sent',
      }),
      stage({ id: 'custom-follow', name: 'Follow-up', sort_order: 1 }),
    ];
  });

  it('writes the chosen status on a custom stage and on a new stage', async () => {
    await expect(updateQuotePipelineStagesAction(form())).rejects.toThrow(/REDIRECT/);
    expect(harness.redirects).toEqual(['/settings/quotes-pipeline?saved=1']);
    expect(harness.updates[0]).not.toHaveProperty('on_enter_status');
    expect(harness.updates[1]).toMatchObject({
      name: 'Follow-up',
      on_enter_status: 'declined',
    });
    expect(harness.inserts[0]).toMatchObject({
      tenant_id: 'tenant-a',
      name: 'Viewed',
      is_system: false,
      system_status: null,
      on_enter_status: 'draft',
    });
  });

  it('does not write when the enter status is not a system quote status', async () => {
    const data = form();
    data.set('new_stage_on_enter_status', 'archived');
    await expect(updateQuotePipelineStagesAction(data)).rejects.toThrow(/REDIRECT/);
    expect(harness.redirects).toEqual(['/settings/quotes-pipeline?error=invalid_on_enter_status']);
    expect(harness.updates).toEqual([]);
    expect(harness.inserts).toEqual([]);
  });

  it('stores null when a new stage leaves the quote status unchanged', async () => {
    const data = form();
    data.set('new_stage_on_enter_status', '');
    data.delete('stage_on_enter_status');
    data.append('stage_on_enter_status', '');
    data.append('stage_on_enter_status', 'none');
    await expect(updateQuotePipelineStagesAction(data)).rejects.toThrow(/REDIRECT/);
    expect(harness.updates[1]).toMatchObject({ on_enter_status: null });
    expect(harness.inserts[0]).toMatchObject({ on_enter_status: null });
  });
});
