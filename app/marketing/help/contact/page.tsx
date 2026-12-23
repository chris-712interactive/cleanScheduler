import Link from 'next/link';
import { Container } from '@/components/layout/Container';
import { PageHeader } from '@/components/portal/PageHeader';
import { LEGAL_CONTACT_EMAIL } from '@/lib/legal/site';
import { buildHelpPageMetadata } from '@/lib/help/metadata';
import { helpContactSupportLinks } from '@/lib/help/contactSupportLinks';
import { getAuthContext } from '@/lib/auth/session';
import { createAdminClient } from '@/lib/supabase/server';
import type { TenantRole } from '@/lib/auth/types';
import styles from '@/components/marketing/help/help.module.scss';

export const dynamic = 'force-dynamic';

export const metadata = buildHelpPageMetadata({
  path: '/help/contact',
  title: 'Contact Support',
  description: 'How to reach Clean Scheduler sales, support, and legal teams.',
});

async function loadSignedInSupportLinks() {
  const auth = await getAuthContext();
  if (!auth?.user.id) return [];

  const admin = createAdminClient();
  const { data, error } = await admin
    .from('tenant_memberships')
    .select('role, tenants:tenants!inner ( slug, name )')
    .eq('user_id', auth.user.id)
    .eq('is_active', true);
  if (error || !data) return [];

  return helpContactSupportLinks(
    data.flatMap((row) => {
      const tenants = row.tenants as
        { slug: string; name: string } | { slug: string; name: string }[] | null;
      const tenant = Array.isArray(tenants) ? tenants[0] : tenants;
      if (!tenant?.slug) return [];
      return [{ slug: tenant.slug, name: tenant.name, role: row.role as TenantRole }];
    }),
  );
}

export default async function HelpContactPage() {
  const supportLinks = await loadSignedInSupportLinks();

  return (
    <main className={styles.page}>
      <Container size="md">
        <PageHeader
          title="Contact support"
          description="Choose the right channel based on what you need help with."
          backHref="/help"
          backLabel="Help Center"
          breadcrumbs={[{ label: 'Help', href: '/help' }, { label: 'Contact' }]}
        />

        <ul className={styles.contactList}>
          <li>
            <strong>Sales and demos:</strong> Use our <Link href="/contact">contact form</Link> for
            pricing questions, product demos, and partnership inquiries.
          </li>
          <li>
            <strong>Product support:</strong> Workspace owners and admins open tickets from Contact
            support in workspace settings
            {supportLinks.length > 0 ? (
              <>
                {': '}
                {supportLinks.map((link, index) => (
                  <span key={link.href}>
                    {index > 0 ? ', ' : ''}
                    <a href={link.href}>{link.label}</a>
                  </span>
                ))}
                .
              </>
            ) : (
              <>
                . <Link href="/sign-in">Sign in</Link> to your workspace, then open Settings and
                Contact support. You can also email{' '}
                <a href="mailto:support@cleanscheduler.com">support@cleanscheduler.com</a> for
                account and platform help.
              </>
            )}
          </li>
          <li>
            <strong>Legal and privacy:</strong> Email{' '}
            <a href={`mailto:${LEGAL_CONTACT_EMAIL}`}>{LEGAL_CONTACT_EMAIL}</a> for privacy, data,
            and legal requests.
          </li>
          <li>
            <strong>SMS program help:</strong> Reply <strong>HELP</strong> to any message, or review
            our <Link href="/sms-terms">SMS terms</Link> and{' '}
            <Link href="/help/tcr">TCR documentation</Link>.
          </li>
          <li>
            <strong>End-customer service issues:</strong> Contact your cleaning service provider
            directly. They manage your bookings, invoices, and portal access.
          </li>
        </ul>
      </Container>
    </main>
  );
}
