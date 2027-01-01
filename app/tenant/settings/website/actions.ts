'use server';

import { revalidatePath } from 'next/cache';
import { createAdminClient } from '@/lib/supabase/server';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import {
  assertLimitNotExceeded,
  assertFeatureEnabled,
  resolveTenantEntitlementPlan,
} from '@/lib/billing/entitlements';
import {
  assertTenantFeatureEnabled,
  featureGateErrorMessage,
  minimumTierLabelForFeature,
} from '@/lib/billing/tenantFeatureGate';
import { canManageTeamInvitesAndRoles } from '@/lib/tenant/employeePermissions';
import { denyUnlessMembershipPermission } from '@/lib/tenant/assertMembershipPermission';
import { ensureTenantMarketingSiteSeeded } from '@/lib/tenantSite/seedTenantSite';
import { syncSupabaseAuthRedirectForHostname } from '@/lib/portal/customerPortalDomainActivation';
import type { Database } from '@/lib/supabase/database.types';
import type { TenantMarketingPageType } from '@/lib/tenantSite/types';
import {
  parseWebsiteAccentHex,
  parseWebsiteColorScheme,
  parseWebsiteCtaHref,
  parseWebsiteEmail,
  parseWebsitePhone,
  parseWebsiteSlug,
  parseWebsiteTemplate,
  sanitizeWebsiteFaq,
  sanitizeWebsitePlainText,
  sanitizeWebsiteSections,
  websitePlainField,
} from '@/lib/tenantSite/websiteEditorInput';

export type WebsiteActionState = {
  error?: string;
  success?: string;
  isPublished?: boolean;
};

function revalidateWebsiteSurfaces() {
  revalidatePath('/tenant/settings/website', 'layout');
  // Public pages are rewritten to /site. Revalidate the destination route.
  revalidatePath('/site', 'layout');
}

type PageRow = Database['public']['Tables']['tenant_marketing_pages']['Row'];

function parseSections(raw: FormData): PageRow['sections'] {
  const json = String(raw.get('sections_json') ?? '').trim();
  if (!json) return [];
  try {
    return sanitizeWebsiteSections(JSON.parse(json));
  } catch {
    return [];
  }
}

function parseFaq(raw: FormData): PageRow['faq'] {
  const json = String(raw.get('faq_json') ?? '').trim();
  if (!json) return [];
  try {
    return sanitizeWebsiteFaq(JSON.parse(json));
  } catch {
    return [];
  }
}

async function membershipForAction(formData: FormData) {
  const tenantSlug = String(formData.get('tenant_slug') ?? '')
    .trim()
    .toLowerCase();
  const membership = await requireTenantPortalAccess(tenantSlug, '/settings/website');
  if (!canManageTeamInvitesAndRoles(membership.role)) {
    throw new Error('Only owners and admins can manage website settings.');
  }
  const admin = createAdminClient();
  await assertTenantFeatureEnabled(admin, membership.tenantId, 'tenantMarketingSite');
  await ensureTenantMarketingSiteSeeded(admin, membership.tenantId);
  return { membership, admin };
}

export async function toggleWebsitePublishAction(
  _prev: WebsiteActionState,
  formData: FormData,
): Promise<WebsiteActionState> {
  try {
    const { membership, admin } = await membershipForAction(formData);
    const publish = formData.get('publish') === 'true';

    const { error } = await admin
      .from('tenant_marketing_site_settings')
      .update({ is_published: publish })
      .eq('tenant_id', membership.tenantId);

    if (error) return { error: error.message };

    if (publish) {
      const publishedAt = new Date().toISOString();
      const { error: pagesError } = await admin
        .from('tenant_marketing_pages')
        .update({ status: 'published', published_at: publishedAt })
        .eq('tenant_id', membership.tenantId)
        .eq('status', 'draft');

      if (pagesError) return { error: pagesError.message };
    }

    revalidateWebsiteSurfaces();
    revalidatePath('/tenant/settings/website', 'page');
    return {
      success: publish ? 'Website published.' : 'Website unpublished.',
      isPublished: publish,
    };
  } catch (error) {
    return { error: featureGateErrorMessage(error) ?? 'Could not update publish state.' };
  }
}

