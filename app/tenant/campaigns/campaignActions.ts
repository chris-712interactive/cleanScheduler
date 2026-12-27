'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { createAdminClient } from '@/lib/supabase/server';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { getAuthContext } from '@/lib/auth/session';
import { canManageEmailCampaigns } from '@/lib/tenant/campaignPermissions';
import { resolveMembershipPermissions } from '@/lib/tenant/resolveMembershipPermissions';
import {
  assertCanCreateCampaignDraft,
  assertCampaignFeatureEnabled,
  resolveTenantCampaignTier,
} from '@/lib/campaigns/campaignLimits';
import { sendEmailCampaignNow } from '@/lib/campaigns/sendCampaignBatch';
import { resolveCampaignScheduleIso } from '@/lib/campaigns/campaignSchedule';
import { htmlToPlainCampaignText } from '@/lib/campaigns/campaignMergeTags';
import { DEFAULT_TENANT_TIMEZONE } from '@/lib/datetime/formatInTimeZone';
import { resolveCampaignAudienceChoice } from '@/lib/campaigns/campaignAudience';
import { duplicateCampaignName } from '@/lib/campaigns/duplicateCampaign';
import { REBOOKING_MAX_DAYS, REBOOKING_MIN_DAYS } from '@/lib/campaigns/rebookingAudience';
import type { CampaignAudiencePreset, CampaignTemplateKey } from '@/lib/campaigns/types';
import { sanitizeCampaignHtml } from '@/lib/email/sanitizeCampaignHtml';

export interface CampaignActionState {
  error?: string;
  success?: string;
}

function parseTemplateKey(raw: string): CampaignTemplateKey | null {
  const value = raw.trim() as CampaignTemplateKey;
  if (
    value === 'promo' ||
    value === 'seasonal' ||
    value === 're_engagement' ||
    value === 'review_ask' ||
    value === 'service_reminder'
  ) {
    return value;
  }
  return null;
}

interface ParsedCampaignForm {
  name: string;
  subject: string;
  bodyText: string;
  bodyHtml: string;
  templateKey: CampaignTemplateKey;
  audienceChoice: string;
  audiencePreset: CampaignAudiencePreset;
  audienceSegmentId: string | null;
}

function parseCampaignForm(
  formData: FormData,
): Omit<ParsedCampaignForm, 'audiencePreset' | 'audienceSegmentId'> | { error: string } {
  const name = String(formData.get('name') ?? '').trim();
  const subject = String(formData.get('subject') ?? '').trim();
  const bodyHtmlRaw = String(formData.get('body_html') ?? '').trim();
  const bodyHtml = sanitizeCampaignHtml(bodyHtmlRaw);
  const bodyTextRaw = String(formData.get('body_text') ?? '').trim();
  const bodyText = bodyTextRaw || htmlToPlainCampaignText(bodyHtml);
  const templateKey = parseTemplateKey(String(formData.get('template_key') ?? ''));
  const audienceChoice = String(
    formData.get('audience_choice') ?? formData.get('audience_preset') ?? '',
  ).trim();

  if (!name || name.length > 120) return { error: 'Enter a campaign name (max 120 characters).' };
  if (!subject || subject.length > 200)
    return { error: 'Enter a subject line (max 200 characters).' };
  if (!templateKey) return { error: 'Choose a template.' };
  if (!audienceChoice) return { error: 'Choose an audience.' };

  return { name, subject, bodyText, bodyHtml, templateKey, audienceChoice };
}

async function withResolvedAudience(
  admin: Awaited<ReturnType<typeof createAdminClient>>,
  tenantId: string,
  parsed: Omit<ParsedCampaignForm, 'audiencePreset' | 'audienceSegmentId'>,
): Promise<ParsedCampaignForm | { error: string }> {
  const resolved = await resolveCampaignAudienceChoice({
    admin,
    tenantId,
    rawChoice: parsed.audienceChoice,
  });
  if ('error' in resolved) return resolved;
  return {
    ...parsed,
    audiencePreset: resolved.preset,
    audienceSegmentId: resolved.segmentId,
  };
}

