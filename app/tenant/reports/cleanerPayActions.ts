'use server';

import { revalidatePath } from 'next/cache';
import { createAdminClient } from '@/lib/supabase/server';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { getAuthContext } from '@/lib/auth/session';
import { resolveTenantPlanTier } from '@/lib/billing/entitlements';
import { isReportEnabled } from '@/lib/reports/reportCatalog';
import {
  computeLiveCleanerPayLines,
  nextPayPeriodStatus,
  type CleanerPayPeriodStatus,
} from '@/lib/reports/cleanerPayReport';
import { isCalendarDate } from '@/lib/reports/parseReportDateRange';
import { canManageTeamInvitesAndRoles } from '@/lib/tenant/employeePermissions';
import type { TenantRole } from '@/lib/auth/types';
import type { Json } from '@/lib/supabase/database.types';

export type CleanerPayPeriodActionState = { error?: string; success?: string };

export async function setCleanerPayPeriodStatusAction(
  _prev: CleanerPayPeriodActionState,
  formData: FormData,
): Promise<CleanerPayPeriodActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const periodStart = String(formData.get('period_start') ?? '').trim();
  const periodEnd = String(formData.get('period_end') ?? '').trim();
  const action = String(formData.get('period_action') ?? '').trim();
  if (!slug || !isCalendarDate(periodStart) || !isCalendarDate(periodEnd)) {
    return { error: 'Choose a real start and end date.' };
  }
  if (periodStart > periodEnd) return { error: 'The period start is after the end.' };
  if (action !== 'approve' && action !== 'mark_paid')
    return { error: 'Unknown pay period action.' };

  const membership = await requireTenantPortalAccess(slug, '/reports/cleaner-pay');
  if (!canManageTeamInvitesAndRoles(membership.role as TenantRole)) {
    return { error: 'Only an owner or admin can approve pay.' };
  }
  const auth = await getAuthContext();
  if (!auth) return { error: 'Not signed in.' };

  const admin = createAdminClient();
  const tier = await resolveTenantPlanTier(admin, membership.tenantId);
  if (!isReportEnabled(tier, 'cleaner-pay')) {
    return { error: 'Cleaner pay is available on Business and Pro.' };
  }

  const { data: existing } = await admin
    .from('tenant_pay_periods')
    .select('id, status')
    .eq('tenant_id', membership.tenantId)
    .eq('period_start', periodStart)
    .eq('period_end', periodEnd)
    .maybeSingle();

  const current = (existing?.status ?? 'unsaved') as CleanerPayPeriodStatus | 'unsaved';
  const next = nextPayPeriodStatus(current, action);
  if (next === 'rejected') {
    return {
      error:
        action === 'mark_paid'
          ? 'Approve the period before marking it paid.'
          : 'This period is already locked.',
    };
  }

  const now = new Date().toISOString();
  if (next === 'approved') {
    const lines = await computeLiveCleanerPayLines(
      admin,
      membership.tenantId,
      `${periodStart}T00:00:00.000Z`,
      `${periodEnd}T23:59:59.999Z`,
    );
    const snapshot = lines as unknown as Json;
    if (existing) {
      const { error } = await admin
        .from('tenant_pay_periods')
        .update({
          status: 'approved',
          approved_by: auth.user.id,
          approved_at: now,
          snapshot,
          updated_at: now,
        })
        .eq('id', existing.id)
        .eq('tenant_id', membership.tenantId);
      if (error) return { error: error.message };
    } else {
      const { error } = await admin.from('tenant_pay_periods').insert({
        tenant_id: membership.tenantId,
        period_start: periodStart,
        period_end: periodEnd,
        status: 'approved',
        approved_by: auth.user.id,
        approved_at: now,
        snapshot,
      });
      if (error) return { error: error.message };
    }
  } else {
    if (!existing) return { error: 'Approve the period before marking it paid.' };
    const { error } = await admin
      .from('tenant_pay_periods')
      .update({ status: 'paid', paid_at: now, updated_at: now })
      .eq('id', existing.id)
      .eq('tenant_id', membership.tenantId);
    if (error) return { error: error.message };
  }

  revalidatePath('/reports/cleaner-pay');
  return { success: next === 'approved' ? 'Pay period approved.' : 'Pay period marked paid.' };
}