export async function toggleWebsitePagePublishAction(
  _prev: WebsiteActionState,
  formData: FormData,
): Promise<WebsiteActionState> {
  try {
    const { membership, admin } = await membershipForAction(formData);
    const pageId = String(formData.get('page_id') ?? '').trim();
    if (!pageId) return { error: 'Page not found.' };

    const publish = formData.get('publish') === 'true';

    const { data: existing } = await admin
      .from('tenant_marketing_pages')
      .select('id')
      .eq('id', pageId)
      .eq('tenant_id', membership.tenantId)
      .maybeSingle();

    if (!existing) return { error: 'Page not found.' };

    const { error } = await admin
      .from('tenant_marketing_pages')
      .update({
        status: publish ? 'published' : 'draft',
        published_at: publish ? new Date().toISOString() : null,
      })
      .eq('id', pageId)
      .eq('tenant_id', membership.tenantId);

    if (error) return { error: error.message };

    revalidatePath('/tenant/settings/website', 'page');
    revalidatePath(`/tenant/settings/website/${pageId}`, 'page');
    return { success: publish ? 'Page published.' : 'Page unpublished.' };
  } catch (error) {
    return { error: featureGateErrorMessage(error) ?? 'Could not update page publish state.' };
  }
}

export async function updateWebsiteSettingsAction(
  _prev: WebsiteActionState,
  formData: FormData,
): Promise<WebsiteActionState> {
  try {
    const { membership, admin } = await membershipForAction(formData);

    const ctaHref = parseWebsiteCtaHref(formData.get('default_cta_href'));
    if (typeof ctaHref !== 'string') return { error: ctaHref.error };
    const contactEmail = parseWebsiteEmail(formData.get('contact_email'));
    if (contactEmail && typeof contactEmail !== 'string') return { error: contactEmail.error };
    const contactPhone = parseWebsitePhone(formData.get('contact_phone'));
    if (contactPhone && typeof contactPhone !== 'string') return { error: contactPhone.error };
    const ctaLabel = websitePlainField(formData.get('default_cta_label'), 'Primary CTA label', 80);
    if (typeof ctaLabel !== 'string') return { error: ctaLabel.error };
    const serviceArea = websitePlainField(
      formData.get('service_area_summary'),
      'Service area summary',
      240,
    );
    if (typeof serviceArea !== 'string') return { error: serviceArea.error };

    const { error } = await admin
      .from('tenant_marketing_site_settings')
      .update({
        default_cta_label: ctaLabel || 'Request a quote',
        default_cta_href: ctaHref,
        contact_email: contactEmail,
        contact_phone: contactPhone,
        service_area_summary: serviceArea || null,
      })
      .eq('tenant_id', membership.tenantId);

    if (error) return { error: error.message };

    revalidatePath('/tenant/settings/website', 'page');
    return { success: 'Website settings saved.' };
  } catch (error) {
    return { error: featureGateErrorMessage(error) ?? 'Could not save settings.' };
  }
}

export async function updateWebsiteAppearanceAction(
  _prev: WebsiteActionState,
  formData: FormData,
): Promise<WebsiteActionState> {
  try {
    const { membership, admin } = await membershipForAction(formData);
    const siteTemplate = parseWebsiteTemplate(formData.get('site_template') ?? 'classic');
    if (typeof siteTemplate !== 'string') return { error: siteTemplate.error };
    const colorScheme = parseWebsiteColorScheme(formData.get('color_scheme') ?? 'brand');
    if (typeof colorScheme !== 'string') return { error: colorScheme.error };
    const customAccentColor = parseWebsiteAccentHex(
      formData.get('custom_accent_color'),
      colorScheme === 'custom',
    );
    if (customAccentColor && typeof customAccentColor !== 'string') {
      return { error: customAccentColor.error };
    }

    const { error } = await admin
      .from('tenant_marketing_site_settings')
      .update({
        site_template: siteTemplate,
        color_scheme: colorScheme,
        custom_accent_color: customAccentColor,
      })
      .eq('tenant_id', membership.tenantId);

    if (error) return { error: error.message };

    revalidateWebsiteSurfaces();
    return { success: 'Website appearance updated.' };
  } catch (error) {
    return { error: featureGateErrorMessage(error) ?? 'Could not update appearance.' };
  }
}