async function requireCampaignManager(slug: string) {
  const membership = await requireTenantPortalAccess(slug, '/campaigns');
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  if (!canManageEmailCampaigns(membership.role, permissions)) {
    throw new Error('You do not have permission to manage campaigns.');
  }
  const tier = await resolveTenantCampaignTier(admin, membership.tenantId);
  assertCampaignFeatureEnabled(tier);
  return { membership, admin, tier };
}

async function insertCampaignDraft(
  admin: Awaited<ReturnType<typeof createAdminClient>>,
  tenantId: string,
  actorUserId: string,
  fields: ParsedCampaignForm,
) {
  return admin
    .from('tenant_email_campaigns')
    .insert({
      tenant_id: tenantId,
      name: fields.name,
      subject: fields.subject,
      body_text: fields.bodyText,
      body_html: fields.bodyHtml,
      template_key: fields.templateKey,
      audience_preset: fields.audiencePreset,
      audience_segment_id: fields.audienceSegmentId,
      status: 'draft',
      created_by_user_id: actorUserId,
    })
    .select('id')
    .single();
}

async function updateCampaignDraftFields(
  admin: Awaited<ReturnType<typeof createAdminClient>>,
  tenantId: string,
  campaignId: string,
  fields: ParsedCampaignForm,
) {
  const { data: existing, error: loadError } = await admin
    .from('tenant_email_campaigns')
    .select('status')
    .eq('id', campaignId)
    .eq('tenant_id', tenantId)
    .maybeSingle();

  if (loadError || !existing) {
    return { error: loadError?.message ?? 'Campaign not found.' };
  }
  if (existing.status !== 'draft' && existing.status !== 'scheduled') {
    return { error: 'Only draft or scheduled campaigns can be edited.' };
  }

  const { error } = await admin
    .from('tenant_email_campaigns')
    .update({
      name: fields.name,
      subject: fields.subject,
      body_text: fields.bodyText,
      body_html: fields.bodyHtml,
      template_key: fields.templateKey,
      audience_preset: fields.audiencePreset,
      audience_segment_id: fields.audienceSegmentId,
      updated_at: new Date().toISOString(),
    })
    .eq('id', campaignId)
    .eq('tenant_id', tenantId);

  if (error) return { error: error.message || 'Could not update campaign.' };
  return { ok: true as const };
}

export async function createAndSendCampaignAction(
  _prev: CampaignActionState,
  formData: FormData,
): Promise<CampaignActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const campaignId = String(formData.get('campaign_id') ?? '').trim();

  if (!slug) return { error: 'Workspace is required.' };

  const parsed = parseCampaignForm(formData);
  if ('error' in parsed) return { error: parsed.error };

  try {
    const { membership, admin } = await requireCampaignManager(slug);
    const resolved = await withResolvedAudience(admin, membership.tenantId, parsed);
    if ('error' in resolved) return { error: resolved.error };
    const auth = await getAuthContext();
    const actorUserId = auth?.user.id;
    if (!actorUserId) return { error: 'Not signed in.' };

    let targetCampaignId = campaignId;

    if (targetCampaignId) {
      const updateResult = await updateCampaignDraftFields(
        admin,
        membership.tenantId,
        targetCampaignId,
        resolved,
      );
      if ('error' in updateResult) return { error: updateResult.error };
    } else {
      await assertCanCreateCampaignDraft(admin, membership.tenantId);
      const { data: campaign, error } = await insertCampaignDraft(
        admin,
        membership.tenantId,
        actorUserId,
        resolved,
      );
      if (error || !campaign) {
        return { error: error?.message ?? 'Could not create campaign.' };
      }
      targetCampaignId = campaign.id;
    }

    const sendResult = await sendEmailCampaignNow({
      admin,
      tenantId: membership.tenantId,
      campaignId: targetCampaignId,
      actorUserId,
    });

    revalidatePath('/tenant/campaigns');
    revalidatePath(`/tenant/campaigns/${targetCampaignId}`);

    if (!sendResult.ok) {
      return { error: sendResult.error };
    }

    redirect(`/campaigns/${targetCampaignId}?sent=1`);
  } catch (err) {
    if (err instanceof Error && err.message === 'NEXT_REDIRECT') throw err;
    return { error: err instanceof Error ? err.message : 'Could not send campaign.' };
  }
}

