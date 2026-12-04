import { describe, expect, it } from 'vitest';
import {
  commitRecurringSeriesSplit,
  mapRecurringSeriesSplitRpc,
  type SeriesSplitCommit,
} from '@/lib/schedule/applyRecurringSeriesEdit';

const SAVE = 'Could not save the series.';

function commitInput(): SeriesSplitCommit {
  return {
    tenantId: 'tenant-1',
    newRule: {
      id: 'rule-new',
      tenant_id: 'tenant-1',
      customer_id: 'cust-1',
      title: 'Weekly',
      rrule_definition: 'FREQ=WEEKLY;BYDAY=TU;INTERVAL=1',
      anchor_starts_at: '2026-06-09T14:00:00.000Z',
      visit_duration_minutes: 120,
      horizon_days: 60,
      is_active: true,
    },
    oldRuleId: 'rule-old',
    oldRulePatch: {
      rrule_definition: 'FREQ=WEEKLY;BYDAY=MO;INTERVAL=1;UNTIL=20260608T125959Z',
      is_active: true,
    },
    visitPatches: [
      {
        id: 'v1',
        update: {
          recurring_rule_id: 'rule-new',
          starts_at: '2026-06-09T14:00:00.000Z',
          ends_at: '2026-06-09T16:00:00.000Z',
          title: 'Weekly',
          staffing_status: 'assigned',
        },
      },
    ],
    replaceCrew: [{ visitId: 'v1', userIds: ['cleaner-2'] }],
    skips: [
      {
        recurring_rule_id: 'rule-old',
        starts_at: '2026-06-08T13:00:00.000Z',
        visit_id: 'v1',
      },
    ],
  };
}

describe('mapRecurringSeriesSplitRpc', () => {
  it('accepts split only when the new series id matches', () => {
    expect(
      mapRecurringSeriesSplitRpc({ status: 'split', new_series_id: 'rule-new' }, null, 'rule-new'),
    ).toEqual({ ok: true });
    expect(
      mapRecurringSeriesSplitRpc({ status: 'split', new_series_id: 'other' }, null, 'rule-new'),
    ).toEqual({ ok: false, error: SAVE });
    expect(
      mapRecurringSeriesSplitRpc('{"status":"split","new_series_id":"rule-new"}', null, 'rule-new'),
    ).toEqual({
      ok: true,
    });
  });

  it('maps not_found and conflict onto the existing save messages', () => {
    expect(mapRecurringSeriesSplitRpc({ status: 'not_found' }, null, 'rule-new')).toEqual({
      ok: false,
      error: 'Series not found.',
    });
    expect(
      mapRecurringSeriesSplitRpc(
        { status: 'conflict', message: 'duplicate key value violates unique constraint' },
        null,
        'rule-new',
      ),
    ).toEqual({ ok: false, error: 'duplicate key value violates unique constraint' });
    expect(
      mapRecurringSeriesSplitRpc({ status: 'conflict', message: '  ' }, null, 'rule-new'),
    ).toEqual({
      ok: false,
      error: SAVE,
    });
    expect(mapRecurringSeriesSplitRpc({ status: 'other' }, null, 'rule-new')).toEqual({
      ok: false,
      error: SAVE,
    });
  });

  it('keeps a database client error', () => {
    expect(mapRecurringSeriesSplitRpc(null, { message: 'boom' }, 'rule-new')).toEqual({
      ok: false,
      error: 'boom',
    });
  });
});

describe('commitRecurringSeriesSplit', () => {
  it('calls split_recurring_series for the tenant and maps split', async () => {
    const calls: Array<{
      name: string;
      args: { p_tenant_id: string; p_old_rule_id: string; p_split: { crew: unknown } };
    }> = [];
    const admin = {
      rpc: async (
        name: string,
        args: { p_tenant_id: string; p_old_rule_id: string; p_split: { crew: unknown } },
      ) => {
        calls.push({ name, args });
        return { data: { status: 'split', new_series_id: 'rule-new' }, error: null };
      },
    };
    const result = await commitRecurringSeriesSplit(admin as never, commitInput());
    expect(result).toEqual({ ok: true });
    expect(calls[0]?.name).toBe('split_recurring_series');
    expect(calls[0]?.args.p_tenant_id).toBe('tenant-1');
    expect(calls[0]?.args.p_old_rule_id).toBe('rule-old');
    expect(calls[0]?.args.p_split.crew).toEqual([{ visit_id: 'v1', user_ids: ['cleaner-2'] }]);
  });

  it('maps not_found from the function', async () => {
    const admin = {
      rpc: async () => ({ data: { status: 'not_found', new_series_id: null }, error: null }),
    };
    const result = await commitRecurringSeriesSplit(admin as never, commitInput());
    expect(result).toEqual({ ok: false, error: 'Series not found.' });
  });

  it('does not call the function when the new series id is missing', async () => {
    let called = false;
    const admin = {
      rpc: async () => {
        called = true;
        return { data: null, error: null };
      },
    };
    const input = commitInput();
    input.newRule.id = undefined;
    const result = await commitRecurringSeriesSplit(admin as never, input);
    expect(result).toEqual({ ok: false, error: SAVE });
    expect(called).toBe(false);
  });
});
