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
  approveInstantBookingAction,
  captureInstantBookingAction,
  declineInstantBookingAction,
} from '../reviewActions';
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
        'id, customer_name, title, starts_at, status, review_status, customer_bedrooms, customer_bathrooms, customer_sqft, record_bedrooms, record_bathrooms, record_sqft, quoted_amount_cents, adjusted_amount_cents, price_cents, authorization_state, visit_id, size_mismatch, size_mismatch_resolved_at',
      )
      .eq('tenant_id', membership.tenantId)
      .eq('review_status', 'pending_approval')
      .order('created_at', { ascending: false })
      .limit(50),
    admin
      .from('tenant_instant_bookings')
      .select(
        'id, customer_name, title, starts_at, status, review_status, customer_bedrooms, customer_bathrooms, customer_sqft, record_bedrooms, record_bathrooms, record_sqft, quoted_amount_cents, adjusted_amount_cents, price_cents, authorization_state, visit_id, size_mismatch, size_mismatch_resolved_at',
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
              {canEdit && row.review_status === 'pending_approval' ? (
                <div className={styles.toggleGrid}>
                  <form action={approveInstantBookingAction}>
                    <input type="hidden" name="tenant_slug" value={membership.tenantSlug} />
                    <input type="hidden" name="booking_id" value={row.id} />
                    <button type="submit">Approve visit</button>
                  </form>
                  <form action={declineInstantBookingAction}>
                    <input type="hidden" name="tenant_slug" value={membership.tenantSlug} />
                    <input type="hidden" name="booking_id" value={row.id} />
                    <button type="submit">Decline</button>
                  </form>
                </div>
              ) : null}
              {canEdit &&
              row.visit_id &&
              (row.authorization_state === 'authorized' ||
                row.authorization_state === 'setup_saved') ? (
                <form action={captureInstantBookingAction}>
                  <input type="hidden" name="tenant_slug" value={membership.tenantSlug} />
                  <input type="hidden" name="booking_id" value={row.id} />
                  <button type="submit">Capture ${formatCentsAsDollars(due)}</button>
                </form>
              ) : null}
            </section>
          );
        })}
      </Stack>
    </>
  );
}
