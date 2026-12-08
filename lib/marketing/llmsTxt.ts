import { MARKETING_PLAN_ORDER } from '@/lib/billing/marketingPlanCatalog';
import { PLATFORM_TIER_ENTITLEMENTS } from '@/lib/billing/entitlements';
import { TEXT_PACK_PLAN_MESSAGE } from '@/lib/billing/textPacks';
import {
  MARKETING_FEATURE_SHOWCASES,
  MARKETING_HERO,
  MARKETING_PERSONAS,
} from '@/lib/marketing/homepageContent';
import {
  COMPETITOR_PRICING_DISCLAIMER,
  NO_ADD_ONS_HEADLINE,
} from '@/lib/marketing/noAddOnComparison';
import {
  NEW_BUSINESS_LAUNCH_PATH,
  NEW_BUSINESS_LAUNCH_PROGRAM_NAME,
} from '@/lib/programs/newBusinessLaunch';

export type LlmsPageLink = {
  path: string;
  label: string;
  description: string;
};

/** Marketing pages an assistant should open before guessing. */
export function llmsMarketingPages(): LlmsPageLink[] {
  return [
    { path: '/', label: 'Home', description: MARKETING_HERO.lead },
    {
      path: '/pricing',
      label: 'Pricing',
      description: 'Starter, Business, and Pro plans. 7-day free trial, no credit card required.',
    },
    {
      path: '/features',
      label: 'Features',
      description: 'Scheduling, quotes, invoicing, crews, and payments.',
    },
    {
      path: '/compare',
      label: 'Compare',
      description:
        'How Clean Scheduler describes its own workflows next to other ways of running a cleaning company.',
    },
    {
      path: '/no-add-ons',
      label: 'No add-on fees',
      description: `${NO_ADD_ONS_HEADLINE}. ${COMPETITOR_PRICING_DISCLAIMER}`,
    },
    {
      path: '/why-cleanscheduler',
      label: 'Why Clean Scheduler',
      description: 'Quotes, scheduling, invoicing, the customer portal, and month-end reports.',
    },
    {
      path: '/help/developers',
      label: 'Connect an AI app',
      description:
        'Read-only connector at https://cleanscheduler.com/api/mcp for visits, clients, quotes, and invoices. Revoke it under Settings, Connected AI apps. Support: support@cleanscheduler.com.',
    },
    {
      path: '/help/faq',
      label: 'FAQ',
      description:
        'Owner questions on recurring cleans, cancellations, payments, crews, the customer portal, and pricing.',
    },
    {
      path: '/help/cleaning-businesses',
      label: 'Owner guides',
      description: 'Guides for pricing jobs, recurring schedules, crews, payments, and the portal.',
    },
    {
      path: '/for/residential-cleaning-companies',
      label: 'Residential cleaning',
      description: 'House cleaning scheduling for residential companies.',
    },
    {
      path: '/for/commercial-cleaning-companies',
      label: 'Commercial cleaning',
      description: 'Commercial and janitorial scheduling.',
    },
    { path: '/contact', label: 'Contact', description: 'Contact the Clean Scheduler team.' },
    {
      path: NEW_BUSINESS_LAUNCH_PATH,
      label: NEW_BUSINESS_LAUNCH_PROGRAM_NAME,
      description:
        'One newly registered cleaning business each month can receive six months of Starter free. Selection is a merit rubric, not a drawing.',
    },
    { path: '/security', label: 'Security', description: 'Security and published policies.' },
    {
      path: '/start-trial',
      label: 'Start trial',
      description: MARKETING_HERO.note,
    },
  ];
}

function absolutePageUrl(origin: string, path: string): string {
  const root = origin.replace(/\/$/, '');
  return path === '/' ? `${root}/` : `${root}${path}`;
}

/**
 * Plain-text summary for assistants. Prices come from plan entitlements.
 * Do not add customer counts, ratings, testimonials, or uncited competitor claims.
 */
export function buildLlmsTxt(origin: string): string {
  const root = origin.replace(/\/$/, '');
  const plans = MARKETING_PLAN_ORDER.map((tier) => {
    const plan = PLATFORM_TIER_ENTITLEMENTS[tier];
    return `- ${plan.displayName}: $${plan.monthlyPriceUsd}/month, or $${plan.annualEffectiveMonthlyUsd}/month when billed annually`;
  });
  const features = MARKETING_FEATURE_SHOWCASES.map(
    (feature) => `- ${feature.title}: ${feature.description}`,
  );
  const personas = MARKETING_PERSONAS.map(
    (persona) => `- ${persona.title} (${persona.subtitle}): ${persona.solution}`,
  );
  const pages = llmsMarketingPages().map(
    (page) => `- [${page.label}](${absolutePageUrl(root, page.path)}): ${page.description}`,
  );

  return [
    '# Clean Scheduler',
    '',
    `> ${MARKETING_HERO.lead}`,
    '',
    MARKETING_HERO.note,
    '',
    'Clean Scheduler is cleaning business management software for residential and commercial cleaning companies. The same app runs both. Plans are Starter, Business, and Pro. There is no feature add-on catalog. Text packs are the only prepaid extra.',
    '',
    'This file restates public marketing copy. It does not include customer counts, ratings, or testimonials.',
    '',
    '## Who it is for',
    '',
    ...personas,
    '',
    '## Key features',
    '',
    ...features,
    '',
    '## Pricing',
    '',
    ...plans,
    '',
    'Every plan includes a 7-day free trial with no credit card required.',
    TEXT_PACK_PLAN_MESSAGE,
    '',
    `- [Pricing](${root}/pricing)`,
    '',
    '## Main pages',
    '',
    ...pages,
    '',
  ].join('\n');
}

/** True for the apex marketing host and its www hostname. Other hosts get no product llms.txt. */
export function isPlatformMarketingApexHost(
  host: string | null | undefined,
  apexDomain: string,
): boolean {
  if (!host?.trim() || !apexDomain.trim()) return false;
  const hostname = host.split(',')[0]!.trim().toLowerCase().split(':')[0] ?? '';
  const apex = apexDomain.trim().toLowerCase().split(':')[0] ?? '';
  return hostname === apex || hostname === `www.${apex}`;
}
