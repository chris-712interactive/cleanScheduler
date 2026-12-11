'use server';

import { revalidatePath } from 'next/cache';
import { createAdminClient } from '@/lib/supabase/server';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import {
  assertTenantFeatureEnabled,
  featureGateErrorMessage,
} from '@/lib/billing/tenantFeatureGate';
import { parseCentsFromDollars } from '@/lib/billing/parseMoney';
import { canManageTeamInvitesAndRoles } from '@/lib/tenant/employeePermissions';
import type { TenantRole } from '@/lib/auth/types';
import type { CleanerPayType } from '@/lib/reports/cleanerPayReport';

export type PayProfileActionState = { error?: string; success?: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function payTypeFromForm(raw: string): CleanerPayType | null {
  if (raw === 'hourly' || raw === 'per_job' || raw === 'commission') return raw;
  return null;
}

export async function saveMemberPayProfileAction(
  _prev: PayProfileActionState,
  formData: FormData,
): Promise<PayProfileActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const userId = String(formData.get('user_id') ?? '').trim();
  const payType = payTypeFromForm(String(formData.get('pay_type') ?? '').trim());
  if (!slug || !UUID_RE.test(userId) || !payType) {
    return { error: 'Choose a pay type for this team member.' };
  }

  const membership = await requireTenantPortalAccess(slug, `/employees/${userId}`);
  if (!canManageTeamInvitesAndRoles(membership.role as TenantRole)) {
    return { error: 'Only an owner or admin can set pay.' };
  }

  const hourly = parseCentsFromDollars(String(formData.get('hourly_dollars') ?? ''));
  const flat = parseCentsFromDollars(String(formData.get('flat_dollars') ?? ''));
  const percent = Number.parseFloat(String(formData.get('commission_percent') ?? '').trim() || '0');
  if (hourly == null || flat == null || !Number.isFinite(percent) || percent < 0 || percent > 100) {
    return { error: 'Enter rates that are zero or more. Commission is a percent from 0 to 100.' };
  }
  const commissionBps = Math.round(percent * 100);
  if (commissionBps > 10_000) return { error: 'Commission cannot be more than 100%.' };

  const admin = createAdminClient();
  try {
    await assertTenantFeatureEnabled(admin, membership.tenantId, 'payrollExports');
  } catch (error) {
    return {
      error: featureGateErrorMessage(error) ?? 'Cleaner pay is available on Business and Pro.',
    };
  }

  const { data: member } = await admin
    .from('tenant_memberships')
    .select('user_id')
    .eq('tenant_id', membership.tenantId)
    .eq('user_id', userId)
    .maybeSingle();
  if (!member) return { error: 'That person is not on this workspace.' };

  const now = new Date().toISOString();
  const { error } = await admin.from('tenant_member_pay_profiles').upsert(
    {
      tenant_id: membership.tenantId,
      user_id: userId,
      pay_type: payType,
      hourly_rate_cents: payType === 'hourly' ? hourly : 0,
      flat_per_job_cents: payType === 'per_job' ? flat : 0,
      commission_bps: payType === 'commission' ? commissionBps : 0,
      updated_at: now,
    },
    { onConflict: 'tenant_id,user_id' },
  );
  if (error) return { error: error.message };

  revalidatePath(`/employees/${userId}`);
  revalidatePath('/reports/cleaner-pay');
  return { success: 'Pay profile saved.' };
}
