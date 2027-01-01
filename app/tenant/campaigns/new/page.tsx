import Link from 'next/link';
import { PageHeader } from '@/components/portal/PageHeader';
import { createAdminClient } from '@/lib/supabase/server';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { isFeatureEnabled, resolveTenantPlanTier } from '@/lib/billing/entitlements';
import { canManageEmailCampaigns, canViewEmailCampaigns } from '@/lib/tenant/campaignPermissions';
import { resolveMembershipPermissions } from '@/lib/tenant/resolveMembershipPermissions';
import { redirect } from 'next/navigation';
import { listCampaignAudienceSegments } from '@/lib/campaigns/campaignAudience';
import { countCampaignAudiencePresets } from '@/lib/campaigns/resolveCampaignAudience';
import { campaignPreviewBrandingFromTenant } from '@/lib/campaigns/campaignPreviewBranding';
import { CAMPAIGN_AUDIENCE_PRESETS } from '@/lib/campaigns/types';
import { DEFAULT_TENANT_TIMEZONE } from '@/lib/datetime/formatInTimeZone';
import { getCustomerPortalOriginForTenant } from '@/lib/portal/customerPortalOrigin';
import { CampaignForm } from '../CampaignForm';
import styles from '../campaigns.module.scss';

export const dynamic = 'force-dynamic';

export default async function NewCampaignPage() {
  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug, '/campaigns/new');
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  const canManage = canManageEmailCampaigns(membership.role, permissions);
  if (!canViewEmailCampaigns(membership.role, permissions)) {
    redirect('/');
  }
  if (!canManage) {
    redirect('/campaigns');
  }
  const tier = await resolveTenantPlanTier(admin, membership.tenantId);

  if (!isFeatureEnabled(tier, 'campaigns')) {
    return (
      <>
        <PageHeader title="New campaign" backHref="/campaigns" backLabel="Campaigns" />
        <div className={styles.upgradePanel}>
          <h2 className={styles.upgradeTitle}>Upgrade to unlock email campaigns</h2>
          <p className={styles.upgradeCopy}>
            Business and Pro plans include promotional email campaigns with performance metrics.
          </p>
          <Link href="/billing" className={styles.upgradeLink}>
            View workspace billing
          </Link>
        </div>
      </>
    );
  }

  const [{ data: tenant }, portalOrigin, audienceCounts, savedSegments] = await Promise.all([
    admin
      .from('tenants')
      .select('name, brand_color, logo_url, address_line1, city, state, postal_code, timezone')
      .eq('id', membership.tenantId)
      .maybeSingle(),
    getCustomerPortalOriginForTenant(admin, membership.tenantId),
    countCampaignAudiencePresets({
      admin,
      tenantId: membership.tenantId,
      presets: CAMPAIGN_AUDIENCE_PRESETS,
    }),
    listCampaignAudienceSegments(admin, membership.tenantId),
  ]);

  const previewBranding = campaignPreviewBrandingFromTenant(
    tenant ?? {
      name: membership.tenantSlug,
      brand_color: null,
      logo_url: null,
      address_line1: null,
      city: null,
      state: null,
      postal_code: null,
    },
    `${portalOrigin}/`,
    { showPlatformMark: !isFeatureEnabled(tier, 'whiteLabelCustomerPortal') },
  );

  return (
    <>
      <PageHeader
        title="New campaign"
        titleHint="Name your campaign, write the email, pick an audience — live preview stays on the right."
        backHref="/campaigns"
        backLabel="Campaigns"
      />

      {!canManage ? (
        <p className={styles.readOnlyNotice} role="status">
          Only owners and admins can create and send campaigns.
        </p>
      ) : null}

      <CampaignForm
        tenantSlug={membership.tenantSlug}
        audienceCounts={audienceCounts}
        savedSegments={savedSegments}
        previewBranding={previewBranding}
        readOnly={!canManage}
        timeZone={tenant?.timezone?.trim() || DEFAULT_TENANT_TIMEZONE}
      />
    </>
  );
}
