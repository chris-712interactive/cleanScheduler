import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { headers } from 'next/headers';
import { Container } from '@/components/layout/Container';
import { PageHeader } from '@/components/portal/PageHeader';
import { sanitizeAuthenticationNext } from '@/lib/auth/allowedRedirectOrigin';
import { getSessionFactors } from '@/lib/auth/sessionFactors';
import {
  parseMfaAllowedMethods,
  sessionUsedPasskey,
  type MfaMethod,
} from '@/lib/auth/tenantAuthPolicy';
import { resolvePostLoginRedirectUrl } from '@/lib/auth/postLoginHandoff';
import { signOutLocalSession } from '@/lib/auth/signOutLocal';
import { createClient } from '@/lib/supabase/server';
import { getAuthContext } from '@/lib/auth/session';
import { getPortalContext } from '@/lib/portal';
import { MfaChallengeForm } from './MfaChallengeForm';
import { NOINDEX_PAGE_METADATA } from '@/lib/marketing/marketingPageMetadata';
import styles from '../sign-in.module.scss';

export const metadata: Metadata = {
  ...NOINDEX_PAGE_METADATA,
  title: 'Two-factor verification',
};

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function getOriginFromHeaders(h: Headers): string {
  const forwardedProto = h.get('x-forwarded-proto');
  const host = h.get('x-forwarded-host') ?? h.get('host');
  const protocol = forwardedProto ?? 'http';
  if (!host) return 'http://lvh.me:3000';
  return `${protocol}://${host}`;
}

export default async function SignInMfaPage({ searchParams }: PageProps) {
  const sp = await searchParams;
  const rawNext = sp.next;
  const nextPath = sanitizeAuthenticationNext(
    typeof rawNext === 'string' ? rawNext : Array.isArray(rawNext) ? rawNext[0] : '/',
  );

  const auth = await getAuthContext();
  if (!auth) {
    redirect(`/sign-in?next=${encodeURIComponent(nextPath)}`);
  }

  const h = await headers();
  const currentOrigin = getOriginFromHeaders(h);

  const rawFactors = sp.factors;
  const factorParam =
    typeof rawFactors === 'string'
      ? rawFactors
      : Array.isArray(rawFactors)
        ? (rawFactors[0] ?? '')
        : '';
  const requested = parseMfaAllowedMethods(
    factorParam
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
  );
  const session = await getSessionFactors();
  const usedPasskey = sessionUsedPasskey(session.amrMethods);
  const portal = await getPortalContext();
  const hidePasskey = Boolean(portal.whiteLabelHostname);
  const requestedMethods: MfaMethod[] =
    requested.length > 0
      ? requested
      : session.authenticatorEnrolled && !session.authenticatorVerifiedThisSession
        ? ['totp']
        : [];
  const methods = hidePasskey
    ? requestedMethods.filter((method) => method !== 'passkey')
    : requestedMethods;

  if (hidePasskey && requestedMethods.includes('passkey') && methods.length === 0 && !usedPasskey) {
    redirect(
      `/sign-in?next=${encodeURIComponent(nextPath)}&error=${encodeURIComponent('Passkeys are not available on this address. Sign in with your password.')}`,
    );
  }

  const satisfied =
    methods.length === 0 ||
    (methods.includes('totp') && session.authenticatorVerifiedThisSession) ||
    (methods.includes('passkey') && usedPasskey);

  if (satisfied) {
    const redirectUrl = await resolvePostLoginRedirectUrl({
      user: auth.user,
      nextPath,
      currentOrigin,
      signOutSourceSession: async () => {
        const supabase = await createClient();
        await signOutLocalSession(supabase.auth);
      },
    });
    redirect(redirectUrl);
  }

  const description = methods.includes('passkey')
    ? methods.includes('totp')
      ? 'Use your authenticator app or confirm with a passkey on this device.'
      : 'Confirm with the passkey on this device. Phones will ask for Face ID, fingerprint, or a PIN.'
    : 'Enter the 6-digit code from your authenticator app.';

  return (
    <main className={styles.page}>
      <Container size="sm">
        <PageHeader title="Two-factor verification" description={description} />
        <MfaChallengeForm nextPath={nextPath} methods={methods} />
        <p className={styles.trialPrompt} style={{ marginTop: 'var(--space-4)' }}>
          <Link href="/sign-in">Back to sign in</Link>
        </p>
      </Container>
    </main>
  );
}
