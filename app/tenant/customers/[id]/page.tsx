import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/portal/PageHeader';
import { FeedbackToasts } from '@/components/ui/FeedbackToast';
import { Card } from '@/components/ui/Card';
import { createTenantPortalDbClient, createAdminClient } from '@/lib/supabase/server';
import { isMissingColumnError } from '@/lib/supabase/optionalColumn';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { isFeatureEnabled, resolveTenantPlanTier } from '@/lib/billing/entitlements';
import { FeatureUpgradePanel } from '@/components/billing/FeatureUpgradePanel';
import { minimumTierLabelForFeature } from '@/lib/billing/tenantFeatureGate';
import { isResendConfigured } from '@/lib/email/resend';
import type { CustomerDetailEmbedRow } from '@/lib/tenant/customerEmbedTypes';
import { CustomerAccountEditPanel } from '../CustomerAccountEditPanel';
import { CustomerPortalInvitePanel } from '../CustomerPortalInvitePanel';
import { CustomerProfileSummary } from '../CustomerProfileSummary';
import { CustomerPropertySection } from '../CustomerPropertySection';
import { loadTenantServiceSegment } from '@/lib/tenant/loadTenantServiceSegment';
import { CustomerSchedulingPanel } from '../CustomerSchedulingPanel';
import { schedulingFactsFromRow } from '@/lib/schedule/optimizer/preferences';
import { loadPropertyAccessCodes } from '@/lib/security/propertyAccessCodeCrypto';
import { formatCustomerDisplayName } from '@/lib/tenant/customerIdentityName';
import { loadServiceZonesForAssignment } from '@/lib/tenant/serviceZones';
import { RecurringBillingPanel } from '../RecurringBillingPanel';
import { CustomerSavedCardsPanel } from '../CustomerSavedCardsPanel';
import { CustomerActivityPanel } from '../CustomerActivityPanel';
import { CustomerWalletPanel } from '../CustomerWalletPanel';
import { CustomerReferralAttributionPanel } from '../CustomerReferralAttributionPanel';
import { CustomerConsultationBanner, PropertyRequestBanner } from '../CustomerConsultationBanner';
import { loadPropertyConsultationPrompts } from '@/lib/tenant/propertyConsultationRequest';
import { resolveCustomerConsultationStatus } from '@/lib/tenant/customerConsultation';
import { getCustomerWalletBalanceCents } from '@/lib/promotions/customerWallet';
import { loadCustomerReferralAttributionView } from '@/lib/referrals/loadCustomerReferralAttribution';
import { canManageTeamInvitesAndRoles } from '@/lib/tenant/employeePermissions';
import {
  hasPermission,
  resolveMembershipPermissions,
} from '@/lib/tenant/resolveMembershipPermissions';
import { loadJobTypeCatalog } from '@/lib/tenant/jobTypeCatalog';
import { PROPERTY_KIND_LABEL } from '@/lib/tenant/propertyKindLabels';
import { loadCustomerChecklistOverrides } from '@/lib/visits/checklistOverrides';
import { ChecklistOverrideSection } from '../ChecklistOverrideSection';
import { CustomerInstantBookingPanel } from '../CustomerInstantBookingPanel';
import { VisitQualityEventList } from '@/components/visits/VisitQualityEventList';
import { loadCustomerQualityEvents } from '@/lib/visits/loadVisitQualityEvents';
import { qualityEventsByProperty } from '@/lib/visits/visitQualityEvents';
import styles from '../customers.module.scss';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function firstParam(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function TenantCustomerDetailPage({ params, searchParams }: PageProps) {
  const { id: rawId } = await params;
  const sp = await searchParams;
  const id = rawId.trim();
  if (!UUID_RE.test(id)) {
    notFound();
  }

  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug, `/customers/${id}`);
  const admin = createAdminClient();
  const tier = await resolveTenantPlanTier(admin, membership.tenantId);
  const customerPortalEnabled = isFeatureEnabled(tier, 'customerPortal');
  const promotionsEnabled = isFeatureEnabled(tier, 'customerPromotions');
  const referralsEnabled = isFeatureEnabled(tier, 'customerReferralProgram');
  const canEditPromotions = canManageTeamInvitesAndRoles(membership.role);
  const billingPermissions = await resolveMembershipPermissions(admin, membership);
  const canViewBilling =
    hasPermission(billingPermissions, 'billing.view') ||
    hasPermission(billingPermissions, 'billing.manage');
  const canManageBilling = hasPermission(billingPermissions, 'billing.manage');
  const checklistsEnabled = isFeatureEnabled(tier, 'visitChecklists');
  const canEditChecklist = canManageTeamInvitesAndRoles(membership.role);
  const canReadComplaints = canManageTeamInvitesAndRoles(membership.role);
  const qualityLoad = canReadComplaints
    ? await loadCustomerQualityEvents(admin, membership.tenantId, id)
    : { events: [], status: 'ok' as const };
  const complaintsByPropertyId = qualityEventsByProperty(qualityLoad.events);
  const walletBalanceCents = promotionsEnabled
    ? await getCustomerWalletBalanceCents(admin, membership.tenantId, id)
    : 0;
  const referralAttribution = referralsEnabled
    ? await loadCustomerReferralAttributionView(admin, membership.tenantId, id)
    : { asReferee: null, asReferrer: { pendingCount: 0, qualifiedCount: 0 } };

  const { data: tenantRow } = await admin
    .from('tenants')
    .select('timezone')
    .eq('id', membership.tenantId)
    .maybeSingle();
  const tenantTimezone = tenantRow?.timezone ?? 'America/New_York';
  const consultation = await resolveCustomerConsultationStatus(admin, membership.tenantId, id);

  const supabase = createTenantPortalDbClient();
  const { count: openMessageCount } = await supabase
    .from('customer_support_threads')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', membership.tenantId)
    .eq('customer_id', id)
    .eq('status', 'open');

  let { data: row, error } = await supabase
    .from('customers')
    .select(
      `
      id,
      status,
      created_at,
      customer_identities (
        id,
        email,
        first_name,
        last_name,
        full_name,
        phone,
        auth_user_id
      ),
      tenant_customer_profiles (
        company_name,
        preferred_contact_method,
        preferred_payment_method,
        internal_notes,
        field_notes,
        marketing_email_opt_in,
        review_requests_opt_out,
        instant_booking_allowed
      ),
      tenant_customer_properties (
        id,
        label,
        property_kind,
        address_line1,
        address_line2,
        city,
        state,
        postal_code,
        site_notes,
        community_name,
        building_name,
        is_primary,
        service_zone_id,
        required_crew_size,
        latitude,
        longitude,
        geocode_reason,
        geocode_accuracy,
        consultation_requested_at
      )
    `,
    )
    .eq('id', id)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle()
    .overrideTypes<CustomerDetailEmbedRow, { merge: false }>();

  if (
    error &&
    (isMissingColumnError(error, 'review_requests_opt_out') ||
      isMissingColumnError(error, 'instant_booking_allowed'))
  ) {
    const legacy = await supabase
      .from('customers')
      .select(
        `
      id,
      status,
      created_at,
      customer_identities (
        id,
        email,
        first_name,
        last_name,
        full_name,
        phone,
        auth_user_id
      ),
      tenant_customer_profiles (
        company_name,
        preferred_contact_method,
        preferred_payment_method,
        internal_notes,
        field_notes,
        marketing_email_opt_in
      ),
      tenant_customer_properties (
        id,
        label,
        property_kind,
        address_line1,
        address_line2,
        city,
        state,
        postal_code,
        site_notes,
        community_name,
        building_name,
        is_primary,
        service_zone_id,
        required_crew_size,
        latitude,
        longitude,
        geocode_reason,
        geocode_accuracy,
        consultation_requested_at
      )
    `,
      )
      .eq('id', id)
      .eq('tenant_id', membership.tenantId)
      .maybeSingle();
    const legacyProfile = legacy.data?.tenant_customer_profiles as
      | (NonNullable<CustomerDetailEmbedRow['tenant_customer_profiles']> & {
          review_requests_opt_out?: boolean;
          instant_booking_allowed?: boolean;
        })
      | null
      | undefined;
    row = legacy.data
      ? {
          ...(legacy.data as CustomerDetailEmbedRow),
          tenant_customer_profiles: legacyProfile
            ? {
                ...legacyProfile,
                review_requests_opt_out: legacyProfile.review_requests_opt_out ?? false,
                instant_booking_allowed: legacyProfile.instant_booking_allowed ?? false,
              }
            : null,
        }
      : null;
    error = legacy.error;
  }

  if (error || !row) {
    notFound();
  }

  const customer = row;
  const identity = customer.customer_identities;
  if (!identity) {
    notFound();
  }
  const checklistPromise = checklistsEnabled
    ? Promise.all([
        loadCustomerChecklistOverrides(admin, membership.tenantId, id),
        loadJobTypeCatalog(admin, membership.tenantId, { activeOnly: true }),
      ])
    : Promise.resolve([null, []] as const);
  const profile = customer.tenant_customer_profiles;
  const properties = customer.tenant_customer_properties ?? [];
  const serviceSegment = await loadTenantServiceSegment(admin, membership.tenantId);
  const accessCodeLoads = await Promise.all(
    properties.map(async (property) => {
      const loaded = await loadPropertyAccessCodes(admin, membership.tenantId, property.id);
      return [
        property.id,
        {
          codes: loaded.codes,
          unreadable: loaded.unreadable,
        },
      ] as const;
    }),
  );
  const accessCodesByPropertyId = Object.fromEntries(accessCodeLoads);
  const primary = properties.find((p) => p.is_primary);
  const propertyConsultations = await loadPropertyConsultationPrompts(
    admin,
    membership.tenantId,
    properties,
  );
  const serviceZones = await loadServiceZonesForAssignment(
    admin,
    membership.tenantId,
    properties.map((p) => p.service_zone_id),
  );

  const displayName = formatCustomerDisplayName(identity);
  const email = identity.email ?? '';
  const phone = identity.phone ?? '';
  const portalLinked = Boolean(identity.auth_user_id);
  const emailReady = isResendConfigured();

  const errMsg = firstParam(sp.error);
  const cardNotice = firstParam(sp.card);
  const subscriptionCheckoutOk = firstParam(sp.subscription_checkout) === 'success';
  const subscriptionCheckoutCanceled = firstParam(sp.subscription_checkout) === 'canceled';
  const subscriptionCancelScheduled = firstParam(sp.subscription_cancel) === 'scheduled';
  const [scheduling, checklistLoaded] = await Promise.all([
    loadCustomerScheduling(admin, membership.tenantId, customer.id),
    checklistPromise,
  ]);
  const [checklistOverrides, checklistCatalog] = checklistLoaded;
  const checklistServices = checklistCatalog.map((entry) => ({
    id: entry.id,
    label: `${entry.service_label} · ${PROPERTY_KIND_LABEL[entry.job_type]}`,
    items: entry.checklist_items ?? [],
  }));

  return (
    <>
      <PageHeader
        title={displayName}
        description={
          profile?.company_name?.trim()
            ? `${profile.company_name.trim()} · Contact and locations for this account.`
            : 'Contact details, main service address, and workspace notes.'
        }
        actions={
          <div className={styles.headerActions}>
            <Link href={`/messages?customer=${id}&filter=open`} className={styles.headerActionLink}>
              Messages{(openMessageCount ?? 0) > 0 ? ` (${openMessageCount})` : ''}
            </Link>
            {hasPermission(billingPermissions, 'messages.reply') ? (
              <Link
                href={`/messages?compose=1&customer=${id}&filter=open`}
                className={styles.headerActionLink}
              >
                Message customer
              </Link>
            ) : null}
            {hasPermission(billingPermissions, 'quotes.manage') ? (
              <Link href={`/quotes/new?customer_id=${id}`} className={styles.headerActionLink}>
                Create quote
              </Link>
            ) : null}
            {hasPermission(billingPermissions, 'schedule.manage') ? (
              <Link
                href={`/schedule/new?customer_id=${id}${
                  primary?.id ? `&property_id=${primary.id}` : ''
                }`}
                className={styles.headerActionLink}
              >
                Schedule
              </Link>
            ) : null}
            <Link href="/customers" className={styles.backLink}>
              ← All customers
            </Link>
          </div>
        }
      />

      <FeedbackToasts
        messages={[
          errMsg ? { title: errMsg, variant: 'danger' } : null,
          cardNotice === 'default' ? { title: 'Default card updated.', variant: 'success' } : null,
          cardNotice === 'removed' ? { title: 'Card removed.', variant: 'success' } : null,
          subscriptionCheckoutOk
            ? {
                title:
                  'Checkout completed. The subscription will appear below after Stripe sends the webhook (usually within a few seconds).',
                variant: 'success',
              }
            : null,
          subscriptionCheckoutCanceled
            ? {
                title: 'Subscription checkout was canceled — no charge was made.',
                variant: 'info',
              }
            : null,
          subscriptionCancelScheduled
            ? {
                title:
                  'Stripe will cancel this subscription at the end of the current billing period.',
                variant: 'success',
              }
            : null,
        ]}
      />

      <PropertyRequestBanner
        customerId={id}
        requests={properties.flatMap((property) => {
          const prompt = propertyConsultations[property.id];
          if (!prompt) return [];
          return [
            {
              propertyId: property.id,
              label: property.label?.trim() || property.address_line1?.trim() || 'Location',
              phase: prompt.phase,
              visitId: prompt.visitId,
            },
          ];
        })}
      />

      <CustomerConsultationBanner
        status={consultation.status}
        customerId={id}
        primaryPropertyId={primary?.id ?? null}
        tenantTimezone={tenantTimezone}
        nextConsultation={
          consultation.nextConsultation
            ? {
                id: consultation.nextConsultation.id,
                startsAt: consultation.nextConsultation.startsAt,
                endsAt: consultation.nextConsultation.endsAt,
              }
            : null
        }
      />

      <div className={styles.detailLayout}>
        <div className={styles.detailMain}>
          <Card
            title="Customer overview"
            description="Contact, billing preference, and the primary service location."
          >
            <div className={styles.customerOverview}>
              <CustomerProfileSummary
                createdAt={customer.created_at}
                status={customer.status}
                identity={identity}
                profile={profile}
                primaryProperty={primary}
                tenantTimezone={tenantTimezone}
              />
              <div className={styles.customerOverviewActions}>
                <CustomerAccountEditPanel
                  tenantSlug={membership.tenantSlug}
                  snapshot={{
                    customerId: customer.id,
                    firstName: identity.first_name ?? '',
                    lastName: identity.last_name ?? '',
                    email,
                    phone,
                    status: customer.status,
                    companyName: profile?.company_name ?? '',
                    preferredContactMethod: profile?.preferred_contact_method ?? '',
                    preferredPaymentMethod: profile?.preferred_payment_method ?? 'card',
                    internalNotes: profile?.internal_notes ?? '',
                    fieldNotes: profile?.field_notes ?? '',
                    marketingEmailOptIn: profile?.marketing_email_opt_in ?? false,
                    reviewRequestsOptOut: profile?.review_requests_opt_out ?? false,
                  }}
                />
              </div>
            </div>
          </Card>

          <Card
            title="Instant booking"
            description="Used when Online booking is Hybrid. Other customers and visitors still send a request."
          >
            <CustomerInstantBookingPanel
              tenantSlug={membership.tenantSlug}
              customerId={customer.id}
              allowed={profile?.instant_booking_allowed ?? false}
              canEdit={canManageTeamInvitesAndRoles(membership.role)}
            />
          </Card>

          {canReadComplaints ? (
            <Card
              title="Complaints"
              aria-label="Complaints"
              description="Complaints and re-cleans logged from this customer's visits."
            >
              <VisitQualityEventList
                events={qualityLoad.events}
                status={qualityLoad.status}
                empty="No complaints for this customer."
                linkVisits
              />
            </Card>
          ) : null}

          <Card
            title="Scheduling preferences"
            description="Defaults for every location. A single location can replace them from its own details."
          >
            <CustomerSchedulingPanel
              tenantSlug={membership.tenantSlug}
              customerId={customer.id}
              facts={scheduling.facts}
              employees={scheduling.employees}
            />
          </Card>

          {checklistsEnabled ? (
            <Card
              title="Checklist"
              description="Extra tasks for every visit, or a full list that replaces the service-type checklist. A location can add to this or replace it."
            >
              <ChecklistOverrideSection
                tenantSlug={membership.tenantSlug}
                customerId={customer.id}
                title=""
                description="One task per line. Add keeps the service-type list and appends these. Replace uses only this list, unless a location replaces it again."
                canEdit={canEditChecklist}
                ready={checklistOverrides?.ready ?? false}
                loadError={checklistOverrides?.loadError ?? false}
                customerLayer={checklistOverrides?.customer ?? null}
                propertyLayer={null}
                services={checklistServices}
              />
            </Card>
          ) : null}

          <Card
            title="Service locations"
            description="Quotes and scheduled visits can target a specific site under this customer."
          >
            <CustomerPropertySection
              tenantSlug={membership.tenantSlug}
              customerId={customer.id}
              properties={properties}
              serviceZones={serviceZones}
              accessCodesByPropertyId={accessCodesByPropertyId}
              employees={scheduling.employees}
              customerScheduling={scheduling.facts}
              schedulingOverrides={scheduling.overrides}
              propertyConsultations={propertyConsultations}
              serviceSegment={serviceSegment}
              checklistEnabled={checklistsEnabled}
              canEditChecklist={canEditChecklist}
              checklistReady={checklistOverrides?.ready ?? false}
              checklistLoadError={checklistOverrides?.loadError ?? false}
              customerChecklist={checklistOverrides?.customer ?? null}
              propertyChecklists={checklistOverrides?.byPropertyId ?? {}}
              checklistServices={checklistServices}
              complaintsByPropertyId={complaintsByPropertyId}
            />
          </Card>
        </div>

        <div className={styles.detailAside}>
          <CustomerActivityPanel
            tenantId={membership.tenantId}
            customerId={customer.id}
            tenantTimezone={tenantTimezone}
          />

          {promotionsEnabled ? (
            <Card title="Account credit" description="Wallet balance and credit codes.">
              <CustomerWalletPanel
                tenantSlug={membership.tenantSlug}
                customerId={customer.id}
                balanceCents={walletBalanceCents}
                canEdit={canEditPromotions}
              />
            </Card>
          ) : null}

          {referralsEnabled ? (
            <Card title="Referrals" description="Attribution and rewards for this customer.">
              <CustomerReferralAttributionPanel
                tenantSlug={membership.tenantSlug}
                customerId={customer.id}
                canEdit={canEditPromotions}
                asReferee={referralAttribution.asReferee}
                asReferrer={referralAttribution.asReferrer}
              />
            </Card>
          ) : null}

          <Card
            title="Customer portal"
            description="Invite this customer so they can sign in and view their portal."
          >
            {customerPortalEnabled ? (
              <CustomerPortalInvitePanel
                tenantSlug={membership.tenantSlug}
                customerId={customer.id}
                customerEmail={email}
                portalLinked={portalLinked}
                emailReady={emailReady}
              />
            ) : (
              <FeatureUpgradePanel
                title="Upgrade to unlock the customer portal"
                description={`${minimumTierLabelForFeature('customerPortal')} plans let customers view visits, pay invoices, accept quotes, and request reschedules online.`}
              />
            )}
          </Card>

          {canViewBilling ? (
            <CustomerSavedCardsPanel
              tenantSlug={membership.tenantSlug}
              tenantId={membership.tenantId}
              customerId={customer.id}
              canManage={canManageBilling}
            />
          ) : null}

          <RecurringBillingPanel
            tenantSlug={membership.tenantSlug}
            tenantId={membership.tenantId}
            customerId={customer.id}
          />
        </div>
      </div>
    </>
  );
}

