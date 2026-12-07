import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { OwnerFaq } from '@/components/marketing/OwnerFaq';

vi.mock('@/components/marketing/help/help.module.scss', () => ({
  default: {
    section: 'section',
    faqAnswer: 'faqAnswer',
    faqList: 'faqList',
    faqItem: 'faqItem',
  },
}));
import { PLATFORM_TIER_ENTITLEMENTS } from '@/lib/billing/entitlements';
import { MARKETING_PLAN_ORDER } from '@/lib/billing/marketingPlanCatalog';
import {
  buildLlmsTxt,
  isPlatformMarketingApexHost,
  llmsMarketingPages,
} from '@/lib/marketing/llmsTxt';
import { OWNER_FAQ } from '@/lib/marketing/ownerFaq';
import {
  AI_SEARCH_BOTS,
  buildPlatformRobots,
  PLATFORM_ROBOTS_DISALLOW,
} from '@/lib/marketing/platformRobots';
import { buildPlatformSitemap, listPlatformSitemapEntries } from '@/lib/marketing/publicSitemap';
import { getAllPublicSeoPaths } from '@/lib/marketing/seoContent';
import {
  CUSTOMER_HELP_ARTICLES,
  CUSTOMER_HELP_HUB,
} from '@/lib/marketing/seoContent/customerHelpArticles';

const ORIGIN = 'https://cleanscheduler.com';

describe('platform robots', () => {
  it('allows AI search crawlers on marketing pages and blocks private routes', () => {
    const robots = buildPlatformRobots(ORIGIN);
    const rules = Array.isArray(robots.rules) ? robots.rules : [robots.rules];
    const agents = rules.map((rule) => rule.userAgent);

    expect(agents).toEqual(['*', ...AI_SEARCH_BOTS]);
    expect(robots.sitemap).toBe(`${ORIGIN}/sitemap.xml`);

    for (const rule of rules) {
      const allow = Array.isArray(rule.allow) ? rule.allow : [rule.allow];
      const disallow = Array.isArray(rule.disallow) ? rule.disallow : [rule.disallow];
      expect(allow).toContain('/');
      expect(allow).toContain('/pricing');
      expect(allow).toContain('/help/');
      for (const path of PLATFORM_ROBOTS_DISALLOW) {
        expect(disallow).toContain(path);
      }
    }

    const disallow = PLATFORM_ROBOTS_DISALLOW.join('\n');
    expect(disallow).toContain('/api/');
    expect(disallow).toContain('/admin/');
    expect(disallow).toContain('/tenant/');
    expect(disallow).toContain('/customer/');
    expect(disallow).toContain('/portal');
    expect(disallow).toContain('/sign-in');
    expect(disallow).toContain('/auth/');
  });
});

describe('platform sitemap', () => {
  it('lists public marketing and SEO pages on the cleanscheduler.com origin', () => {
    const entries = buildPlatformSitemap(ORIGIN, new Date('2026-06-01T00:00:00.000Z'));
    const urls = entries.map((entry) => entry.url);

    expect(new Set(urls).size).toBe(urls.length);
    expect(urls.every((url) => url.startsWith(`${ORIGIN}/`))).toBe(true);
    expect(urls.some((url) => url.includes('://www.'))).toBe(false);
    expect(urls.some((url) => url.includes('/marketing/'))).toBe(false);

    for (const page of getAllPublicSeoPaths()) {
      const expected = page.path === '/' ? `${ORIGIN}/` : `${ORIGIN}${page.path}`;
      expect(urls).toContain(expected);
    }

    expect(urls).toContain(`${ORIGIN}/`);
    expect(urls).toContain(`${ORIGIN}/pricing`);
    expect(urls).toContain(`${ORIGIN}/help/faq`);
    expect(urls).toContain(`${ORIGIN}/no-add-ons`);
    expect(urls).toContain(`${ORIGIN}/why-cleanscheduler`);

    const privatePaths = [
      '/sign-in',
      '/forgot-password',
      '/reset-password',
      '/onboarding',
      '/join',
      '/api/health',
      '/admin',
      '/tenant',
      '/customer',
      CUSTOMER_HELP_HUB.path,
      ...CUSTOMER_HELP_ARTICLES.map((article) => article.path),
    ];
    for (const path of privatePaths) {
      expect(listPlatformSitemapEntries().some((entry) => entry.path === path)).toBe(false);
    }
  });
});

describe('llms.txt', () => {
  it('describes the product from marketing copy and entitlement prices', () => {
    const text = buildLlmsTxt(ORIGIN);

    expect(text.startsWith('# Clean Scheduler')).toBe(true);
    expect(text).toContain('https://cleanscheduler.com/pricing');
    expect(text).toContain('residential and commercial');
    expect(text).toContain('Text packs are the only prepaid extra');
    expect(text).not.toMatch(/aggregate rating|\b\d+(\.\d+)?\s*stars?\b|trusted by/i);
    expect(text).not.toMatch(/\b\d+\s+customers\b/i);

    for (const tier of MARKETING_PLAN_ORDER) {
      const plan = PLATFORM_TIER_ENTITLEMENTS[tier];
      expect(text).toContain(
        `${plan.displayName}: $${plan.monthlyPriceUsd}/month, or $${plan.annualEffectiveMonthlyUsd}/month when billed annually`,
      );
    }

    for (const page of llmsMarketingPages()) {
      const url = page.path === '/' ? `${ORIGIN}/` : `${ORIGIN}${page.path}`;
      expect(text).toContain(url);
    }
  });

  it('serves only the apex marketing host', () => {
    expect(isPlatformMarketingApexHost('cleanscheduler.com', 'cleanscheduler.com')).toBe(true);
    expect(isPlatformMarketingApexHost('www.cleanscheduler.com', 'cleanscheduler.com')).toBe(true);
    expect(isPlatformMarketingApexHost('admin.cleanscheduler.com', 'cleanscheduler.com')).toBe(
      false,
    );
    expect(isPlatformMarketingApexHost('my.cleanscheduler.com', 'cleanscheduler.com')).toBe(false);
    expect(isPlatformMarketingApexHost('acme.cleanscheduler.com', 'cleanscheduler.com')).toBe(
      false,
    );
    expect(isPlatformMarketingApexHost('acme.example.com', 'cleanscheduler.com')).toBe(false);
  });
});

describe('owner FAQ server HTML', () => {
  it('renders pain-point answers without client-only markup', () => {
    const html = renderToStaticMarkup(createElement(OwnerFaq, { items: OWNER_FAQ }));

    expect(html).toContain('next 60 days');
    expect(html).toContain('Back-to-back visits are allowed');
    expect(html).toContain('There is no customer-portal cancel button');
    expect(html).toContain('leaves the visit scheduled and marks it at risk');
    expect(html).toContain('owners and admins only');
    expect(html).toContain('non-draft quotes');
    expect(html).toContain('How do I schedule cleaning crews?');
    expect(html).toContain('What can customers do in the portal?');
    expect(html).toContain(`$${PLATFORM_TIER_ENTITLEMENTS.starter.monthlyPriceUsd} per month`);
    expect(html).not.toContain('use client');
    expect(html).not.toMatch(/jobber|housecall|zenmaid/i);
  });
});
