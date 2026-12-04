'use client';

import Link from 'next/link';
import styles from './PausedRoutingMessage.module.scss';

/** Turns the word Billing in the paused-routing sentence into a link to /billing. */
export function PausedRoutingMessage({ message }: { message: string }) {
  const [before, after] = message.split('Billing');
  if (before == null || after == null || message.split('Billing').length !== 2) {
    return <>{message}</>;
  }
  return (
    <>
      {before}
      <Link href="/billing" className={styles.link}>
        Billing
      </Link>
      {after}
    </>
  );
}
