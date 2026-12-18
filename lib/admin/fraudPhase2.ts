import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '@/lib/supabase/database.types';
import { enforceConnectExpressAccountLive } from '@/lib/admin/connectAccountEnforcement';
import { executeFraudPlaybook, type FraudPlaybookStripeAction } from '@/lib/admin/fraudPlaybook';
import { FRAUD_PHASE2_SCHEMA_MESSAGE, isFraudPhase2SchemaMissing } from '@/lib/admin/fraudSchema';
import {
  CONNECT_ENFORCEMENT_FAILED_AUDIT,
  CONNECT_ACCOUNT_REJECTED_AUDIT,
  CONNECT_ACCOUNT_RESTRICTED_AUDIT,
  evaluateFraudSignals,
  FRAUD_HIGH_RISK_CLEARED_AUDIT,
  FRAUD_HIGH_RISK_SET_AUDIT,
  FRAUD_PLAYBOOK_AUDIT,
  fraudSignalScore,
  isFraudSignalKey,
  planFraudSignalReview,
  planFraudSignalWrites,
  utcWindowStart,
  type FraudSignalDecision,
  type FraudSignalDraft,
  type FraudSignalKey,
  type FraudSignalStatus,
  type StoredFraudSignal,
} from '@/lib/admin/fraudSignals';
import { blockSignupEmail } from '@/lib/admin/platformSignupEmailBlocks';
import {
  setTenantAdminAccessSuspended,
  setTenantConnectChargesFrozen,
} from '@/lib/admin/tenantRiskControls';
import { recordPlatformAuditEvent } from '@/lib/audit/recordPlatformAuditEvent';
import {
  CONNECT_CHECKOUT_STARTED_AUDIT_ACTION,
  CONNECT_VELOCITY_BLOCKED_AUDIT_ACTION,
} from '@/lib/billing/connectPaymentVelocity';

type Admin = SupabaseClient<Database>;

export type ConnectEnforcementStatus = 'none' | 'restricted' | 'rejected';

export type TenantFraudPhase2State = {
  ready: boolean;
  fraudHighRiskAt: string | null;
  fraudHighRiskReason: string | null;
  connectEnforcementStatus: ConnectEnforcementStatus;
  connectEnforcementAt: string | null;
  connectEnforcementError: string | null;
  openSignalScore: number | null;
};

export type OpenFraudSignal = {
  id: string;
  tenantId: string;
  tenantSlug: string | null;
  tenantName: string | null;
  signalKey: FraudSignalKey;
  score: number;
  severity: 'watch' | 'high';
  title: string;
  detail: string;
  detectedAt: string;
};

const EMPTY_PHASE2: TenantFraudPhase2State = {
  ready: false,
  fraudHighRiskAt: null,
  fraudHighRiskReason: null,
  connectEnforcementStatus: 'none',
  connectEnforcementAt: null,
  connectEnforcementError: null,
  openSignalScore: null,
};

function asStatus(value: string | null | undefined): ConnectEnforcementStatus {
  if (value === 'restricted' || value === 'rejected') return value;
  return 'none';
}

function asSignalStatus(value: string): FraudSignalStatus | null {
  if (value === 'open' || value === 'dismissed' || value === 'confirmed') return value;
  return null;
}

export async function loadTenantFraudPhase2State(
  admin: Admin,
  tenantId: string,
): Promise<TenantFraudPhase2State> {
  const { data, error } = await admin
    .from('tenants')
    .select(
      'fraud_high_risk_at, fraud_high_risk_reason, connect_enforcement_status, connect_enforcement_at, connect_enforcement_error',
    )
    .eq('id', tenantId)
    .maybeSingle();

  if (error) {
    if (isFraudPhase2SchemaMissing(error)) return EMPTY_PHASE2;
    console.error('[fraud-phase2] tenant flags failed:', error.message);
    return EMPTY_PHASE2;
  }
  if (!data) return EMPTY_PHASE2;

  const { data: signals, error: signalError } = await admin
    .from('platform_fraud_signals')
    .select('score')
    .eq('tenant_id', tenantId)
    .eq('status', 'open');

  let openSignalScore: number | null = null;
  if (!signalError && signals) {
    openSignalScore = signals.reduce((max, row) => Math.max(max, row.score), 0);
    if (signals.length === 0) openSignalScore = 0;
  }

  return {
    ready: true,
    fraudHighRiskAt: data.fraud_high_risk_at,
    fraudHighRiskReason: data.fraud_high_risk_reason,
    connectEnforcementStatus: asStatus(data.connect_enforcement_status),
    connectEnforcementAt: data.connect_enforcement_at,
    connectEnforcementError: data.connect_enforcement_error,
    openSignalScore,
  };
}

