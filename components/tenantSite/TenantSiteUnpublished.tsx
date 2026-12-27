import Link from 'next/link';
import { Container } from '@/components/layout/Container';
import { TENANT_SITE_BOOKING_CTA_LABEL } from '@/lib/marketing/tenantSiteUnpublished';
import styles from './TenantSitePage.module.scss';

export function TenantSiteUnpublished({
  tenantName,
  bookingOpen,
}: {
  tenantName: string;
  bookingOpen: boolean;
}) {
  const name = tenantName.trim() || 'Cleaning company';
  return (
    <Container size="md">
      <div className={styles.unpublished}>
        <h1 className={styles.unpublishedTitle}>{name}</h1>
        <p className={styles.unpublishedCopy}>This website is not published yet.</p>
        {bookingOpen ? (
          <p className={styles.unpublishedCta}>
            <Link href="/book" className={styles.unpublishedCtaLink}>
              {TENANT_SITE_BOOKING_CTA_LABEL}
            </Link>
          </p>
        ) : (
          <p className={styles.unpublishedCopy}>Please check back soon.</p>
        )}
      </div>
    </Container>
  );
}
