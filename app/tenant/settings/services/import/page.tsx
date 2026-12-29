import Link from 'next/link';
import { PageHeader } from '@/components/portal/PageHeader';
import { Card } from '@/components/ui/Card';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { canImportTenantServices } from '@/lib/tenant/serviceImport/access';
import { createAdminClient } from '@/lib/supabase/server';
import { loadTenantServiceSegment } from '@/lib/tenant/loadTenantServiceSegment';
import { capabilitiesForSegment, defaultPropertyKind } from '@/lib/tenant/serviceSegment';
import { ServiceImportWizard } from './ServiceImportWizard';
import styles from './import.module.scss';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export default async function TenantServiceImportPage() {
  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug ?? '', '/settings/services/import');
  const canImport = canImportTenantServices(membership.role);
  const admin = createAdminClient();
  const capabilities = capabilitiesForSegment(
    await loadTenantServiceSegment(admin, membership.tenantId),
  );

  return (
    <>
      <PageHeader
        title="Import services"
        description="Upload a Jobber, Housecall Pro, or spreadsheet price list. Preview every row before anything is saved."
        breadcrumbs={[{ label: 'Job types', href: '/settings/services' }, { label: 'Import' }]}
        actions={
          <Link href="/settings/services" className={styles.backLink}>
            ← Back to job types
          </Link>
        }
      />
      {canImport ? (
        <Card
          title="Services CSV"
          description="Import does not send email, text messages, or webhooks. Booking offers stay inactive until you publish them."
        >
          <ServiceImportWizard
            tenantSlug={membership.tenantSlug}
            defaultPropertyKind={defaultPropertyKind(capabilities)}
            propertyKinds={capabilities.propertyKinds}
          />
        </Card>
      ) : (
        <Card title="Import unavailable">
          <p>Only an owner or admin can import services and prices.</p>
        </Card>
      )}
    </>
  );
}