export async function setTenantFraudHighRisk(
  admin: Admin,
  options: {
    tenantId: string;
    actorUserId: string;
    highRisk: boolean;
    reason?: string | null;
  },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const nowIso = new Date().toISOString();
  const reason = options.reason?.trim() ? options.reason.trim().slice(0, 500) : null;
  const { error } = await admin
    .from('tenants')
    .update(
      options.highRisk
        ? {
            fraud_high_risk_at: nowIso,
            fraud_high_risk_reason: reason,
            updated_at: nowIso,
          }
        : {
            fraud_high_risk_at: null,
            fraud_high_risk_reason: null,
            updated_at: nowIso,
          },
    )
    .eq('id', options.tenantId);

  if (error) {
    if (isFraudPhase2SchemaMissing(error)) return { ok: false, error: FRAUD_PHASE2_SCHEMA_MESSAGE };
    return { ok: false, error: 'Could not update the high-risk flag.' };
  }

  await recordPlatformAuditEvent(admin, {
    actorUserId: options.actorUserId,
    action: options.highRisk ? FRAUD_HIGH_RISK_SET_AUDIT : FRAUD_HIGH_RISK_CLEARED_AUDIT,
    targetTenantId: options.tenantId,
    payload: { reason },
  });

  return { ok: true };
}

async function countRows(
  query: PromiseLike<{ count: number | null; error: { message: string; code?: string } | null }>,
): Promise<number | null> {
  const { count, error } = await query;
  if (error) return null;
  return count ?? 0;
}

export async function loadFraudSignalCounts(
  admin: Admin,
  tenantId: string,
  now: Date = new Date(),
): Promise<{
  disputeCount30d: number | null;
  velocityBlockCount7d: number | null;
  checkoutStarts24h: number | null;
  cardPayments24h: number | null;
}> {
  const since30 = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const since7 = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const since24 = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();

  const [disputes, velocity, checkouts, payments] = await Promise.all([
    countRows(
      admin
        .from('tenant_stripe_disputes')
        .select('id', { count: 'exact', head: true })
        .eq('tenant_id', tenantId)
        .gte('created_at', since30),
    ),
    countRows(
      admin
        .from('audit_log_entries')
        .select('id', { count: 'exact', head: true })
        .eq('target_tenant_id', tenantId)
        .eq('action', CONNECT_VELOCITY_BLOCKED_AUDIT_ACTION)
        .gte('created_at', since7),
    ),
    countRows(
      admin
        .from('audit_log_entries')
        .select('id', { count: 'exact', head: true })
        .eq('target_tenant_id', tenantId)
        .eq('action', CONNECT_CHECKOUT_STARTED_AUDIT_ACTION)
        .gte('created_at', since24),
    ),
    countRows(
      admin
        .from('tenant_invoice_payments')
        .select('id', { count: 'exact', head: true })
        .eq('tenant_id', tenantId)
        .eq('method', 'card')
        .gt('amount_cents', 0)
        .gte('recorded_at', since24),
    ),
  ]);

  return {
    disputeCount30d: disputes,
    velocityBlockCount7d: velocity,
    checkoutStarts24h: checkouts,
    cardPayments24h: payments,
  };
}

