import type { MetadataRoute } from 'next';

type RobotsRule = {
  userAgent: string;
  allow: string[];
  disallow: string[];
};

/**
 * Crawlers that should read the public marketing site.
 * Each agent gets its own group so a specific User-agent block is not
 * inherited from a later wildcard rule.
 */
export const AI_SEARCH_BOTS = [
  'GPTBot',
  'ClaudeBot',
  'PerplexityBot',
  'Google-Extended',
  'OAI-SearchBot',
  'Bingbot',
] as const;

/** Public marketing prefixes. Longer Disallow rules still win on private paths. */
export const PLATFORM_ROBOTS_ALLOW = [
  '/',
  '/pricing',
  '/programs/',
  '/features',
  '/for/',
  '/compare',
  '/help/',
  '/why-cleanscheduler',
  '/no-add-ons',
  '/start-trial',
  '/contact',
  '/security',
  '/privacy',
  '/terms',
  '/sms-terms',
  '/data-retention',
] as const;

/**
 * Tenant console, customer portal, admin, API, and auth flows.
 * These are prefix rules. They apply on the apex marketing host only.
 * Tenant-site robots stay in `lib/tenantSite/robotsPolicy.ts`.
 */
export const PLATFORM_ROBOTS_DISALLOW = [
  '/api/',
  '/admin/',
  '/tenant/',
  '/customer/',
  '/portal',
  '/sign-in',
  '/forgot-password',
  '/reset-password',
  '/complete-employee-invite',
  '/access-denied',
  '/onboarding',
  '/auth/',
  '/join',
] as const;

function platformRobotsRule(userAgent: string): RobotsRule {
  return {
    userAgent,
    allow: [...PLATFORM_ROBOTS_ALLOW],
    disallow: [...PLATFORM_ROBOTS_DISALLOW],
  };
}

/** Apex-host robots.txt. Does not classify hosts or change tenant routing. */
export function buildPlatformRobots(origin: string): MetadataRoute.Robots {
  const root = origin.replace(/\/$/, '');
  return {
    rules: [
      platformRobotsRule('*'),
      ...AI_SEARCH_BOTS.map((userAgent) => platformRobotsRule(userAgent)),
    ],
    sitemap: `${root}/sitemap.xml`,
  };
}
