import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Card } from '@/components/ui/Card';
import { Container } from '@/components/layout/Container';
import { sanitizeAuthenticationNext } from '@/lib/auth/allowedRedirectOrigin';
import { signInQueryErrorMessage } from '@/lib/auth/signInQueryError';
import { getAuthContext } from '@/lib/auth/session';
import { getPortalContext } from '@/lib/portal';
import { getPublicOrigin } from '@/lib/portal/publicOrigin';
import { inferPortalFromHost } from '@/lib/portal/inferPortalFromHost';
import { publicEnv } from '@/lib/env';
import {
  CUSTOMER_PORTAL_SIGN_IN_DESCRIPTION,
  CUSTOMER_PORTAL_SIGN_IN_DESCRIPTION_NO_PASSKEY,
  isCustomerPortalSignInHost,
} from '@/lib/auth/customerPortalSignInCopy';
import { headers } from 'next/headers';
import { MarketingFooter } from '@/components/marketing/MarketingFooter';
import { MarketingLogo } from '@/components/marketing/MarketingLogo';
import { SignInForm } from './SignInForm';
import { NOINDEX_PAGE_METADATA } from '@/lib/marketing/marketingPageMetadata';
import styles from './sign-in.module.scss';

export const metadata: Metadata = {
  ...NOINDEX_PAGE_METADATA,
  title: 'Sign in',
};

interface SignInPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function firstParam(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

/** Query values previously sent to /sign-in; they mean "already signed in, wrong role/tenant", not login failures. */
const AUTHORIZATION_QUERY_ERRORS = new Set(['membership', 'forbidden', 'unknown_tenant', 'tenant']);

export default async function SignInPage({ searchParams }: SignInPageProps) {
  const params = await searchParams;
  const nextPath = sanitizeAuthenticationNext(firstParam(params.next));
  const rawError = firstParam(params.error)?.trim();

  const auth = await getAuthContext();
  if (auth && rawError && AUTHORIZATION_QUERY_ERRORS.has(rawError)) {
    const reason = rawError === 'tenant' ? 'tenant_config' : rawError;
    redirect(`/access-denied?reason=${encodeURIComponent(reason)}`);
  }

  const signInUrlError =
    rawError && AUTHORIZATION_QUERY_ERRORS.has(rawError)
      ? undefined
      : signInQueryErrorMessage(rawError);

  const defaultEmail = firstParam(params.email)?.trim().toLowerCase() ?? '';
  const portal = await getPortalContext();
  const showPasskey = !portal.whiteLabelHostname;
  const host = (await headers()).get('host');
  const inferredHost = inferPortalFromHost(host, publicEnv.NEXT_PUBLIC_APP_DOMAIN);
  const customerPortalSignIn = isCustomerPortalSignInHost({
    inferredKind: inferredHost.kind,
    whiteLabelHostname: portal.whiteLabelHostname,
  });
  const showMarketingFooter = inferredHost.kind === 'marketing' && !portal.whiteLabelHostname;
  const marketingHomeHref = showMarketingFooter ? '/' : getPublicOrigin(null);

  return (
    <>
      <main className={styles.page}>
        <Container size="sm">
          <div className={styles.brandBar}>
            <MarketingLogo href={showMarketingFooter ? '/' : undefined} />
          </div>
          <Card
            title="Sign in to Clean Scheduler"
            description={
              customerPortalSignIn
                ? showPasskey
                  ? CUSTOMER_PORTAL_SIGN_IN_DESCRIPTION
                  : CUSTOMER_PORTAL_SIGN_IN_DESCRIPTION_NO_PASSKEY
                : showPasskey
                  ? 'Use your password, a passkey on this device, or Google. We’ll send you to your workspace, customer portal, or admin.'
                  : 'Use your password or Google. We’ll send you to your account.'
            }
          >
            <SignInForm
              nextPath={nextPath}
              urlError={signInUrlError}
              defaultEmail={defaultEmail}
              showPasskey={showPasskey}
              showTrialCta={!customerPortalSignIn}
            />
            <p className={styles.helpText}>
              Need the public site instead?{' '}
              {showMarketingFooter ? (
                <Link href="/">Return to homepage</Link>
              ) : (
                <a href={marketingHomeHref}>Return to homepage</a>
              )}
              .
            </p>
          </Card>
        </Container>
      </main>
      {showMarketingFooter ? <MarketingFooter /> : null}
    </>
  );
}
