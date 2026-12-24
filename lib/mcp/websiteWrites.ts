import type { SupabaseClient } from '@supabase/supabase-js';
import type { McpActor } from '@/lib/mcp/access';
import { websiteFeatureEnabled } from '@/lib/mcp/websiteData';
import { parseUpdateWebsite, parseUpdateWebsitePage } from '@/lib/mcp/websiteWriteInput';
import { workspaceRow } from '@/lib/mcp/writeInput';
import { claimWrite, finishClaim, releaseClaim, type WriteOutcome } from '@/lib/mcp/writes';
import type { Database } from '@/lib/supabase/database.types';
import { ensureTenantMarketingSiteSeeded } from '@/lib/tenantSite/seedTenantSite';
import { parseTenantSiteHexColor } from '@/lib/tenantSite/siteTheme';

type Db = SupabaseClient<Database>;

async function requireWebsite(admin: Db, actor: McpActor): Promise<WriteOutcome | null> {
  if (!(await websiteFeatureEnabled(admin, actor.tenantId))) {
    return { ok: false, error: 'This workspace plan does not include the marketing website.' };
  }
  await ensureTenantMarketingSiteSeeded(admin, actor.tenantId);
  return null;
}

export async function updateWebsite(
  admin: Db,
  actor: McpActor,
  args: Record<string, unknown>,
): Promise<WriteOutcome> {
  const input = parseUpdateWebsite(args);
  if ('error' in input) return { ok: false, error: input.error };
  const blocked = await requireWebsite(admin, actor);
  if (blocked) return blocked;

  const claim = await claimWrite(admin, actor, 'update_website', input.idempotencyKey, args);
  if ('ok' in claim) return claim;
  if (claim.kind === 'replay') return { ok: true, body: claim.body };

  const { data, error } = await admin
    .from('tenant_marketing_site_settings')
    .select('*')
    .eq('tenant_id', actor.tenantId)
    .maybeSingle();
  if (error) throw error;
  const settings = workspaceRow(actor, data);
  if (!settings) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'Website settings were not found in this workspace.' };
  }

  const nextScheme = input.colorScheme ?? settings.color_scheme;
  const nextAccent =
    input.customAccentColor !== undefined
      ? input.customAccentColor
      : parseTenantSiteHexColor(settings.custom_accent_color);
  if (nextScheme === 'custom' && !nextAccent) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'Enter a hex color such as #0D9488.' };
  }

  const patch: Database['public']['Tables']['tenant_marketing_site_settings']['Update'] = {};
  if (input.isPublished != null) patch.is_published = input.isPublished;
  if (input.siteTemplate) patch.site_template = input.siteTemplate;
  if (input.colorScheme) patch.color_scheme = input.colorScheme;
  if (input.customAccentColor !== undefined) patch.custom_accent_color = input.customAccentColor;
  if (input.defaultCtaLabel) patch.default_cta_label = input.defaultCtaLabel;
  if (input.defaultCtaHref) patch.default_cta_href = input.defaultCtaHref;
  if (input.contactEmail !== undefined) patch.contact_email = input.contactEmail;
  if (input.contactPhone !== undefined) patch.contact_phone = input.contactPhone;
  if (input.serviceAreaSummary !== undefined) patch.service_area_summary = input.serviceAreaSummary;

  const updated = await admin
    .from('tenant_marketing_site_settings')
    .update(patch)
    .eq('tenant_id', actor.tenantId)
    .select('tenant_id')
    .maybeSingle();
  if (updated.error || !workspaceRow(actor, updated.data)) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'Could not update the website.' };
  }

  if (input.isPublished === true) {
    const publishedAt = new Date().toISOString();
    const pages = await admin
      .from('tenant_marketing_pages')
      .update({ status: 'published', published_at: publishedAt })
      .eq('tenant_id', actor.tenantId)
      .eq('status', 'draft');
    if (pages.error) {
      await releaseClaim(admin, actor, claim);
      return { ok: false, error: 'Could not publish website pages.' };
    }
  }

  const body = { updated: true, is_published: input.isPublished ?? settings.is_published };
  await finishClaim(
    admin,
    actor,
    claim,
    'update_website',
    input.idempotencyKey,
    body,
    actor.tenantId,
  );
  return { ok: true, body };
}

export async function updateWebsitePage(
  admin: Db,
  actor: McpActor,
  args: Record<string, unknown>,
): Promise<WriteOutcome> {
  const input = parseUpdateWebsitePage(args);
  if ('error' in input) return { ok: false, error: input.error };
  const blocked = await requireWebsite(admin, actor);
  if (blocked) return blocked;

  const claim = await claimWrite(admin, actor, 'update_website_page', input.idempotencyKey, args);
  if ('ok' in claim) return claim;
  if (claim.kind === 'replay') return { ok: true, body: claim.body };

  const { data, error } = await admin
    .from('tenant_marketing_pages')
    .select('id, tenant_id, page_type, slug, status')
    .eq('id', input.pageId)
    .eq('tenant_id', actor.tenantId)
    .maybeSingle();
  if (error) throw error;
  const page = workspaceRow(actor, data);
  if (!page) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'That page was not found in this workspace.' };
  }

  const patch: Database['public']['Tables']['tenant_marketing_pages']['Update'] = {};
  if (input.slug && page.page_type !== 'home') patch.slug = input.slug;
  if (input.metaTitle != null) patch.meta_title = input.metaTitle;
  if (input.metaDescription != null) patch.meta_description = input.metaDescription;
  if (input.eyebrow != null) patch.eyebrow = input.eyebrow;
  if (input.headline != null) patch.headline = input.headline;
  if (input.lead != null) patch.lead = input.lead;
  if (input.sections) patch.sections = input.sections;
  if (input.faq) patch.faq = input.faq;
  if (input.ctaTitle !== undefined) patch.cta_title = input.ctaTitle;
  if (input.ctaLead !== undefined) patch.cta_lead = input.ctaLead;
  if (input.locationName !== undefined) patch.location_name = input.locationName;
  if (input.city !== undefined) patch.city = input.city;
  if (input.state !== undefined) patch.state = input.state;
  if (input.postalCode !== undefined) patch.postal_code = input.postalCode;
  if (input.status) {
    patch.status = input.status;
    patch.published_at = input.status === 'published' ? new Date().toISOString() : null;
  }

  const updated = await admin
    .from('tenant_marketing_pages')
    .update(patch)
    .eq('id', page.id)
    .eq('tenant_id', actor.tenantId)
    .select('id, tenant_id')
    .maybeSingle();
  if (updated.error || !workspaceRow(actor, updated.data)) {
    await releaseClaim(admin, actor, claim);
    return { ok: false, error: 'Could not update that page.' };
  }

  const body = { page_id: page.id, updated: true };
  await finishClaim(
    admin,
    actor,
    claim,
    'update_website_page',
    input.idempotencyKey,
    body,
    page.id,
  );
  return { ok: true, body };
}