export async function updateWebsitePageAction(
  _prev: WebsiteActionState,
  formData: FormData,
): Promise<WebsiteActionState> {
  try {
    const { membership, admin } = await membershipForAction(formData);
    const pageId = String(formData.get('page_id') ?? '').trim();
    if (!pageId) return { error: 'Page not found.' };

    const { data: existing } = await admin
      .from('tenant_marketing_pages')
      .select('page_type, slug')
      .eq('id', pageId)
      .eq('tenant_id', membership.tenantId)
      .maybeSingle();

    if (!existing) return { error: 'Page not found.' };

    const slug =
      existing.page_type === 'home' ? existing.slug : parseWebsiteSlug(formData.get('slug'));
    if (typeof slug !== 'string') return { error: slug.error };

    const { error } = await admin
      .from('tenant_marketing_pages')
      .update({
        slug,
        meta_title: sanitizeWebsitePlainText(formData.get('meta_title'), 120),
        meta_description: sanitizeWebsitePlainText(formData.get('meta_description'), 320),
        eyebrow: sanitizeWebsitePlainText(formData.get('eyebrow'), 120),
        headline: sanitizeWebsitePlainText(formData.get('headline'), 200),
        lead: sanitizeWebsitePlainText(formData.get('lead'), 2000),
        sections: parseSections(formData),
        faq: parseFaq(formData),
        cta_title: sanitizeWebsitePlainText(formData.get('cta_title'), 160) || null,
        cta_lead: sanitizeWebsitePlainText(formData.get('cta_lead'), 400) || null,
        location_name: sanitizeWebsitePlainText(formData.get('location_name'), 120) || null,
        city: sanitizeWebsitePlainText(formData.get('city'), 80) || null,
        state: sanitizeWebsitePlainText(formData.get('state'), 40) || null,
        postal_code: sanitizeWebsitePlainText(formData.get('postal_code'), 20) || null,
      })
      .eq('id', pageId)
      .eq('tenant_id', membership.tenantId);

    if (error) return { error: error.message };

    revalidatePath('/tenant/settings/website', 'page');
    revalidatePath(`/tenant/settings/website/${pageId}`, 'page');
    return { success: 'Page saved.' };
  } catch (error) {
    return { error: featureGateErrorMessage(error) ?? 'Could not save page.' };
  }
}

export async function createWebsitePageAction(
  _prev: WebsiteActionState,
  formData: FormData,
): Promise<WebsiteActionState> {
  try {
    const { membership, admin } = await membershipForAction(formData);
    const plan = await resolveTenantEntitlementPlan(admin, membership.tenantId);

    const { count } = await admin
      .from('tenant_marketing_pages')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', membership.tenantId);

    assertLimitNotExceeded(plan, 'maxMarketingSitePages', count ?? 0);

    const pageType = String(formData.get('page_type') ?? 'custom') as TenantMarketingPageType;
    if (pageType === 'service_area') {
      const serviceAreaCount = await admin
        .from('tenant_marketing_pages')
        .select('id', { count: 'exact', head: true })
        .eq('tenant_id', membership.tenantId)
        .eq('page_type', 'service_area');
      assertLimitNotExceeded(plan, 'maxMarketingSiteServiceAreaPages', serviceAreaCount.count ?? 0);
    }

    const slug = parseWebsiteSlug(formData.get('slug'));
    if (typeof slug !== 'string') return { error: slug.error };

    const { data: maxSort } = await admin
      .from('tenant_marketing_pages')
      .select('sort_order')
      .eq('tenant_id', membership.tenantId)
      .order('sort_order', { ascending: false })
      .limit(1)
      .maybeSingle();

    const { error } = await admin
      .from('tenant_marketing_pages')
      .insert({
        tenant_id: membership.tenantId,
        slug,
        page_type: pageType,
        status: 'draft',
        sort_order: (maxSort?.sort_order ?? 0) + 1,
        meta_title: sanitizeWebsitePlainText(formData.get('meta_title'), 120) || slug,
        headline: sanitizeWebsitePlainText(formData.get('headline'), 200) || slug,
      })
      .select('id')
      .single();

    if (error) return { error: error.message };

    revalidatePath('/tenant/settings/website', 'page');
    return { success: 'Page created.' };
  } catch (error) {
    return {
      error: featureGateErrorMessage(error) ?? 'Could not create page.',
    };
  }
}

