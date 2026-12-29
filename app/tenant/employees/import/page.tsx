import Link from 'next/link';
import { PageHeader } from '@/components/portal/PageHeader';
import { Card } from '@/components/ui/Card';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { createAdminClient } from '@/lib/supabase/server';
import { canImportTenantEmployees } from '@/lib/tenant/employeeImport/access';
import { resolveMembershipPermissions } from '@/lib/tenant/resolveMembershipPermissions';
import { EmployeeImportWizard } from './EmployeeImportWizard';
import styles from './import.module.scss';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export default async function TenantEmployeeImportPage() {
  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug ?? '', '/employees/import');
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  const canImport = canImportTenantEmployees(membership.role, permissions);

  return (
    <>
      <PageHeader
        title="Import employees"
        description="Upload a team CSV, or take cleaner names from a schedule export. Preview the file before invites go out."
        breadcrumbs={[{ label: 'Team', href: '/employees' }, { label: 'Import' }]}
        actions={
          <Link href="/employees" className={styles.backLink}>
            ← Back to team
          </Link>
        }
      />
      {canImport ? (
        <Card
          title="Employee CSV"
          description="Invites use the existing field-employee invite. Role columns are ignored. Re-uploading the same file sends no new invites."
        >
          <EmployeeImportWizard tenantSlug={membership.tenantSlug} />
        </Card>
      ) : (
        <Card title="Import unavailable">
          <p>Only an owner or admin who can invite team members can import employees.</p>
        </Card>
      )}
    </>
  );
}