async function writeSignal(
  admin: Admin,
  tenantId: string,
  write: ReturnType<typeof planFraudSignalWrites>[number],
  counts: Json,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const row = {
    score: write.draft.score,
    severity: write.draft.severity,
    title: write.draft.title,
    detail: write.draft.detail,
    evidence: counts,
    detected_at: new Date().toISOString(),
  };
  if (write.op === 'insert') {
    const { error } = await admin.from('platform_fraud_signals').insert({
      tenant_id: tenantId,
      signal_key: write.draft.signalKey,
      window_start: write.windowStart,
      status: 'open',
      ...row,
    });
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  }

  const { error } = await admin
    .from('platform_fraud_signals')
    .update(row)
    .eq('tenant_id', tenantId)
    .eq('signal_key', write.draft.signalKey)
    .eq('window_start', write.windowStart)
    .eq('status', 'open');
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function refreshTenantFraudSignals(
  admin: Admin,
  tenantId: string,
  now: Date = new Date(),
): Promise<{ ok: true; score: number } | { ok: false; error: string }> {
  const counts = await loadFraudSignalCounts(admin, tenantId, now);
  const drafts = evaluateFraudSignals(counts);
  const windowStart = utcWindowStart(now);
  const { data, error } = await admin
    .from('platform_fraud_signals')
    .select('signal_key, window_start, status, score')
    .eq('tenant_id', tenantId)
    .eq('window_start', windowStart);

  if (error) {
    if (isFraudPhase2SchemaMissing(error)) return { ok: false, error: FRAUD_PHASE2_SCHEMA_MESSAGE };
    return { ok: false, error: 'Could not read fraud signals.' };
  }

  const existing: StoredFraudSignal[] = [];
  for (const row of data ?? []) {
    if (!isFraudSignalKey(row.signal_key)) continue;
    const status = asSignalStatus(row.status);
    if (!status) continue;
    existing.push({
      signalKey: row.signal_key,
      windowStart: row.window_start,
      status,
      score: row.score,
    });
  }

  const writes = planFraudSignalWrites(existing, drafts, windowStart);
  const evidence = counts as Json;
  for (const write of writes) {
    const saved = await writeSignal(admin, tenantId, write, evidence);
    if (!saved.ok) {
      if (isFraudPhase2SchemaMissing({ message: saved.error })) {
        return { ok: false, error: FRAUD_PHASE2_SCHEMA_MESSAGE };
      }
      return { ok: false, error: 'Could not save fraud signals.' };
    }
  }

  return { ok: true, score: fraudSignalScore(drafts) };
}

export async function refreshFraudInboxSignals(
  admin: Admin,
  now: Date = new Date(),
): Promise<void> {
  const since30 = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const since7 = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const [disputes, velocity, highRisk, openSignals] = await Promise.all([
    admin.from('tenant_stripe_disputes').select('tenant_id').gte('created_at', since30).limit(25),
    admin
      .from('audit_log_entries')
      .select('target_tenant_id')
      .eq('action', CONNECT_VELOCITY_BLOCKED_AUDIT_ACTION)
      .gte('created_at', since7)
      .limit(25),
    admin.from('tenants').select('id').not('fraud_high_risk_at', 'is', null).limit(25),
    admin.from('platform_fraud_signals').select('tenant_id').eq('status', 'open').limit(25),
  ]);

  const ids = new Set<string>();
  for (const row of disputes.data ?? []) ids.add(row.tenant_id);
  for (const row of velocity.data ?? []) {
    if (row.target_tenant_id) ids.add(row.target_tenant_id);
  }
  if (!highRisk.error) {
    for (const row of highRisk.data ?? []) ids.add(row.id);
  }
  if (!openSignals.error) {
    for (const row of openSignals.data ?? []) ids.add(row.tenant_id);
  }

  const tenantIds = [...ids].slice(0, 25);
  await Promise.all(tenantIds.map((tenantId) => refreshTenantFraudSignals(admin, tenantId, now)));
}

export async function loadOpenFraudSignals(admin: Admin, limit = 50): Promise<OpenFraudSignal[]> {
  const { data, error } = await admin
    .from('platform_fraud_signals')
    .select('id, tenant_id, signal_key, score, severity, title, detail, detected_at')
    .eq('status', 'open')
    .order('score', { ascending: false })
    .order('detected_at', { ascending: false })
    .limit(limit);

  if (error || !data) return [];

  const tenantIds = [...new Set(data.map((row) => row.tenant_id))];
  const { data: tenants } = tenantIds.length
    ? await admin.from('tenants').select('id, slug, name').in('id', tenantIds)
    : { data: [] };
  const tenantById = new Map((tenants ?? []).map((tenant) => [tenant.id, tenant]));

  const signals: OpenFraudSignal[] = [];
  for (const row of data) {
    if (!isFraudSignalKey(row.signal_key)) continue;
    if (row.severity !== 'watch' && row.severity !== 'high') continue;
    const tenant = tenantById.get(row.tenant_id);
    signals.push({
      id: row.id,
      tenantId: row.tenant_id,
      tenantSlug: tenant?.slug ?? null,
      tenantName: tenant?.name ?? null,
      signalKey: row.signal_key,
      score: row.score,
      severity: row.severity,
      title: row.title,
      detail: row.detail,
      detectedAt: row.detected_at,
    });
  }
  return signals;
}

export async function reviewFraudSignal(
  admin: Admin,
  options: {
    signalId: string;
    tenantId: string;
    actorUserId: string;
    decision: FraudSignalDecision;
    note?: string | null;
  },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data, error } = await admin
    .from('platform_fraud_signals')
    .select('id, tenant_id, signal_key, score, title, status')
    .eq('id', options.signalId)
    .eq('tenant_id', options.tenantId)
    .maybeSingle();

  if (error) {
    if (isFraudPhase2SchemaMissing(error)) return { ok: false, error: FRAUD_PHASE2_SCHEMA_MESSAGE };
    return { ok: false, error: 'Could not read that signal.' };
  }
  if (!data || !isFraudSignalKey(data.signal_key)) {
    return { ok: false, error: 'Signal not found for this workspace.' };
  }
  const status = asSignalStatus(data.status);
  if (!status) return { ok: false, error: 'Signal not found for this workspace.' };

  const plan = planFraudSignalReview({
    status,
    decision: options.decision,
    note: options.note ?? null,
    signalKey: data.signal_key,
    score: data.score,
  });
  if (!plan.ok) return plan;

  const nowIso = new Date().toISOString();
  const { data: updated, error: updateError } = await admin
    .from('platform_fraud_signals')
    .update({
      status: plan.status,
      reviewed_at: nowIso,
      reviewed_by_user_id: options.actorUserId,
      review_note: plan.auditPayload.note,
    })
    .eq('id', options.signalId)
    .eq('tenant_id', options.tenantId)
    .eq('status', 'open')
    .select('id')
    .maybeSingle();

  if (updateError) return { ok: false, error: 'Could not review that signal.' };
  if (!updated) return { ok: false, error: 'This signal was already reviewed.' };

  if (plan.setHighRisk) {
    const flagged = await setTenantFraudHighRisk(admin, {
      tenantId: options.tenantId,
      actorUserId: options.actorUserId,
      highRisk: true,
      reason: data.title,
    });
    if (!flagged.ok) return flagged;
  }

  await recordPlatformAuditEvent(admin, {
    actorUserId: options.actorUserId,
    action: plan.auditAction,
    targetTenantId: options.tenantId,
    payload: plan.auditPayload,
  });

  return { ok: true };
}

