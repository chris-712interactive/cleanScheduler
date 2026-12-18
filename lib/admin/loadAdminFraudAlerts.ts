import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import {
  CONNECT_ACCOUNT_REJECTED_AUDIT,
  CONNECT_ACCOUNT_RESTRICTED_AUDIT,
  CONNECT_ENFORCEMENT_FAILED_AUDIT,
  FRAUD_HIGH_RISK_SET_AUDIT,
  FRAUD_PLAYBOOK_AUDIT,
} from '@/lib/admin/fraudSignals';
import {
  TENANT_ADMIN_SUSPENDED_AUDIT,
  TENANT_CONNECT_FROZEN_AUDIT,
} from '@/lib/admin/tenantRiskControls';
import { CONNECT_VELOCITY_BLOCKED_AUDIT_ACTION } from '@/lib/billing/connectPaymentVelocity';

type Admin = SupabaseClient<Database>;

export type FraudAlertKind =
  | 'velocity_blocked'
  | 'dispute'
  | 'access_suspended'
  | 'connect_frozen'
  | 'high_risk'
  | 'playbook'
  | 'connect_enforced';

export type FraudAlert = {
  id: string;
  kind: FraudAlertKind;
  createdAt: string;
  tenantId: string | null;
  tenantSlug: string | null;
  tenantName: string | null;
  title: string;
  detail: string;
  href: string | null;
};

const ALERT_AUDIT_ACTIONS = [
  CONNECT_VELOCITY_BLOCKED_AUDIT_ACTION,
  TENANT_ADMIN_SUSPENDED_AUDIT,
  TENANT_CONNECT_FROZEN_AUDIT,
  FRAUD_HIGH_RISK_SET_AUDIT,
  FRAUD_PLAYBOOK_AUDIT,
  CONNECT_ACCOUNT_RESTRICTED_AUDIT,
  CONNECT_ACCOUNT_REJECTED_AUDIT,
  CONNECT_ENFORCEMENT_FAILED_AUDIT,
] as const;

export function fraudAuditAlertCopy(
  action: string,
  reason: string | null,
): { kind: FraudAlertKind; title: string; detail: string } | null {
  if (action === CONNECT_VELOCITY_BLOCKED_AUDIT_ACTION) {
    return {
      kind: 'velocity_blocked',
      title: 'Connect velocity limit hit',
      detail: reason ?? 'Blocked: tenant/customer cap',
    };
  }
  if (action === TENANT_ADMIN_SUSPENDED_AUDIT) {
    return {
      kind: 'access_suspended',
      title: 'Portal access suspended',
      detail: reason ?? 'Suspended by platform admin',
    };
  }
  if (action === TENANT_CONNECT_FROZEN_AUDIT) {
    return {
      kind: 'connect_frozen',
      title: 'Connect charges frozen',
      detail: reason ?? 'Frozen by platform admin',
    };
  }
  if (action === FRAUD_HIGH_RISK_SET_AUDIT) {
    return {
      kind: 'high_risk',
      title: 'High-risk flag set',
      detail: reason ?? 'Tighter Connect velocity is on',
    };
  }
  if (action === FRAUD_PLAYBOOK_AUDIT) {
    return {
      kind: 'playbook',
      title: 'Incident playbook ran',
      detail: reason ?? 'Platform admin ran the incident playbook',
    };
  }
  if (action === CONNECT_ACCOUNT_RESTRICTED_AUDIT || action === CONNECT_ACCOUNT_REJECTED_AUDIT) {
    return {
      kind: 'connect_enforced',
      title:
        action === CONNECT_ACCOUNT_REJECTED_AUDIT
          ? 'Express account rejected'
          : 'Express account restricted',
      detail: reason ?? 'Stripe enforcement recorded',
    };
  }
  if (action === CONNECT_ENFORCEMENT_FAILED_AUDIT) {
    return {
      kind: 'connect_enforced',
      title: 'Stripe enforcement did not complete',
      detail: reason ?? 'Local charge freeze still applies when that step succeeded',
    };
  }
  return null;
}

export async function loadAdminFraudAlerts(
  admin: Admin,
  options?: { limit?: number },
): Promise<FraudAlert[]> {
  const limit = options?.limit ?? 100;
  const sinceIso = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

  const [{ data: auditRows }, { data: disputes }, { data: tenants }] = await Promise.all([
    admin
      .from('audit_log_entries')
      .select('id, action, target_tenant_id, payload, created_at')
      .in('action', [...ALERT_AUDIT_ACTIONS])
      .gte('created_at', sinceIso)
      .order('created_at', { ascending: false })
      .limit(limit),
    admin
      .from('tenant_stripe_disputes')
      .select('id, tenant_id, stripe_dispute_id, amount_cents, status, created_at')
      .gte('created_at', sinceIso)
      .order('created_at', { ascending: false })
      .limit(limit),
    admin.from('tenants').select('id, slug, name'),
  ]);

  const tenantById = new Map((tenants ?? []).map((t) => [t.id, t]));
  const alerts: FraudAlert[] = [];

  for (const row of auditRows ?? []) {
    const tenant = row.target_tenant_id ? tenantById.get(row.target_tenant_id) : null;
    const payload = (row.payload ?? {}) as Record<string, unknown>;
    const reason =
      typeof payload.reason === 'string' && payload.reason.trim()
        ? payload.reason.trim()
        : typeof payload.detail === 'string' && payload.detail.trim()
          ? payload.detail.trim()
          : typeof payload.outcome === 'string'
            ? payload.outcome
            : null;
    const copy = fraudAuditAlertCopy(row.action, reason);
    if (!copy) continue;
    alerts.push({
      id: `audit:${row.id}`,
      kind: copy.kind,
      createdAt: row.created_at,
      tenantId: row.target_tenant_id,
      tenantSlug: tenant?.slug ?? null,
      tenantName: tenant?.name ?? null,
      title: copy.title,
      detail: copy.detail,
      href: tenant?.slug ? `/tenants/${tenant.slug}` : null,
    });
  }

  for (const dispute of disputes ?? []) {
    const tenant = tenantById.get(dispute.tenant_id);
    alerts.push({
      id: `dispute:${dispute.id}`,
      kind: 'dispute',
      createdAt: dispute.created_at,
      tenantId: dispute.tenant_id,
      tenantSlug: tenant?.slug ?? null,
      tenantName: tenant?.name ?? null,
      title: 'Stripe Connect dispute',
      detail: `${dispute.status} · ${dispute.amount_cents}¢ · ${dispute.stripe_dispute_id}`,
      href: tenant?.slug ? `/tenants/${tenant.slug}` : null,
    });
  }

  alerts.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return alerts.slice(0, limit);
}