export async function saveCampaignDraftAction(
  _prev: CampaignActionState,
  formData: FormData,
): Promise<CampaignActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();

  if (!slug) return { error: 'Workspace is required.' };

  const parsed = parseCampaignForm(formData);
  if ('error' in parsed) return { error: parsed.error };

  try {
    const { membership, admin } = await requireCampaignManager(slug);
    const resolved = await withResolvedAudience(admin, membership.tenantId, parsed);
    if ('error' in resolved) return { error: resolved.error };
    await assertCanCreateCampaignDraft(admin, membership.tenantId);

    const auth = await getAuthContext();
    const actorUserId = auth?.user.id;
    if (!actorUserId) return { error: 'Not signed in.' };

    const { data: campaign, error } = await insertCampaignDraft(
      admin,
      membership.tenantId,
      actorUserId,
      resolved,
    );

    if (error || !campaign) {
      return { error: error?.message ?? 'Could not save draft.' };
    }

    revalidatePath('/tenant/campaigns');
    redirect(`/campaigns/${campaign.id}`);
  } catch (err) {
    if (err instanceof Error && err.message === 'NEXT_REDIRECT') throw err;
    return { error: err instanceof Error ? err.message : 'Could not save draft.' };
  }
}

export async function updateCampaignDraftAction(
  _prev: CampaignActionState,
  formData: FormData,
): Promise<CampaignActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const campaignId = String(formData.get('campaign_id') ?? '').trim();

  if (!slug || !campaignId) return { error: 'Missing campaign.' };

  const parsed = parseCampaignForm(formData);
  if ('error' in parsed) return { error: parsed.error };

  try {
    const { membership, admin } = await requireCampaignManager(slug);
    const resolved = await withResolvedAudience(admin, membership.tenantId, parsed);
    if ('error' in resolved) return { error: resolved.error };
    const updateResult = await updateCampaignDraftFields(
      admin,
      membership.tenantId,
      campaignId,
      resolved,
    );
    if ('error' in updateResult) return { error: updateResult.error };

    revalidatePath('/tenant/campaigns');
    revalidatePath(`/tenant/campaigns/${campaignId}`);
    redirect(`/campaigns/${campaignId}?saved=1`);
  } catch (err) {
    if (err instanceof Error && err.message === 'NEXT_REDIRECT') throw err;
    return { error: err instanceof Error ? err.message : 'Could not save draft.' };
  }
}

async function loadTenantTimezone(
  admin: Awaited<ReturnType<typeof createAdminClient>>,
  tenantId: string,
): Promise<string> {
  const { data } = await admin.from('tenants').select('timezone').eq('id', tenantId).maybeSingle();
  return data?.timezone?.trim() || DEFAULT_TENANT_TIMEZONE;
}

async function persistSchedulableCampaign(
  admin: Awaited<ReturnType<typeof createAdminClient>>,
  tenantId: string,
  actorUserId: string,
  campaignId: string,
  fields: ParsedCampaignForm,
): Promise<{ id: string } | { error: string }> {
  if (campaignId) {
    const updateResult = await updateCampaignDraftFields(admin, tenantId, campaignId, fields);
    if ('error' in updateResult) {
      return { error: updateResult.error ?? 'Could not save campaign.' };
    }
    return { id: campaignId };
  }

  await assertCanCreateCampaignDraft(admin, tenantId);
  const { data: campaign, error } = await insertCampaignDraft(admin, tenantId, actorUserId, fields);
  if (error || !campaign) return { error: error?.message ?? 'Could not create campaign.' };
  return { id: campaign.id };
}

