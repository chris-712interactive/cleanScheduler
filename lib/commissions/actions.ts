'use server';

import { redirect } from 'next/navigation';
import { requirePlatformAdmin, requirePortalAccess } from '@/lib/auth/portalAccess';
import { isPlatformAdminRole } from '@/lib/auth/platformRoles';
import { recordPlatformAuditEvent } from '@/lib/audit/recordPlatformAuditEvent';
import { createAdminClient } from '@/lib/supabase/server';
import { isMissingCommissionSchema } from '@/lib/commissions/schema';
import { refreshCommissionStatement } from '@/lib/commissions/statements';

function fail(path: string, message: string): never {
  redirect(`${path}?error=${encodeURIComponent(message)}`);
}

export async function approveCommissionStatementAction(formData: FormData) {
  const statementId = String(formData.get('statementId') ?? '').trim();
  const auth = await requirePlatformAdmin(
    statementId ? `/commissions/${statementId}` : '/commissions',
  );
  if (!statementId) fail('/commissions', 'Statement is required.');
  const admin = createAdminClient();
  const { data: current, error } = await admin
    .from('platform_commission_statements')
    .select('*')
    .eq('id', statementId)
    .maybeSingle();
  if (error) {
    fail(
      '/commissions',
      isMissingCommissionSchema(error) ? 'Apply migration 0194 first.' : error.message,
    );
  }
  if (!current) fail('/commissions', 'Statement not found.');
  if (current.status !== 'owed')
    fail(`/commissions/${statementId}`, 'Only an owed statement can be approved.');

  const { error: updateError } = await admin
    .from('platform_commission_statements')
    .update({
      status: 'approved',
      approved_at: new Date().toISOString(),
      approved_by_user_id: auth.user.id,
    })
    .eq('id', statementId)
    .eq('status', 'owed');
  if (updateError) fail(`/commissions/${statementId}`, updateError.message);

  await recordPlatformAuditEvent(admin, {
    actorUserId: auth.user.id,
    action: 'commission.statement_approved',
    payload: { statementId, before: current.status, after: 'approved' },
  });
  redirect(`/commissions/${statementId}?notice=${encodeURIComponent('Statement approved.')}`);
}

export async function markCommissionStatementPaidAction(formData: FormData) {
  const statementId = String(formData.get('statementId') ?? '').trim();
  const paymentReference = String(formData.get('paymentReference') ?? '').trim();
  const paidAtRaw = String(formData.get('paidAt') ?? '').trim();
  const auth = await requirePlatformAdmin(
    statementId ? `/commissions/${statementId}` : '/commissions',
  );
  if (!statementId) fail('/commissions', 'Statement is required.');
  if (!paymentReference) fail(`/commissions/${statementId}`, 'Payment reference is required.');
  const paidAt = paidAtRaw ? new Date(paidAtRaw) : new Date();
  if (Number.isNaN(paidAt.getTime()))
    fail(`/commissions/${statementId}`, 'Payment date is invalid.');

  const admin = createAdminClient();
  const { data: current, error } = await admin
    .from('platform_commission_statements')
    .select('*')
    .eq('id', statementId)
    .maybeSingle();
  if (error) {
    fail(
      '/commissions',
      isMissingCommissionSchema(error) ? 'Apply migration 0194 first.' : error.message,
    );
  }
  if (!current) fail('/commissions', 'Statement not found.');
  if (current.status !== 'approved') {
    fail(`/commissions/${statementId}`, 'Approve the statement before marking it paid.');
  }

  const { error: updateError } = await admin
    .from('platform_commission_statements')
    .update({
      status: 'paid',
      paid_at: paidAt.toISOString(),
      paid_by_user_id: auth.user.id,
      payment_reference: paymentReference.slice(0, 200),
    })
    .eq('id', statementId)
    .eq('status', 'approved');
  if (updateError) fail(`/commissions/${statementId}`, updateError.message);

  await recordPlatformAuditEvent(admin, {
    actorUserId: auth.user.id,
    action: 'commission.statement_paid',
    payload: {
      statementId,
      before: current.status,
      after: 'paid',
      paymentReference,
      paidAt: paidAt.toISOString(),
    },
  });
  redirect(`/commissions/${statementId}?notice=${encodeURIComponent('Statement marked paid.')}`);
}

