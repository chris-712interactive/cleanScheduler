import Link from 'next/link';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { Card } from '@/components/ui/Card';
import { Container } from '@/components/layout/Container';
import { MarketingFooter } from '@/components/marketing/MarketingFooter';
import { MarketingLogo } from '@/components/marketing/MarketingLogo';
import { publicEnv } from '@/lib/env';
import { NOINDEX_PAGE_METADATA } from '@/lib/marketing/marketingPageMetadata';
import { isOutboundSuppressed } from '@/lib/outbound/suppression';
import { getPortalContext } from '@/lib/portal';
import { inferPortalFromHost } from '@/lib/portal/inferPortalFromHost';
import { ForgotPasswordForm } from './ForgotPasswordForm';
import styles from '../sign-in/sign-in.module.scss';

export const metadata: Metadata = {
  ...NOINDEX_PAGE_METADATA,
  title: 'Reset your password',
};

export default async function ForgotPasswordPage() {
  const outboundSuppressed = isOutboundSuppressed();
  const portal = await getPortalContext();
  const host = (await headers()).get('host');
  const inferredHost = inferPortalFromHost(host, publicEnv.NEXT_PUBLIC_APP_DOMAIN);
  const showMarketingFooter = inferredHost.kind === 'marketing' && !portal.whiteLabelHostname;

  return (
    <>
      <main className={styles.page}>
        <Container size="sm">
          <div className={styles.brandBar}>
            <MarketingLogo href={showMarketingFooter ? '/' : undefined} />
          </div>
          <Card
            title="Reset your password"
            description={
              outboundSuppressed
                ? 'Password reset email is turned off on this server. No message will be sent.'
                : 'Enter the email on your account. Supabase sends the reset link.'
            }
          >
            <ForgotPasswordForm outboundSuppressed={outboundSuppressed} />
            <p className={styles.helpText}>
              Remember your password? <Link href="/sign-in">Sign in</Link>
            </p>
          </Card>
        </Container>
      </main>
      {showMarketingFooter ? <MarketingFooter /> : null}
    </>
  );
}
