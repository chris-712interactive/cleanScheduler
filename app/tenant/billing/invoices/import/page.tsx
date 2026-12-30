import Link from 'next/link';
import { PageHeader } from '@/components/portal/PageHeader';
import { Card } from '@/components/ui/Card';
import { BillingImportWizard } from '@/components/tenant/BillingImportWizard';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { createAdminClient } from '@/lib/supabase/server';
import { canImportTenantInvoices } from '@/lib/tenant/billingImport/access';
import { resolveMembershipPermissions } from '@/lib/tenant/resolveMembershipPermissions';
import styles from '@/app/tenant/settings/services/import/import.module.scss';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export default async function TenantInvoiceImportPage() {
  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug ?? '', '/billing/invoices/import');
  const permissions = await resolveMembershipPermissions(createAdminClient(), membership);
  const canImport = canImportTenantInvoices(membership.role, permissions);

  return (
    <>
      <PageHeader
        title="Import invoices"
        description="Upload unpaid invoices for customers already in this workspace. Preview every row before anything is saved."
        breadcrumbs={[{ label: 'Invoices', href: '/billing/invoices' }, { label: 'Import' }]}
        actions={
          <Link href="/billing/invoices" className={styles.backLink}>
            ← Back to invoices
          </Link>
        }
      />
      {canImport ? (
        <Card
          title="Invoices CSV"
          description="Import does not send email, text messages, or webhooks. Customers can pay the remaining balance. Imported invoices stay out of QuickBooks."
        >
          <BillingImportWizard tenantSlug={membership.tenantSlug} kind="invoice" />
          <p>
            <Link href="/customers/import">Import customers</Link>
            {' · '}
            <Link href="/quotes/import">Import quotes</Link>
          </p>
        </Card>
      ) : (
        <Card title="Import unavailable">
          <p>Only an owner or admin with billing and customer access can import invoices.</p>
        </Card>
      )}
    </>
  );
}