async function recordEnforcement(
  admin: Admin,
  options: {
    tenantId: string;
    actorUserId: string;
    action: ConnectEnforcementStatus | 'suppressed' | 'failed';
    detail: string;
    stripeAction: 'restrict' | 'reject';
  },
): Promise<void> {
  const nowIso = new Date().toISOString();
  if (options.action === 'restricted' || options.action === 'rejected') {
    await admin
      .from('tenants')
      .update({
        connect_enforcement_status: options.action,
        connect_enforcement_at: nowIso,
        connect_enforcement_error: null,
        updated_at: nowIso,
      })
      .eq('id', options.tenantId);
    await recordPlatformAuditEvent(admin, {
      actorUserId: options.actorUserId,
      action:
        options.action === 'rejected'
          ? CONNECT_ACCOUNT_REJECTED_AUDIT
          : CONNECT_ACCOUNT_RESTRICTED_AUDIT,
      targetTenantId: options.tenantId,
      payload: { detail: options.detail },
    });
    return;
  }

  await admin
    .from('tenants')
    .update({
      connect_enforcement_error: options.detail.slice(0, 240),
      updated_at: nowIso,
    })
    .eq('id', options.tenantId);
  await recordPlatformAuditEvent(admin, {
    actorUserId: options.actorUserId,
    action: CONNECT_ENFORCEMENT_FAILED_AUDIT,
    targetTenantId: options.tenantId,
    payload: { stripe_action: options.stripeAction, detail: options.detail.slice(0, 240) },
  });
}

export async function enforceTenantConnectAccount(
  admin: Admin,
  options: {
    tenantId: string;
    actorUserId: string;
    action: 'restrict' | 'reject';
    accountId: string | null;
    reason: string;
  },
): Promise<{ ok: true; detail: string } | { ok: false; error: string }> {
  const frozen = await setTenantConnectChargesFrozen(admin, {
    tenantId: options.tenantId,
    actorUserId: options.actorUserId,
    frozen: true,
    reason: options.reason,
  });
  if (!frozen.ok) return frozen;

  if (!options.accountId) {
    await recordEnforcement(admin, {
      tenantId: options.tenantId,
      actorUserId: options.actorUserId,
      action: 'failed',
      detail: 'no_connect_account',
      stripeAction: options.action,
    });
    return { ok: true, detail: 'no_connect_account' };
  }

  const stripeResult = await enforceConnectExpressAccountLive({
    accountId: options.accountId,
    action: options.action,
  });
  if (!stripeResult.ok) {
    await recordEnforcement(admin, {
      tenantId: options.tenantId,
      actorUserId: options.actorUserId,
      action: 'failed',
      detail: stripeResult.error,
      stripeAction: options.action,
    });
    return { ok: true, detail: 'stripe_failed' };
  }

  if (stripeResult.detail === 'suppressed') {
    await recordEnforcement(admin, {
      tenantId: options.tenantId,
      actorUserId: options.actorUserId,
      action: 'suppressed',
      detail: 'suppressed',
      stripeAction: options.action,
    });
    return { ok: true, detail: 'suppressed' };
  }

  await recordEnforcement(admin, {
    tenantId: options.tenantId,
    actorUserId: options.actorUserId,
    action: stripeResult.detail,
    detail: stripeResult.detail,
    stripeAction: options.action,
  });
  return { ok: true, detail: stripeResult.detail };
}

