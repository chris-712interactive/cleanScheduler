import { redirect } from 'next/navigation';
import { PageHeader } from '@/components/portal/PageHeader';
import { FeatureUpgradePanel } from '@/components/billing/FeatureUpgradePanel';
import { PausedRoutingMessage } from '@/components/billing/PausedRoutingMessage';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { createAdminClient } from '@/lib/supabase/server';
import { readSavedCrewsGate } from '@/lib/crews/savedCrewGate';
import { SAVED_CREWS_UNAVAILABLE } from '@/lib/crews/savedCrews';
import { loadSavedCrewWorkspace } from '@/lib/crews/loadSavedCrews';
import { canManageTeamInvitesAndRoles } from '@/lib/tenant/employeePermissions';
import { isFieldEmployeeRole } from '@/lib/tenant/fieldEmployeeAccess';
import { SavedCrewsPanel } from './SavedCrewsPanel';
import styles from './crews-settings.module.scss';

export const dynamic = 'force-dynamic';

export default async function SavedCrewsSettingsPage() {
  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug, '/settings/crews');
  if (isFieldEmployeeRole(membership.role)) {
    redirect('/schedule');
  }

  const admin = createAdminClient();
  const gate = await readSavedCrewsGate(admin, membership.tenantId);
  if (!gate.enabled) {
    return (
      <>
        <PageHeader
          title="Saved crews"
          titleHint="Name a crew and assign those people to a visit."
          backHref="/settings"
          backLabel="Settings"
        />
        {gate.plan === 'subscription_paused' ? (
          <p className={styles.notice} role="status">
            <PausedRoutingMessage message={gate.message} />
          </p>
        ) : (
          <FeatureUpgradePanel
            title="Saved crews are on Business and Pro"
            description={gate.message}
          />
        )}
      </>
    );
  }

  const loaded = await loadSavedCrewWorkspace(admin, membership.tenantId);
  const canEdit = canManageTeamInvitesAndRoles(membership.role);

  return (
    <>
      <PageHeader
        title="Saved crews"
        titleHint="Name a crew and assign those people to a visit."
        backHref="/settings"
        backLabel="Settings"
      />
      {loaded.missing ? (
        <p className={styles.notice} role="status">
          {SAVED_CREWS_UNAVAILABLE}
        </p>
      ) : (
        <SavedCrewsPanel
          tenantSlug={membership.tenantSlug}
          canEdit={canEdit}
          crews={loaded.crews}
          people={loaded.people}
        />
      )}
    </>
  );
}
