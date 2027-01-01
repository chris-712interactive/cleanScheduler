import { PageHeader } from '@/components/portal/PageHeader';
import { Stack } from '@/components/layout/Stack';
import { FeatureUpgradePanel } from '@/components/billing/FeatureUpgradePanel';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { createAdminClient } from '@/lib/supabase/server';
import {
  getEntitlementsForPlan,
  isFeatureEnabled,
  resolveTenantEntitlementPlan,
} from '@/lib/billing/entitlements';
import {
  canUsePaidSubscriptionFeatures,
  type TenantBillingStatus,
} from '@/lib/billing/tenantSubscriptionAccess';
import { countActiveIntegrations } from '@/lib/integrations/integrationLimits';
import { canManageTeamInvitesAndRoles } from '@/lib/tenant/employeePermissions';
import { getPublicOrigin } from '@/lib/portal/publicOrigin';
import { loadQuickBooksSyncAccess } from '@/lib/quickbooks/access';
import { readQuickBooksEnv } from '@/lib/quickbooks/config';
import { canConnectQuickBooks, canReviewQuickBooksSync } from '@/lib/quickbooks/roles';
import { loadQuickBooksConnection } from '@/lib/quickbooks/runner';
import { queryWithOptionalColumn } from '@/lib/supabase/optionalColumn';
import { IntegrationsPanel } from './IntegrationsPanel';
import { QuickBooksPanel, quickBooksNotice } from './QuickBooksPanel';
import styles from './integrations-settings.module.scss';

export const dynamic = 'force-dynamic';

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function TenantIntegrationsSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug, '/settings/integrations');
  const query = await searchParams;
  const canEdit = canManageTeamInvitesAndRoles(membership.role);
  const admin = createAdminClient();

  const [{ data: billing }, tier, quickBooksAccess, { data: tenantRow }] = await Promise.all([
    admin
      .from('tenant_billing_accounts')
      .select('status')
      .eq('tenant_id', membership.tenantId)
      .maybeSingle(),
    resolveTenantEntitlementPlan(admin, membership.tenantId),
    loadQuickBooksSyncAccess(admin, membership.tenantId),
    admin.from('tenants').select('timezone').eq('id', membership.tenantId).maybeSingle(),
  ]);
  const tenantTimezone = tenantRow?.timezone?.trim() || 'America/New_York';

  const apiTierEnabled = isFeatureEnabled(tier, 'fullApiWebhooks');
  const quickBooksEntitled = quickBooksAccess.allowed;
  const quickBooksEnv = readQuickBooksEnv();
  const quickBooksConnection = quickBooksEntitled
    ? await loadQuickBooksConnection(admin, membership.tenantId)
    : { view: null, missing: false };
  const billingStatus = (billing?.status ?? 'trialing') as TenantBillingStatus;
  const apiPaid = canUsePaidSubscriptionFeatures(billingStatus);
  const integrationsAllowed = apiTierEnabled && apiPaid;
  const integrationLimit = getEntitlementsForPlan(tier).limits.includedIntegrations;
  const integrationUsed = integrationsAllowed
    ? await countActiveIntegrations(admin, membership.tenantId)
    : 0;

  const apiKeys = integrationsAllowed
    ? (
        await queryWithOptionalColumn<{
          id: string;
          name: string;
          key_prefix: string;
          last_used_at: string | null;
          created_at: string;
          allow_writes: boolean | null;
        }>({
          column: 'allow_writes',
          select: 'id, name, key_prefix, last_used_at, created_at, allow_writes',
          run: (selectSql) =>
            admin
              .from('tenant_api_keys')
              .select(selectSql)
              .eq('tenant_id', membership.tenantId)
              .is('revoked_at', null)
              .order('created_at', { ascending: false })
              .overrideTypes<
                Array<{
                  id: string;
                  name: string;
                  key_prefix: string;
                  last_used_at: string | null;
                  created_at: string;
                  allow_writes: boolean | null;
                }>,
                { merge: false }
              >(),
        })
      ).rows.map((row) => ({
        ...row,
        allow_writes: row.allow_writes === true,
      }))
    : [];

  const webhookEndpoints = integrationsAllowed
    ? ((
        await admin
          .from('tenant_webhook_endpoints')
          .select('id, url, description, signing_secret_prefix, event_types, enabled, created_at')
          .eq('tenant_id', membership.tenantId)
          .order('created_at', { ascending: false })
      ).data ?? [])
    : [];

  const apiBaseUrl = `${getPublicOrigin(null)}/api/v1`;

  return (
    <>
      <PageHeader
        title="Integrations"
        titleHint="Connect Zapier, custom scripts, or your own backend to Clean Scheduler."
        backHref="/settings"
        backLabel="Settings"
      />

      <Stack gap={6}>
        <QuickBooksPanel
          tenantSlug={membership.tenantSlug}
          entitled={quickBooksEntitled}
          paused={quickBooksAccess.paused}
          configured={quickBooksEnv.status === 'ready'}
          misconfigured={quickBooksEnv.status === 'mismatched'}
          schemaMissing={quickBooksConnection.missing}
          canConnect={canConnectQuickBooks(membership.role)}
          canReview={canReviewQuickBooksSync(membership.role)}
          connection={quickBooksConnection.view}
          notice={quickBooksNotice(one(query.quickbooks), one(query.message))}
        />
        {!apiTierEnabled ? (
          <FeatureUpgradePanel
            title="Upgrade to unlock API & webhooks"
            description="Pro includes a REST API, outbound webhooks, and up to 20 integration connections. API keys start read-only."
          />
        ) : !apiPaid ? (
          <p className={styles.bannerWarning} role="status">
            API keys and webhooks are included with Pro after you subscribe. Add a payment method
            from Workspace billing to create connections during your trial.
          </p>
        ) : null}

        {integrationsAllowed ? (
          <IntegrationsPanel
            tenantSlug={membership.tenantSlug}
            canEdit={canEdit}
            apiBaseUrl={apiBaseUrl}
            integrationLimit={integrationLimit}
            integrationUsed={integrationUsed}
            apiKeys={apiKeys}
            webhookEndpoints={webhookEndpoints}
            tenantTimezone={tenantTimezone}
          />
        ) : (
          <div className={styles.settingsSection}>
            <header className={styles.sectionHeader}>
              <h2 className={styles.sectionTitle}>What you get with Pro</h2>
              <p className={styles.sectionLead}>
                Once unlocked, you can create API keys to read workspace data, turn on writes for a
                key, and add webhooks to receive automatic updates when quotes, visits, or invoices
                change.
              </p>
            </header>
            <div className={styles.dataGrid}>
              {['Customers', 'Quotes', 'Visits', 'Invoices'].map((label) => (
                <div key={label} className={styles.dataTile}>
                  {label}
                </div>
              ))}
            </div>
            <p className={styles.lockedEndpoints}>
              Available API paths: <code>/api/v1/customers</code>, <code>/api/v1/quotes</code>,{' '}
              <code>/api/v1/visits</code>, <code>/api/v1/invoices</code>.
            </p>
          </div>
        )}
      </Stack>
    </>
  );
}
