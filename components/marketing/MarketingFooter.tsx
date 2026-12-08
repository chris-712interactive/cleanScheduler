import Link from 'next/link';
import { Container } from '@/components/layout/Container';
import { formatLegalBusinessAddress, PRODUCT_NAME } from '@/lib/legal/site';
import {
  NEW_BUSINESS_LAUNCH_PATH,
  NEW_BUSINESS_LAUNCH_PROGRAM_NAME,
} from '@/lib/programs/newBusinessLaunch';
import styles from './MarketingFooter.module.scss';

/**
 * One row of third-party review badges above the copyright line.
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
    src: 'https://www.itechguides.com/best/badge/clean-scheduler.svg',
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

function FeaturedBadgeLink({ badge }: { badge: FeaturedBadge }) {
  if (badge.src) {
    const width = badge.width ?? badge.height;
    const alt = badge.alt ?? badge.ariaLabel ?? badge.label ?? '';
    return (
      <a className={styles.badgeLink} href={badge.href} rel="noopener">
        {/* eslint-disable-next-line @next/next/no-img-element -- remote SVG; leave next.config images.remotePatterns unchanged */}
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
        <div className={styles.inner}>
          <nav className={styles.nav} aria-label="Marketing">
            <Link className={styles.link} href="/start-trial">
              Start free trial
            </Link>
            <Link className={styles.link} href="/pricing">
              Pricing
            </Link>
            <Link className={styles.link} href={NEW_BUSINESS_LAUNCH_PATH}>
              {NEW_BUSINESS_LAUNCH_PROGRAM_NAME}
            </Link>
            <Link className={styles.link} href="/#faq">
              FAQ
            </Link>
            <Link className={styles.link} href="/compare">
              Compare
            </Link>
            <Link className={styles.link} href="/no-add-ons">
              No add-on fees
            </Link>
            <Link className={styles.link} href="/features">
              Features
            </Link>
            <Link className={styles.link} href="/for/commercial-cleaning-companies">
              Commercial cleaning scheduling
            </Link>
            <Link className={styles.link} href="/features/scheduling-and-dispatch">
              Cleaning scheduling software
            </Link>
            <Link className={styles.link} href="/features/invoicing-and-payments">
              Online payments
            </Link>
            <Link className={styles.link} href="/features/stripe-integration">
              Stripe integration
            </Link>
            <Link className={styles.link} href="/features/crew-scheduling-and-timekeeping">
              Crew scheduling
            </Link>
            <Link
              className={styles.link}
              href="/help/cleaning-businesses/how-to-get-commercial-cleaning-accounts"
            >
              Win commercial accounts
            </Link>
            <Link className={styles.link} href="/compare/spreadsheets-and-texts">
              Replace spreadsheet
            </Link>
            <Link className={styles.link} href="/help">
              Help Center
            </Link>
            <Link className={styles.link} href="/help/cleaning-businesses">
              Guides for owners
            </Link>
            <Link className={styles.link} href="/why-cleanscheduler">
              Why Clean Scheduler
            </Link>
            <Link className={styles.link} href="/for/residential-cleaning-companies">
              Residential cleaning
            </Link>
            <Link className={styles.link} href="/security">
              Security
            </Link>
            <Link className={styles.link} href="/security/information-security-policy">
              Security Policy
            </Link>
            <Link className={styles.link} href="/security/access-control-policy">
              Access Control
            </Link>
            <Link className={styles.link} href="/sign-in">
              Sign in
            </Link>
            <Link className={styles.link} href="/contact">
              Contact
            </Link>
          </nav>
          <nav className={styles.nav} aria-label="Legal">
            <Link className={styles.link} href="/privacy">
              Privacy Policy
            </Link>
            <Link className={styles.link} href="/sms-terms">
              SMS Terms
            </Link>
            <Link className={styles.link} href="/terms">
              Terms of Service
            </Link>
            <Link className={styles.link} href="/data-retention">
              Data Retention
            </Link>
            <Link className={styles.link} href="/help/tcr">
              TCR Compliance
            </Link>
            <Link className={styles.link} href="/help/compliance">
              Compliance
            </Link>
          </nav>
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
          <p className={styles.copy}>
            © {year} {PRODUCT_NAME}. All rights reserved.
          </p>
          <address className={styles.address}>
            {formatLegalBusinessAddress({ multiline: true })
              .split('\n')
              .map((line) => (
                <span key={line}>{line}</span>
              ))}
          </address>
        </div>
      </Container>
    </footer>
  );
}
