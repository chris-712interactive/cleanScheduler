import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { PageHeader } from '@/components/portal/PageHeader';
import { Stack } from '@/components/layout/Stack';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { canManageTeamInvitesAndRoles } from '@/lib/tenant/employeePermissions';
import { createAdminClient } from '@/lib/supabase/server';
import { formatCentsAsDollars } from '@/lib/billing/parseMoney';
import { formatNextAppointmentWhen } from '@/lib/datetime/formatInTimeZone';
import {
  captureChargeLabel,
  DECLINED_BOOKING_CAPTURE_MESSAGE,
  DEPOSIT_REFUND_FAILED_MESSAGE,
} from '@/lib/booking/bookingSafeguards';
import {
  DEPOSIT_REFUND_PENDING_MESSAGE,
  REVIEW_IN_PROGRESS_MESSAGE,
  reviewClaimIsActive,
} from '@/lib/booking/pendingBookingReview';
import { CaptureBookingForm } from './CaptureBookingForm';
import { ReviewDecisionForms } from './ReviewDecisionForms';
import styles from '../booking-settings.module.scss';

export const dynamic = 'force-dynamic';

export default async function InstantBookingReviewPage() {
  const { tenantSlug } = await getPortalContext();
  const membership = await requireTenantPortalAccess(
    tenantSlug,
    '/settings/booking-requests/review',
  );
  const canEdit = canManageTeamInvitesAndRoles(membership.role);
  const admin = createAdminClient();
  const { data: tenant } = await admin
    .from('tenants')
    .select('timezone')
    .eq('id', membership.tenantId)
    .maybeSingle();
  const timezone = tenant?.timezone ?? 'America/New_York';
  const [{ data: pending }, { data: flagged }] = await Promise.all([
    admin
      .from('tenant_instant_bookings')
      .select(
        'id, customer_name, title, starts_at, status, review_status, review_claimed_at, deposit_refund_failed_at, deposit_refund_pending_at, customer_bedrooms, customer_bathrooms, customer_sqft, record_bedrooms, record_bathrooms, record_sqft, quoted_amount_cents, adjusted_amount_cents, price_cents, authorization_state, authorization_amount_cents, balance_due_cents, visit_id, size_mismatch, size_mismatch_resolved_at',
      )
      .eq('tenant_id', membership.tenantId)
      .eq('review_status', 'pending_approval')
      .order('created_at', { ascending: false })
      .limit(50),
    admin
      .from('tenant_instant_bookings')
      .select(
        'id, customer_name, title, starts_at, status, review_status, review_claimed_at, deposit_refund_failed_at, deposit_refund_pending_at, customer_bedrooms, customer_bathrooms, customer_sqft, record_bedrooms, record_bathrooms, record_sqft, quoted_amount_cents, adjusted_amount_cents, price_cents, authorization_state, authorization_amount_cents, balance_due_cents, visit_id, size_mismatch, size_mismatch_resolved_at',
      )
      .eq('tenant_id', membership.tenantId)
      .eq('size_mismatch', true)
      .is('size_mismatch_resolved_at', null)
      .order('created_at', { ascending: false })
      .limit(50),
  ]);
  const rows = [...(pending ?? []), ...(flagged ?? [])].filter(
    (row, index, all) => all.findIndex((item) => item.id === row.id) === index,
  );

  return (
    <>
      <PageHeader
        title="Booking review"
        titleHint="First large homes waiting for approval, and homes whose details differ from the public record."
        backHref="/settings/booking-requests"
        backLabel="Online booking"
      />
      <Stack gap={4}>
        {rows.length === 0 ? <p>Nothing is waiting for review.</p> : null}
        {rows.map((row) => {
          const due = row.adjusted_amount_cents ?? row.quoted_amount_cents ?? row.price_cents;
          const chargeAttempt = randomUUID();
          return (
            <section key={row.id} className={styles.section}>
              <h2 className={styles.sectionTitle}>
                {row.customer_name} · {row.title}
              </h2>
              <p className={styles.sectionLead}>
                {formatNextAppointmentWhen(row.starts_at, timezone)} · ${formatCentsAsDollars(due)}
                {row.review_status === 'pending_approval' ? ' · Waiting for approval' : ''}
                {row.size_mismatch && !row.size_mismatch_resolved_at
                  ? ' · Home details differ from the public record'
                  : ''}
              </p>
              <p className={styles.sectionLead}>
                Entered {row.customer_bedrooms ?? '—'} bed, {row.customer_bathrooms ?? '—'} bath,{' '}
                {row.customer_sqft ?? '—'} sq ft. Record {row.record_bedrooms ?? '—'} bed,{' '}
                {row.record_bathrooms ?? '—'} bath, {row.record_sqft ?? '—'} sq ft.
              </p>
              {row.visit_id ? (
                <p className={styles.sectionLead}>
                  <Link href={`/schedule/${row.visit_id}`}>Open visit</Link>
                </p>
              ) : null}
              {canEdit &&
              row.review_status === 'pending_approval' &&
              reviewClaimIsActive(row.review_claimed_at, Date.now()) ? (
                <p role="alert">{REVIEW_IN_PROGRESS_MESSAGE}</p>
              ) : null}
              {canEdit &&
              row.review_status === 'pending_approval' &&
              !reviewClaimIsActive(row.review_claimed_at, Date.now()) ? (
                <ReviewDecisionForms
                  tenantSlug={membership.tenantSlug}
                  bookingId={row.id}
                  refundFailedMessage={
                    row.deposit_refund_failed_at ? DEPOSIT_REFUND_FAILED_MESSAGE : null
                  }
                  refundPendingMessage={
                    !row.deposit_refund_failed_at && row.deposit_refund_pending_at
                      ? DEPOSIT_REFUND_PENDING_MESSAGE
                      : null
                  }
                />
              ) : null}
              {canEdit && row.review_status === 'declined' && row.deposit_refund_failed_at ? (
                <ReviewDecisionForms
                  tenantSlug={membership.tenantSlug}
                  bookingId={row.id}
                  hideApprove
                  refundFailedMessage={DEPOSIT_REFUND_FAILED_MESSAGE}
                />
              ) : null}
              {canEdit &&
              row.visit_id &&
              (row.authorization_state === 'authorized' ||
                row.authorization_state === 'setup_saved' ||
                row.authorization_state === 'captured_extra_due') ? (
                <CaptureBookingForm
                  tenantSlug={membership.tenantSlug}
                  bookingId={row.id}
                  chargeAttempt={chargeAttempt}
                  blockedMessage={
                    row.review_status === 'declined' ? DECLINED_BOOKING_CAPTURE_MESSAGE : null
                  }
                  label={
                    captureChargeLabel({
                      authorizationState: row.authorization_state,
                      dueCents: due,
                      balanceDueCents: row.balance_due_cents,
                    }).label
                  }
                />
              ) : null}
            </section>
          );
        })}
      </Stack>
    </>
  );
}
