import { describe, expect, it } from 'vitest';
import { reviewFraudSignal } from '@/lib/admin/fraudPhase2';
import {
  FRAUD_HIGH_RISK_SET_AUDIT,
  FRAUD_SIGNAL_CONFIRMED_AUDIT,
  FRAUD_SIGNAL_DISMISSED_AUDIT,
} from '@/lib/admin/fraudSignals';

type Row = {
  id: string;
  tenant_id: string;
  signal_key: string;
  score: number;
  title: string;
  status: string;
};

function fakeAdmin(options: { row: Row | null }) {
  const filters: string[] = [];
  const audits: Array<{ action?: string; target_tenant_id?: string | null }> = [];
  let reads = 0;

  function builder(table: string) {
    const state: { op: 'read' | 'update' | 'insert' } = { op: 'read' };
    const api = {
      select() {
        return api;
      },
      eq(column: string, value: string) {
        filters.push(`${table}.${column}=${value}`);
        return api;
      },
      update() {
        state.op = 'update';
        return api;
      },
      insert(payload: { action?: string; target_tenant_id?: string | null }) {
        if (table === 'audit_log_entries') audits.push(payload);
        state.op = 'insert';
        return api;
      },
      maybeSingle() {
        reads += 1;
        if (reads === 1) return Promise.resolve({ data: options.row, error: null });
        return Promise.resolve({ data: options.row ? { id: options.row.id } : null, error: null });
      },
      then(
        onFulfilled: (value: { data: null; error: null }) => unknown,
        onRejected?: (reason: unknown) => unknown,
      ) {
        return Promise.resolve({ data: null, error: null }).then(onFulfilled, onRejected);
      },
    };
    return api;
  }

  return {
    filters,
    audits,
    client: { from: builder } as never,
  };
}

describe('reviewFraudSignal tenant isolation', () => {
  const signalId = '11111111-1111-4111-8111-111111111111';
  const tenantA = '22222222-2222-4222-8222-222222222222';
  const actor = '33333333-3333-4333-8333-333333333333';

  it('confirms only the signal for the named tenant and writes both audits', async () => {
    const admin = fakeAdmin({
      row: {
        id: signalId,
        tenant_id: tenantA,
        signal_key: 'dispute_count',
        score: 80,
        title: 'Connect disputes',
        status: 'open',
      },
    });

    const result = await reviewFraudSignal(admin.client, {
      signalId,
      tenantId: tenantA,
      actorUserId: actor,
      decision: 'confirm',
      note: 'matches this workspace',
    });

    expect(result).toEqual({ ok: true });
    expect(admin.filters).toContain(`platform_fraud_signals.id=${signalId}`);
    expect(admin.filters).toContain(`platform_fraud_signals.tenant_id=${tenantA}`);
    expect(admin.filters).toContain('platform_fraud_signals.status=open');
    expect(admin.filters).toContain(`tenants.id=${tenantA}`);
    expect(admin.audits.map((entry) => entry.action)).toEqual([
      FRAUD_HIGH_RISK_SET_AUDIT,
      FRAUD_SIGNAL_CONFIRMED_AUDIT,
    ]);
    expect(admin.audits.every((entry) => entry.target_tenant_id === tenantA)).toBe(true);
  });

  it('dismisses without setting high risk and does not update a closed signal', async () => {
    const admin = fakeAdmin({
      row: {
        id: signalId,
        tenant_id: tenantA,
        signal_key: 'dispute_count',
        score: 45,
        title: 'Connect disputes',
        status: 'dismissed',
      },
    });
    const result = await reviewFraudSignal(admin.client, {
      signalId,
      tenantId: tenantA,
      actorUserId: actor,
      decision: 'dismiss',
    });
    expect(result).toEqual({ ok: false, error: 'This signal was already reviewed.' });
    expect(admin.audits).toEqual([]);
    expect(admin.filters.some((filter) => filter.startsWith('tenants.'))).toBe(false);
  });

  it('does not confirm when the signal row is for another read result', async () => {
    const admin = fakeAdmin({ row: null });
    const result = await reviewFraudSignal(admin.client, {
      signalId,
      tenantId: tenantA,
      actorUserId: actor,
      decision: 'confirm',
    });
    expect(result).toEqual({ ok: false, error: 'Signal not found for this workspace.' });
    expect(admin.audits.map((entry) => entry.action)).not.toContain(FRAUD_SIGNAL_DISMISSED_AUDIT);
    expect(admin.audits).toEqual([]);
  });
});
