import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/portal/PageHeader';
import { FeedbackToasts } from '@/components/ui/FeedbackToast';
import { StatusPill } from '@/components/ui/StatusPill';
import { createAdminClient, createTenantPortalDbClient } from '@/lib/supabase/server';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { isFeatureEnabled, resolveTenantPlanTier } from '@/lib/billing/entitlements';
import { canManageEmailCampaigns, canViewEmailCampaigns } from '@/lib/tenant/campaignPermissions';
import { redirect } from 'next/navigation';
import { resolveMembershipPermissions } from '@/lib/tenant/resolveMembershipPermissions';
import {
  listCampaignAudienceSegments,
  loadCampaignAudienceSegment,
} from '@/lib/campaigns/campaignAudience';
import {
  campaignAudienceLabel,
  CAMPAIGN_STATUS_LABEL,
  CAMPAIGN_TEMPLATE_LABEL,
  campaignStatusTone,
  formatCampaignRate,
} from '@/lib/campaigns/campaignDisplay';
import { campaignPreviewBrandingFromTenant } from '@/lib/campaigns/campaignPreviewBranding';
import { countCampaignAudiencePresets } from '@/lib/campaigns/resolveCampaignAudience';
import {
  CAMPAIGN_AUDIENCE_PRESETS,
  isCampaignAudiencePreset,
  type CampaignAudiencePreset,
  type CampaignStatus,
  type CampaignTemplateKey,
} from '@/lib/campaigns/types';
import { DEFAULT_TENANT_TIMEZONE, formatDateTimeInTimeZone } from '@/lib/datetime/formatInTimeZone';
import { isoToLocalDatetimeLocalValue } from '@/lib/datetime/isoToLocalDatetimeLocalValue';
import { getCustomerPortalOriginForTenant } from '@/lib/portal/customerPortalOrigin';
import { CancelScheduledCampaignButton } from '../CancelScheduledCampaignButton';
import { CampaignEmailPreview } from '../CampaignEmailPreview';
import { CampaignForm } from '../CampaignForm';
import { DuplicateCampaignButton } from '../DuplicateCampaignButton';
import { SendCampaignButton } from '../SendCampaignButton';
import styles from '../campaigns.module.scss';

export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    sent?: string;
    saved?: string;
    scheduled?: string;
    cancelled?: string;
    duplicated?: string;
  }>;
}

