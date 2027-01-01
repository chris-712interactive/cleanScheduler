'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { MapPin, Phone } from 'lucide-react';
import { googleMapsDirectionsUrl } from '@/lib/geo/googleMapsDirectionsUrl';
import { StatusPill } from '@/components/ui/StatusPill';
import { Button } from '@/components/ui/Button';
import { ScheduleAssigneeAvatars } from '@/components/schedule/ScheduleAssigneeAvatars';
import type { ScheduleAssigneeChip } from '@/lib/schedule/assigneeDisplay';
import {
  formatCustomerPreferredBilling,
  isElectronicPreferredBilling,
} from '@/lib/tenant/customerBillingPreference';
import {
  CUSTOMER_PAYMENT_METHOD_LABEL,
  type TenantPaymentMethod,
} from '@/lib/tenant/operationalSettings';
import { formatCentsAsDollars } from '@/lib/billing/parseMoney';
import {
  resolveExpectedAmountCentsSync,
  visitHasBillableAmount,
} from '@/lib/billing/resolveVisitExpectedAmount';
import {
  formatDateTimeInTimeZone,
  formatVisitDuration,
  formatVisitTime,
} from '@/lib/datetime/formatInTimeZone';
import {
  VISIT_DISPLAY_STATUS_LABEL,
  VISIT_DISPLAY_STATUS_TONE,
  visitDisplayStatus,
} from '@/lib/schedule/visitDisplayStatus';
import {
  canCheckInToVisit,
  canCompleteVisit,
  canManageScheduledVisit,
} from '@/lib/schedule/visitFieldWork';
import type { TenantRole } from '@/lib/auth/types';
import type { PermissionKey } from '@/lib/tenant/permissionCatalog';
import type { VisitProofPhotoRow } from '@/lib/visits/visitProofPhotos';
import type { VisitChecklistItem } from '@/lib/visits/visitChecklist';
import type { RelatedRecordsSnapshot } from '@/lib/tenant/relatedRecordsTypes';
import {
  mergeVisitDetailPatch,
  type CheckInLocationStatus,
  type CollectedMethod,
  type VisitDetailPatch,
  type VisitStatus,
} from '@/lib/tenant/visitDetailPatch';
import { formatCheckInLocationProof } from '@/lib/schedule/checkInLocation';
import { VisitProofPhotos } from '@/components/visits/VisitProofPhotos';
import { FieldEmployeeVisitDetail } from './FieldEmployeeVisitDetail';
import { DeleteVisitButton } from './DeleteVisitButton';
import { reopenCompletedVisitAction } from '@/app/tenant/customers/coverageActions';
import { VisitFieldWorkPanel } from './VisitFieldWorkPanel';
import { VisitChecklistPanel } from './VisitChecklistPanel';
import { VisitScheduleEditPanel } from './VisitScheduleEditPanel';
import { VisitJobPriceForm } from './VisitJobPriceForm';
import { VisitJobDetailsForm } from './VisitJobDetailsForm';
import { ConsultationIntakeForm } from './ConsultationIntakeForm';
import type { TenantServiceSegment } from '@/lib/tenant/serviceSegment';
import type { CustomerPropertyKind } from '@/lib/tenant/propertyKindLabels';
import type {
  ConsultationIntake,
  ConsultationIntakeFieldKey,
} from '@/lib/visits/consultationIntake';
import type { SavedCrewOption } from '@/lib/crews/loadSavedCrews';
import type { EmployeeOption } from './ScheduleVisitForm';
import styles from './visitDetail.module.scss';

function formatTimestamp(iso: string | null, timeZone: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone });
}

