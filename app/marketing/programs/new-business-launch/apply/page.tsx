import Link from 'next/link';
import { Container } from '@/components/layout/Container';
import { Stack } from '@/components/layout/Stack';
import { MarketingFooter } from '@/components/marketing/MarketingFooter';
import { MarketingNav } from '@/components/marketing/MarketingNav';
import { Button } from '@/components/ui/Button';
import { buildMarketingPageMetadata } from '@/lib/marketing/marketingPageMetadata';
import {
  NEW_BUSINESS_LAUNCH_APPLY_PATH,
  NEW_BUSINESS_LAUNCH_PROGRAM_NAME,
  NEW_BUSINESS_LAUNCH_TERMS_PATH,
  US_STATE_CODES,
} from '@/lib/programs/newBusinessLaunch';
import { submitLaunchApplicationAction } from './actions';
import styles from '../program.module.scss';

const ERRORS: Record<string, string> = {
  fields: 'Check the required answers and try again.',
  eligibility: 'The business must have been registered within the last 12 months.',
  file: 'That proof file was not accepted. Send a real PDF, JPG, or PNG no larger than 5 MB.',
  rate: 'Too many applications from this network or email. Try again later.',
  duplicate: 'An open application for this email or registration number is already in this month.',
  unavailable: 'Applications cannot be saved right now. Try again later.',
};

export const metadata = buildMarketingPageMetadata({
  path: NEW_BUSINESS_LAUNCH_APPLY_PATH,
  title: `Apply for the ${NEW_BUSINESS_LAUNCH_PROGRAM_NAME}`,
  description:
    'Apply for six months of Clean Scheduler Starter. Newly registered cleaning businesses only. No purchase required.',
});

function firstParam(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

export default async function NewBusinessLaunchApplyPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const errorCode = firstParam((await searchParams).error);
  const error = errorCode ? (ERRORS[errorCode] ?? ERRORS.fields) : null;

  return (
    <>
      <MarketingNav />
      <main className={styles.page}>
        <Container size="sm">
          <Stack gap={4}>
            <h1 className={styles.title}>Apply</h1>
            <p className={styles.lead}>
              {NEW_BUSINESS_LAUNCH_PROGRAM_NAME}. No purchase is required. Read the{' '}
              <Link className={styles.inlineLink} href={NEW_BUSINESS_LAUNCH_TERMS_PATH}>
                terms
              </Link>{' '}
              before you submit.
            </p>
            {error ? <p className={styles.draft}>{error}</p> : null}
            <form action={submitLaunchApplicationAction} className={styles.form}>
              <div className={styles.honeypot} aria-hidden="true">
                <label>
                  Company URL
                  <input name="company_url" type="text" tabIndex={-1} autoComplete="off" />
                </label>
              </div>
              <Stack gap={4}>
                <label className={styles.field}>
                  Business legal name
                  <input className={styles.input} name="business_legal_name" type="text" />
                </label>
                <label className={styles.field}>
                  State of registration
                  <select className={styles.select} name="state_code" defaultValue="">
                    <option value="">Select a state</option>
                    {US_STATE_CODES.map((code) => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={styles.field}>
                  Formation or registration date
                  <input className={styles.input} name="formed_on" type="date" />
                </label>
                <label className={styles.field}>
                  Registration number
                  <input className={styles.input} name="registration_number" type="text" />
                </label>
                <label className={styles.field}>
                  EIN (optional)
                  <input className={styles.input} name="ein" type="text" autoComplete="off" />
                </label>
                <label className={styles.field}>
                  Owner name
                  <input className={styles.input} name="owner_name" type="text" />
                </label>
                <label className={styles.field}>
                  Email
                  <input className={styles.input} name="email" type="email" autoComplete="email" />
                </label>
                <label className={styles.field}>
                  Phone
                  <input className={styles.input} name="phone" type="tel" autoComplete="tel" />
                </label>
                <label className={styles.field}>
                  City
                  <input className={styles.input} name="city" type="text" />
                </label>
                <label className={styles.field}>
                  Services
                  <input className={styles.input} name="services" type="text" />
                </label>
                <label className={styles.field}>
                  Plans and community impact
                  <textarea className={styles.textarea} name="plans_and_impact" rows={6} />
                </label>
                <label className={styles.field}>
                  Proof of registration
                  <input
                    className={styles.input}
                    name="proof"
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                  />
                </label>
                <p className={styles.note}>5 MB maximum. PDF, JPG, or PNG.</p>
                <Button type="submit">Submit application</Button>
              </Stack>
            </form>
          </Stack>
        </Container>
      </main>
      <MarketingFooter />
    </>
  );
}
