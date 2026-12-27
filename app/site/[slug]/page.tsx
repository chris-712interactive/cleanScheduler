import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TenantSiteJsonLd } from '@/components/tenantSite/TenantSiteJsonLd';
import { TenantSitePageView } from '@/components/tenantSite/TenantSitePage';
import { TenantSiteUnpublished } from '@/components/tenantSite/TenantSiteUnpublished';
import { tenantSiteUnpublishedMetadata } from '@/lib/marketing/tenantSiteUnpublished';
import {
  buildTenantSitePageMetadata,
  tenantSiteNotFoundMetadata,
} from '@/lib/marketing/tenantSiteMetadata';
import { buildTenantSitePublicUrl } from '@/lib/tenantSite/publicPaths';
import { publicBookingModeFromRow, publicBookingPageOpen } from '@/lib/booking/publicBookingMode';
import { isFeatureEnabled, resolveTenantEntitlementPlan } from '@/lib/billing/entitlements';
import { getPortalContext } from '@/lib/portal';
import { createAdminClient } from '@/lib/supabase/server';
import {
  loadPublishedTenantSiteNavPages,
  loadPublishedTenantSitePage,
  loadTenantSiteContext,
  mapTenantSiteNavLinks,
} from '@/lib/tenantSite/loadTenantSiteData';
import { isUnifiedSiteRequest } from '@/app/site/actions';

type PageProps = {
  params: Promise<{ slug: string }>;
};

export default async function TenantSiteSlugPage({ params }: PageProps) {
  const { slug } = await params;
  const { tenantSlug } = await getPortalContext();
  if (!tenantSlug) notFound();

  const admin = createAdminClient();
  const unifiedDomain = await isUnifiedSiteRequest();
  const site = await loadTenantSiteContext(admin, tenantSlug, { unifiedDomain });
  if (!site) notFound();

  const plan = await resolveTenantEntitlementPlan(admin, site.tenantId);
  if (!isFeatureEnabled(plan, 'tenantMarketingSite')) notFound();

  if (!site.settings.isPublished) {
    const { data: bookingOps } = await admin
      .from('tenant_operational_settings')
      .select('public_booking_mode, public_booking_request_enabled')
      .eq('tenant_id', site.tenantId)
      .maybeSingle();
    return (
      <TenantSiteUnpublished
        tenantName={site.branding.tenantName}
        bookingOpen={publicBookingPageOpen(publicBookingModeFromRow(bookingOps))}
      />
    );
  }

  const normalizedSlug = slug.trim().toLowerCase();
  if (normalizedSlug === site.settings.homepageSlug) {
    notFound();
  }

  const page = await loadPublishedTenantSitePage(admin, site.tenantId, normalizedSlug);
  if (!page) notFound();

  const [headerNavRows, footerNavRows] = await Promise.all([
    loadPublishedTenantSiteNavPages(admin, site.tenantId, { primaryOnly: true }),
    loadPublishedTenantSiteNavPages(admin, site.tenantId),
  ]);

  const { data: pageRow } = await admin
    .from('tenant_marketing_pages')
    .select('id')
    .eq('tenant_id', site.tenantId)
    .eq('slug', normalizedSlug)
    .maybeSingle();

  const { data: bookingOps } = await admin
    .from('tenant_operational_settings')
    .select('public_booking_mode, public_booking_request_enabled')
    .eq('tenant_id', site.tenantId)
    .maybeSingle();

  return (
    <>
      <TenantSiteJsonLd site={site} page={page} />
      <TenantSitePageView
        site={site}
        page={page}
        headerNavLinks={mapTenantSiteNavLinks(headerNavRows, site.unifiedDomain)}
        footerNavLinks={mapTenantSiteNavLinks(footerNavRows, site.unifiedDomain)}
        pageId={pageRow?.id ?? null}
        showPoweredBy={plan !== 'pro'}
        publicBookingOpen={publicBookingPageOpen(publicBookingModeFromRow(bookingOps))}
      />
    </>
  );
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const { tenantSlug } = await getPortalContext();
  if (!tenantSlug) return tenantSiteNotFoundMetadata();

  const admin = createAdminClient();
  const unifiedDomain = await isUnifiedSiteRequest();
  const site = await loadTenantSiteContext(admin, tenantSlug, { unifiedDomain });
  if (!site) return tenantSiteNotFoundMetadata();

  const plan = await resolveTenantEntitlementPlan(admin, site.tenantId);
  if (!isFeatureEnabled(plan, 'tenantMarketingSite')) return tenantSiteNotFoundMetadata();

  const normalizedSlug = slug.trim().toLowerCase();
  if (site.settings.isPublished && normalizedSlug === site.settings.homepageSlug) {
    return tenantSiteNotFoundMetadata();
  }

  if (!site.settings.isPublished) {
    return tenantSiteUnpublishedMetadata(site.branding.tenantName);
  }

  const page = await loadPublishedTenantSitePage(admin, site.tenantId, normalizedSlug);
  if (!page) {
    return tenantSiteNotFoundMetadata();
  }

  return buildTenantSitePageMetadata({
    canonicalUrl: buildTenantSitePublicUrl(site.origin, page.slug, site.settings.homepageSlug),
    title: page.metaTitle || page.headline,
    description: page.metaDescription || page.lead,
    tenantName: site.branding.tenantName,
    ogImageUrl: page.ogImageUrl ?? site.branding.logoUrl,
    iconUrl: site.branding.logoUrl,
    noIndex: !site.indexable,
  });
}
