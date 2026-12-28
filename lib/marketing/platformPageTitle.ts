import { PRODUCT_NAME } from '@/lib/legal/site';

const TRAILING_BRAND_SUFFIX = new RegExp(
  `(?:\\s*\\|\\s*${PRODUCT_NAME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})+$`,
);

/**
 * Segment passed to the root `title.template` (`%s | Clean Scheduler`).
 * Strips a trailing brand suffix so pages that already include it do not
 * render `| Clean Scheduler | Clean Scheduler`.
 */
export function platformTitleSegment(title: string): string {
  const stripped = title.replace(TRAILING_BRAND_SUFFIX, '').trim();
  return stripped || PRODUCT_NAME;
}

/** Browser title after the root layout template is applied. */
export function renderPlatformDocumentTitle(title: string | undefined): string {
  if (!title?.trim()) return PRODUCT_NAME;
  const segment = platformTitleSegment(title);
  if (segment === PRODUCT_NAME) return PRODUCT_NAME;
  return `${segment} | ${PRODUCT_NAME}`;
}

export function hasDuplicatedBrandSuffix(documentTitle: string): boolean {
  return documentTitle.includes(`| ${PRODUCT_NAME} | ${PRODUCT_NAME}`);
}
