import Link from 'next/link';
import { PageHeader } from '@/components/portal/PageHeader';
import { Card } from '@/components/ui/Card';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { createAdminClient } from '@/lib/supabase/server';
import { canAssignImportedVisits } from '@/lib/tenant/employeeImport/access';
import { resolveMembershipPermissions } from '@/lib/tenant/resolveMembershipPermissions';
import { ImportedVisitAssignWizard } from './ImportedVisitAssignWizard';
import styles from '../import.module.scss';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export default async function TenantImportedVisitAssignPage() {
  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug ?? '', '/employees/import/assign');
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  const canAssign = canAssignImportedVisits(membership.role, permissions);

  return (
    <>
      <PageHeader
        title="Assign imported visits"
        description="Match each imported cleaner value once. Future visits with nobody assigned can be filled. Existing assignments stay as they are."
        breadcrumbs={[
          { label: 'Team', href: '/employees' },
          { label: 'Import', href: '/employees/import' },
          { label: 'Assign' },
        ]}
        actions={
          <Link href="/employees/import" className={styles.backLink}>
            ← Back to import
          </Link>
        }
      />
      {canAssign ? (
        <Card
          title="Cleaner matches"
          description="Assignment does not send email, text messages, or webhooks. Invited cleaners are assigned when they accept."
        >
          <ImportedVisitAssignWizard tenantSlug={membership.tenantSlug} />
        </Card>
      ) : (
        <Card title="Assignment unavailable">
          <p>
            Only an owner or admin who can invite team members and manage the schedule can assign
            imported visits.
          </p>
        </Card>
      )}
    </>
  );
}
