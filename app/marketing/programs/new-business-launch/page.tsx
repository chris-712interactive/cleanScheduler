import Link from 'next/link';
import { Container } from '@/components/layout/Container';
import { Stack } from '@/components/layout/Stack';
import { MarketingFooter } from '@/components/marketing/MarketingFooter';
import { MarketingNav } from '@/components/marketing/MarketingNav';
import { Button } from '@/components/ui/Button';
import { buildMarketingPageMetadata } from '@/lib/marketing/marketingPageMetadata';
import { buildLaunchProgramJsonLd } from '@/lib/marketing/seoJsonLd';
import {
  LAUNCH_PROGRAM_FAQ,
  LAUNCH_RUBRIC_CRITERIA,
  NEW_BUSINESS_LAUNCH_APPLY_PATH,
  NEW_BUSINESS_LAUNCH_PATH,
  NEW_BUSINESS_LAUNCH_PROGRAM_NAME,
  NEW_BUSINESS_LAUNCH_TERMS_PATH,
} from '@/lib/programs/newBusinessLaunch';
import { getPublicOrigin } from '@/lib/portal/publicOrigin';
import styles from './program.module.scss';

const pageTitle = NEW_BUSINESS_LAUNCH_PROGRAM_NAME;
const pageDescription =
  'One newly registered cleaning business each month can receive six months of Clean Scheduler Starter free. Selection uses a merit rubric, not a drawing.';

export const metadata = buildMarketingPageMetadata({
  path: NEW_BUSINESS_LAUNCH_PATH,
  title: pageTitle,
  description: pageDescription,
});

export default function NewBusinessLaunchPage() {
  const jsonLd = buildLaunchProgramJsonLd(getPublicOrigin(null), [...LAUNCH_PROGRAM_FAQ], {
    path: NEW_BUSINESS_LAUNCH_PATH,
    title: pageTitle,
    description: pageDescription,
  });

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <MarketingNav />
      <main className={styles.main}>
        <section className={styles.hero}>
          <Container size="md">
            <Stack gap={4} align="center">
              <span className={styles.eyebrow}>For new cleaning businesses</span>
              <h1 className={styles.title}>{NEW_BUSINESS_LAUNCH_PROGRAM_NAME}</h1>
              <p className={styles.lead}>
                Each month, one newly registered cleaning business is chosen from the applications
                and receives six months of the Starter subscription at no charge. The selection is a
                scored review. It is not a random drawing, and you do not need to buy anything to
                apply.
              </p>
              <div className={styles.actions}>
                <Button href={NEW_BUSINESS_LAUNCH_APPLY_PATH} as="a">
                  Apply
                </Button>
                <Button href={NEW_BUSINESS_LAUNCH_TERMS_PATH} as="a" variant="secondary">
                  Read the terms
                </Button>
              </div>
            </Stack>
          </Container>
        </section>

        <section className={styles.section} id="eligibility">
          <Container size="md">
            <Stack gap={3}>
              <h2 className={styles.sectionTitle}>Eligibility</h2>
              <ul className={styles.list}>
                <li>The business cleans homes or commercial spaces, or both.</li>
                <li>
                  It is registered with a U.S. state or the District of Columbia, and the
                  registration or formation date is within the last 12 months.
                </li>
                <li>
                  The application includes the legal name, state, registration number, owner,
                  contact details, services, a short plans and community impact answer, and proof of
                  registration (PDF, JPG, or PNG, up to 5 MB).
                </li>
                <li>EIN is optional.</li>
                <li>
                  One open application per email address and per registration number in a monthly
                  cycle. A rejected application can be submitted again in a later month.
                </li>
              </ul>
            </Stack>
          </Container>
        </section>

        <section className={styles.section} id="selection">
          <Container size="md">
            <Stack gap={3}>
              <h2 className={styles.sectionTitle}>How selection works</h2>
              <p className={styles.copy}>
                Applications are grouped by the calendar month they arrive. The owner reviews the
                proof, then scores three criteria from 1 to 5:
              </p>
              <ul className={styles.list}>
                {LAUNCH_RUBRIC_CRITERIA.map((criterion) => (
                  <li key={criterion.key}>
                    <strong>{criterion.label}.</strong> {criterion.detail}
                  </li>
                ))}
              </ul>
              <p className={styles.copy}>
                The highest-scoring eligible business is the winner for that month. One winner is
                recorded. Others can be marked verified, alternate, or rejected. Nothing is chosen
                by chance.
              </p>
            </Stack>
          </Container>
        </section>

        <section className={styles.section} id="award">
          <Container size="md">
            <Stack gap={3}>
              <h2 className={styles.sectionTitle}>What winners get</h2>
              <ul className={styles.list}>
                <li>Six months of Clean Scheduler Starter at 100% off.</li>
                <li>
                  After those six months, Starter bills at the normal price unless the business
                  cancels.
                </li>
                <li>One award per business.</li>
                <li>
                  A short check-in at 6 months and at 12 months about jobs added and customers
                  served. A public testimonial is optional.
                </li>
              </ul>
            </Stack>
          </Container>
        </section>

        <section className={styles.section} id="timeline">
          <Container size="md">
            <Stack gap={3}>
              <h2 className={styles.sectionTitle}>Timeline</h2>
              <ul className={styles.list}>
                <li>Apply any day. The application joins that month’s cycle.</li>
                <li>The owner reviews proof and scores the rubric during the month.</li>
                <li>One winner is marked before the next cycle opens.</li>
                <li>
                  When the winner has a workspace, or creates one, the six-month Starter award is
                  applied to the subscription or as a code at checkout.
                </li>
                <li>Month 6 and month 12: a short check-in on jobs and customers served.</li>
              </ul>
            </Stack>
          </Container>
        </section>

        <section className={styles.section} id="faq">
          <Container size="md">
            <Stack gap={4}>
              <h2 className={styles.sectionTitle}>FAQ</h2>
              <div className={styles.faq}>
                {LAUNCH_PROGRAM_FAQ.map((item) => (
                  <article key={item.question} className={styles.faqItem}>
                    <h3 className={styles.faqQuestion}>{item.question}</h3>
                    <p className={styles.copy}>{item.answer}</p>
                  </article>
                ))}
              </div>
              <p className={styles.copy}>
                <Link className={styles.inlineLink} href={NEW_BUSINESS_LAUNCH_TERMS_PATH}>
                  Program terms
                </Link>
              </p>
            </Stack>
          </Container>
        </section>
      </main>
      <MarketingFooter />
    </>
  );
}
