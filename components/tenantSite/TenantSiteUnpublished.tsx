import Link from 'next/link';
import { Container } from '@/components/layout/Container';
import { TENANT_SITE_BOOKING_CTA_LABEL } from '@/lib/marketing/tenantSiteUnpublished';
import styles from './TenantSitePage.module.scss';

export function TenantSiteUnpublished({
  tenantName,
  bookingOpen,
  contactEmail,
  contactPhone,
}: {
  tenantName: string;
  bookingOpen: boolean;
  contactEmail?: string | null;
  contactPhone?: string | null;
}) {
  const name = tenantName.trim() || 'Cleaning company';
  const email = contactEmail?.trim() || null;
  const phone = contactPhone?.trim() || null;
  return (
    <Container size="md">
      <div className={styles.unpublished}>
        <h1 className={styles.unpublishedTitle}>{name}</h1>
        <p className={styles.unpublishedCopy}>This website is not published yet.</p>
        {email || phone ? (
          <p className={styles.unpublishedCopy}>
            {phone ? (
              <>
                Call <a href={`tel:${phone.replace(/[^\d+]/g, '')}`}>{phone}</a>
              </>
            ) : null}
            {phone && email ? ' or ' : null}
            {email ? (
              <>
                email <a href={`mailto:${email}`}>{email}</a>
              </>
            ) : null}
            .
          </p>
        ) : (
          <p className={styles.unpublishedCopy}>Please check back soon.</p>
        )}
        {bookingOpen ? (
          <p className={styles.unpublishedCta}>
            <Link href="/book" className={styles.unpublishedCtaLink}>
              {TENANT_SITE_BOOKING_CTA_LABEL}
            </Link>
          </p>
        ) : null}
      </div>
    </Container>
  );
}