export async function scheduleCampaignAction(
  _prev: CampaignActionState,
  formData: FormData,
): Promise<CampaignActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const campaignId = String(formData.get('campaign_id') ?? '').trim();
  if (!slug) return { error: 'Workspace is required.' };

  const parsed = parseCampaignForm(formData);
  if ('error' in parsed) return { error: parsed.error };

  try {
    const { membership, admin } = await requireCampaignManager(slug);
    const resolved = await withResolvedAudience(admin, membership.tenantId, parsed);
    if ('error' in resolved) return { error: resolved.error };
    const auth = await getAuthContext();
    const actorUserId = auth?.user.id;
    if (!actorUserId) return { error: 'Not signed in.' };

    const timeZone = await loadTenantTimezone(admin, membership.tenantId);
    const schedule = resolveCampaignScheduleIso(
      String(formData.get('scheduled_at') ?? ''),
      timeZone,
    );
    if (!schedule.ok) return { error: schedule.error };

    const saved = await persistSchedulableCampaign(
      admin,
      membership.tenantId,
      actorUserId,
      campaignId,
      resolved,
    );
    if ('error' in saved) return { error: saved.error };

    const { data: marked, error } = await admin
      .from('tenant_email_campaigns')
      .update({
        status: 'scheduled',
        scheduled_at: schedule.iso,
        error_message: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', saved.id)
      .eq('tenant_id', membership.tenantId)
      .in('status', ['draft', 'scheduled'])
      .select('id');

    if (error) return { error: error.message };
    if (!marked || marked.length === 0) {
      return { error: 'Only a draft or scheduled campaign can be scheduled.' };
    }

    revalidatePath('/tenant/campaigns');
    revalidatePath(`/tenant/campaigns/${saved.id}`);
    redirect(`/campaigns/${saved.id}?scheduled=1`);
  } catch (err) {
    if (err instanceof Error && err.message === 'NEXT_REDIRECT') throw err;
    return { error: err instanceof Error ? err.message : 'Could not schedule campaign.' };
  }
}

export async function cancelScheduledCampaignAction(
  _prev: CampaignActionState,
  formData: FormData,
): Promise<CampaignActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const campaignId = String(formData.get('campaign_id') ?? '').trim();
  if (!slug || !campaignId) return { error: 'Missing campaign.' };

  try {
    const { membership, admin } = await requireCampaignManager(slug);
    const { data: marked, error } = await admin
      .from('tenant_email_campaigns')
      .update({
        status: 'draft',
        scheduled_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', campaignId)
      .eq('tenant_id', membership.tenantId)
      .eq('status', 'scheduled')
      .select('id');

    if (error) return { error: error.message };
    if (!marked || marked.length === 0) {
      return { error: 'Only a scheduled campaign can be moved back to draft.' };
    }

    revalidatePath('/tenant/campaigns');
    revalidatePath(`/tenant/campaigns/${campaignId}`);
    redirect(`/campaigns/${campaignId}?cancelled=1`);
  } catch (err) {
    if (err instanceof Error && err.message === 'NEXT_REDIRECT') throw err;
    return { error: err instanceof Error ? err.message : 'Could not cancel the scheduled send.' };
  }
}

export async function sendExistingCampaignAction(
  _prev: CampaignActionState,
  formData: FormData,
): Promise<CampaignActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const campaignId = String(formData.get('campaign_id') ?? '').trim();
  if (!slug || !campaignId) return { error: 'Missing campaign.' };

  try {
    const { membership, admin } = await requireCampaignManager(slug);
    const auth = await getAuthContext();
    const actorUserId = auth?.user.id;
    if (!actorUserId) return { error: 'Not signed in.' };

    const sendResult = await sendEmailCampaignNow({
      admin,
      tenantId: membership.tenantId,
      campaignId,
      actorUserId,
    });

    revalidatePath('/tenant/campaigns');
    revalidatePath(`/tenant/campaigns/${campaignId}`);

    if (!sendResult.ok) {
      return { error: sendResult.error };
    }

    redirect(`/campaigns/${campaignId}?sent=1`);
  } catch (err) {
    if (err instanceof Error && err.message === 'NEXT_REDIRECT') throw err;
    return { error: err instanceof Error ? err.message : 'Could not send campaign.' };
  }
}

export async function saveCampaignAudienceSegmentAction(
  _prev: CampaignActionState,
  formData: FormData,
): Promise<CampaignActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const name = String(formData.get('segment_name') ?? '').trim();
  const audienceChoice = String(
    formData.get('audience_choice') ?? formData.get('audience_preset') ?? '',
  ).trim();

  if (!slug) return { error: 'Workspace is required.' };
  if (!name || name.length > 80) return { error: 'Enter an audience name (max 80 characters).' };

  try {
    const { membership, admin } = await requireCampaignManager(slug);
    const resolved = await resolveCampaignAudienceChoice({
      admin,
      tenantId: membership.tenantId,
      rawChoice: audienceChoice,
    });
    if ('error' in resolved) return { error: resolved.error };

    const auth = await getAuthContext();
    const actorUserId = auth?.user.id;
    if (!actorUserId) return { error: 'Not signed in.' };

    const window = resolved.rebookingWindow;
    const { error } = await admin.from('tenant_email_campaign_audience_segments').insert({
      tenant_id: membership.tenantId,
      name,
      audience_preset: resolved.preset,
      rebooking_min_days: window.minDays || REBOOKING_MIN_DAYS,
      rebooking_max_days: window.maxDays || REBOOKING_MAX_DAYS,
      created_by_user_id: actorUserId,
    });

    if (error) {
      if (error.code === '23505') return { error: 'An audience with that name already exists.' };
      return { error: error.message || 'Could not save audience.' };
    }

    revalidatePath('/tenant/campaigns');
    revalidatePath('/tenant/campaigns/new');
    return { success: 'Audience saved. You can reuse it on a later campaign.' };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Could not save audience.' };
  }
}