export async function runTenantFraudPlaybook(
  admin: Admin,
  options: {
    tenantId: string;
    actorUserId: string;
    reason: string;
    blockOwnerEmail: boolean;
    stripeAction: FraudPlaybookStripeAction;
    ownerEmail: string | null;
    connectAccountId: string | null;
    connectEnforcementStatus: ConnectEnforcementStatus;
  },
): Promise<
  | {
      ok: true;
      outcome: 'applied' | 'partial' | 'failed';
      steps: { step: string; ok: boolean; detail: string }[];
      recorded: boolean;
    }
  | { ok: false; error: string }
> {
  const executed = await executeFraudPlaybook(
    {
      blockOwnerEmail: options.blockOwnerEmail,
      hasOwnerEmail: Boolean(options.ownerEmail),
      stripeAction: options.stripeAction,
      hasConnectAccount: Boolean(options.connectAccountId),
      connectEnforcementStatus: options.connectEnforcementStatus,
    },
    {
      setHighRisk: () =>
        setTenantFraudHighRisk(admin, {
          tenantId: options.tenantId,
          actorUserId: options.actorUserId,
          highRisk: true,
          reason: options.reason,
        }),
      suspend: () =>
        setTenantAdminAccessSuspended(admin, {
          tenantId: options.tenantId,
          actorUserId: options.actorUserId,
          suspended: true,
          reason: options.reason,
        }),
      freeze: () =>
        setTenantConnectChargesFrozen(admin, {
          tenantId: options.tenantId,
          actorUserId: options.actorUserId,
          frozen: true,
          reason: options.reason,
        }),
      blockEmail: async () => {
        if (!options.ownerEmail) return { ok: true, detail: 'no_owner_email' };
        const blocked = await blockSignupEmail(admin, {
          email: options.ownerEmail,
          actorUserId: options.actorUserId,
          reason: options.reason,
          source: 'fraud',
          sourceTenantId: options.tenantId,
        });
        if (!blocked.ok) return blocked;
        return { ok: true, detail: 'blocked' };
      },
      enforceStripe: async () => {
        if (!options.connectAccountId || options.stripeAction === 'none') {
          return { ok: true, detail: 'not_requested' };
        }
        const stripeResult = await enforceConnectExpressAccountLive({
          accountId: options.connectAccountId,
          action: options.stripeAction,
        });
        if (!stripeResult.ok) {
          await recordEnforcement(admin, {
            tenantId: options.tenantId,
            actorUserId: options.actorUserId,
            action: 'failed',
            detail: stripeResult.error,
            stripeAction: options.stripeAction,
          });
          return stripeResult;
        }
        await recordEnforcement(admin, {
          tenantId: options.tenantId,
          actorUserId: options.actorUserId,
          action: stripeResult.detail === 'suppressed' ? 'suppressed' : stripeResult.detail,
          detail: stripeResult.detail,
          stripeAction: options.stripeAction,
        });
        return { ok: true, detail: stripeResult.detail };
      },
    },
  );

  const { error } = await admin.from('platform_fraud_playbook_runs').insert({
    tenant_id: options.tenantId,
    actor_user_id: options.actorUserId,
    reason: options.reason,
    stripe_action: options.stripeAction,
    block_owner_email: options.blockOwnerEmail,
    outcome: executed.outcome,
    steps: executed.steps as unknown as Json,
  });

  await recordPlatformAuditEvent(admin, {
    actorUserId: options.actorUserId,
    action: FRAUD_PLAYBOOK_AUDIT,
    targetTenantId: options.tenantId,
    payload: {
      outcome: executed.outcome,
      stripe_action: options.stripeAction,
      block_owner_email: options.blockOwnerEmail,
      steps: executed.steps,
      recorded: !error,
    },
  });

  return {
    ok: true,
    outcome: executed.outcome,
    steps: executed.steps,
    recorded: !error,
  };
}

export type { FraudSignalDraft };
