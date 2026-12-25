'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useActionState } from 'react';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import { FormField } from '@/components/ui/FormField';
import { Input } from '@/components/ui/Input';
import { signInWithGoogle, signInWithPassword, type SignInState } from './actions';
import { PasskeySignInButton } from './PasskeySignInButton';
import styles from './sign-in.module.scss';

const initialState: SignInState = {};

export function SignInForm({
  nextPath,
  urlError,
  defaultEmail,
  showPasskey = true,
  showTrialCta = true,
}: {
  nextPath: string;
  /** Auth failures only (wrong password, OAuth). Authorization issues use /access-denied. */
  urlError?: string | null;
  defaultEmail?: string;
  /** White-label customer portals cannot use a cleanscheduler.com passkey. */
  showPasskey?: boolean;
  /** Customer portal hosts hide workspace trial signup. */
  showTrialCta?: boolean;
}) {
  const [returnOrigin, setReturnOrigin] = useState('');
  const [documentNavigation, setDocumentNavigation] = useState(false);

  const [passwordState, passwordAction, passwordPending] = useActionState(
    signInWithPassword,
    initialState,
  );

  useEffect(() => {
    setReturnOrigin(window.location.origin);
  }, []);

  useEffect(() => {
    const target = passwordState.redirectTo;
    if (!target || !/^https?:\/\//i.test(target)) return;
    setDocumentNavigation(true);
    window.location.assign(target);
  }, [passwordState.redirectTo]);

  const activeError = passwordState.error;
  useFeedbackToast({ error: activeError ?? urlError, pending: passwordPending });

  return (
    <div className={styles.wrapper}>
      <form className={styles.form} action={passwordAction}>
        <input type="hidden" name="next" value={nextPath} />
        <input type="hidden" name="return_origin" value={returnOrigin} />
        <FormField label="Email" htmlFor="pw-email">
          <Input
            id="pw-email"
            name="email"
            type="email"
            autoComplete="email"
            required
            defaultValue={defaultEmail ?? ''}
            placeholder="you@company.com"
          />
        </FormField>
        <FormField label="Password" htmlFor="pw-password">
          <Input
            id="pw-password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            placeholder="••••••••"
          />
        </FormField>
        <Button type="submit" fullWidth loading={passwordPending || documentNavigation}>
          {passwordPending || documentNavigation ? 'Signing in...' : 'Sign in'}
        </Button>
        <p className={styles.helpText}>
          <Link href="/forgot-password">Forgot password?</Link>
        </p>
      </form>

      <div className={styles.divider}>
        <span>or continue with</span>
      </div>

      <div className={styles.altMethods}>
        {showPasskey ? <PasskeySignInButton nextPath={nextPath} /> : null}

        <form className={styles.googleForm} action={signInWithGoogle}>
          <input type="hidden" name="next" value={nextPath} />
          <input type="hidden" name="return_origin" value={returnOrigin} />
          <Button type="submit" variant="secondary" fullWidth>
            Continue with Google
          </Button>
        </form>
      </div>

      {showTrialCta ? (
        <p className={styles.trialPrompt}>
          New to Clean Scheduler?{' '}
          <Link href="/start-trial" className={styles.trialLink}>
            Start your free trial
          </Link>{' '}
          to create a workspace — you&apos;ll be signed in right away (no confirmation email
          required).
        </p>
      ) : (
        <p className={styles.trialPrompt}>
          Use the email your cleaning company has on file. If you need an invite, ask them to send
          one.
        </p>
      )}
    </div>
  );
}
