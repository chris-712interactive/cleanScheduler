'use client';

import { useActionState, useEffect, useState } from 'react';
import Link from 'next/link';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import { Card } from '@/components/ui/Card';
import { Stack } from '@/components/layout/Stack';
import { Button } from '@/components/ui/Button';
import {
  acceptEmployeeInviteAction,
  linkExistingEmployeeInviteAction,
  signOutEmployeeInviteSessionAction,
  type CompleteEmployeeInviteState,
} from './actions';
import styles from './complete-employee-invite.module.scss';

const initial: CompleteEmployeeInviteState = {};

function PasswordField({
  id,
  name,
  label,
  autoComplete,
}: {
  id: string;
  name: string;
  label: string;
  autoComplete: string;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <>
      <label className={styles.label} htmlFor={id}>
        {label}
      </label>
      <div className={styles.passwordRow}>
        <input
          id={id}
          name={name}
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          className={styles.input}
          required
          minLength={8}
        />
        <button
          type="button"
          className={styles.passwordToggle}
          onClick={() => setVisible((open) => !open)}
          aria-pressed={visible}
          aria-controls={id}
        >
          {visible ? 'Hide' : 'Show'}
        </button>
      </div>
    </>
  );
}

export function CompleteEmployeeInviteForms({
  token,
  tenantName,
  inviteEmail,
  hasSession,
  signedInEmail,
  marketingSignInUrl,
}: {
  token: string;
  tenantName: string;
  inviteEmail: string;
  hasSession: boolean;
  signedInEmail: string | null;
  marketingSignInUrl: string;
}) {
  const [pwState, pwAction, pwPending] = useActionState(acceptEmployeeInviteAction, initial);
  const [linkState, linkAction, linkPending] = useActionState(
    linkExistingEmployeeInviteAction,
    initial,
  );
  useFeedbackToast([
    { error: pwState.error, pending: pwPending },
    { error: linkState.error, pending: linkPending },
  ]);

  useEffect(() => {
    const target = pwState.redirectTo ?? linkState.redirectTo;
    if (!target || !/^https?:\/\//i.test(target)) return;
    window.location.assign(target);
  }, [pwState.redirectTo, linkState.redirectTo]);

  const signedIn = signedInEmail?.trim() ?? '';
  const emailMatches =
    Boolean(signedIn) && signedIn.toLowerCase() === inviteEmail.trim().toLowerCase();
  const signedInAsOther = hasSession && signedIn && !emailMatches;

  return (
    <Stack gap={6} as="div">
      {signedInAsOther ? (
        <Card title="A different account is signed in">
          <p className={styles.hint}>
            You are signed in as <strong>{signedIn}</strong>, but this invite was sent to{' '}
            <strong>{inviteEmail}</strong>. Sign out of that account before you create or link the
            invited login.
          </p>
          <form action={signOutEmployeeInviteSessionAction} className={styles.form}>
            <input type="hidden" name="token" value={token} />
            <Button type="submit" variant="secondary">
              Sign out and continue
            </Button>
          </form>
        </Card>
      ) : null}

      {signedInAsOther ? null : (
        <Card
          title="Create your password"
          description={`You will sign in as ${inviteEmail} for ${tenantName}.`}
        >
          <form action={pwAction} className={styles.form}>
            <input type="hidden" name="token" value={token} />
            {pwState.duplicateAccount ? (
              <p className={styles.hint}>
                Use <strong>Link my account</strong> below if you already have this password on
                Clean Scheduler, or open <Link href={marketingSignInUrl}>sign in</Link> and return
                here.
              </p>
            ) : null}
            <p className={styles.hint} id="emp-password-help">
              Use at least 8 characters. Both password fields must match.
            </p>
            <PasswordField
              id="emp-password"
              name="password"
              label="Password"
              autoComplete="new-password"
            />
            <PasswordField
              id="emp-confirm"
              name="confirm_password"
              label="Confirm password"
              autoComplete="new-password"
            />

            <Button
              type="submit"
              variant="primary"
              disabled={pwPending || Boolean(pwState.redirectTo)}
            >
              {pwPending || pwState.redirectTo ? 'Creating…' : 'Create account & open workspace'}
            </Button>
          </form>
        </Card>
      )}

      <Card
        title="Already have a Clean Scheduler login?"
        description="Use the same email this invite was sent to. Stay on this page in the same browser."
      >
        {signedInAsOther ? (
          <p className={styles.hint}>
            Sign out of <strong>{signedIn}</strong> first, then sign in as{' '}
            <strong>{inviteEmail}</strong> to link this invite.
          </p>
        ) : hasSession && emailMatches ? (
          <form action={linkAction} className={styles.form}>
            <input type="hidden" name="token" value={token} />
            <p className={styles.hint}>
              Signed in as <strong>{signedIn}</strong>. Linking opens {tenantName} as this employee.
            </p>
            <Button
              type="submit"
              variant="secondary"
              disabled={linkPending || Boolean(linkState.redirectTo)}
            >
              {linkPending || linkState.redirectTo
                ? 'Linking…'
                : 'Link my account to this workspace'}
            </Button>
          </form>
        ) : (
          <p className={styles.hint}>
            Open <Link href={marketingSignInUrl}>sign in</Link>, complete login, then come back here
            and use Link my account.
          </p>
        )}
      </Card>
    </Stack>
  );
}
