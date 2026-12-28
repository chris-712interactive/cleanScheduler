import { describe, expect, it } from 'vitest';
import {
  tenantSiteFooterShowsContact,
  tenantSiteHrefIsContact,
  tenantSiteSecondaryHeroCta,
  tenantSiteSectionBulletsWithoutStripRepeat,
} from '@/lib/tenantSite/sitePresentation';

describe('tenantSiteFooterShowsContact', () => {
  it('hides the contact column when email, phone, and service area are blank', () => {
    expect(tenantSiteFooterShowsContact({ email: '  ', phone: null, serviceArea: '' })).toBe(false);
  });

  it('shows the contact column when any contact field is present', () => {
    expect(tenantSiteFooterShowsContact({ email: 'hello@example.test' })).toBe(true);
    expect(tenantSiteFooterShowsContact({ phone: '5550100' })).toBe(true);
    expect(tenantSiteFooterShowsContact({ serviceArea: 'Austin' })).toBe(true);
  });
});

describe('tenantSiteSecondaryHeroCta', () => {
  it('keeps a call button when a phone number is present', () => {
    expect(
      tenantSiteSecondaryHeroCta({
        primaryHref: '/contact',
        hasPhone: true,
        bookingOpen: true,
      }),
    ).toEqual({ kind: 'call' });
  });

  it('does not repeat Contact when the primary CTA already opens contact', () => {
    expect(tenantSiteHrefIsContact('/site/contact')).toBe(true);
    expect(
      tenantSiteSecondaryHeroCta({
        primaryHref: '/contact',
        hasPhone: false,
        bookingOpen: true,
      }),
    ).toEqual({ kind: 'book' });
    expect(
      tenantSiteSecondaryHeroCta({
        primaryHref: '/contact',
        hasPhone: false,
        bookingOpen: false,
      }),
    ).toEqual({ kind: 'services' });
  });

  it('keeps Contact when the primary CTA is not the contact page', () => {
    expect(
      tenantSiteSecondaryHeroCta({
        primaryHref: '/book',
        hasPhone: false,
        bookingOpen: true,
      }),
    ).toEqual({ kind: 'contact' });
  });
});

describe('tenantSiteSectionBulletsWithoutStripRepeat', () => {
  const strip = [
    'Insured cleaning professionals',
    'Recurring or one-time visits',
    'A quote within one business day',
  ];

  it('drops homepage section bullets that repeat the highlight strip', () => {
    expect(tenantSiteSectionBulletsWithoutStripRepeat(strip, strip)).toBeNull();
  });

  it('keeps extra bullets after a repeated prefix', () => {
    expect(
      tenantSiteSectionBulletsWithoutStripRepeat([...strip, 'Evenings available'], strip),
    ).toEqual(['Evenings available']);
  });

  it('leaves unrelated section bullets alone', () => {
    expect(
      tenantSiteSectionBulletsWithoutStripRepeat(['Weekly plans', 'Move-out cleans'], strip),
    ).toEqual(['Weekly plans', 'Move-out cleans']);
  });
});
