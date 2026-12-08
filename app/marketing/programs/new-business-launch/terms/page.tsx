import Link from 'next/link';
import { Container } from '@/components/layout/Container';
import { Stack } from '@/components/layout/Stack';
import { MarketingFooter } from '@/components/marketing/MarketingFooter';
import { MarketingNav } from '@/components/marketing/MarketingNav';
import { buildMarketingPageMetadata } from '@/lib/marketing/marketingPageMetadata';
import {
  NEW_BUSINESS_LAUNCH_PATH,
  NEW_BUSINESS_LAUNCH_PROGRAM_NAME,
  NEW_BUSINESS_LAUNCH_TERMS_PATH,
} from '@/lib/programs/newBusinessLaunch';
import styles from '../program.module.scss';

const pageTitle = `${NEW_BUSINESS_LAUNCH_PROGRAM_NAME} terms`;
const pageDescription =
  'Eligibility, one award per business, verification, six months of Starter, check-in surveys, and optional testimonials for the New Business Launch Program.';

export const metadata = buildMarketingPageMetadata({
  path: NEW_BUSINESS_LAUNCH_TERMS_PATH,
  title: pageTitle,
  description: pageDescription,
});

export default function NewBusinessLaunchTermsPage() {
  return (
    <>
      <MarketingNav />
      <main className={styles.main}>
        <section className={styles.section}>
          <Container size="md">
            <Stack gap={4}>
              <p className={styles.draft}>
                Draft for owner and lawyer review. These terms are published so applicants can read
                them. They are not a final legal opinion.
              </p>
              <h1 className={styles.title}>{pageTitle}</h1>
              <p className={styles.copy}>
                These terms apply to the {NEW_BUSINESS_LAUNCH_PROGRAM_NAME}. The program page is{' '}
                <Link className={styles.inlineLink} href={NEW_BUSINESS_LAUNCH_PATH}>
                  {NEW_BUSINESS_LAUNCH_PATH}
                </Link>
                .
              </p>
              <h2 className={styles.sectionTitle}>Eligibility</h2>
              <p className={styles.copy}>
                The applicant is a cleaning business registered with a U.S. state or the District of
                Columbia within the last 12 months. The application must include the legal name,
                registration number, owner, contact details, services, a plans and community impact
                answer, and proof of registration. No purchase is required to apply.
              </p>
              <h2 className={styles.sectionTitle}>One award per business</h2>
              <p className={styles.copy}>
                A business can receive the award once. One winner is chosen each monthly cycle.
                Selection uses a merit rubric (need, plan quality, and local impact). It is not a
                random drawing or a lottery.
              </p>
              <h2 className={styles.sectionTitle}>Verification</h2>
              <p className={styles.copy}>
                The owner may verify the registration, the proof file, and that the applicant is a
                cleaning business. An application can be rejected if the proof does not match the
                answers or the business is not eligible.
              </p>
              <h2 className={styles.sectionTitle}>Six months, then normal billing</h2>
              <p className={styles.copy}>
                The winner receives six months of the Starter subscription at no charge. When those
                six months end, Starter bills at the normal price unless the business cancels before
                then. Cancelling is the business’s responsibility.
              </p>
              <h2 className={styles.sectionTitle}>Check-ins and testimonials</h2>
              <p className={styles.copy}>
                Winners agree to a short check-in at 6 months and at 12 months about jobs added and
                customers served. Use of a testimonial or business name in public materials is
                optional and only happens with permission.
              </p>
            </Stack>
          </Container>
        </section>
      </main>
      <MarketingFooter />
    </>
  );
}
