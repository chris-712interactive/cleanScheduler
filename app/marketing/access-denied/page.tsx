import Link from 'next/link';
import { headers } from 'next/headers';
import { Card } from '@/components/ui/Card';
import { Container } from '@/components/layout/Container';
import { NOINDEX_PAGE_METADATA } from '@/lib/marketing/marketingPageMetadata';
import { getPortalContext } from '@/lib/portal';
import { getAuthContext } from '@/lib/auth/session';
import { resolvePostLoginDestinationForUser } from '@/lib/auth/resolvePostLoginDestination';
import { SignOutButton } from '@/components/auth/SignOutButton';
import { FieldOfflineAccessDeniedCleanup } from '@/components/schedule/FieldOfflineAccessDeniedCleanup';
import styles from './access-denied.module.scss';

export const metadata = NOINDEX_PAGE_METADATA;

interface AccessDeniedPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function firstParam(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

function getOriginFromHeaders(h: Headers): string {
  const forwardedProto = h.get('x-forwarded-proto');
  const host = h.get('x-forwarded-host') ?? h.get('host');
  const protocol = forwardedProto ?? 'http';
  if (!host) return 'http://lvh.me:3000';
  return `${protocol}://${host}`;
}

const COPY: Record<string, { title: string; description: string }> = {
  membership: {
    title: 'No access to this workspace',
    description:
      'You are signed in, but this account is not a member of this organization on Clean Scheduler. Ask an owner to invite you, or open the workspace you belong to.',
  },
  membership_inactive: {
    title: 'Workspace access deactivated',
    description:
      'Your membership in this organization was deactivated by an administrator. Contact the workspace owner if you believe this is an error.',
  },
  unknown_tenant: {
    title: 'Organization not found',
    description:
      'This subdomain does not match an active organization. Check the URL or contact support.',
  },
  forbidden: {
    title: 'Portal unavailable',
    description:
      'Your account does not have permission to use this portal. Open the portal that matches your account, or sign out and try another account.',
  },
  tenant_config: {
    title: 'Setup incomplete',
    description:
      'This portal URL is missing tenant context. Contact support if this keeps happening.',
  },
  billing_suspended: {
    title: 'Subscription ended',
    description:
      'This workspace is paused because the trial or subscription ended without an active payment method. A workspace owner can subscribe from Workspace billing, or start a new workspace from the marketing site.',
  },
  workspace_suspended: {
    title: 'Workspace suspended',
    description:
      'This workspace has been suspended by Clean Scheduler for review. Contact support if you believe this is an error.',
  },
  no_customer_profile: {
    title: 'Customer profile not linked',
    description:
      'Your login is not linked to a customer record yet. Ask your cleaning provider to connect your account, or sign in with the email they have on file.',
  },
};

const DEFAULT_COPY = {
  title: 'Access denied',
  description: 'You cannot open this page with your current account.',
};

export default async function AccessDeniedPage({ searchParams }: AccessDeniedPageProps) {
  const params = await searchParams;
  const reason = firstParam(params.reason)?.trim().toLowerCase() ?? '';
  const copy = COPY[reason] ?? DEFAULT_COPY;

  const { tenantSlug } = await getPortalContext();
  const auth = await getAuthContext();

  let recovery: { url: string; ctaLabel: string } | null = null;
  if (auth) {
    const h = await headers();
    const destination = await resolvePostLoginDestinationForUser({
      user: auth.user,
      nextPath: '/',
      currentOrigin: getOriginFromHeaders(h),
    });
    if (destination.kind !== 'home') {
      recovery = { url: destination.url, ctaLabel: destination.ctaLabel };
    }
  }

  return (
    <main className={styles.page}>
      {tenantSlug ? <FieldOfflineAccessDeniedCleanup tenantSlug={tenantSlug} /> : null}
      <Container size="sm">
        <Card title={copy.title} description={copy.description}>
          {tenantSlug ? (
            <p className={styles.meta}>
              Workspace: <strong>{tenantSlug}</strong>
            </p>
          ) : null}
          {auth?.user.email ? (
            <p className={styles.meta}>Signed in as {auth.user.email}</p>
          ) : (
            <p className={styles.meta}>You are not signed in.</p>
          )}
          <div className={styles.actions}>
            {recovery ? (
              <Link href={recovery.url} className={styles.primaryButton}>
                {recovery.ctaLabel}
              </Link>
            ) : null}
            {auth ? (
              <SignOutButton
                buttonClassName={recovery ? styles.linkButton : styles.primaryButton}
              />
            ) : null}
            <Link href="/sign-in" className={auth ? styles.linkButton : styles.primaryButton}>
              Sign in
            </Link>
            <Link href="/" className={styles.linkButton}>
              Home
            </Link>
            {tenantSlug && reason === 'billing_suspended' ? (
              <Link href="/billing" className={styles.primaryButton}>
                Workspace billing
              </Link>
            ) : null}
          </div>
        </Card>
      </Container>
    </main>
  );
}
