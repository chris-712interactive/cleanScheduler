'use client';

import { useActionState, useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import { UpgradeOrAddOnModal } from '@/components/billing/UpgradeOrAddOnModal';
import { sendEmployeeInviteAction, type EmployeeInviteFormState } from './employeeInviteActions';
import type { TenantRole } from '@/lib/auth/types';
import styles from './employees.module.scss';

const initial: EmployeeInviteFormState = {};

export interface InviteRoleOption {
  id: string;
  name: string;
  slug: string;
  baseRole: TenantRole;
  isSystem: boolean;
}

function roleLabel(option: InviteRoleOption): string {
  if (!option.isSystem) return `${option.name} (custom)`;
  if (option.slug === 'office-staff') {
    return 'Office staff — schedule, customers, quotes, invoices, messages, and leads';
  }
  if (option.baseRole === 'admin') return 'Admin — billing, settings, and team management';
  if (option.baseRole === 'employee') {
    return 'Field employee — assigned schedule, check-in, and job completion';
  }
  if (option.baseRole === 'viewer') return 'Viewer — read-only access';
  return option.name;
}

export function EmployeeInviteForm({
  tenantSlug,
  roleOptions,
  emailReady,
}: {
  tenantSlug: string;
  roleOptions: InviteRoleOption[];
  emailReady: boolean;
}) {
  const [state, action, pending] = useActionState(sendEmployeeInviteAction, initial);
  useFeedbackToast({
    error: state.limitExceeded ? null : state.error,
    success: state.success,
    pending,
  });
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (state.limitExceeded) {
      setUpgradeOpen(true);
    }
  }, [state.limitExceeded]);

  if (roleOptions.length === 0) {
    return <p className={styles.muted}>Only workspace owners and admins can send invites.</p>;
  }

  return (
    <div className={styles.inviteBlock}>
      <UpgradeOrAddOnModal
        open={upgradeOpen}
        title="Team seat limit reached"
        message={
          state.error ??
          'Your workspace has reached its team seat limit. Upgrade your plan to invite more members.'
        }
        onClose={() => setUpgradeOpen(false)}
      />
      <form action={action} className={styles.inviteForm}>
        <input type="hidden" name="tenant_slug" value={tenantSlug} />
        <label className={styles.field}>
          <span>Work email</span>
          <input name="email" type="email" className={styles.input} required autoComplete="off" />
        </label>
        <label className={styles.field}>
          <span>Permission level</span>
          <select name="invited_role_id" className={styles.select} required defaultValue="">
            <option value="" disabled>
              Select…
            </option>
            {roleOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {roleLabel(option)}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? 'Sending…' : 'Email invite'}
        </Button>
      </form>
      {state.inviteUrl ? (
        <div className={styles.inviteLinkBox}>
          <p className={styles.muted}>
            {state.emailSuppressed
              ? 'Invite created, email suppressed in this environment — share this invite link:'
              : 'Share this invite link if the email does not arrive:'}
          </p>
          <code className={styles.inviteLinkValue}>{state.inviteUrl}</code>
          <Button
            type="button"
            variant="secondary"
            onClick={async () => {
              await navigator.clipboard.writeText(state.inviteUrl ?? '');
              setCopied(true);
            }}
          >
            {copied ? 'Copied' : 'Copy invite link'}
          </Button>
        </div>
      ) : null}
      {!emailReady ? (
        <p className={styles.muted}>
          Email is not configured on this server. The invite is still created so you can copy the
          link.
        </p>
      ) : (
        <p className={styles.muted}>
          Sends a 7-day link to create a password on the main site, then opens their workspace at{' '}
          <strong>{tenantSlug}</strong>.
        </p>
      )}
    </div>
  );
}