export default async function CampaignDetailPage({ params, searchParams }: PageProps) {
  const { id } = await params;
  const sp = await searchParams;
  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug, `/campaigns/${id}`);
  const admin = createAdminClient();
  const permissions = await resolveMembershipPermissions(admin, membership);
  const canManage = canManageEmailCampaigns(membership.role, permissions);
  if (!canViewEmailCampaigns(membership.role, permissions)) {
    redirect('/campaigns');
  }
  const tier = await resolveTenantPlanTier(admin, membership.tenantId);
  if (!isFeatureEnabled(tier, 'campaigns')) {
    notFound();
  }

  const supabase = createTenantPortalDbClient();
  const [{ data: campaign, error }, { data: recipients }, { data: tenant }, portalOrigin] =
    await Promise.all([
      supabase
        .from('tenant_email_campaigns')
        .select('*')
        .eq('id', id)
        .eq('tenant_id', membership.tenantId)
        .maybeSingle(),
      supabase
        .from('tenant_email_campaign_recipients')
        .select('email, status, opened_at, clicked_at, sent_at')
        .eq('campaign_id', id)
        .eq('tenant_id', membership.tenantId)
        .order('email', { ascending: true })
        .limit(50),
      admin
        .from('tenants')
        .select('name, brand_color, logo_url, address_line1, city, state, postal_code, timezone')
        .eq('id', membership.tenantId)
        .maybeSingle(),
      getCustomerPortalOriginForTenant(admin, membership.tenantId),
    ]);

  if (error || !campaign) {
    notFound();
  }

  const delivered = campaign.delivered_count || campaign.sent_count || 0;
  const isDraft = campaign.status === 'draft';
  const isScheduled = campaign.status === 'scheduled';
  const canEdit = isDraft || isScheduled;
  const timeZone = tenant?.timezone?.trim() || DEFAULT_TENANT_TIMEZONE;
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

  const audiencePreset = isCampaignAudiencePreset(campaign.audience_preset)
    ? campaign.audience_preset
    : 'all_marketable';
  const [fullAudienceCounts, savedSegments, attachedSegment] = await Promise.all([
    canEdit
      ? countCampaignAudiencePresets({
          admin,
          tenantId: membership.tenantId,
          presets: CAMPAIGN_AUDIENCE_PRESETS,
        })
      : Promise.resolve({} as Record<CampaignAudiencePreset, number>),
    canEdit && canManage
      ? listCampaignAudienceSegments(admin, membership.tenantId)
      : Promise.resolve([]),
    campaign.audience_segment_id
      ? loadCampaignAudienceSegment(admin, membership.tenantId, campaign.audience_segment_id)
      : Promise.resolve(null),
  ]);

  return (
    <>
      <PageHeader
        title={campaign.name}
        titleHint={campaign.subject}
        backHref="/campaigns"
        backLabel="Campaigns"
        actions={
          canManage ? (
            <>
              <DuplicateCampaignButton
                tenantSlug={membership.tenantSlug}
                campaignId={campaign.id}
              />
              {isScheduled ? (
                <CancelScheduledCampaignButton
                  tenantSlug={membership.tenantSlug}
                  campaignId={campaign.id}
                />
              ) : null}
              {isDraft || isScheduled ? (
                <SendCampaignButton tenantSlug={membership.tenantSlug} campaignId={campaign.id} />
              ) : null}
            </>
          ) : undefined
        }
      />

      <FeedbackToasts
        messages={[
          sp?.sent === '1'
            ? {
                title:
                  'Campaign sent. Metrics will update as recipients open and click your email.',
                variant: 'success',
              }
            : null,
          sp?.saved === '1' ? { title: 'Draft saved.', variant: 'success' } : null,
          sp?.scheduled === '1'
            ? { title: 'Campaign scheduled. It sends at the time you chose.', variant: 'success' }
            : null,
          sp?.cancelled === '1'
            ? { title: 'Schedule canceled. This campaign is a draft again.', variant: 'success' }
            : null,
          sp?.duplicated === '1'
            ? { title: 'Campaign duplicated as a new draft.', variant: 'success' }
            : null,
        ]}
      />

      {!canEdit ? (
        <div className={styles.detailGrid}>
          <div className={styles.metricCard}>
            <p className={styles.metricLabel}>Sent</p>
            <p className={styles.metricValue}>{campaign.sent_count}</p>
          </div>
          <div className={styles.metricCard}>
            <p className={styles.metricLabel}>Delivered</p>
            <p className={styles.metricValue}>{campaign.delivered_count || campaign.sent_count}</p>
          </div>
          <div className={styles.metricCard}>
            <p className={styles.metricLabel}>Open rate</p>
            <p className={styles.metricValue}>
              {formatCampaignRate(campaign.opened_count, delivered)}
            </p>
          </div>
          <div className={styles.metricCard}>
            <p className={styles.metricLabel}>Click rate</p>
            <p className={styles.metricValue}>
              {formatCampaignRate(campaign.clicked_count, delivered)}
            </p>
          </div>
        </div>
      ) : null}

      <section className={styles.detailCard}>
        <h2 className={styles.detailCardTitle}>Overview</h2>
        <dl className={styles.detailList}>
          <div className={styles.detailRow}>
            <dt className={styles.detailKey}>Status</dt>
            <dd className={styles.detailValue}>
              <StatusPill tone={campaignStatusTone(campaign.status as CampaignStatus)}>
                {CAMPAIGN_STATUS_LABEL[campaign.status as CampaignStatus]}
              </StatusPill>
            </dd>
          </div>
          <div className={styles.detailRow}>
            <dt className={styles.detailKey}>Template</dt>
            <dd className={styles.detailValue}>
              {
                CAMPAIGN_TEMPLATE_LABEL[
                  campaign.template_key as keyof typeof CAMPAIGN_TEMPLATE_LABEL
                ]
              }
            </dd>
          </div>
          <div className={styles.detailRow}>
            <dt className={styles.detailKey}>Audience</dt>
            <dd className={styles.detailValue}>
              {campaignAudienceLabel({
                preset: audiencePreset,
                segmentName: attachedSegment?.name,
              })}
              {canEdit ? ` (${fullAudienceCounts[audiencePreset] ?? 0} recipients)` : null}
            </dd>
          </div>
          {isScheduled && campaign.scheduled_at ? (
            <div className={styles.detailRow}>
              <dt className={styles.detailKey}>Sends</dt>
              <dd className={styles.detailValue}>
                {formatDateTimeInTimeZone(campaign.scheduled_at, timeZone, {
                  weekday: 'short',
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                })}
              </dd>
            </div>
          ) : null}
          {!canEdit ? (
            <div className={styles.detailRow}>
              <dt className={styles.detailKey}>Recipients</dt>
              <dd className={styles.detailValue}>{campaign.recipient_count}</dd>
            </div>
          ) : null}
        </dl>
      </section>

      {canEdit && canManage ? (
        <CampaignForm
          tenantSlug={membership.tenantSlug}
          audienceCounts={fullAudienceCounts}
          savedSegments={savedSegments}
          previewBranding={previewBranding}
          campaignId={campaign.id}
          timeZone={timeZone}
          scheduledLocal={
            campaign.scheduled_at
              ? isoToLocalDatetimeLocalValue(campaign.scheduled_at, timeZone)
              : ''
          }
          initialValues={{
            name: campaign.name,
            subject: campaign.subject,
            templateKey: campaign.template_key as CampaignTemplateKey,
            bodyText: campaign.body_text,
            bodyHtml: campaign.body_html ?? '',
            audiencePreset,
            audienceSegmentId: campaign.audience_segment_id,
          }}
        />
      ) : (
        <CampaignEmailPreview
          subject={campaign.subject}
          bodyText={campaign.body_text}
          bodyHtml={campaign.body_html ?? ''}
          templateKey={campaign.template_key as CampaignTemplateKey}
          branding={previewBranding}
        />
      )}

      {!canEdit ? (
        <section className={styles.detailCard}>
          <h2 className={styles.detailCardTitle}>Recipients</h2>
          {(recipients ?? []).length === 0 ? (
            <p className={styles.empty}>No recipients yet.</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.directoryTable}>
                <thead>
                  <tr>
                    <th scope="col">Email</th>
                    <th scope="col">Status</th>
                    <th scope="col">Opened</th>
                    <th scope="col">Clicked</th>
                  </tr>
                </thead>
                <tbody>
                  {(recipients ?? []).map((row) => (
                    <tr key={row.email}>
                      <td>{row.email}</td>
                      <td>{row.status}</td>
                      <td>{row.opened_at ? 'Yes' : '—'}</td>
                      <td>{row.clicked_at ? 'Yes' : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}
    </>
  );
}
