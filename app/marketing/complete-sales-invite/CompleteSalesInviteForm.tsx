'use client';

import { useActionState } from 'react';
import { Button } from '@/components/ui/Button';
import { FormField } from '@/components/ui/FormField';
import { Input } from '@/components/ui/Input';
import { acceptPlatformSalesInviteAction } from '@/lib/admin/salesActions';

export function CompleteSalesInviteForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState(acceptPlatformSalesInviteAction, {});

  if (state.success) {
    return (
      <p role="status">
        {state.success} <a href="/sign-in">Sign in</a>
      </p>
    );
  }

  return (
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
  );
}
