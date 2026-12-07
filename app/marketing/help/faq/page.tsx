import Link from 'next/link';
import { Container } from '@/components/layout/Container';
import { OwnerFaq } from '@/components/marketing/OwnerFaq';
import { PageHeader } from '@/components/portal/PageHeader';
import { buildHelpPageMetadata } from '@/lib/help/metadata';
import { HELP_CENTER_FAQ } from '@/lib/marketing/homepageContent';
import { OWNER_FAQ } from '@/lib/marketing/ownerFaq';
import { buildMarketingFaqPageJsonLd } from '@/lib/marketing/seoJsonLd';
import { getPublicOrigin } from '@/lib/portal/publicOrigin';
import styles from '@/components/marketing/help/help.module.scss';

const pageTitle = 'Clean Scheduler FAQ';
const pageDescription =
  'Owner questions on recurring cleans, cancellations, payments, crews, the customer portal, and pricing, plus trials and billing.';

export const metadata = buildHelpPageMetadata({
  path: '/help/faq',
  title: 'FAQ',
  description: pageDescription,
});

const ownerQuestions = new Set(OWNER_FAQ.map((item) => item.question));

export default function HelpFaqPage() {
  const jsonLd = buildMarketingFaqPageJsonLd(getPublicOrigin(null), HELP_CENTER_FAQ, {
    path: '/help/faq',
    title: pageTitle,
    description: pageDescription,
  });
  const moreQuestions = HELP_CENTER_FAQ.filter((item) => !ownerQuestions.has(item.question));

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />

      <main className={styles.page}>
        <Container size="md">
          <PageHeader
            title="Frequently asked questions"
            description="Straight answers for cleaning business owners evaluating Clean Scheduler."
            backHref="/help"
            backLabel="Help Center"
            breadcrumbs={[{ label: 'Help', href: '/help' }, { label: 'FAQ' }]}
          />

          <OwnerFaq items={OWNER_FAQ} />

          <section className={styles.section} aria-labelledby="more-faq-heading">
            <h2 id="more-faq-heading">More questions</h2>
            <div className={styles.faqList}>
              {moreQuestions.map((item) => (
                <details key={item.question} className={styles.faqItem}>
                  <summary className={styles.faqQuestion}>{item.question}</summary>
                  <p className={styles.faqAnswer}>{item.answer}</p>
                </details>
              ))}
            </div>
          </section>

          <p className={styles.faqAnswer}>
            Still have questions? Visit our <Link href="/help/contact">contact page</Link>, read{' '}
            <Link href="/help/cleaning-businesses">owner guides</Link>, or{' '}
            <Link href="/contact">talk to sales</Link>.
          </p>
        </Container>
      </main>
    </>
  );
}
