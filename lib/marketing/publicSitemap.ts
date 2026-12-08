import type { MetadataRoute } from 'next';
import { getAllPublicSeoPaths } from '@/lib/marketing/seoContent';

const MARKETING_PATHS = [
  { path: '/', priority: 1, changeFrequency: 'weekly' as const },
  { path: '/pricing', priority: 0.9, changeFrequency: 'weekly' as const },
  { path: '/programs/new-business-launch', priority: 0.8, changeFrequency: 'monthly' as const },
  {
    path: '/programs/new-business-launch/apply',
    priority: 0.7,
    changeFrequency: 'monthly' as const,
  },
  {
    path: '/programs/new-business-launch/terms',
    priority: 0.4,
    changeFrequency: 'yearly' as const,
  },
  { path: '/features', priority: 0.85, changeFrequency: 'monthly' as const },
  { path: '/start-trial', priority: 0.9, changeFrequency: 'monthly' as const },
  { path: '/compare', priority: 0.75, changeFrequency: 'monthly' as const },
  { path: '/no-add-ons', priority: 0.8, changeFrequency: 'monthly' as const },
  { path: '/contact', priority: 0.7, changeFrequency: 'monthly' as const },
  { path: '/security', priority: 0.6, changeFrequency: 'monthly' as const },
  {
    path: '/security/information-security-policy',
    priority: 0.5,
    changeFrequency: 'yearly' as const,
  },
  {
    path: '/security/access-control-policy',
    priority: 0.5,
    changeFrequency: 'yearly' as const,
  },
  { path: '/privacy', priority: 0.4, changeFrequency: 'yearly' as const },
  { path: '/sms-terms', priority: 0.4, changeFrequency: 'yearly' as const },
  { path: '/terms', priority: 0.4, changeFrequency: 'yearly' as const },
  { path: '/data-retention', priority: 0.4, changeFrequency: 'yearly' as const },
];

const HELP_PATHS = [
  { path: '/help', priority: 0.5, changeFrequency: 'monthly' as const },
  { path: '/help/developers', priority: 0.4, changeFrequency: 'monthly' as const },
  { path: '/help/compliance', priority: 0.4, changeFrequency: 'monthly' as const },
  { path: '/help/faq', priority: 0.5, changeFrequency: 'monthly' as const },
  { path: '/help/contact', priority: 0.4, changeFrequency: 'yearly' as const },
  { path: '/help/tcr', priority: 0.3, changeFrequency: 'monthly' as const },
  { path: '/help/sms-opt-in', priority: 0.3, changeFrequency: 'monthly' as const },
];

export type PublicSitemapEntry = {
  path: string;
  priority: number;
  changeFrequency: 'weekly' | 'monthly' | 'yearly';
};

/** Deduped public marketing paths. Customer-portal help stays out (noindex). */
export function listPlatformSitemapEntries(): PublicSitemapEntry[] {
  const allPaths = [...MARKETING_PATHS, ...getAllPublicSeoPaths(), ...HELP_PATHS];
  const seen = new Set<string>();

  return allPaths.filter(({ path }) => {
    if (seen.has(path)) return false;
    seen.add(path);
    return true;
  });
}

/**
 * Absolute sitemap URLs for one origin.
 * Production passes `https://cleanscheduler.com` via `getPublicOrigin(null)`.
 */
export function buildPlatformSitemap(
  origin: string,
  lastModified: Date = new Date(),
): MetadataRoute.Sitemap {
  const root = origin.replace(/\/$/, '');

  return listPlatformSitemapEntries().map(({ path, priority, changeFrequency }) => ({
    url: path === '/' ? `${root}/` : `${root}${path}`,
    lastModified,
    changeFrequency,
    priority,
  }));
}
