import { Container } from '@/components/layout/Container';
import { Stack } from '@/components/layout/Stack';
import { MarketingFooter } from '@/components/marketing/MarketingFooter';
import { MarketingNav } from '@/components/marketing/MarketingNav';
import { buildMarketingPageMetadata } from '@/lib/marketing/marketingPageMetadata';
import {
  NEW_BUSINESS_LAUNCH_PROGRAM_NAME,
  NEW_BUSINESS_LAUNCH_RECEIVED_PATH,
} from '@/lib/programs/newBusinessLaunch';
import styles from '../../program.module.scss';

export const metadata = buildMarketingPageMetadata({
  path: NEW_BUSINESS_LAUNCH_RECEIVED_PATH,
  title: `${NEW_BUSINESS_LAUNCH_PROGRAM_NAME} application received`,
  description: 'Your New Business Launch Program application was received.',
  noIndex: true,
});

export default function NewBusinessLaunchReceivedPage() {
  return (
    <>
      <MarketingNav />
      <main className={styles.main}>
        <section className={styles.section}>
          <Container size="sm">
            <Stack gap={3}>
              <h1 className={styles.title}>Application received</h1>
              <p className={styles.copy}>
                We received your {NEW_BUSINESS_LAUNCH_PROGRAM_NAME} application. A confirmation
                email is sent to the address you entered when email delivery is on. This page does
                not mean the business was selected.
              </p>
            </Stack>
          </Container>
        </section>
      </main>
      <MarketingFooter />
    </>
  );
}
