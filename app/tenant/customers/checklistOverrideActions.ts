'use server';

import { revalidatePath } from 'next/cache';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { assertTenantFeatureEnabled, featureGateErrorMessage } from '@/lib/billing/requireFeature';
import { createAdminClient } from '@/lib/supabase/server';
import { canManageTeamInvitesAndRoles } from '@/lib/tenant/employeePermissions';
import {
  isMissingChecklistOverrideTable,
  checklistOverrideLineError,
  parseChecklistOverrideMode,
  preserveChecklistItemIds,
} from '@/lib/visits/checklistOverrides';
import { parseChecklistTemplateItems } from '@/lib/visits/visitChecklist';
import type { Json } from '@/lib/supabase/database.types';

export type ChecklistOverrideActionState = {
  error?: string;
  success?: boolean;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function saveChecklistOverrideAction(
  _prev: ChecklistOverrideActionState,
  formData: FormData,
): Promise<ChecklistOverrideActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const customerId = String(formData.get('customer_id') ?? '').trim();
  const propertyRaw = String(formData.get('property_id') ?? '').trim();
  const mode = parseChecklistOverrideMode(formData.get('mode'));
  const lines = String(formData.get('checklist_lines') ?? '');

  if (!slug || !UUID_RE.test(customerId)) return { error: 'Missing customer.' };
  if (propertyRaw && !UUID_RE.test(propertyRaw)) return { error: 'Missing property.' };
  if (!mode) return { error: 'Choose add or replace.' };

  const membership = await requireTenantPortalAccess(slug, `/customers/${customerId}`);
  if (!canManageTeamInvitesAndRoles(membership.role)) {
    return { error: 'Only owners and admins can edit checklists.' };
  }
  const lineError = checklistOverrideLineError(lines);
  if (lineError) return { error: lineError };

  const admin = createAdminClient();
  try {
    await assertTenantFeatureEnabled(admin, membership.tenantId, 'visitChecklists');
  } catch (error) {
    return {
      error: featureGateErrorMessage(error) ?? 'Visit checklists are not available on this plan.',
    };
  }

  const { data: customer, error: customerError } = await admin
    .from('customers')
    .select('id')
    .eq('id', customerId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();
  if (customerError) return { error: customerError.message };
  if (!customer) return { error: 'That customer is not in this workspace.' };

  if (propertyRaw) {
    const { data: property, error: propertyError } = await admin
      .from('tenant_customer_properties')
      .select('id')
      .eq('id', propertyRaw)
      .eq('tenant_id', membership.tenantId)
      .eq('customer_id', customerId)
      .maybeSingle();
    if (propertyError) return { error: propertyError.message };
    if (!property) return { error: 'That property is not on this customer.' };
  }

  let existingQuery = admin
    .from('tenant_checklist_overrides')
    .select('id, items')
    .eq('tenant_id', membership.tenantId)
    .eq('customer_id', customerId);
  existingQuery = propertyRaw
    ? existingQuery.eq('property_id', propertyRaw)
    : existingQuery.is('property_id', null);

  const existing = await existingQuery.maybeSingle();
  if (existing.error) {
    if (isMissingChecklistOverrideTable(existing.error)) {
      return {
        error: 'Checklist overrides save after the database update is applied.',
      };
    }
    return { error: existing.error.message };
  }

  const blank = lines.split(/\r?\n/).every((line) => !line.trim());
  if (mode === 'add' && blank) {
    if (existing.data) {
      const removed = await admin
        .from('tenant_checklist_overrides')
        .delete()
        .eq('id', existing.data.id)
        .eq('tenant_id', membership.tenantId);
      if (removed.error) return { error: removed.error.message };
    }
    revalidateChecklistPaths(customerId);
    return { success: true };
  }

  const items = preserveChecklistItemIds(lines, parseChecklistTemplateItems(existing.data?.items));
  const now = new Date().toISOString();
  if (existing.data) {
    const updated = await admin
      .from('tenant_checklist_overrides')
      .update({
        mode,
        items: items as unknown as Json,
        updated_at: now,
      })
      .eq('id', existing.data.id)
      .eq('tenant_id', membership.tenantId);
    if (updated.error) return { error: updated.error.message };
  } else {
    const inserted = await admin.from('tenant_checklist_overrides').insert({
      tenant_id: membership.tenantId,
      customer_id: customerId,
      property_id: propertyRaw || null,
      mode,
      items: items as unknown as Json,
      updated_at: now,
    });
    if (inserted.error) {
      if (isMissingChecklistOverrideTable(inserted.error)) {
        return {
          error: 'Checklist overrides save after the database update is applied.',
        };
      }
      return { error: inserted.error.message };
    }
  }

  revalidateChecklistPaths(customerId);
  return { success: true };
}

function revalidateChecklistPaths(customerId: string) {
  revalidatePath('/tenant/customers', 'page');
  revalidatePath(`/tenant/customers/${customerId}`, 'page');
  revalidatePath(`/customers/${customerId}`);
  revalidatePath('/tenant/schedule', 'page');
}