export type VisitDetailSnapshot = {
  visitId: string;
  tenantSlug: string;
  tenantTimezone: string;
  title: string;
  customerName: string;
  customerPhone: string | null;
  customerEmail: string;
  siteLine: string;
  mapsAddress: string;
  accessCodesText: string | null;
  preferredPaymentMethod: TenantPaymentMethod | null;
  quoteTitle: string | null;
  quoteId: string | null;
  quoteAmountCents: number | null;
  notes: string | null;
  customerFieldNotes: string | null;
  communityName: string | null;
  siteNotes: string | null;
  assignees: ScheduleAssigneeChip[];
  assigneeUserIds: string[];
  actorUserId: string;
  actorRole: TenantRole;
  actorPermissions?: PermissionKey[];
  isFieldEmployee: boolean;
  canUseProofPhotos: boolean;
  canUseGpsCheckIn: boolean;
  proofPhotosSharedWithCustomers: boolean;
  proofPhotos: VisitProofPhotoRow[];
  startsAt: string;
  endsAt: string;
  durationHours: number;
  durationSourceLabel: string;
  status: VisitStatus;
  expectedAmountCents: number | null;
  checkedInAt: string | null;
  checkInLat: number | null;
  checkInLng: number | null;
  checkInAccuracyM: number | null;
  checkInLocationStatus: CheckInLocationStatus | null;
  completedAt: string | null;
  completionPaymentCollected: boolean | null;
  completionCollectedMethod: CollectedMethod | null;
  completionCollectedAmountCents: number | null;
  completionCheckNumber: string | null;
  completionPaymentReference: string | null;
  completionAppliedExtras: Array<{ id: string; label: string; amountCents: number }>;
  extraServices: Array<{ id: string; label: string; amountCents: number }>;
  extrasIncludedInPrice: boolean;
  quotePricing: {
    amount_cents: number | null;
    tax_mode: 'none' | 'exclusive';
    tax_rate_bps: number;
    quote_discount_kind: 'none' | 'percent' | 'fixed_cents';
    quote_discount_value: number;
  } | null;
  quoteLines: Array<{
    id: string;
    service_label: string;
    display_title?: string | null;
    frequency: 'one_time' | 'weekly' | 'biweekly' | 'monthly' | 'custom';
    amount_cents: number;
    line_discount_kind: 'none' | 'percent' | 'fixed_cents';
    line_discount_value: number;
    service_template_id: string | null;
    sort_order: number;
  }>;
  completionInvoiceId: string | null;
  coverageKind: 'covered' | 'waiting' | 'makeup' | 'extra' | null;
  coveragePartyRequired: boolean;
  visitPurpose: 'service' | 'consultation';
  propertyKind: CustomerPropertyKind;
  consultationIntake: ConsultationIntake | null;
  consultationRequiredFields: ConsultationIntakeFieldKey[];
  checklistItems: VisitChecklistItem[];
  onOurWayEnabled: boolean;
  onOurWayAlreadySent: boolean;
  recurringRuleId: string | null;
};

