'use client';

import Image from 'next/image';
import { useActionState, useEffect, useState, useRef } from 'react';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import { StatusPill } from '@/components/ui/StatusPill';
import { ThemeToggle } from '@/components/theme/ThemeToggle';
import { AVATAR_MAX_UPLOAD_BYTES } from '@/lib/images/imageFiles';
import {
  uploadOwnAvatarAction,
  updateOwnDisplayNameAction,
  type ProfileActionState,
} from '../profileActions';
import styles from './account-settings.module.scss';

const initial: ProfileActionState = {};

export function AccountIdentityHero({
  tenantSlug,
  displayName,
  email,
  roleLabel,
  tenantName,
  avatarUrl,
  initials,
}: {
  tenantSlug: string;
  displayName: string;
  email: string;
  roleLabel: string;
  tenantName: string;
  avatarUrl: string | null;
  initials: string;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [shownUrl, setShownUrl] = useState(avatarUrl);
  const [localError, setLocalError] = useState<string | null>(null);
  const [state, formAction, pending] = useActionState(uploadOwnAvatarAction, initial);
  const error = localError || state.error;
  useFeedbackToast({ error, success: state.success, pending });

  useEffect(() => {
    setShownUrl(avatarUrl);
  }, [avatarUrl]);

  useEffect(() => {
    if (state.avatarUrl) setShownUrl(state.avatarUrl);
  }, [state.avatarUrl]);

  return (
    <header className={styles.accountHero} aria-label="Your account">
      <form
        ref={formRef}
        action={formAction}
        className={styles.avatarControl}
        aria-label="Profile photo"
      >
        <input type="hidden" name="tenant_slug" value={tenantSlug} />
        {shownUrl ? (
          <Image
            key={shownUrl}
            src={shownUrl}
            alt=""
            width={80}
            height={80}
            className={styles.avatarImage}
          />
        ) : (
          <span className={styles.avatarFallback} aria-hidden>
            {initials}
          </span>
        )}
        <label className={styles.avatarChangeLabel}>
          <input
            name="avatar"
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            className={styles.hiddenFileInput}
            disabled={pending}
            onChange={(event) => {
              const selected = event.target.files?.[0];
              if (!selected) return;
              if (selected.size > AVATAR_MAX_UPLOAD_BYTES) {
                setLocalError('Image is too large to upload (max 10MB). Try a smaller file.');
                event.target.value = '';
                return;
              }
              setLocalError(null);
              formRef.current?.requestSubmit();
            }}
          />
          {pending ? 'Uploading…' : 'Change photo'}
        </label>
        {error ? (
          <p className={styles.inlineFeedback} data-tone="error">
            {error}
          </p>
        ) : null}
      </form>

      <div className={styles.heroIdentity}>
        <h2 className={styles.heroName}>{displayName}</h2>
        {email ? <p className={styles.heroEmail}>{email}</p> : null}
        <div className={styles.heroMeta}>
          <StatusPill tone="brand">{roleLabel}</StatusPill>
          <span className={styles.workspaceChip}>{tenantName}</span>
        </div>
      </div>
    </header>
  );
}

export function AccountProfilePanel({
  tenantSlug,
  firstName,
  lastName,
  embedded = false,
}: {
  tenantSlug: string;
  firstName: string;
  lastName: string;
  /** Skip the card chrome when a parent section already supplies the title. */
  embedded?: boolean;
}) {
  const [nameState, nameAction, namePending] = useActionState(updateOwnDisplayNameAction, initial);
  useFeedbackToast({ error: nameState.error, success: nameState.success, pending: namePending });

  const form = (
    <form action={nameAction} className={styles.profileForm}>
      <input type="hidden" name="tenant_slug" value={tenantSlug} />
      <div className={styles.nameFields}>
        <label className={styles.fieldLabel} htmlFor="first_name">
          First name
          <input
            id="first_name"
            name="first_name"
            type="text"
            className={styles.textInput}
            defaultValue={firstName}
            maxLength={60}
            autoComplete="given-name"
            required
          />
        </label>
        <label className={styles.fieldLabel} htmlFor="last_name">
          Last name
          <input
            id="last_name"
            name="last_name"
            type="text"
            className={styles.textInput}
            defaultValue={lastName}
            maxLength={60}
            autoComplete="family-name"
          />
        </label>
      </div>
      <div className={styles.formActions}>
        <Button type="submit" variant="primary" disabled={namePending}>
          {namePending ? 'Saving…' : 'Save name'}
        </Button>
      </div>
    </form>
  );

  if (embedded) return form;

  return (
    <section id="account-profile" className={styles.panel} aria-labelledby="profile-heading">
      <header className={styles.panelHeader}>
        <h3 id="profile-heading" className={styles.panelTitle}>
          Profile
        </h3>
        <p className={styles.panelLead}>
          Name shown to teammates on the schedule and team directory.
        </p>
      </header>
      {form}
    </section>
  );
}

export function AccountAppearancePanel() {
  return (
    <section id="account-appearance" className={styles.panel} aria-labelledby="appearance-heading">
      <header className={styles.panelHeader}>
        <h3 id="appearance-heading" className={styles.panelTitle}>
          Appearance
        </h3>
        <p className={styles.panelLead}>Light, dark, or match your device.</p>
      </header>
      <ThemeToggle />
    </section>
  );
}
