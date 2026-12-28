import { isPublicBookingHref } from '@/lib/booking/isPublicBookingHref';

function normalizeSiteHref(href: string): string {
  const trimmed = href.trim();
  if (!trimmed) return '';
  let path = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      path = new URL(trimmed).pathname;
    } catch {
      return trimmed.toLowerCase();
    }
  }
  path = path.split('?')[0]?.split('#')[0] ?? '';
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  const slug = path.replace(/^\//, '').replace(/^site\//, '');
  return slug.toLowerCase();
}

/** True when the href resolves to the public contact page. */
export function tenantSiteHrefIsContact(href: string | null | undefined): boolean {
  const slug = normalizeSiteHref(href ?? '');
  return slug === 'contact';
}

export function tenantSiteFooterShowsContact(input: {
  email?: string | null;
  phone?: string | null;
  serviceArea?: string | null;
}): boolean {
  return Boolean(input.email?.trim() || input.phone?.trim() || input.serviceArea?.trim());
}

export type TenantSiteSecondaryHeroCta =
  | { kind: 'call' }
  | { kind: 'contact' }
  | { kind: 'book' }
  | { kind: 'services' }
  | { kind: 'hidden' };

/**
 * Hero secondary action. A phone number wins. Otherwise Contact is omitted
 * when the primary CTA already opens the contact page, and the secondary
 * button points at booking or services instead.
 */
export function tenantSiteSecondaryHeroCta(input: {
  primaryHref: string;
  hasPhone: boolean;
  bookingOpen: boolean;
}): TenantSiteSecondaryHeroCta {
  if (input.hasPhone) return { kind: 'call' };
  if (!tenantSiteHrefIsContact(input.primaryHref)) return { kind: 'contact' };
  if (input.bookingOpen && !isPublicBookingHref(input.primaryHref)) return { kind: 'book' };
  return { kind: 'services' };
}

function sameBulletList(left: string[], right: string[]): boolean {
  if (left.length === 0 || left.length !== right.length) return false;
  return left.every((item, index) => item.trim() === right[index]?.trim());
}

/**
 * Drop section bullets that repeat the homepage highlight strip verbatim.
 * Other bullets stay.
 */
export function tenantSiteSectionBulletsWithoutStripRepeat(
  sectionBullets: string[] | null | undefined,
  stripBullets: string[],
): string[] | null {
  if (!sectionBullets?.length) return sectionBullets ?? null;
  if (sameBulletList(sectionBullets.slice(0, stripBullets.length), stripBullets)) {
    const rest = sectionBullets.slice(stripBullets.length);
    return rest.length > 0 ? rest : null;
  }
  return sectionBullets;
}
