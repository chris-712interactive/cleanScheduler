import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/portal/PageHeader';
import { FeedbackToasts } from '@/components/ui/FeedbackToast';
import { Container } from '@/components/layout/Container';
import { Card } from '@/components/ui/Card';
import { Stack } from '@/components/layout/Stack';
import { Button } from '@/components/ui/Button';
import { KeyValueList } from '@/components/ui/KeyValueList';
import { createAdminClient } from '@/lib/supabase/server';
import { getPublicOrigin } from '@/lib/portal/publicOrigin';
import { requirePlatformAdmin } from '@/lib/auth/portalAccess';
import {
  PLATFORM_PLAN_LABELS,
  parsePlatformPlanTier,
  type PlatformPlanTier,
} from '@/lib/billing/platformPlanTier';
import { getEntitlementsForTier } from '@/lib/billing/entitlements';
import { formatOfficeFieldSeatLine } from '@/lib/billing/teamSeats';
import {
  canReturnManualSubscriptionToTrial,
  manualSubscriptionGrantBlockReason,
} from '@/lib/billing/grantTenantSubscription';
import { parsePlatformBillingInterval } from '@/lib/billing/platformPlans';
import {
  formatAutoPurgeDate,
  getTenantPurgeStatus,
  isCanceledForAdminPurge,
} from '@/lib/billing/tenantPurge';
import { startMasqueradeAction } from '@/lib/admin/masqueradeActions';
import { supportConsentGrantIsLive, supportSchemaMissing } from '@/lib/auth/supportConsent';
import { loadPlatformSupportInbox } from '@/lib/admin/loadPlatformSupportInbox';
import {
  PLATFORM_SUPPORT_CATEGORY_LABEL,
  PLATFORM_SUPPORT_STATUS_LABEL,
} from '@/lib/admin/platformSupportLabels';
import { AdminDeleteTenantPanel } from '../AdminDeleteTenantPanel';
import { AdminExtendTrialPanel } from '../AdminExtendTrialPanel';
import { AdminFoundingOfferPanel } from '../AdminFoundingOfferPanel';
import { AdminFoundingCardPanel } from '../AdminFoundingCardPanel';
import { loadFoundingOffer } from '@/lib/billing/foundingOffer';
import { loadFoundingCardControls } from '@/lib/billing/foundingCardSafeguards';
import { AdminGrantSubscriptionPanel } from '../AdminGrantSubscriptionPanel';
import { AdminTenantRiskPanel } from '../AdminTenantRiskPanel';
import { CONNECT_VELOCITY_BLOCKED_AUDIT_ACTION } from '@/lib/billing/connectPaymentVelocity';
import { trialExtensionBlockReason } from '@/lib/billing/extendTenantTrial';
import { billingStatusShowsTrialEnd } from '@/lib/billing/trialCopy';
import { adminPlanPriceLabel, displayOrDash } from '@/lib/admin/adminTenantDisplay';
import {
  loadAdminTenantRecentActivity,
  loadAdminTenantUsers,
} from '@/lib/admin/loadAdminTenantHealth';
import { formatWorkspaceDateTime } from '@/lib/datetime/formatInTimeZone';
import { isSignupEmailBlocked } from '@/lib/admin/platformSignupEmailBlocks';
import { loadTenantFraudPhase2State, refreshTenantFraudSignals } from '@/lib/admin/fraudPhase2';
import styles from '../tenants.module.scss';

export const dynamic = 'force-dynamic';

function normalizeOne<T>(raw: T | T[] | null | undefined): T | null {
  if (raw == null) return null;
  return Array.isArray(raw) ? (raw[0] ?? null) : raw;
}

