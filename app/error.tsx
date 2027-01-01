'use client';

import { Button } from '@/components/ui/Button';
import styles from './error.module.scss';

function messageFor(error: Error): string {
  if (/body exceeded|bodysizelimit|request body/i.test(error.message)) {
    return 'That upload is too large. Choose a smaller JPG, PNG, or WebP and try again.';
  }
  if (/not signed in|auth session|jwt/i.test(error.message)) {
    return 'Your session ended. Sign in again to continue.';
  }
  return 'This page hit a problem and stopped. Try again, or sign in if you were signed out.';
}

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className={styles.page}>
      <h1 className={styles.title}>Something went wrong</h1>
      <p className={styles.body}>{messageFor(error)}</p>
      <div>
        <Button type="button" variant="primary" onClick={() => reset()}>
          Try again
        </Button>
      </div>
    </main>
  );
}
