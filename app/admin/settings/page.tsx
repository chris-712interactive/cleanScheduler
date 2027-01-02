import { PageHeader } from '@/components/portal/PageHeader';
import { Card } from '@/components/ui/Card';
import { Stack } from '@/components/layout/Stack';
import { ThemeToggle } from '@/components/theme/ThemeToggle';
import { SignOutButton } from '@/components/auth/SignOutButton';
import { MfaSettingsPanel } from '@/components/auth/MfaSettingsPanel';
import { PasskeySettingsPanel } from '@/components/auth/PasskeySettingsPanel';
import { FeedbackToasts } from '@/components/ui/FeedbackToast';
import { requirePortalAccess } from '@/lib/auth/portalAccess';
import { isPlatformAdminRole } from '@/lib/auth/platformRoles';
import { getMfaStatus } from '@/lib/auth/mfa';
import { listPendingPlatformSalesInvites } from '@/lib/admin/platformSalesInvites';
import { getAuthContext } from '@/lib/auth/session';
import { createAdminClient } from '@/lib/supabase/server';
import { InviteSalesForm, PendingSalesInvites } from './InviteSalesForm';
import styles from './settings.module.scss';

export const dynamic = 'force-dynamic';

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function AdminSettingsPage({ searchParams }: PageProps) {
  const auth = await requirePortalAccess('admin', '/settings', { mfaMode: 'page' });
  const current = await getAuthContext();
  const email = current?.user.email?.trim() || '—';
  const sp = await searchParams;
  const err = typeof sp.error === 'string' ? sp.error : undefined;
  const notice = typeof sp.notice === 'string' ? sp.notice : undefined;
  const mfaRequired = sp.mfa === 'required';
  const canInvite = isPlatformAdminRole(auth.claims.appRole);
  const mfa = await getMfaStatus();
  const pending =
    canInvite && mfa.enrolled && mfa.verifiedThisSession
      ? await listPendingPlatformSalesInvites(createAdminClient())
      : { invites: [], error: null };

  return (
    <>
      <PageHeader title="Settings" description="Account preferences and session controls." />

      <Stack gap={6}>
        <FeedbackToasts
          messages={[
            err ? { title: err, variant: 'danger' } : null,
            notice ? { title: notice, variant: 'success' } : null,
            mfaRequired
              ? {
                  title: 'Two-factor authentication is required for admin and sales access.',
                  variant: 'danger',
                }
              : null,
          ]}
        />
        <Card title="Appearance" description="Light, dark, or match your system.">
          <div className={styles.themeRow}>
            <span className={styles.label}>Theme</span>
            <ThemeToggle />
          </div>
        </Card>

        <Card title="Account" description="Signed-in platform user.">
          <p className={styles.muted}>{email}</p>
          <SignOutButton variant="settings" />
        </Card>

        <Card
          title="Passkeys"
          description="Sign in with Face ID, a fingerprint, or a device PIN instead of a password."
        >
          <PasskeySettingsPanel />
        </Card>

        <Card title="Two-factor authentication" description="Required for admin and sales access.">
          <MfaSettingsPanel />
        </Card>

        {canInvite && mfa.enrolled && mfa.verifiedThisSession ? (
          <>
            <Card
              title="Invite sales"
              description="Creates a sales closer account. They can use Outreach and Pipeline only — not fraud, tenants, or accounting."
            >
              <InviteSalesForm />
            </Card>
            <Card
              title="Pending invites"
              description="Resend or revoke a sales invite that is still open."
            >
              {pending.error ? <p className={styles.error}>{pending.error}</p> : null}
              <PendingSalesInvites invites={pending.invites} />
            </Card>
          </>
        ) : null}
      </Stack>
    </>
  );
}
