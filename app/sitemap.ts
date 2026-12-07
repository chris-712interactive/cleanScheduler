import type { MetadataRoute } from 'next';
import { buildPlatformSitemap } from '@/lib/marketing/publicSitemap';
import { getPublicOrigin } from '@/lib/portal/publicOrigin';
import { loadRequestTenantSiteSeo } from '@/lib/tenantSite/hostSeo';

function platformSitemap(): MetadataRoute.Sitemap {
  return buildPlatformSitemap(getPublicOrigin(null));
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const seo = await loadRequestTenantSiteSeo();
  if (seo.kind === 'platform') return platformSitemap();
  if (seo.kind === 'suppress' || !seo.indexable || !seo.canonicalHost) return [];

  return seo.entries.map((entry) => ({
    url: entry.url,
    lastModified: entry.lastModified,
    changeFrequency: entry.changeFrequency,
    priority: entry.priority,
  }));
}