export function VisitDetailCard({
  initial,
  employeeOptions = [],
  savedCrews = [],
  relatedRecords,
  scrollToFieldActions = false,
  jobTypeLabels = [],
  serviceSegment = 'both',
}: {
  initial: VisitDetailSnapshot;
  employeeOptions?: EmployeeOption[];
  savedCrews?: SavedCrewOption[];
  relatedRecords?: RelatedRecordsSnapshot | null;
  scrollToFieldActions?: boolean;
  jobTypeLabels?: string[];
  serviceSegment?: TenantServiceSegment;
}) {
  const [visit, setVisit] = useState(initial);

  useEffect(() => {
    if (!scrollToFieldActions) return;
    document
      .getElementById('field-actions')
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [scrollToFieldActions]);

  const onVisitPatch = useCallback((patch: VisitDetailPatch) => {
    setVisit((current) => mergeVisitDetailPatch(current, patch));
  }, []);

  const defaultAmountCents = useMemo(
    () =>
      resolveExpectedAmountCentsSync({
        expectedAmountCents: visit.expectedAmountCents,
        quoteAmountCents: visit.quoteAmountCents,
      }),
    [visit.expectedAmountCents, visit.quoteAmountCents],
  );

  const isConsultation = visit.visitPurpose === 'consultation';

  const hasBillableAmount =
    isConsultation ||
    visitHasBillableAmount({
      expectedAmountCents: visit.expectedAmountCents,
      quoteAmountCents: visit.quoteAmountCents,
    });

  const actorPermissions = visit.actorPermissions ? new Set(visit.actorPermissions) : undefined;
  const fieldParams = {
    status: visit.status,
    checkedInAt: visit.checkedInAt,
    actorUserId: visit.actorUserId,
    assigneeUserIds: visit.assigneeUserIds,
    actorRole: visit.actorRole,
    permissions: actorPermissions,
  };

  const showCheckIn = canCheckInToVisit(fieldParams);
  const showComplete = canCompleteVisit(fieldParams);
  const canManage = canManageScheduledVisit(visit.actorRole, actorPermissions);
  const canDelete = canManage;
  const canEditJobDetails = canManage && !visit.isFieldEmployee && visit.status === 'scheduled';
  const showScheduleEdit =
    visit.status === 'scheduled' && !visit.checkedInAt && canManage && !visit.isFieldEmployee;
  const showFieldWork = showCheckIn || showComplete;
  const durationLabel = formatVisitDuration(visit.startsAt, visit.endsAt);
  const whenDateLabel = formatDateTimeInTimeZone(visit.startsAt, visit.tenantTimezone, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
  const whenTimeLabel = `${formatVisitTime(visit.startsAt, visit.tenantTimezone)} – ${formatVisitTime(visit.endsAt, visit.tenantTimezone)}`;
  const priceLabel = isConsultation
    ? 'Consultation'
    : hasBillableAmount
      ? `$${formatCentsAsDollars(defaultAmountCents ?? 0)}`
      : 'Price needed';

  const checkInLocationProof =
    visit.canUseGpsCheckIn && visit.checkInLocationStatus
      ? formatCheckInLocationProof({
          status: visit.checkInLocationStatus,
          lat: visit.checkInLat,
          lng: visit.checkInLng,
          accuracyM: visit.checkInAccuracyM,
        })
      : null;

  if (visit.isFieldEmployee) {
    return (
      <FieldEmployeeVisitDetail
        visit={visit}
        showFieldWork={showFieldWork}
        showCheckIn={showCheckIn}
        showComplete={showComplete}
        defaultAmountCents={defaultAmountCents}
        hasBillableAmount={hasBillableAmount}
        onVisitPatch={onVisitPatch}
        serviceSegment={serviceSegment}
      />
    );
  }

  return (
    <div className={styles.workspace}>
      <div className={styles.summaryStrip} aria-label="Appointment overview">
        <StatusPill
          tone={VISIT_DISPLAY_STATUS_TONE[visitDisplayStatus(visit.status, visit.checkedInAt)]}
        >
          {VISIT_DISPLAY_STATUS_LABEL[visitDisplayStatus(visit.status, visit.checkedInAt)]}
        </StatusPill>
        <span className={styles.summaryDivider} aria-hidden />
        <div className={styles.summaryItem}>
          <span className={styles.summaryLabel}>When</span>
          <span className={styles.summaryValue}>
            <span className={styles.whenDate}>{whenDateLabel}</span>
            <span className={styles.whenTime}>
              {whenTimeLabel}
              {durationLabel ? (
                <span className={styles.summaryMuted}> · {durationLabel}</span>
              ) : null}
            </span>
          </span>
        </div>
        <span className={styles.summaryDivider} aria-hidden />
        <div className={styles.summaryItem}>
          <span className={styles.summaryLabel}>Crew</span>
          {visit.assignees.length > 0 ? (
            <ScheduleAssigneeAvatars assignees={visit.assignees} size="sm" />
          ) : (
            <span className={styles.summaryMuted}>Unassigned</span>
          )}
        </div>
        <span className={styles.summaryDivider} aria-hidden />
        <div className={styles.summaryItem}>
          <span className={styles.summaryLabel}>Price</span>
          <span
            className={hasBillableAmount ? styles.summaryValue : styles.summaryMuted}
            data-warn={!hasBillableAmount || undefined}
          >
            {priceLabel}
          </span>
        </div>
      </div>

      <div className={styles.workspaceGrid}>
        <div className={styles.workspaceMain}>
          {visit.visitPurpose === 'consultation' ? (
            <ConsultationIntakeForm
              tenantSlug={visit.tenantSlug}
              visitId={visit.visitId}
              propertyKind={visit.propertyKind}
              initial={visit.consultationIntake}
              requiredFields={visit.consultationRequiredFields}
              canEdit={canManage && visit.status !== 'cancelled'}
              serviceSegment={serviceSegment}
            />
          ) : null}

          {visit.status === 'scheduled' &&
          visit.checkedInAt &&
          canManage &&
          !visit.isFieldEmployee ? (
            <p className={styles.fieldWorkCopy} role="status">
              This job is checked in, so the appointment time cannot be changed from here.
            </p>
          ) : null}

          {showScheduleEdit ? (
            <VisitScheduleEditPanel
              tenantSlug={visit.tenantSlug}
              tenantTimezone={visit.tenantTimezone}
              visitId={visit.visitId}
              startsAtIso={visit.startsAt}
              endsAtIso={visit.endsAt}
              durationHours={visit.durationHours}
              durationSourceLabel={visit.durationSourceLabel}
              currentAssigneeUserIds={visit.assigneeUserIds}
              employeeOptions={employeeOptions}
              savedCrews={savedCrews}
              isConsultation={isConsultation}
              seriesVisit={Boolean(visit.recurringRuleId)}
              onVisitPatch={onVisitPatch}
            />
          ) : null}

          {showFieldWork ? (
            <section
              id="field-actions"
              className={styles.panel}
              aria-labelledby="field-actions-heading"
            >
              <h2 id="field-actions-heading" className={styles.panelTitle}>
                Field actions
              </h2>
              <VisitFieldWorkPanel
                tenantSlug={visit.tenantSlug}
                visitId={visit.visitId}
                canCheckIn={showCheckIn}
                canComplete={showComplete}
                checkedInAt={visit.checkedInAt}
                preferredPaymentMethod={visit.preferredPaymentMethod}
                defaultAmountCents={defaultAmountCents}
                customerHasEmail={Boolean(visit.customerEmail)}
                canAttachProofPhotos={visit.canUseProofPhotos}
                canUseGpsCheckIn={visit.canUseGpsCheckIn}
                proofPhotosSharedWithCustomers={visit.proofPhotosSharedWithCustomers}
                isFieldEmployee={visit.isFieldEmployee}
                hasBillableAmount={hasBillableAmount}
                isConsultation={isConsultation}
                initialNotes={visit.notes ?? ''}
                coverageKind={visit.coverageKind}
                extraServices={visit.extraServices}
                extrasIncludedInPrice={visit.extrasIncludedInPrice}
                quotePricing={visit.quotePricing}
                quoteLines={visit.quoteLines}
                onVisitPatch={onVisitPatch}
                onOurWayEnabled={visit.onOurWayEnabled}
                onOurWayAlreadySent={visit.onOurWayAlreadySent}
                tenantTimezone={visit.tenantTimezone}
                compact
              />
            </section>
          ) : null}

          {visit.checklistItems.length > 0 ? (
            <VisitChecklistPanel
              tenantSlug={visit.tenantSlug}
              visitId={visit.visitId}
              items={visit.checklistItems}
              readOnly={visit.status === 'completed' || visit.status === 'cancelled'}
            />
          ) : null}

          {visit.proofPhotos.length > 0 ? (
            <section className={`${styles.panel} ${styles.proofPanel}`}>
              <VisitProofPhotos
                photos={visit.proofPhotos}
                description="Proof photos from completion."
              />
            </section>
          ) : null}
        </div>

        <aside className={styles.workspaceAside}>
          <section className={styles.panel} aria-labelledby="customer-heading">
            <h2 id="customer-heading" className={styles.panelTitle}>
              Customer &amp; visit
            </h2>
            <dl className={styles.metaList}>
              <div className={styles.metaRow}>
                <dt className={styles.metaLabel}>Service</dt>
                <dd className={styles.metaValue}>{visit.title}</dd>
              </div>
              {visit.siteLine ? (
                <div className={styles.metaRow}>
                  <dt className={styles.metaLabel}>Location</dt>
                  <dd className={styles.metaValue}>
                    <MapPin size={14} aria-hidden style={{ verticalAlign: '-2px' }} />{' '}
                    {visit.mapsAddress ? (
                      <a
                        href={googleMapsDirectionsUrl(visit.mapsAddress)}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {visit.siteLine}
                      </a>
                    ) : (
                      visit.siteLine
                    )}
                  </dd>
                </div>
              ) : null}
              {visit.communityName ? (
                <div className={styles.metaRow}>
                  <dt className={styles.metaLabel}>Community</dt>
                  <dd className={styles.metaValue}>{visit.communityName}</dd>
                </div>
              ) : null}
              {visit.accessCodesText ? (
                <div className={styles.metaRow}>
                  <dt className={styles.metaLabel}>Entry codes</dt>
                  <dd className={styles.metaValue} style={{ whiteSpace: 'pre-line' }}>
                    {visit.accessCodesText}
                  </dd>
                </div>
              ) : null}
              {visit.customerPhone ? (
                <div className={styles.metaRow}>
                  <dt className={styles.metaLabel}>Phone</dt>
                  <dd className={styles.metaValue}>
                    <Phone size={14} aria-hidden style={{ verticalAlign: '-2px' }} />{' '}
                    <a href={`tel:${visit.customerPhone}`}>{visit.customerPhone}</a>
                  </dd>
                </div>
              ) : null}
              {visit.customerEmail ? (
                <div className={styles.metaRow}>
                  <dt className={styles.metaLabel}>Email</dt>
                  <dd className={styles.metaValue}>
                    <a href={`mailto:${visit.customerEmail}`}>{visit.customerEmail}</a>
                  </dd>
                </div>
              ) : null}
              {visit.preferredPaymentMethod ? (
                <div className={styles.metaRow}>
                  <dt className={styles.metaLabel}>Billing</dt>
                  <dd className={styles.metaValue}>
                    {formatCustomerPreferredBilling(visit.preferredPaymentMethod)}
                    {isElectronicPreferredBilling(visit.preferredPaymentMethod)
                      ? ' · Invoice after service'
                      : ' · Collect on site'}
                  </dd>
                </div>
              ) : null}
              {visit.quoteTitle ? (
                <div className={styles.metaRow}>
                  <dt className={styles.metaLabel}>Quote</dt>
                  <dd className={styles.metaValue}>
                    {visit.quoteId && !visit.isFieldEmployee ? (
                      <Link href={`/quotes/${visit.quoteId}`}>{visit.quoteTitle}</Link>
                    ) : (
                      visit.quoteTitle
                    )}
                  </dd>
                </div>
              ) : null}
              {formatTimestamp(visit.checkedInAt, visit.tenantTimezone) ? (
                <div className={styles.metaRow}>
                  <dt className={styles.metaLabel}>Checked in</dt>
                  <dd className={styles.metaValue}>
                    {formatTimestamp(visit.checkedInAt, visit.tenantTimezone)}
                  </dd>
                </div>
              ) : null}
              {checkInLocationProof ? (
                <div className={styles.metaRow}>
                  <dt className={styles.metaLabel}>Check-in location</dt>
                  <dd className={styles.metaValue}>
                    {checkInLocationProof.mapsUrl ? (
                      <a
                        href={checkInLocationProof.mapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {checkInLocationProof.label}
                      </a>
                    ) : (
                      checkInLocationProof.label
                    )}
                  </dd>
                </div>
              ) : null}
              {formatTimestamp(visit.completedAt, visit.tenantTimezone) ? (
                <div className={styles.metaRow}>
                  <dt className={styles.metaLabel}>Completed</dt>
                  <dd className={styles.metaValue}>
                    {formatTimestamp(visit.completedAt, visit.tenantTimezone)}
                  </dd>
                </div>
              ) : null}
              {visit.completionPaymentCollected != null ? (
                <div className={styles.metaRow}>
                  <dt className={styles.metaLabel}>Payment</dt>
                  <dd className={styles.metaValue}>
                    {visit.completionPaymentCollected
                      ? visit.completionCollectedMethod
                        ? `${CUSTOMER_PAYMENT_METHOD_LABEL[visit.completionCollectedMethod]} · $${formatCentsAsDollars(visit.completionCollectedAmountCents ?? 0)}${
                            visit.completionPaymentReference
                              ? ` · ${visit.completionPaymentReference}`
                              : visit.completionCheckNumber
                                ? ` · Check #${visit.completionCheckNumber}`
                                : ''
                          }`
                        : 'Collected on site'
                      : 'Not collected — invoice sent'}
                    {visit.completionInvoiceId && !visit.isFieldEmployee ? (
                      <>
                        {' '}
                        <Link href={`/billing/invoices/${visit.completionInvoiceId}`}>
                          View invoice
                        </Link>
                      </>
                    ) : null}
                  </dd>
                </div>
              ) : null}
              {visit.completionAppliedExtras.length > 0 ? (
                <div className={styles.metaRow}>
                  <dt className={styles.metaLabel}>Extra services</dt>
                  <dd className={styles.metaValue}>
                    {visit.completionAppliedExtras
                      .map(
                        (extra) => `${extra.label} ($${formatCentsAsDollars(extra.amountCents)})`,
                      )
                      .join(', ')}
                  </dd>
                </div>
              ) : null}
            </dl>
          </section>

          {relatedRecords && relatedRecords.links.length > 0 ? (
            <section className={styles.panel} aria-labelledby="related-heading">
              <h2 id="related-heading" className={styles.panelTitle}>
                Related
              </h2>
              <ul className={styles.relatedLinks}>
                {relatedRecords.links.map((link) => (
                  <li key={`${link.href}-${link.label}`}>
                    <Link href={link.href} className={styles.relatedLink} title={link.detail}>
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {canEditJobDetails ? (
            <section className={styles.panel} aria-labelledby="notes-heading">
              <h2 id="notes-heading" className={styles.panelTitle}>
                Job details
              </h2>
              <VisitJobDetailsForm
                tenantSlug={visit.tenantSlug}
                visitId={visit.visitId}
                title={visit.title}
                notes={visit.notes ?? ''}
                jobTypeLabels={jobTypeLabels}
                isConsultation={isConsultation}
                seriesVisit={Boolean(visit.recurringRuleId)}
                onVisitPatch={onVisitPatch}
              />
            </section>
          ) : visit.notes ? (
            <section className={styles.panel} aria-labelledby="notes-heading">
              <h2 id="notes-heading" className={styles.panelTitle}>
                Job notes
              </h2>
              <p className={styles.notesBlock}>{visit.notes}</p>
            </section>
          ) : null}

          {visit.customerFieldNotes ? (
            <section className={styles.panel} aria-labelledby="crew-notes-heading">
              <h2 id="crew-notes-heading" className={styles.panelTitle}>
                Customer notes
              </h2>
              <p className={styles.notesBlock}>{visit.customerFieldNotes}</p>
            </section>
          ) : null}

          {visit.siteNotes ? (
            <section className={styles.panel} aria-labelledby="site-notes-heading">
              <h2 id="site-notes-heading" className={styles.panelTitle}>
                Location notes
              </h2>
              <p className={styles.notesBlock}>{visit.siteNotes}</p>
            </section>
          ) : null}

          {canManage && visit.status === 'scheduled' ? (
            <section className={styles.panel} aria-labelledby="price-heading">
              <h2 id="price-heading" className={styles.panelTitle}>
                Job price
              </h2>
              <VisitJobPriceForm
                tenantSlug={visit.tenantSlug}
                visitId={visit.visitId}
                currentAmountCents={defaultAmountCents}
                onVisitPatch={onVisitPatch}
                seriesVisit={Boolean(visit.recurringRuleId)}
                compact
              />
            </section>
          ) : null}

          {canManage && visit.status === 'completed' ? (
            <section className={styles.panel}>
              <form action={reopenCompletedVisitAction}>
                <input type="hidden" name="tenant_slug" value={visit.tenantSlug} />
                <input type="hidden" name="visit_id" value={visit.visitId} />
                <p className={styles.adminHint}>
                  Return this visit to the calendar. A covered clean gives its slot back.
                </p>
                <Button type="submit" variant="secondary">
                  Reopen visit
                </Button>
              </form>
            </section>
          ) : null}

          {canDelete ? (
            <section className={styles.panel}>
              <div className={styles.adminRow}>
                <p className={styles.adminHint}>Permanently remove this visit from the schedule.</p>
                <DeleteVisitButton
                  tenantSlug={visit.tenantSlug}
                  visitId={visit.visitId}
                  requiresCoverageParty={visit.coveragePartyRequired}
                />
              </div>
            </section>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
