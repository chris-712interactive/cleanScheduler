import { describe, expect, it } from 'vitest';
import { PRODUCT_NAME } from '@/lib/legal/site';
import {
  ALL_SEO_MARKETING_PAGES,
  CLEANING_BUSINESS_ARTICLES,
  WHY_CLEANSCHEDULER_PAGE,
} from '@/lib/marketing/seoContent';
import {
  hasDuplicatedBrandSuffix,
  platformTitleSegment,
  renderPlatformDocumentTitle,
} from './platformPageTitle';
import { buildPageMetadata } from './seoContent';
import { buildHelpPageMetadata } from '@/lib/help/metadata';
import { DEFAULT_OG_IMAGE } from './marketingPageMetadata';

const SITEMAP_SEO_PAGES = ALL_SEO_MARKETING_PAGES;

describe('platform document titles', () => {
  it('strips a trailing brand suffix before the root template runs', () => {
    expect(platformTitleSegment(`Pricing | ${PRODUCT_NAME}`)).toBe('Pricing');
    expect(platformTitleSegment(`Pricing | ${PRODUCT_NAME} | ${PRODUCT_NAME}`)).toBe('Pricing');
    expect(
      renderPlatformDocumentTitle(`House cleaning scheduling software | ${PRODUCT_NAME}`),
    ).toBe(`House cleaning scheduling software | ${PRODUCT_NAME}`);
  });

  it('keeps a mid-title brand mention and still appends one suffix', () => {
    expect(renderPlatformDocumentTitle(WHY_CLEANSCHEDULER_PAGE.metaTitle)).toBe(
      `${WHY_CLEANSCHEDULER_PAGE.metaTitle} | ${PRODUCT_NAME}`,
    );
  });

  it('renders a single brand suffix for sitemap SEO and guide titles', () => {
    const titles = [
      ...SITEMAP_SEO_PAGES.map((page) => {
        const metadata = buildPageMetadata(page);
        return renderPlatformDocumentTitle(
          typeof metadata.title === 'string' ? metadata.title : undefined,
        );
      }),
      ...CLEANING_BUSINESS_ARTICLES.map((article) => {
        const metadata = buildHelpPageMetadata(article);
        return renderPlatformDocumentTitle(
          typeof metadata.title === 'string' ? metadata.title : undefined,
        );
      }),
    ];

    expect(titles.length).toBeGreaterThanOrEqual(25);
    for (const title of titles) {
      expect(hasDuplicatedBrandSuffix(title)).toBe(false);
      expect(title.endsWith(` | ${PRODUCT_NAME}`)).toBe(true);
    }
  });

  it('keeps a clean brand title when the segment is the product name', () => {
    expect(renderPlatformDocumentTitle(PRODUCT_NAME)).toBe(PRODUCT_NAME);
    expect(hasDuplicatedBrandSuffix(renderPlatformDocumentTitle(PRODUCT_NAME))).toBe(false);
  });
});

describe('help guide Open Graph images', () => {
  it('includes the default OG image on every cleaning-business guide', () => {
    expect(CLEANING_BUSINESS_ARTICLES).toHaveLength(10);
    for (const article of CLEANING_BUSINESS_ARTICLES) {
      const metadata = buildHelpPageMetadata(article);
      expect(metadata.openGraph?.images).toEqual([DEFAULT_OG_IMAGE]);
      expect(metadata.twitter?.images).toEqual([DEFAULT_OG_IMAGE.url]);
    }
  });
});
