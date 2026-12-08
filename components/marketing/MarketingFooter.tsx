import Link from 'next/link';
import { Container } from '@/components/layout/Container';
import { MarketingLogo } from '@/components/marketing/MarketingLogo';
import { Button } from '@/components/ui/Button';
import { formatLegalBusinessAddress, PRODUCT_NAME } from '@/lib/legal/site';
import {
  NEW_BUSINESS_LAUNCH_PATH,
  NEW_BUSINESS_LAUNCH_PROGRAM_NAME,
} from '@/lib/programs/newBusinessLaunch';
import styles from './MarketingFooter.module.scss';

/**
 * One row of third-party review badges in the brand column.
 * An entry with `src` renders that image. Omit `src` for a text pill.
 * Add `src`, `alt`, and `width` to switch a pill to an image later.
 */
type FeaturedBadge = {
  href: string;
  height: number;
  src?: string;
  alt?: string;
  width?: number;
  label?: string;
  ariaLabel?: string;
};

const FEATURED_BADGES: readonly FeaturedBadge[] = [
  {
    href: 'https://www.itechguides.com/best/janitorial-software/clean-scheduler/',
    src: '/brand/badges/itechguides-clean-scheduler.svg',
    alt: 'Clean Scheduler on iTechGuides',
    // viewBox 230×46, so height 40 is width 200.
    width: 200,
    height: 40,
  },
  {
    href: 'https://www.g2.com/products/clean-scheduler/reviews',
    label: 'Read our reviews on G2',
    ariaLabel: 'Clean Scheduler reviews on G2',
    height: 40,
  },
];

const TAGLINE =
  'Schedule crews, send quotes, invoice clients, and give customers a branded portal.';

type FooterLink = {
  href: string;
  label: string;
};

type FooterGroup = {
  label: string;
  links: readonly FooterLink[];
};

const FOOTER_GROUPS: readonly FooterGroup[] = [
  {
    label: 'Product',
    links: [
      { href: '/features', label: 'Features' },
      { href: '/pricing', label: 'Pricing' },
      { href: '/compare', label: 'Compare' },
      { href: '/no-add-ons', label: 'No add-on fees' },
      { href: '/features/crew-scheduling-and-timekeeping', label: 'Crew scheduling' },
      { href: '/features/invoicing-and-payments', label: 'Online payments' },
      { href: '/features/stripe-integration', label: 'Stripe integration' },
    ],
  },
  {
    label: 'Solutions',
    links: [
      { href: '/for/residential-cleaning-companies', label: 'Residential cleaning' },
      { href: '/for/commercial-cleaning-companies', label: 'Commercial cleaning scheduling' },
      { href: '/features/scheduling-and-dispatch', label: 'Cleaning scheduling software' },
      {
        href: '/help/cleaning-businesses/how-to-get-commercial-cleaning-accounts',
        label: 'Win commercial accounts',
      },
      { href: '/compare/spreadsheets-and-texts', label: 'Replace spreadsheet' },
      { href: NEW_BUSINESS_LAUNCH_PATH, label: NEW_BUSINESS_LAUNCH_PROGRAM_NAME },
    ],
  },
  {
    label: 'Resources',
    links: [
      { href: '/help', label: 'Help Center' },
      { href: '/help/cleaning-businesses', label: 'Guides for owners' },
      { href: '/#faq', label: 'FAQ' },
      { href: '/why-cleanscheduler', label: 'Why Clean Scheduler' },
      { href: '/contact', label: 'Contact' },
    ],
  },
  {
    label: 'Trust & security',
    links: [
      { href: '/security', label: 'Security' },
      { href: '/security/information-security-policy', label: 'Security Policy' },
      { href: '/security/access-control-policy', label: 'Access Control' },
      { href: '/help/compliance', label: 'Compliance' },
      { href: '/help/tcr', label: 'TCR Compliance' },
      { href: '/data-retention', label: 'Data Retention' },
    ],
  },
];

const LEGAL_LINKS: readonly FooterLink[] = [
  { href: '/privacy', label: 'Privacy Policy' },
  { href: '/terms', label: 'Terms of Service' },
  { href: '/sms-terms', label: 'SMS Terms' },
];

function FeaturedBadgeLink({ badge }: { badge: FeaturedBadge }) {
  if (badge.src) {
    const width = badge.width ?? badge.height;
    const alt = badge.alt ?? badge.ariaLabel ?? badge.label ?? '';
    return (
      <a className={styles.badgeLink} href={badge.href} rel="noopener">
        {/* eslint-disable-next-line @next/next/no-img-element -- local SVG in /public, same as help figures */}
        <img
          className={styles.badge}
          src={badge.src}
          alt={alt}
          width={width}
          height={badge.height}
          loading="lazy"
          style={{ width, height: badge.height }}
        />
      </a>
    );
  }

  return (
    <a
      className={styles.badgePill}
      href={badge.href}
      rel="noopener"
      aria-label={badge.ariaLabel}
      style={{ height: badge.height }}
    >
      {badge.label}
    </a>
  );
}

export function MarketingFooter() {
  const year = new Date().getFullYear();

  return (
    <footer className={styles.footer}>
      <Container>
        <div className={styles.top}>
          <div className={styles.brand}>
            <MarketingLogo />
            <p className={styles.tagline}>{TAGLINE}</p>
            <div className={styles.actions}>
              <Button href="/start-trial" as="a">
                Start free trial
              </Button>
              <Link className={styles.signIn} href="/sign-in">
                Sign in
              </Link>
            </div>
            <div className={styles.featured}>
              <p className={styles.featuredLabel}>As featured on</p>
              <ul className={styles.badges}>
                {FEATURED_BADGES.map((badge) => (
                  <li key={badge.href}>
                    <FeaturedBadgeLink badge={badge} />
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className={styles.columns}>
            {FOOTER_GROUPS.map((group) => (
              <nav key={group.label} className={styles.group} aria-label={group.label}>
                <h2 className={styles.heading}>{group.label}</h2>
                <ul className={styles.list}>
                  {group.links.map((link) => (
                    <li key={link.href}>
                      <Link className={styles.link} href={link.href}>
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
            ))}
          </div>
        </div>

        <div className={styles.bottom}>
          <div className={styles.meta}>
            <p className={styles.copy}>
              © {year} {PRODUCT_NAME}. All rights reserved.
            </p>
            <address className={styles.address}>{formatLegalBusinessAddress()}</address>
          </div>
          <nav className={styles.legal} aria-label="Legal">
            {LEGAL_LINKS.map((link) => (
              <Link key={link.href} className={styles.link} href={link.href}>
                {link.label}
              </Link>
            ))}
          </nav>
        </div>
      </Container>
    </footer>
  );
}
