import Link from 'next/link';
import {
  customerQuotePaymentTimingCopy,
  customerQuoteScheduleNextStepCopy,
} from '@/lib/customer/customerQuoteNextSteps';
import type {
  TenantInvoiceExpectation,
  TenantPaymentMethod,
} from '@/lib/tenant/operationalSettings';
import styles from './quotes.module.scss';

export function CustomerQuoteAcceptedNextSteps({
  autoScheduleEnabled,
  invoiceExpectation,
  preferredPaymentMethod,
}: {
  autoScheduleEnabled: boolean;
  invoiceExpectation: TenantInvoiceExpectation;
  preferredPaymentMethod: TenantPaymentMethod | null;
}) {
  return (
    <section className={styles.nextSteps} aria-labelledby="quote-next-steps-heading">
      <h2 id="quote-next-steps-heading" className={styles.sectionHeading}>
        What happens next
      </h2>
      <ul className={styles.nextStepsList}>
        <li>{customerQuoteScheduleNextStepCopy(autoScheduleEnabled)}</li>
        <li>
          {customerQuotePaymentTimingCopy({
            method: preferredPaymentMethod,
            invoiceExpectation,
          })}
        </li>
        <li>Reach the company under Messages if you need to change the plan or ask a question.</li>
      </ul>
      <p className={styles.nextStepsLinks}>
        <Link href="/visits">Schedule</Link>
        <Link href="/messages">Messages</Link>
      </p>
    </section>
  );
}