export async function updateWebsiteLeadStatusAction(
  _prev: WebsiteActionState,
  formData: FormData,
): Promise<WebsiteActionState> {
  try {
    const tenantSlug = String(formData.get('tenant_slug') ?? '')
      .trim()
      .toLowerCase();
    const membership = await requireTenantPortalAccess(tenantSlug, '/settings/website/leads');
    const admin = createAdminClient();
    const denied = await denyUnlessMembershipPermission(membership, 'customers.manage');
    if (denied) return { error: denied };
    const leadId = String(formData.get('lead_id') ?? '').trim();
    const status = String(formData.get('status') ?? '').trim();

    if (!leadId || !['new', 'contacted', 'converted', 'closed'].includes(status)) {
      return { error: 'Invalid lead update.' };
    }

    const { error } = await admin
      .from('tenant_marketing_leads')
      .update({ status: status as Database['public']['Enums']['tenant_marketing_lead_status'] })
      .eq('id', leadId)
      .eq('tenant_id', membership.tenantId);

    if (error) return { error: error.message };

    revalidatePath('/tenant/settings/website', 'page');
    revalidatePath('/tenant/settings/website/leads', 'page');
    return { success: 'Lead updated.' };
  } catch (error) {
    return { error: featureGateErrorMessage(error) ?? 'Could not update lead.' };
  }
}

export async function updateWebsiteDomainModeAction(
  _prev: WebsiteActionState,
  formData: FormData,
): Promise<WebsiteActionState> {
  try {
    const { membership, admin } = await membershipForAction(formData);
    const plan = await resolveTenantEntitlementPlan(admin, membership.tenantId);
    assertFeatureEnabled(plan, 'tenantMarketingSiteCustomDomain');

    const siteMode = String(formData.get('site_mode') ?? 'portal_only');
    if (siteMode !== 'portal_only' && siteMode !== 'unified') {
      return { error: 'Invalid domain mode.' };
    }

    const { data: domain } = await admin
      .from('tenant_customer_portal_domains')
      .select('hostname, status')
      .eq('tenant_id', membership.tenantId)
      .maybeSingle();

    if (!domain || domain.status !== 'active') {
      return {
        error: `Activate a custom domain in Customer portal settings before enabling unified mode.`,
      };
    }

    const { error } = await admin
      .from('tenant_customer_portal_domains')
      .update({
        site_mode: siteMode as Database['public']['Enums']['tenant_public_domain_site_mode'],
      })
      .eq('tenant_id', membership.tenantId);

    if (error) return { error: error.message };

    if (domain.hostname) {
      await syncSupabaseAuthRedirectForHostname(admin, membership.tenantId, domain.hostname);
    }

    revalidatePath('/tenant/settings/website/domain', 'page');
    revalidatePath('/tenant/settings/customer-portal', 'page');
    return {
      success:
        siteMode === 'unified'
          ? 'Unified domain enabled — marketing at /, customer portal at /portal.'
          : 'Domain set to portal-only mode.',
    };
  } catch (error) {
    const msg = featureGateErrorMessage(error);
    return {
      error:
        msg ??
        `Upgrade to ${minimumTierLabelForFeature('tenantMarketingSiteCustomDomain')} for unified domains.`,
    };
  }
}
