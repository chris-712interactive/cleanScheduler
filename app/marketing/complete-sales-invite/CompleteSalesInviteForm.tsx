'use client';

import { useActionState, useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { FormField } from '@/components/ui/FormField';
import { Input } from '@/components/ui/Input';
import {
  acceptPlatformSalesInviteAction,
  peekPlatformSalesInviteAction,
} from '@/lib/admin/salesActions';

function tokenFromHash(hash: string): string {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  return new URLSearchParams(raw).get('token')?.trim() ?? '';
}

export function CompleteSalesInviteForm() {
  const [token, setToken] = useState('');
  const [email, setEmail] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [state, action, pending] = useActionState(acceptPlatformSalesInviteAction, {});

  useEffect(() => {
    const nextToken = tokenFromHash(window.location.hash);
    setToken(nextToken);
    if (!nextToken) {
      setLoadError('This invite URL is missing a token.');
      return;
    }
    void peekPlatformSalesInviteAction(nextToken).then((result) => {
      if (!result.ok) {
        setLoadError(result.error);
        return;
      }
      setEmail(result.email);
    });
  }, []);

  if (state.success) {
    return (
      <p role="status">
        {state.success} <a href="/sign-in">Sign in</a>
      </p>
    );
  }

  if (loadError) {
    return <p>{loadError}</p>;
  }

  if (!email) {
    return <p>Checking this invite…</p>;
  }

  return (
    <>
      <p>
        Set a password for {email} to join the admin portal as sales. After that, sign in and enroll
        two-factor authentication.
      </p>
      <form action={action}>
        <input type="hidden" name="token" value={token} />
        {state.error ? <p role="alert">{state.error}</p> : null}
        <FormField label="Password" htmlFor="password">
          <Input id="password" name="password" type="password" required minLength={10} />
        </FormField>
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? 'Saving…' : 'Set password'}
        </Button>
      </form>
    </>
  );
}
