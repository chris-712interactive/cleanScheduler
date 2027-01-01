import Link from 'next/link';
import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { getAuthContext } from '@/lib/auth/session';
import { createTenantPortalDbClient } from '@/lib/supabase/server';
import {
  customerHasAnyNameParts,
  formatCustomerDisplayName,
} from '@/lib/tenant/customerIdentityName';
import { formatPropertyAddressLine, formatVisitSiteLine } from '@/lib/tenant/formatPropertyAddress';
import { normalizeAssigneeRows } from '@/lib/schedule/mapAssigneeChips';
import { canManageScheduledVisit, isVisitAssignee } from '@/lib/schedule/visitFieldWork';
import {
  hasPermission,
  resolveMembershipPermissions,
} from '@/lib/tenant/resolveMembershipPermissions';
import { clearVisitAtRiskAction } from '../actions';
import { isMissingColumnError } from '@/lib/supabase/optionalColumn';
import type { TenantRole } from '@/lib/auth/types';
import {
  FIELD_EMPLOYEE_VISIT_DROPPED_COOKIE,
  fieldEmployeeVisitDroppedPath,
  isFieldEmployeeRole,
} from '@/lib/tenant/fieldEmployeeAccess';
import { canManageTeamInvitesAndRoles } from '@/lib/tenant/employeePermissions';
import { getVisitRelatedRecords } from '@/lib/tenant/relatedRecords';
import { loadAssignableSavedCrews } from '@/lib/crews/loadSavedCrews';
import { VisitDetailCard } from '../VisitDetailCard';
import { VisitQualityLogForm } from '../VisitQualityLogForm';
import { VisitQualityEventList } from '@/components/visits/VisitQualityEventList';
import { loadCustomerQualityEvents } from '@/lib/visits/loadVisitQualityEvents';
import { qualityEventsForVisitView } from '@/lib/visits/visitQualityEvents';
import { ArrivalSizePanel } from '../ArrivalSizePanel';
import { createAdminClient } from '@/lib/supabase/server';
import { loadTenantServiceSegment } from '@/lib/tenant/loadTenantServiceSegment';
import { capabilitiesForSegment, defaultPropertyKind } from '@/lib/tenant/serviceSegment';
import {
  previewVisitCoverage,
  propertyHasCoverageSubscription,
} from '@/lib/billing/applySubscriptionCoverage';
import {
  loadPropertyAccessCodes,
  propertyAccessCodeReadError,
} from '@/lib/security/propertyAccessCodeCrypto';
import {
  emptyPropertyAccessCodes,
  formatPropertyAccessCodes,
} from '@/lib/tenant/propertyAccessCodes';
import { schedulesVisitKind } from '@/lib/schedule/scheduleEligibility';
import { resolveVisitDurationForVisit } from '@/lib/schedule/resolveVisitDurationForVisit';
import { DEFAULT_VISIT_DURATION_HOURS } from '@/lib/schedule/visitDuration';
import { SCHEDULE_ISSUES_TAB_HREF } from '@/lib/tenant/scheduleIssuesQueue';
import { loadJobTypeCatalog, uniqueJobTypeLabels } from '@/lib/tenant/jobTypeCatalog';
import { listVisitProofPhotos } from '@/lib/visits/visitProofPhotos';
import { ensureVisitChecklistState } from '@/lib/visits/visitChecklistState';
import { loadFieldOfflineSnapshot } from '@/lib/schedule/loadFieldOfflineSnapshot';
import { FieldScheduleOfflineBanner } from '@/components/schedule/FieldScheduleOfflineBanner';
import { isFeatureEnabled, resolveTenantPlanTier } from '@/lib/billing/entitlements';
import { loadVisitDrive } from '@/lib/mileage/store';
import { visitCustomerEmailAlreadyLogged } from '@/lib/email/visitCustomerEmailLog';
import { parseStoredConsultationIntake } from '@/lib/visits/consultationIntake';
import { loadConsultationRequiredFields } from '@/lib/tenant/customerConsultation';
import type { CustomerPropertyKind } from '@/lib/tenant/propertyKindLabels';
import { sanitizeScheduleReturn } from '@/lib/schedule/scheduleViewMemory';
import {
  extrasIncludedInJobPrice,
  loadVisitQuoteExtraServices,
  parseStoredAppliedExtras,
} from '@/lib/visits/visitExtraServices';
import { resolveExpectedAmountCentsSync } from '@/lib/billing/resolveVisitExpectedAmount';
import styles from '../visitDetail.module.scss';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function TenantVisitDetailPage({ params, searchParams }: PageProps) {
  const { id: rawId } = await params;
  const sp = await searchParams;
  const fromIssues = sp.from === 'issues';
  const scheduleReturn = sanitizeScheduleReturn(typeof sp.return === 'string' ? sp.return : null);
  const visitId = rawId.trim();
  if (!UUID_RE.test(visitId)) notFound();

  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(tenantSlug, `/schedule/${visitId}`);
  const auth = await getAuthContext();
  const actorUserId = auth?.user.id ?? '';
  const actorRole = membership.role as TenantRole;
  const isFieldEmployee = isFieldEmployeeRole(actorRole);
  const actorPermissions = [
    ...(await resolveMembershipPermissions(createAdminClient(), membership)),
  ];

  const supabase = createTenantPortalDbClient();
  const { data: tenantRow } = await supabase
    .from('tenants')
    .select('timezone')
    .eq('id', membership.tenantId)
    .maybeSingle();
  const tenantTimezone = tenantRow?.timezone ?? 'America/New_York';
  const offlineSnapshotPromise = isFieldEmployee
    ? loadFieldOfflineSnapshot({
        admin: createAdminClient(),
        tenantId: membership.tenantId,
        userId: actorUserId,
        timeZone: tenantTimezone,
      })
    : Promise.resolve(null);

  const { data: row, error } = await supabase
    .from('tenant_scheduled_visits')
    .select(
      `
      id,
      title,
      starts_at,
      ends_at,
      status,
      notes,
      recurring_rule_id,
      customer_id,
      property_id,
      checked_in_at,
      checked_in_by_user_id,
      check_in_lat,
      check_in_lng,
      check_in_accuracy_m,
      check_in_location_status,
      completed_at,
      completed_by_user_id,
      completion_payment_collected,
      completion_collected_method,
      completion_check_number,
      completion_collected_amount_cents,
      completion_invoice_id,
      quote_id,
      quote_line_item_id,
      expected_amount_cents,
      visit_purpose,
      consultation_intake,
      customers (
        customer_identities (
          first_name,
          last_name,
          full_name,
          phone,
          email
        ),
        tenant_customer_profiles (
          preferred_payment_method,
          field_notes
        )
      ),
      tenant_customer_properties (
        label,
        address_line1,
        address_line2,
        city,
        state,
        postal_code,
        community_name,
        site_notes,
        property_kind
      ),
      tenant_quotes ( title, amount_cents ),
      tenant_scheduled_visit_assignees (
        user_id,
        user_profiles ( display_name, avatar_url )
      )
    `,
    )
    .eq('id', visitId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();

  if (error || !row) notFound();

  const coverageAdmin = createAdminClient();
  const [coverageDecision, coveragePartyRequired] = await Promise.all([
    previewVisitCoverage(coverageAdmin, membership.tenantId, visitId),
    propertyHasCoverageSubscription(
      coverageAdmin,
      membership.tenantId,
      row.customer_id,
      row.property_id,
    ),
  ]);
  const coveragePreview =
    coverageDecision?.kind === 'covered' ||
    coverageDecision?.kind === 'waiting' ||
    coverageDecision?.kind === 'makeup' ||
    coverageDecision?.kind === 'extra'
      ? coverageDecision.kind
      : null;

  const ident = row.customers?.customer_identities;
  const customerName =
    ident && customerHasAnyNameParts(ident) ? formatCustomerDisplayName(ident) : 'Customer';
  const customerPhone = ident?.phone?.trim() || null;
  const customerEmail = ident?.email?.trim() || '';
  const preferredPaymentMethod =
    row.customers?.tenant_customer_profiles?.preferred_payment_method ?? null;
  const quoteAmountRaw = row.tenant_quotes?.amount_cents;
  const loadedExtras = await loadVisitQuoteExtraServices(coverageAdmin, {
    tenantId: membership.tenantId,
    quoteId: row.quote_id,
    quoteLineItemId: row.quote_line_item_id,
  });
  const jobPriceCents = resolveExpectedAmountCentsSync({
    expectedAmountCents: row.expected_amount_cents,
    quoteAmountCents: quoteAmountRaw ?? null,
  });
  const extrasIncludedInPrice =
    jobPriceCents != null &&
    extrasIncludedInJobPrice({
      jobPriceCents,
      extraServices: loadedExtras.extraServices,
      quoteAmountCents: loadedExtras.quote?.amount_cents ?? quoteAmountRaw ?? null,
      primaryLineAmountCents: loadedExtras.primaryLineAmountCents,
    });
  const completionExtrasRead = await coverageAdmin
    .from('tenant_scheduled_visits')
    .select('completion_applied_extras, completion_payment_reference')
    .eq('id', visitId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();
  const storedAppliedExtras =
    completionExtrasRead.error &&
    (isMissingColumnError(completionExtrasRead.error, 'completion_applied_extras') ||
      isMissingColumnError(completionExtrasRead.error, 'completion_payment_reference'))
      ? []
      : parseStoredAppliedExtras(completionExtrasRead.data?.completion_applied_extras);
  const completionPaymentReference =
    completionExtrasRead.error &&
    isMissingColumnError(completionExtrasRead.error, 'completion_payment_reference')
      ? row.completion_check_number
      : (completionExtrasRead.data?.completion_payment_reference ?? row.completion_check_number);
  const prop = row.tenant_customer_properties;
  const mapsAddress = prop ? formatPropertyAddressLine(prop) : '';
  const siteLine = prop ? formatVisitSiteLine(prop.label, mapsAddress) : '';
  const communityName = prop?.community_name?.trim() || null;
  const siteNotes = prop?.site_notes?.trim() || null;
  const customerFieldNotes = row.customers?.tenant_customer_profiles?.field_notes?.trim() || null;
  const assignees = normalizeAssigneeRows(
    row.tenant_scheduled_visit_assignees as Parameters<typeof normalizeAssigneeRows>[0],
  );
  const assigneeUserIds = assignees.map((a) => a.userId);

  if (isFieldEmployee && !isVisitAssignee(assigneeUserIds, actorUserId)) {
    const droppedVisitId = (await cookies()).get(FIELD_EMPLOYEE_VISIT_DROPPED_COOKIE)?.value;
    if (droppedVisitId === visitId) {
      redirect(fieldEmployeeVisitDroppedPath());
    }
    redirect('/schedule?employee=me&access=visit');
  }

  const relatedRecords = await getVisitRelatedRecords(supabase, membership.tenantId, {
    id: row.id,
    customer_id: row.customer_id,
    quote_id: row.quote_id,
    completion_invoice_id: row.completion_invoice_id,
  });

  const canSeeClientRating =
    actorRole === 'owner' ||
    actorRole === 'admin' ||
    (actorRole === 'employee' && assignees.some((assignee) => assignee.userId === actorUserId));
  const admin = createAdminClient();
  let clientRating: { rating: number; comment: string | null } | null = null;
  if (canSeeClientRating) {
    const ratingRead = await admin
      .from('tenant_visit_ratings')
      .select('rating, comment')
      .eq('tenant_id', membership.tenantId)
      .eq('visit_id', visitId)
      .maybeSingle();
    if (!ratingRead.error && ratingRead.data) clientRating = ratingRead.data;
  }
  const riskRead = await admin
    .from('tenant_scheduled_visits')
    .select('schedule_risk')
    .eq('id', visitId)
    .eq('tenant_id', membership.tenantId)
    .maybeSingle();
  const scheduleRisk =
    riskRead.error && isMissingColumnError(riskRead.error, 'schedule_risk')
      ? null
      : (riskRead.data?.schedule_risk ?? null);
  const loadedAccessCodes = row.property_id
    ? await loadPropertyAccessCodes(admin, membership.tenantId, row.property_id)
    : null;
  const accessCodesText = loadedAccessCodes?.unreadable
    ? propertyAccessCodeReadError()
    : formatPropertyAccessCodes(loadedAccessCodes?.codes ?? emptyPropertyAccessCodes());
  const [tier, serviceSegment] = await Promise.all([
    resolveTenantPlanTier(admin, membership.tenantId),
    loadTenantServiceSegment(admin, membership.tenantId),
  ]);
  const canUseProofPhotos = isFeatureEnabled(tier, 'proofOfServicePhotos');
  const canUseGpsCheckIn = isFeatureEnabled(tier, 'gpsVerifiedCheckIn');
  const proofPhotosSharedWithCustomers = isFeatureEnabled(tier, 'proofOfServicePortalShare');
  const canUseChecklists = isFeatureEnabled(tier, 'visitChecklists');
  const canUseJobCosting = isFeatureEnabled(tier, 'jobCosting');
  const visitDrive = canUseJobCosting
    ? await loadVisitDrive({ admin, tenantId: membership.tenantId, visitId })
    : null;

  const proofPhotos =
    row.status === 'completed' && canUseProofPhotos
      ? await listVisitProofPhotos(admin, visitId)
      : [];

  const checklistItems = canUseChecklists
    ? await ensureVisitChecklistState(admin, {
        tenantId: membership.tenantId,
        visitId,
      })
    : [];

  const fieldAction = typeof sp.action === 'string' ? sp.action.trim().toLowerCase() : '';
  const durationResolution =
    !isFieldEmployee && row.status === 'scheduled'
      ? await resolveVisitDurationForVisit(admin, membership.tenantId, visitId)
      : null;
  const durationHours = durationResolution?.durationHours ?? DEFAULT_VISIT_DURATION_HOURS;
  const durationSourceLabel =
    durationResolution?.sourceLabel ??
    (row.visit_purpose === 'consultation'
      ? 'Consultation default'
      : `Default (${DEFAULT_VISIT_DURATION_HOURS} hr)`);

  let employeeOptions: { id: string; label: string }[] = [];
  if (!isFieldEmployee) {
    const membersRes = await supabase
      .from('tenant_memberships')
      .select('user_id, role, exclude_from_job_schedule, exclude_from_consultation_schedule')
      .eq('tenant_id', membership.tenantId)
      .eq('is_active', true)
      .order('role', { ascending: true });

    const memberUserIds = [...new Set((membersRes.data ?? []).map((m) => m.user_id))];
    const { data: memberProfiles } =
      memberUserIds.length > 0
        ? await supabase
            .from('user_profiles')
            .select('user_id, display_name')
            .in('user_id', memberUserIds)
        : { data: [] as { user_id: string; display_name: string | null }[] };

    const displayByUserId = new Map((memberProfiles ?? []).map((p) => [p.user_id, p.display_name]));
    const visitKind = row.visit_purpose === 'consultation' ? 'consultation' : 'service';
    employeeOptions = (membersRes.data ?? [])
      .filter((member) =>
        schedulesVisitKind(
          {
            role: member.role as TenantRole,
            excludeFromJobs: member.exclude_from_job_schedule,
            excludeFromConsultations: member.exclude_from_consultation_schedule,
          },
          visitKind,
        ),
      )
      .map((member) => ({
        id: member.user_id,
        label: `${displayByUserId.get(member.user_id)?.trim() || 'Member'} (${member.role})`,
      }));
  }

  const savedCrews = isFieldEmployee
    ? []
    : await loadAssignableSavedCrews(admin, membership.tenantId);

  const onOurWayFeature = isFeatureEnabled(tier, 'emailOnMyWay');
  let onOurWayEnabled = false;
  let onOurWayAlreadySent = false;
  if (onOurWayFeature && row.status === 'scheduled' && !row.checked_in_at) {
    const [{ data: opsRow }, alreadySent] = await Promise.all([
      admin
        .from('tenant_operational_settings')
        .select('email_notify_on_my_way')
        .eq('tenant_id', membership.tenantId)
        .maybeSingle(),
      visitCustomerEmailAlreadyLogged(admin, {
        tenantId: membership.tenantId,
        visitId,
        kind: 'on_my_way',
      }),
    ]);
    onOurWayEnabled = Boolean(opsRow?.email_notify_on_my_way);
    onOurWayAlreadySent = alreadySent;
  }

  const consultationRequiredFields =
    row.visit_purpose === 'consultation'
      ? await loadConsultationRequiredFields(admin, membership.tenantId)
      : [];

  const { data: sizeBookings } = await coverageAdmin
    .from('tenant_instant_bookings')
    .select(
      'id, customer_bedrooms, customer_bathrooms, customer_sqft, record_bedrooms, record_bathrooms, record_sqft, size_mismatch, size_mismatch_resolved_at, arrival_bedrooms, arrival_bathrooms, arrival_sqft, quoted_amount_cents, adjusted_amount_cents, price_cents, authorization_state, authorization_amount_cents, balance_due_cents, review_status',
    )
    .eq('tenant_id', membership.tenantId)
    .eq('visit_id', visitId)
    .order('created_at', { ascending: false })
    .limit(1);
  const sizeBooking = sizeBookings?.[0] ?? null;

  const jobTypeLabels = isFieldEmployee
    ? []
    : uniqueJobTypeLabels(
        await loadJobTypeCatalog(admin, membership.tenantId, { activeOnly: true }),
      );

  const canLogQuality = hasPermission(new Set(actorPermissions), 'schedule.manage');
  const canReadQuality = canLogQuality || isFieldEmployee;
  const qualityLoad = canReadQuality
    ? await loadCustomerQualityEvents(admin, membership.tenantId, row.customer_id)
    : { events: [], status: 'ok' as const };
  const visitComplaints = qualityEventsForVisitView(qualityLoad.events, {
    visitId,
    propertyId: row.property_id,
  });

  const offlineSnapshot = await offlineSnapshotPromise;

  return (
    <>
      {isFieldEmployee ? <FieldScheduleOfflineBanner snapshot={offlineSnapshot} /> : null}
      <header className={styles.visitPageHeader}>
        <Link
          href={fromIssues ? SCHEDULE_ISSUES_TAB_HREF : (scheduleReturn ?? '/schedule')}
          className={styles.backLink}
        >
          ← {fromIssues ? 'Issues' : 'Schedule'}
        </Link>
        <div className={styles.visitPageTitles}>
          <h1 className={styles.visitPageTitle}>{customerName}</h1>
          <p className={styles.visitPageSubtitle}>
            {row.visit_purpose === 'consultation'
              ? 'Consultation visit'
              : row.title || 'Cleaning visit'}
          </p>
        </div>
      </header>

      {visitDrive ? (
        <p className={styles.visitPageSubtitle}>
          Drive on this job: {visitDrive.miles.toFixed(1)} mi
          {visitDrive.cents != null ? ` · $${(visitDrive.cents / 100).toFixed(2)}` : ''}
        </p>
      ) : null}

      {sizeBooking ? (
        <ArrivalSizePanel
          tenantSlug={membership.tenantSlug}
          visitId={visitId}
          booking={sizeBooking}
          canCapture={canManageTeamInvitesAndRoles(actorRole)}
        />
      ) : null}

      {scheduleRisk === 'payment_failed' &&
      canManageScheduledVisit(actorRole, new Set(actorPermissions)) ? (
        <form action={clearVisitAtRiskAction}>
          <input type="hidden" name="tenant_slug" value={membership.tenantSlug} />
          <input type="hidden" name="visit_id" value={visitId} />
          <button type="submit">Clear at risk</button>
        </form>
      ) : null}

      {clientRating ? (
        <p className={styles.ratingBadge} aria-label="Client rating">
          Client rating: {clientRating.rating} of 5
          {clientRating.comment ? ` — ${clientRating.comment}` : ''}
        </p>
      ) : null}

      {canReadQuality ? (
        <section className={styles.qualityRead} aria-label="Complaints">
          <h2 className={styles.visitPageSubtitle}>Complaints and re-cleans</h2>
          <VisitQualityEventList
            events={visitComplaints}
            status={qualityLoad.status}
            empty="No complaints for this visit or this service location."
          />
        </section>
      ) : null}

      {canLogQuality ? (
        <VisitQualityLogForm
          tenantSlug={membership.tenantSlug}
          visitId={visitId}
          cleaners={assignees.map((assignee) => ({
            id: assignee.userId,
            label: assignee.displayName,
          }))}
        />
      ) : null}

      <VisitDetailCard
        serviceSegment={serviceSegment}
        employeeOptions={employeeOptions}
        savedCrews={savedCrews}
        jobTypeLabels={jobTypeLabels}
        relatedRecords={!isFieldEmployee ? relatedRecords : null}
        scrollToFieldActions={fieldAction === 'checkin' || fieldAction === 'complete'}
        initial={{
          visitId,
          tenantSlug: membership.tenantSlug,
          tenantTimezone,
          title:
            row.title || (row.visit_purpose === 'consultation' ? 'Consultation' : 'Cleaning visit'),
          visitPurpose: row.visit_purpose ?? 'service',
          propertyKind:
            (prop?.property_kind as CustomerPropertyKind | undefined) ??
            defaultPropertyKind(capabilitiesForSegment(serviceSegment)),
          consultationIntake:
            row.visit_purpose === 'consultation'
              ? parseStoredConsultationIntake(row.consultation_intake)
              : null,
          consultationRequiredFields,
          customerName,
          customerPhone,
          customerEmail,
          siteLine,
          mapsAddress,
          accessCodesText,
          preferredPaymentMethod,
          quoteTitle: row.tenant_quotes?.title ?? null,
          quoteId: row.quote_id,
          quoteAmountCents: quoteAmountRaw ?? null,
          notes: row.notes,
          customerFieldNotes,
          communityName,
          siteNotes,
          assignees,
          assigneeUserIds,
          actorUserId,
          actorRole,
          actorPermissions,
          isFieldEmployee,
          canUseProofPhotos,
          canUseGpsCheckIn,
          proofPhotosSharedWithCustomers,
          proofPhotos,
          checklistItems,
          onOurWayEnabled,
          onOurWayAlreadySent,
          startsAt: row.starts_at,
          endsAt: row.ends_at,
          durationHours,
          durationSourceLabel,
          status: row.status,
          expectedAmountCents: row.expected_amount_cents,
          checkedInAt: row.checked_in_at,
          checkInLat: row.check_in_lat,
          checkInLng: row.check_in_lng,
          checkInAccuracyM: row.check_in_accuracy_m,
          checkInLocationStatus: row.check_in_location_status,
          completedAt: row.completed_at,
          completionPaymentCollected: row.completion_payment_collected,
          completionCollectedMethod: row.completion_collected_method,
          completionCollectedAmountCents: row.completion_collected_amount_cents,
          completionCheckNumber: row.completion_check_number,
          completionPaymentReference,
          completionAppliedExtras: storedAppliedExtras,
          extraServices: loadedExtras.extraServices,
          extrasIncludedInPrice,
          quotePricing: loadedExtras.quote,
          quoteLines: loadedExtras.lines,
          completionInvoiceId: row.completion_invoice_id,
          coverageKind: coveragePreview,
          coveragePartyRequired,
          recurringRuleId: row.recurring_rule_id,
        }}
      />
    </>
  );
}