function firstParam(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

interface PageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function AdminTenantDetailPage({ params, searchParams }: PageProps) {
  await requirePlatformAdmin('/tenants');
  const { slug: rawSlug } = await params;
  const sp = await searchParams;
  const slug = rawSlug.trim().toLowerCase();
  const riskFlash = firstParam(sp.risk);
  const entryError = firstParam(sp.error);
  const trialFlash = firstParam(sp.trial);
  const planFlash = firstParam(sp.plan);
  const usersPage = Math.max(1, Number.parseInt(firstParam(sp.users) ?? '1', 10) || 1);

  const admin = createAdminClient();
  const { data: tenant, error } = await admin
    .from('tenants')
    .select(
      `
      id,
      slug,
      name,
      timezone,
      is_active,
      created_at,
      stripe_connect_status,
      admin_access_suspended_at,
      admin_access_suspended_reason,
      connect_charges_frozen_at,
      connect_charges_frozen_reason,
      tenant_billing_accounts (
        status,
        trial_started_at,
        trial_ends_at,
        activated_at,
        canceled_at,
        stripe_customer_id,
        stripe_subscription_id,
        platform_plan,
        billing_interval,
        admin_granted_at
      ),
      tenant_onboarding_profiles (
        company_email,
        company_phone,
        company_website,
        service_area,
        team_size,
        business_type,
        referral_source,
        owner_name,
        owner_email,
        owner_phone
      ),
      tenant_stripe_connect_accounts (
        stripe_account_id,
        charges_enabled,
        payouts_enabled,
        details_submitted
      )
    `,
    )
    .eq('slug', slug)
    .maybeSingle();

  if (error || !tenant) {
    notFound();
  }

  const portalUrl = `${getPublicOrigin(tenant.slug)}/`;

  const supportTickets = await loadPlatformSupportInbox(admin, {
    filter: 'all',
    tenantId: tenant.id,
  });
  const recentSupportTickets = supportTickets.slice(0, 5);

  const sinceDisputes = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const sinceVelocity = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const [{ count: recentDisputeCount }, { count: recentVelocityBlockCount }] = await Promise.all([
    admin
      .from('tenant_stripe_disputes')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenant.id)
      .gte('created_at', sinceDisputes),
    admin
      .from('audit_log_entries')
      .select('id', { count: 'exact', head: true })
      .eq('target_tenant_id', tenant.id)
      .eq('action', CONNECT_VELOCITY_BLOCKED_AUDIT_ACTION)
      .gte('created_at', sinceVelocity),
  ]);

  const [workspaceUsers, recentActivity] = await Promise.all([
    loadAdminTenantUsers(admin, tenant.id, usersPage),
    loadAdminTenantRecentActivity(admin, tenant.id),
  ]);

  const billing = normalizeOne(tenant.tenant_billing_accounts);
  const foundingLoaded = await loadFoundingOffer(admin, tenant.id);
  const launchAwardRes = await admin
    .from('launch_program_awards')
    .select('id')
    .eq('tenant_id', tenant.id)
    .maybeSingle();
  const foundingCountRes = foundingLoaded.schemaMissing
    ? { count: null }
    : await admin.from('founding_offers').select('tenant_id', { count: 'exact', head: true });
  const foundingPanel = {
    offer: foundingLoaded.offer,
    schemaMissing: foundingLoaded.schemaMissing,
    launchAward: Boolean(launchAwardRes.data),
    slotCount: foundingCountRes.count ?? null,
  };
  const foundingCards = foundingPanel.offer
    ? await loadFoundingCardControls(admin, tenant.id)
    : { controls: null, schemaMissing: false };
  const onboarding = normalizeOne(tenant.tenant_onboarding_profiles);
  const connectAcct = normalizeOne(tenant.tenant_stripe_connect_accounts);
  const ownerEmail =
    typeof onboarding?.owner_email === 'string' ? onboarding.owner_email.trim() : '';
  const ownerEmailBlocked = ownerEmail ? await isSignupEmailBlocked(admin, ownerEmail) : false;
  let phase2 = await loadTenantFraudPhase2State(admin, tenant.id);
  if (phase2.ready) {
    await refreshTenantFraudSignals(admin, tenant.id);
    phase2 = await loadTenantFraudPhase2State(admin, tenant.id);
  }
  const purgeStatus = getTenantPurgeStatus(billing);
  const canAdminPurge = isCanceledForAdminPurge(billing);
  const emailBlockFlash = firstParam(sp.emailBlock);
  const riskMessage = !riskFlash
    ? null
    : riskFlash === 'suspended'
      ? 'Portal access suspended.'
      : riskFlash === 'unsuspended'
        ? 'Portal access restored.'
        : riskFlash === 'connect_frozen'
          ? 'Connect charges frozen.'
          : riskFlash === 'connect_unfrozen'
            ? 'Connect charges unfrozen.'
            : riskFlash === 'high_risk'
              ? 'High-risk flag set. Connect velocity is tighter.'
              : riskFlash === 'high_risk_cleared'
                ? 'High-risk flag cleared. Standard velocity applies again.'
                : riskFlash === 'playbook_applied'
                  ? 'Incident playbook applied.'
                  : riskFlash === 'playbook_partial'
                    ? 'Incident playbook finished with a safe-fail on at least one step. Local controls that succeeded stay on.'
                    : riskFlash === 'playbook_failed'
                      ? 'Incident playbook did not apply. Review the audit log.'
                      : riskFlash === 'connect_restricted'
                        ? 'Express payouts restricted and Connect charges frozen.'
                        : riskFlash === 'connect_rejected'
                          ? 'Express account rejected and Connect charges frozen.'
                          : riskFlash === 'connect_enforcement_safe_fail'
                            ? 'Connect charges frozen. Stripe was suppressed, unconfigured, or did not accept the enforcement.'
                            : 'Risk controls updated.';
  const emailBlockMessage = !emailBlockFlash
    ? null
    : emailBlockFlash === 'blocked'
      ? 'Owner email blocked from future workspace signups.'
      : emailBlockFlash === 'unblocked'
        ? 'Owner email removed from the signup block list.'
        : 'Signup email block updated.';

  const planRaw = billing?.platform_plan;
  const planLabel =
    planRaw === 'starter' || planRaw === 'pro' || planRaw === 'business'
      ? PLATFORM_PLAN_LABELS[planRaw as PlatformPlanTier]
      : null;
  const parsedPlan = parsePlatformPlanTier(planRaw);
  const entitlements = parsedPlan ? getEntitlementsForTier(parsedPlan) : null;
  const enabledFeatures = entitlements
    ? Object.entries(entitlements.features)
        .filter(([, enabled]) => enabled)
        .map(([feature]) => feature)
        .join(', ')
    : '—';
  const disabledFeatures = entitlements
    ? Object.entries(entitlements.features)
        .filter(([, enabled]) => !enabled)
        .map(([feature]) => feature)
        .join(', ')
    : '—';

  const { data: consentGrant, error: consentError } = await admin
    .from('tenant_support_access_grants')
    .select('id, tenant_id, expires_at, revoked_at')
    .eq('tenant_id', tenant.id)
    .is('revoked_at', null)
    .order('granted_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  const consentUnavailable = Boolean(consentError && supportSchemaMissing(consentError));
  const consentLive =
    !consentError &&
    supportConsentGrantIsLive(consentGrant, { tenantId: tenant.id, nowMs: Date.now() });
  const workspaceTimeZone = tenant.timezone ? String(tenant.timezone) : null;
  const consentUntil =
    consentLive && consentGrant
      ? formatWorkspaceDateTime(consentGrant.expires_at, workspaceTimeZone)
      : null;

  return (
    <>
      <PageHeader
        title={tenant.name}
        description={`Slug · ${tenant.slug}`}
        actions={
          <Button variant="secondary" as="a" href={portalUrl}>
            Open tenant portal
          </Button>
        }
      />

      <Container size="md">
        <Stack gap={4}>
          <FeedbackToasts
            messages={[
              riskMessage ? { title: riskMessage, variant: 'success' } : null,
              emailBlockMessage ? { title: emailBlockMessage, variant: 'success' } : null,
              trialFlash === 'extended'
                ? {
                    title:
                      'Trial extended. The workspace can keep using the portal until the new end date.',
                    variant: 'success',
                  }
                : null,
              planFlash === 'granted'
                ? {
                    title:
                      'Active plan saved. This workspace can use that subscription level without Checkout.',
                    variant: 'success',
                  }
                : null,
              planFlash === 'trial'
                ? {
                    title:
                      'Workspace returned to the free trial. Checkout is available again on Billing.',
                    variant: 'success',
                  }
                : null,
              entryError === 'consent_required'
                ? {
                    title:
                      'This workspace has not allowed support to enter. An owner or admin can allow it from Contact support.',
                    variant: 'danger',
                  }
                : null,
              entryError === 'consent_unavailable'
                ? {
                    title: 'Support entry is closed until consent records are available.',
                    variant: 'danger',
                  }
                : null,
              entryError === 'masquerade_session' || entryError === 'masquerade_handoff'
                ? {
                    title: 'Support mode could not be started. Try again.',
                    variant: 'danger',
                  }
                : null,
            ]}
          />

          <Card title="Support masquerade">
            <p className={styles.empty}>
              {consentUnavailable
                ? 'Support entry is closed until consent records are available.'
                : consentLive
                  ? `This workspace allowed support until ${consentUntil}. Actions during the session are on the audit log.`
                  : 'An owner or admin must allow support from Contact support before you can enter. The allowance is 1 hour, 4 hours, or 24 hours.'}
            </p>
            {consentLive ? (
              <form action={startMasqueradeAction} className={styles.backWrap}>
                <input type="hidden" name="tenant_slug" value={tenant.slug} />
                <input type="hidden" name="tenant_id" value={tenant.id} />
                <Button type="submit" variant="secondary">
                  Enter tenant portal as support
                </Button>
              </form>
            ) : null}
          </Card>

          <Card title="Platform support tickets">
            {recentSupportTickets.length === 0 ? (
              <p className={styles.empty}>No support tickets from this tenant.</p>
            ) : (
              <ul className={styles.list}>
                {recentSupportTickets.map((ticket) => (
                  <li key={ticket.id} className={styles.row}>
                    <div>
                      <Link href={`/support?ticket=${ticket.id}&tenant=${tenant.id}`}>
                        {ticket.subject}
                      </Link>
                      <p className={styles.meta}>
                        {PLATFORM_SUPPORT_STATUS_LABEL[ticket.status] ?? ticket.status}
                        {' · '}
                        {PLATFORM_SUPPORT_CATEGORY_LABEL[ticket.category] ?? ticket.category}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <p className={styles.backWrap}>
              <Link href={`/support?tenant=${tenant.id}`}>View all tickets →</Link>
            </p>
          </Card>

          <Card title="Users" description="People with a membership on this workspace.">
            {workspaceUsers.error ? (
              <p className={styles.empty}>Could not load workspace users. {workspaceUsers.error}</p>
            ) : workspaceUsers.users.length === 0 ? (
              <p className={styles.empty}>No workspace users yet.</p>
            ) : (
              <>
                <ul className={styles.list}>
                  {workspaceUsers.users.map((user) => (
                    <li key={user.userId} className={styles.row}>
                      <div className={styles.rowMain}>
                        <span className={styles.name}>{user.name}</span>
                        <span className={styles.hint}>{user.email ?? 'No email'}</span>
                      </div>
                      <div className={styles.meta}>
                        <span className={styles.badge}>{user.role}</span>
                        <span className={styles.badge}>{user.active ? 'Active' : 'Inactive'}</span>
                        <span className={styles.hint}>
                          {user.lastSignInAt
                            ? `Last sign-in ${formatWorkspaceDateTime(user.lastSignInAt, workspaceTimeZone)}`
                            : 'Never signed in'}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
                {workspaceUsers.totalCount > workspaceUsers.pageSize ? (
                  <p className={styles.empty}>
                    {workspaceUsers.page > 1 ? (
                      <Link href={`/tenants/${tenant.slug}?users=${workspaceUsers.page - 1}`}>
                        Previous users
                      </Link>
                    ) : null}
                    {workspaceUsers.page > 1 &&
                    workspaceUsers.page * workspaceUsers.pageSize < workspaceUsers.totalCount
                      ? ' · '
                      : null}
                    {workspaceUsers.page * workspaceUsers.pageSize < workspaceUsers.totalCount ? (
                      <Link href={`/tenants/${tenant.slug}?users=${workspaceUsers.page + 1}`}>
                        Next users
                      </Link>
                    ) : null}
                  </p>
                ) : null}
              </>
            )}
          </Card>

          <Card
            title="Recent activity"
            description="Last 20 audit and support actions for this workspace."
          >
            {recentActivity.length === 0 ? (
              <p className={styles.empty}>No recent activity for this workspace.</p>
            ) : (
              <ul className={styles.list}>
                {recentActivity.map((event) => (
                  <li key={event.id} className={styles.row}>
                    <div className={styles.rowMain}>
                      <span className={styles.name}>{event.label}</span>
                      <span className={styles.hint}>
                        {event.actorName}
                        {' · '}
                        {formatWorkspaceDateTime(event.createdAt, workspaceTimeZone)}
                        {event.detail ? ` · ${event.detail}` : ''}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Workspace">
            <KeyValueList
              items={[
                { key: 'Tenant ID', value: tenant.id },
                { key: 'Timezone', value: displayOrDash(tenant.timezone) },
                {
                  key: 'Created',
                  value: formatWorkspaceDateTime(tenant.created_at, workspaceTimeZone),
                },
                { key: 'Portal URL', value: portalUrl },
              ]}
            />
          </Card>

          <Card title="Billing">
            {billing ? (
              <>
                <KeyValueList
                  items={[
                    { key: 'Plan', value: planLabel ?? '—' },
                    { key: 'Status', value: displayOrDash(billing.status) },
                    {
                      key: 'Trial',
                      value:
                        billingStatusShowsTrialEnd(billing.status) && billing.trial_ends_at
                          ? `ends ${formatWorkspaceDateTime(String(billing.trial_ends_at), workspaceTimeZone)}`
                          : '—',
                    },
                    {
                      key: 'Activated',
                      value: billing.activated_at
                        ? formatWorkspaceDateTime(String(billing.activated_at), workspaceTimeZone)
                        : '—',
                    },
                    {
                      key: 'Canceled',
                      value: billing.canceled_at
                        ? formatWorkspaceDateTime(String(billing.canceled_at), workspaceTimeZone)
                        : '—',
                    },
                    {
                      key: 'Auto-purge',
                      value: purgeStatus.autoPurgeAt
                        ? `${formatAutoPurgeDate(purgeStatus.autoPurgeAt)}${
                            purgeStatus.autoPurgeOverdue ? ' (overdue)' : ''
                          }`
                        : '—',
                    },
                    {
                      key: 'Stripe customer',
                      value: billing.stripe_customer_id ? String(billing.stripe_customer_id) : '—',
                    },
                    {
                      key: 'Stripe subscription',
                      value: billing.stripe_subscription_id
                        ? String(billing.stripe_subscription_id)
                        : '—',
                    },
                    {
                      key: 'Billing cycle',
                      value:
                        billing.billing_interval === 'year'
                          ? 'Yearly'
                          : billing.billing_interval === 'month'
                            ? 'Monthly'
                            : '—',
                    },
                    {
                      key: 'Admin grant',
                      value: billing.admin_granted_at
                        ? formatWorkspaceDateTime(
                            String(billing.admin_granted_at),
                            workspaceTimeZone,
                          )
                        : '—',
                    },
                    {
                      key: 'Connect account',
                      value: connectAcct?.stripe_account_id
                        ? String(connectAcct.stripe_account_id)
                        : '—',
                    },
                  ]}
                />
                {billing.status === 'canceled' &&
                purgeStatus.autoPurgeAt &&
                !purgeStatus.autoPurgeOverdue ? (
                  <p className={styles.retentionNote}>
                    Canceled workspaces are hard-deleted automatically 30 days after cancellation
                    unless an admin deletes them sooner.
                  </p>
                ) : null}
              </>
            ) : (
              <p className={styles.empty}>No billing row.</p>
            )}
            <AdminFoundingOfferPanel
              tenantId={tenant.id}
              tenantSlug={tenant.slug}
              marked={Boolean(foundingPanel.offer)}
              paid={Boolean(foundingPanel.offer?.first_paid_at)}
              reminderError={
                foundingPanel.offer?.reminder_21_error ||
                foundingPanel.offer?.reminder_3_error ||
                foundingPanel.offer?.lock_email_error ||
                foundingPanel.offer?.deletion_warning_error ||
                null
              }
              extraChargeAlert={foundingPanel.offer?.extra_charge_alert_detail ?? null}
              schemaMissing={foundingPanel.schemaMissing}
              launchAward={foundingPanel.launchAward}
              slotCount={foundingPanel.slotCount}
            />
            <AdminFoundingCardPanel
              tenantId={tenant.id}
              tenantSlug={tenant.slug}
              marked={Boolean(foundingPanel.offer)}
              schemaMissing={foundingCards.schemaMissing}
              state={foundingCards.controls?.state ?? 'off'}
              verified={Boolean(foundingCards.controls?.verified_at)}
              pauseReason={foundingCards.controls?.pause_reason ?? null}
              shutdownError={foundingCards.controls?.shutdown_error ?? null}
              usageLabel={
                foundingCards.controls
                  ? `Free-month cap $${(foundingCards.controls.month_cap_cents / 100).toFixed(0)}.`
                  : null
              }
            />
            <AdminExtendTrialPanel
              tenantId={tenant.id}
              tenantSlug={tenant.slug}
              trialEndsAt={billing?.trial_ends_at ? String(billing.trial_ends_at) : null}
              blockedReason={trialExtensionBlockReason(
                billing
                  ? {
                      status: billing.status,
                      trial_ends_at: billing.trial_ends_at,
                      trial_started_at: billing.trial_started_at,
                      activated_at: billing.activated_at,
                      stripe_subscription_id: billing.stripe_subscription_id,
                      admin_granted_at: billing.admin_granted_at,
                    }
                  : null,
              )}
            />
          </Card>

          <Card title="Subscription level">
            <AdminGrantSubscriptionPanel
              tenantId={tenant.id}
              tenantSlug={tenant.slug}
              blockedReason={manualSubscriptionGrantBlockReason(
                billing ? { stripe_subscription_id: billing.stripe_subscription_id } : null,
              )}
              canReturnToTrial={canReturnManualSubscriptionToTrial(
                billing
                  ? {
                      status: billing.status,
                      stripe_subscription_id: billing.stripe_subscription_id,
                    }
                  : null,
              )}
              currentPlan={parsedPlan}
              currentInterval={parsePlatformBillingInterval(billing?.billing_interval ?? null)}
              hasStripeCustomer={Boolean(billing?.stripe_customer_id)}
            />
          </Card>

          <Card title="Entitlements">
            {entitlements ? (
              <KeyValueList
                items={[
                  {
                    key: 'Price point',
                    value: billing?.admin_granted_at
                      ? (adminPlanPriceLabel({
                          adminGrantedAt: billing.admin_granted_at,
                          monthlyPriceUsd: entitlements.monthlyPriceUsd,
                        }) ?? 'Free (admin grant)')
                      : `$${entitlements.monthlyPriceUsd}/mo (annual-effective $${entitlements.annualEffectiveMonthlyUsd}/mo)`,
                  },
                  { key: 'Hard-gated features', value: disabledFeatures || 'None' },
                  { key: 'Enabled features', value: enabledFeatures || 'None' },
                  {
                    key: 'Team seats',
                    value: formatOfficeFieldSeatLine(entitlements.limits),
                  },
                  {
                    key: 'Max active customers',
                    value: String(entitlements.limits.maxActiveCustomers),
                  },
                  {
                    key: 'SMS credits / month',
                    value: String(entitlements.limits.includedSmsCreditsMonthly),
                  },
                  {
                    key: 'Email credits / month',
                    value: String(entitlements.limits.includedEmailCreditsMonthly),
                  },
                  {
                    key: 'Integration cap',
                    value: String(entitlements.limits.includedIntegrations),
                  },
                ]}
              />
            ) : (
              <p className={styles.empty}>No recognized platform tier on billing row.</p>
            )}
          </Card>

          <Card title="Onboarding intake">
            {onboarding ? (
              <KeyValueList
                items={[
                  { key: 'Owner', value: displayOrDash(onboarding.owner_name) },
                  { key: 'Owner email', value: displayOrDash(onboarding.owner_email) },
                  { key: 'Owner phone', value: displayOrDash(onboarding.owner_phone) },
                  { key: 'Service area', value: displayOrDash(onboarding.service_area) },
                  { key: 'Team size', value: displayOrDash(onboarding.team_size) },
                  { key: 'Business type', value: displayOrDash(onboarding.business_type) },
                  { key: 'Company email', value: displayOrDash(onboarding.company_email) },
                  { key: 'Company phone', value: displayOrDash(onboarding.company_phone) },
                  { key: 'Website', value: displayOrDash(onboarding.company_website) },
                  { key: 'Referral', value: displayOrDash(onboarding.referral_source) },
                ]}
              />
            ) : (
              <p className={styles.empty}>No onboarding profile (pre-migration tenant).</p>
            )}
          </Card>

          <Card title="Fraud & risk controls">
            <AdminTenantRiskPanel
              tenantId={tenant.id}
              tenantSlug={tenant.slug}
              ownerEmail={ownerEmail || null}
              ownerEmailBlocked={ownerEmailBlocked}
              adminAccessSuspendedAt={tenant.admin_access_suspended_at}
              adminAccessSuspendedReason={tenant.admin_access_suspended_reason}
              connectChargesFrozenAt={tenant.connect_charges_frozen_at}
              connectChargesFrozenReason={tenant.connect_charges_frozen_reason}
              stripeConnectStatus={tenant.stripe_connect_status}
              stripeConnectAccountId={connectAcct?.stripe_account_id ?? null}
              chargesEnabled={connectAcct?.charges_enabled ?? null}
              payoutsEnabled={connectAcct?.payouts_enabled ?? null}
              recentDisputeCount={recentDisputeCount ?? 0}
              recentVelocityBlockCount={recentVelocityBlockCount ?? 0}
              phase2Ready={phase2.ready}
              fraudHighRiskAt={phase2.fraudHighRiskAt}
              fraudHighRiskReason={phase2.fraudHighRiskReason}
              connectEnforcementStatus={phase2.connectEnforcementStatus}
              connectEnforcementAt={phase2.connectEnforcementAt}
              connectEnforcementError={phase2.connectEnforcementError}
              openSignalScore={phase2.openSignalScore}
            />
          </Card>

          {canAdminPurge ? (
            <Card title="Delete canceled tenant">
              <AdminDeleteTenantPanel
                tenantId={tenant.id}
                tenantSlug={tenant.slug}
                purgeStatus={purgeStatus}
              />
            </Card>
          ) : (
            <Card title="Delete canceled tenant">
              <p className={styles.empty}>
                Admin deletion is only available when billing status is canceled. Active, trialing,
                and past-due workspaces cannot be purged from here.
              </p>
            </Card>
          )}

          <p className={styles.backWrap}>
            <Link href="/tenants" className={styles.backLink}>
              ← All tenants
            </Link>
          </p>
        </Stack>
      </Container>
    </>
  );
}