async function loadCustomerScheduling(
  admin: ReturnType<typeof createAdminClient>,
  tenantId: string,
  customerId: string,
) {
  const [{ data: prefRow }, { data: properties }, { data: members }] = await Promise.all([
    admin
      .from('tenant_customer_scheduling_preferences')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('customer_id', customerId)
      .maybeSingle(),
    admin
      .from('tenant_customer_properties')
      .select('id, scheduling_override')
      .eq('tenant_id', tenantId)
      .eq('customer_id', customerId),
    admin
      .from('tenant_memberships')
      .select('user_id')
      .eq('tenant_id', tenantId)
      .eq('is_active', true),
  ]);
  const memberIds = (members ?? []).map((member) => member.user_id);
  const { data: profiles } =
    memberIds.length > 0
      ? await admin.from('user_profiles').select('user_id, display_name').in('user_id', memberIds)
      : { data: [] };

  return {
    facts: schedulingFactsFromRow(prefRow),
    employees: memberIds.map((id) => ({
      id,
      label:
        profiles?.find((profile) => profile.user_id === id)?.display_name?.trim() || 'Team member',
    })),
    overrides: Object.fromEntries(
      (properties ?? []).map((property) => [property.id, property.scheduling_override]),
    ) as Record<string, unknown>,
  };
}
