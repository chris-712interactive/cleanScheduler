import type { SupabaseClient } from '@supabase/supabase-js';
import { isFeatureEnabled, resolveTenantEntitlementPlan } from '@/lib/billing/entitlements';
import { visibleTenantRows, type McpActor } from '@/lib/mcp/access';
import { siteUrlForTenant } from '@/lib/portal/tenantSiteOrigin';
import type { Database } from '@/lib/supabase/database.types';
import { ensureTenantMarketingSiteSeeded } from '@/lib/tenantSite/seedTenantSite';
import { parseTenantSiteHexColor } from '@/lib/tenantSite/siteTheme';

type Db = SupabaseClient<Database>;
type PageRow = Database['public']['Tables']['tenant_marketing_pages']['Row'];

export type PublicWebsitePage = {
  id: string;
  slug: string;
  page_type: string;
  status: string;
  sort_order: number;
  meta_title: string;
  meta_description: string;
  eyebrow: string;
  headline: string;
  lead: string;
  sections: unknown;
  faq: unknown;
  cta_title: string | null;
  cta_lead: string | null;
  location_name: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  published_at: string | null;
  public_url: string;
};

export type PublicWebsite = {
  is_published: boolean;
  homepage_slug: string;
  default_cta_label: string;
  default_cta_href: string;
  contact_email: string | null;
  contact_phone: string | null;
  service_area_summary: string | null;
  site_template: string;
  color_scheme: string;
  custom_accent_color: string | null;
  public_url: string;
  pages: PublicWebsitePage[];
};

function projectPage(row: PageRow, publicUrl: string): PublicWebsitePage {
  return {
    id: row.id,
    slug: row.slug,
    page_type: row.page_type,
    status: row.status,
    sort_order: row.sort_order,
    meta_title: row.meta_title,
    meta_description: row.meta_description,
    eyebrow: row.eyebrow,
    headline: row.headline,
    lead: row.lead,
    sections: row.sections,
    faq: row.faq,
    cta_title: row.cta_title,
    cta_lead: row.cta_lead,
    location_name: row.location_name,
    city: row.city,
    state: row.state,
    postal_code: row.postal_code,
    published_at: row.published_at,
    public_url: publicUrl,
  };
}

export async function websiteFeatureEnabled(admin: Db, tenantId: string): Promise<boolean> {
  const plan = await resolveTenantEntitlementPlan(admin, tenantId);
  return isFeatureEnabled(plan, 'tenantMarketingSite');
}

export async function getWebsite(
  admin: Db,
  actor: McpActor,
  pageId?: string | null,
): Promise<PublicWebsite | { error: string }> {
  if (!(await websiteFeatureEnabled(admin, actor.tenantId))) {
    return { error: 'This workspace plan does not include the marketing website.' };
  }
  await ensureTenantMarketingSiteSeeded(admin, actor.tenantId);

  const [{ data: settings, error: settingsError }, { data: pages, error: pagesError }] =
    await Promise.all([
      admin
        .from('tenant_marketing_site_settings')
        .select('*')
        .eq('tenant_id', actor.tenantId)
        .maybeSingle(),
      admin
        .from('tenant_marketing_pages')
        .select('*')
        .eq('tenant_id', actor.tenantId)
        .order('sort_order', { ascending: true }),
    ]);
  if (settingsError) throw settingsError;
  if (pagesError) throw pagesError;
  if (!settings || settings.tenant_id !== actor.tenantId) {
    return { error: 'Website settings were not found in this workspace.' };
  }

  const ownedPages = visibleTenantRows(actor, pages ?? []);
  const selected = pageId ? ownedPages.filter((page) => page.id === pageId) : ownedPages;
  if (pageId && selected.length === 0) {
    return { error: 'That page was not found in this workspace.' };
  }

  const publicUrl = await siteUrlForTenant(admin, actor.tenantId, '/');
  const projected = await Promise.all(
    selected.map(async (page) =>
      projectPage(
        page,
        await siteUrlForTenant(
          admin,
          actor.tenantId,
          page.slug === settings.homepage_slug ? '/' : `/${page.slug}`,
        ),
      ),
    ),
  );

  return {
    is_published: settings.is_published,
    homepage_slug: settings.homepage_slug,
    default_cta_label: settings.default_cta_label,
    default_cta_href: settings.default_cta_href,
    contact_email: settings.contact_email,
    contact_phone: settings.contact_phone,
    service_area_summary: settings.service_area_summary,
    site_template: settings.site_template,
    color_scheme: settings.color_scheme,
    custom_accent_color: parseTenantSiteHexColor(settings.custom_accent_color),
    public_url: publicUrl,
    pages: projected,
  };
}
