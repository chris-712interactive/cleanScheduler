'use client';

import { useState, type FormEvent } from 'react';
import { LogOut } from 'lucide-react';
import { signOut } from '@/lib/auth/signOutAction';
import { clearBrowserFieldOfflineSession } from '@/lib/schedule/fieldOfflineDb';
import styles from './SignOutButton.module.scss';

export function SignOutButton({
  variant = 'menu',
  buttonClassName,
}: {
  /** `menu` for dropdown rows; `settings` for settings page card actions. */
  variant?: 'menu' | 'settings';
  /** Replaces the built-in button class when this control sits on another page. */
  buttonClassName?: string;
}) {
  const [pending, setPending] = useState(false);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    const form = event.currentTarget;
    if (form.dataset.offlineCleared === '1') return;
    event.preventDefault();
    setPending(true);
    void Promise.race([
      clearBrowserFieldOfflineSession(),
      new Promise((resolve) => setTimeout(resolve, 1500)),
    ]).finally(() => {
      form.dataset.offlineCleared = '1';
      void signOut().finally(() => {
        // Hard navigation so the signed-out schedule page cannot render the generic error screen.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- session is already cleared
        window.location.assign('/sign-in');
      });
    });
  }

  if (variant === 'settings') {
    return (
      <form action={signOut} className={styles.settingsForm} onSubmit={handleSubmit}>
        <button
          type="submit"
          className={buttonClassName ?? styles.settingsButton}
          disabled={pending}
        >
          <LogOut size={16} aria-hidden />
          {pending ? 'Signing out…' : 'Sign out'}
        </button>
      </form>
    );
  }

  return (
    <form action={signOut} className={styles.menuForm} onSubmit={handleSubmit}>
      <button type="submit" className={buttonClassName ?? styles.menuItem} disabled={pending}>
        <LogOut size={16} aria-hidden />
        {pending ? 'Signing out…' : 'Sign out'}
      </button>
    </form>
  );
}
