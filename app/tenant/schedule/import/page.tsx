import Link from 'next/link';
import { PageHeader } from '@/components/portal/PageHeader';
import { Card } from '@/components/ui/Card';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { createAdminClient } from '@/lib/supabase/server';
import { canImportTenantSchedule } from '@/lib/tenant/scheduleImport/access';
import { resolveMembershipPermissions } from '@/lib/tenant/resolveMembershipPermissions';
import { ScheduleImportWizard } from './ScheduleImportWizard';
import styles from './import.module.scss';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export default async function TenantScheduleImportPage() {
  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug ?? '', '/schedule/import');
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  const canImport = canImportTenantSchedule(membership.role, permissions);

  return (
    <>
      <PageHeader
        title="Import schedule"
        description="Upload upcoming visits or recurring jobs for customers already in this workspace. Preview the file before anything is saved."
        breadcrumbs={[{ label: 'Schedule', href: '/schedule' }, { label: 'Import' }]}
        actions={
          <Link href="/schedule" className={styles.backLink}>
            ← Back to schedule
          </Link>
        }
      />
      {canImport ? (
        <Card
          title="Schedule CSV"
          description="Import does not send email, text messages, or webhooks. Customers and service addresses are matched, not created."
        >
          <ScheduleImportWizard tenantSlug={membership.tenantSlug} />
          <p>
            Import <Link href="/settings/services/import">services and prices</Link> first so job
            type names can supply default durations. After visits are imported,{' '}
            <Link href="/employees/import">import employees</Link> and{' '}
            <Link href="/employees/import/assign">assign imported visits</Link>. Open quotes and
            unpaid invoices can be imported from <Link href="/quotes/import">Quotes</Link> and{' '}
            <Link href="/billing/invoices/import">Invoices</Link>.
          </p>
        </Card>
      ) : (
        <Card title="Import unavailable">
          <p>Only an owner or admin who can manage the schedule and customers can import a CSV.</p>
        </Card>
      )}
    </>
  );
}