export async function duplicateCampaignAction(
  _prev: CampaignActionState,
  formData: FormData,
): Promise<CampaignActionState> {
  const slug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const campaignId = String(formData.get('campaign_id') ?? '').trim();
  if (!slug || !campaignId) return { error: 'Missing campaign.' };

  try {
    const { membership, admin } = await requireCampaignManager(slug);
    await assertCanCreateCampaignDraft(admin, membership.tenantId);

    const auth = await getAuthContext();
    const actorUserId = auth?.user.id;
    if (!actorUserId) return { error: 'Not signed in.' };

    const { data: source, error: loadError } = await admin
      .from('tenant_email_campaigns')
      .select(
        'name, subject, body_text, body_html, template_key, audience_preset, audience_segment_id',
      )
      .eq('id', campaignId)
      .eq('tenant_id', membership.tenantId)
      .maybeSingle();

    if (loadError || !source) {
      return { error: loadError?.message ?? 'Campaign not found.' };
    }

    const { data: campaign, error } = await admin
      .from('tenant_email_campaigns')
      .insert({
        tenant_id: membership.tenantId,
        name: duplicateCampaignName(source.name),
        subject: source.subject,
        body_text: source.body_text,
        body_html: source.body_html,
        template_key: source.template_key,
        audience_preset: source.audience_preset,
        audience_segment_id: source.audience_segment_id,
        status: 'draft',
        created_by_user_id: actorUserId,
      })
      .select('id')
      .single();

    if (error || !campaign) {
      return { error: error?.message ?? 'Could not duplicate campaign.' };
    }

    revalidatePath('/tenant/campaigns');
    redirect(`/campaigns/${campaign.id}?duplicated=1`);
  } catch (err) {
    if (err instanceof Error && err.message === 'NEXT_REDIRECT') throw err;
    return { error: err instanceof Error ? err.message : 'Could not duplicate campaign.' };
  }
}
