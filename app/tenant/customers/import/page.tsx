import Link from 'next/link';
import { PageHeader } from '@/components/portal/PageHeader';
import { Card } from '@/components/ui/Card';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { createAdminClient } from '@/lib/supabase/server';
import { canImportTenantCustomers } from '@/lib/tenant/customerImport/access';
import { resolveMembershipPermissions } from '@/lib/tenant/resolveMembershipPermissions';
import { CustomerImportWizard } from './CustomerImportWizard';
import styles from '../customers.module.scss';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export default async function TenantCustomerImportPage() {
  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug ?? '', '/customers/import');
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  const canImport = canImportTenantCustomers(membership.role, permissions);

  return (
    <>
      <PageHeader
        title="Import customers"
        description="Upload a customer CSV from Jobber, ZenMaid, Housecall Pro, or a spreadsheet you map yourself. Names, contact details, and service addresses are created in this workspace."
        breadcrumbs={[{ label: 'Customers', href: '/customers' }, { label: 'Import' }]}
        actions={
          <Link href="/customers" className={styles.backLink}>
            ← Back to directory
          </Link>
        }
      />
      {canImport ? (
        <Card
          title="Customer CSV"
          description="Preview the file before anything is saved. Import does not send email, text messages, or portal invites."
        >
          <CustomerImportWizard tenantSlug={membership.tenantSlug} />
          <p>
            After customers are in, you can <Link href="/quotes/import">import quotes</Link> and{' '}
            <Link href="/billing/invoices/import">import invoices</Link>.
          </p>
        </Card>
      ) : (
        <Card title="Import unavailable">
          <p>Only an owner or admin who can manage customers can import a CSV.</p>
        </Card>
      )}
    </>
  );
}
