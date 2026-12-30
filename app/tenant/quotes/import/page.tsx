import Link from 'next/link';
import { PageHeader } from '@/components/portal/PageHeader';
import { Card } from '@/components/ui/Card';
import { BillingImportWizard } from '@/components/tenant/BillingImportWizard';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { createAdminClient } from '@/lib/supabase/server';
import { canImportTenantQuotes } from '@/lib/tenant/billingImport/access';
import { resolveMembershipPermissions } from '@/lib/tenant/resolveMembershipPermissions';
import styles from '@/app/tenant/settings/services/import/import.module.scss';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export default async function TenantQuoteImportPage() {
  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug ?? '', '/quotes/import');
  const permissions = await resolveMembershipPermissions(createAdminClient(), membership);
  const canImport = canImportTenantQuotes(membership.role, permissions);

  return (
    <>
      <PageHeader
        title="Import quotes"
        description="Upload open quotes for customers already in this workspace. Preview every row before anything is saved."
        breadcrumbs={[{ label: 'Quotes', href: '/quotes' }, { label: 'Import' }]}
        actions={
          <Link href="/quotes" className={styles.backLink}>
            ← Back to quotes
          </Link>
        }
      />
      {canImport ? (
        <Card
          title="Quotes CSV"
          description="Import does not send email, text messages, or webhooks. Sent quotes appear in the customer portal unless you save them as drafts."
        >
          <BillingImportWizard tenantSlug={membership.tenantSlug} kind="quote" />
          <p>
            <Link href="/customers/import">Import customers</Link>
            {' · '}
            <Link href="/billing/invoices/import">Import invoices</Link>
          </p>
        </Card>
      ) : (
        <Card title="Import unavailable">
          <p>Only an owner or admin with quote and customer access can import quotes.</p>
        </Card>
      )}
    </>
  );
}
