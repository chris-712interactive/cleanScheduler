'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { hasMinimumTenantRole } from '@/lib/auth/tenantRoleAccess';
import { createAdminClient } from '@/lib/supabase/server';
import { assertTenantFeatureEnabled } from '@/lib/billing/tenantFeatureGate';
import { loadTenantQuotePipelineStages } from '@/lib/tenant/quotePipelineStages';
import {
  newCustomStageInsert,
  readQuotePipelineStageForm,
} from '@/lib/tenant/quotePipelineStageForm';

export async function updateQuotePipelineStagesAction(formData: FormData): Promise<void> {
  const tenantSlug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const returnTo =
    String(formData.get('return_to') ?? '/settings/quotes-pipeline').trim() ||
    '/settings/quotes-pipeline';

  if (!tenantSlug) redirect(`${returnTo}?error=missing`);

  const membership = await requireTenantPortalAccess(tenantSlug, '/settings/quotes-pipeline');
  if (!hasMinimumTenantRole(membership.role, 'admin')) {
    redirect(`${returnTo}?error=forbidden`);
  }

  const admin = createAdminClient();
  try {
    await assertTenantFeatureEnabled(admin, membership.tenantId, 'kanbanCustomization');
  } catch {
    redirect(`${returnTo}?error=upgrade`);
  }

  const parsed = readQuotePipelineStageForm(formData);
  if (!parsed.ok) {
    redirect(`${returnTo}?error=${parsed.error}`);
  }

  const existing = await loadTenantQuotePipelineStages(admin, membership.tenantId, {
    includeHidden: true,
  });
  const existingById = new Map(existing.map((s) => [s.id, s]));

  for (const submitted of parsed.rows) {
    const row = existingById.get(submitted.id);
    if (!row) continue;
    const name = submitted.name || row.name;
    const isHidden = submitted.hidden ?? row.is_hidden;
    const sortOrder = submitted.sortOrder;
    if (
      row.is_system &&
      row.system_status &&
      ['accepted', 'declined', 'expired'].includes(row.system_status)
    ) {
      await admin
        .from('tenant_quote_pipeline_stages')
        .update({ name, sort_order: sortOrder, is_hidden: false })
        .eq('id', submitted.id)
        .eq('tenant_id', membership.tenantId);
    } else if (row.is_system) {
      await admin
        .from('tenant_quote_pipeline_stages')
        .update({ name, sort_order: sortOrder, is_hidden: isHidden })
        .eq('id', submitted.id)
        .eq('tenant_id', membership.tenantId);
    } else {
      await admin
        .from('tenant_quote_pipeline_stages')
        .update({
          name,
          sort_order: sortOrder,
          is_hidden: isHidden,
          on_enter_status: submitted.onEnterStatus,
        })
        .eq('id', submitted.id)
        .eq('tenant_id', membership.tenantId);
    }
  }

  if (parsed.newStage) {
    const maxSort = Math.max(...existing.map((s) => s.sort_order), -1);
    await admin
      .from('tenant_quote_pipeline_stages')
      .insert(
        newCustomStageInsert(
          membership.tenantId,
          parsed.newStage.name,
          maxSort + 1,
          parsed.newStage.onEnterStatus,
        ),
      );
  }

  revalidatePath('/quotes');
  revalidatePath('/settings/quotes-pipeline');
  redirect(`${returnTo}?saved=1`);
}

export async function deleteQuotePipelineStageAction(formData: FormData): Promise<void> {
  const tenantSlug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const stageId = String(formData.get('stage_id') ?? '').trim();
  const returnTo =
    String(formData.get('return_to') ?? '/settings/quotes-pipeline').trim() ||
    '/settings/quotes-pipeline';

  const membership = await requireTenantPortalAccess(tenantSlug, '/settings/quotes-pipeline');
  if (!hasMinimumTenantRole(membership.role, 'admin')) {
    redirect(`${returnTo}?error=forbidden`);
  }

  const admin = createAdminClient();
  await assertTenantFeatureEnabled(admin, membership.tenantId, 'kanbanCustomization');

  const { data: stage } = await admin
    .from('tenant_quote_pipeline_stages')
    .select('id, is_system')
    .eq('id', stageId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();

  if (!stage || stage.is_system) {
    redirect(`${returnTo}?error=protected`);
  }

  const { count } = await admin
    .from('tenant_quotes')
    .select('*', { count: 'exact', head: true })
    .eq('pipeline_stage_id', stageId);

  if ((count ?? 0) > 0) {
    redirect(`${returnTo}?error=in_use`);
  }

  await admin.from('tenant_quote_pipeline_stages').delete().eq('id', stageId);
  revalidatePath('/quotes');
  revalidatePath('/settings/quotes-pipeline');
  redirect(returnTo);
}