export async function addCommissionAdjustmentAction(formData: FormData) {
  const statementId = String(formData.get('statementId') ?? '').trim();
  const amountRaw = String(formData.get('amount') ?? '').trim();
  const reason = String(formData.get('reason') ?? '').trim();
  const auth = await requirePlatformAdmin(
    statementId ? `/commissions/${statementId}` : '/commissions',
  );
  if (!statementId) fail('/commissions', 'Statement is required.');
  if (!reason) fail(`/commissions/${statementId}`, 'An adjustment needs a reason.');
  const dollars = Number(amountRaw);
  if (!Number.isFinite(dollars) || dollars === 0) {
    fail(`/commissions/${statementId}`, 'Enter a non-zero adjustment amount.');
  }
  const amountCents = Math.round(dollars * 100);

  const admin = createAdminClient();
  const { data: statement, error } = await admin
    .from('platform_commission_statements')
    .select('*')
    .eq('id', statementId)
    .maybeSingle();
  if (error || !statement) fail('/commissions', 'Statement not found.');
  if (statement.status === 'paid') {
    fail(
      `/commissions/${statementId}`,
      'Paid statements stay unchanged. Add the adjustment next month.',
    );
  }

  const { data: attribution } = await admin
    .from('platform_commission_attributions')
    .select('id')
    .eq('rep_user_id', statement.rep_user_id)
    .limit(1)
    .maybeSingle();
  if (!attribution) fail(`/commissions/${statementId}`, 'No locked deal exists for this rep.');

  const uniqueKey = `adjustment:${statementId}:${Date.now()}`;
  const { error: insertError } = await admin.from('platform_commission_ledger').insert({
    attribution_id: attribution.id,
    statement_id: statementId,
    rep_user_id: statement.rep_user_id,
    kind: 'adjustment',
    unique_key: uniqueKey,
    amount_cents: amountCents,
    earned_at: new Date().toISOString(),
    payable_at: new Date().toISOString(),
    reason: reason.slice(0, 500),
    company_name: 'Adjustment',
  });
  if (insertError) fail(`/commissions/${statementId}`, insertError.message);

  await refreshCommissionStatement(
    admin,
    statement.rep_user_id,
    statement.period_year,
    statement.period_month,
  );
  await recordPlatformAuditEvent(admin, {
    actorUserId: auth.user.id,
    action: 'commission.adjustment_added',
    payload: { statementId, amountCents, reason, before: statement.total_cents },
  });
  redirect(`/commissions/${statementId}?notice=${encodeURIComponent('Adjustment saved.')}`);
}

export async function correctCommissionCreditAction(formData: FormData) {
  const leadId = String(formData.get('leadId') ?? '').trim();
  const attributionId = String(formData.get('attributionId') ?? '').trim();
  const repUserId = String(formData.get('repUserId') ?? '').trim();
  const reason = String(formData.get('reason') ?? '').trim();
  const auth = await requirePlatformAdmin(leadId ? `/pipeline/${leadId}` : '/pipeline');
  if (!attributionId || !repUserId || !reason) {
    fail(leadId ? `/pipeline/${leadId}` : '/pipeline', 'Correction needs a rep and a reason.');
  }

  const admin = createAdminClient();
  const { data: current, error } = await admin
    .from('platform_commission_attributions')
    .select('*')
    .eq('id', attributionId)
    .maybeSingle();
  if (error || !current) fail(`/pipeline/${leadId}`, 'Locked credit was not found.');

  const { data: profile } = await admin
    .from('user_profiles')
    .select('app_role')
    .eq('user_id', repUserId)
    .maybeSingle();
  if (profile?.app_role !== 'sales') {
    fail(`/pipeline/${leadId}`, 'Credit can only be assigned to a sales rep.');
  }

  const { error: updateError } = await admin
    .from('platform_commission_attributions')
    .update({
      rep_user_id: repUserId,
      corrected_at: new Date().toISOString(),
      correction_reason: reason.slice(0, 500),
    })
    .eq('id', attributionId);
  if (updateError) fail(`/pipeline/${leadId}`, updateError.message);

  await admin
    .from('platform_commission_ledger')
    .update({ rep_user_id: repUserId })
    .eq('attribution_id', attributionId)
    .is('statement_id', null);

  await recordPlatformAuditEvent(admin, {
    actorUserId: auth.user.id,
    action: 'commission.credit_corrected',
    targetTenantId: current.tenant_id,
    payload: {
      attributionId,
      before: current.rep_user_id,
      after: repUserId,
      reason,
    },
  });
  redirect(`/pipeline/${leadId}?notice=${encodeURIComponent('Commission credit corrected.')}`);
}

export async function requireCommissionViewer(nextPath: string) {
  const auth = await requirePortalAccess('admin', nextPath);
  return {
    auth,
    isAdmin: isPlatformAdminRole(auth.claims.appRole),
    repUserId: auth.user.id,
  };
}
