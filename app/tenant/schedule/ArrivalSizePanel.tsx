import { randomUUID } from 'node:crypto';
import { formatCentsAsDollars } from '@/lib/billing/parseMoney';
import {
  captureChargeLabel,
  DECLINED_BOOKING_CAPTURE_MESSAGE,
} from '@/lib/booking/bookingSafeguards';
import { saveArrivalSizeAction } from '@/app/tenant/schedule/arrivalSizeActions';
import { CaptureBookingForm } from '@/app/tenant/settings/booking-requests/review/CaptureBookingForm';
import styles from './arrivalSize.module.scss';

type SizeBooking = {
  id: string;
  customer_bedrooms: number | null;
  customer_bathrooms: number | null;
  customer_sqft: number | null;
  record_bedrooms: number | null;
  record_bathrooms: number | null;
  record_sqft: number | null;
  size_mismatch: boolean;
  size_mismatch_resolved_at: string | null;
  arrival_bedrooms: number | null;
  arrival_bathrooms: number | null;
  arrival_sqft: number | null;
  quoted_amount_cents: number | null;
  adjusted_amount_cents: number | null;
  price_cents: number;
  authorization_state: string;
  authorization_amount_cents: number | null;
  balance_due_cents: number;
  review_status: string;
};

function sizeText(bedrooms: number | null, bathrooms: number | null, sqft: number | null): string {
  const parts = [
    bedrooms == null ? null : `${bedrooms} bed`,
    bathrooms == null ? null : `${bathrooms} bath`,
    sqft == null ? null : `${sqft.toLocaleString('en-US')} sq ft`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : 'Not provided';
}

export function ArrivalSizePanel({
  tenantSlug,
  visitId,
  booking,
  canCapture,
}: {
  tenantSlug: string;
  visitId: string;
  booking: SizeBooking;
  canCapture: boolean;
}) {
  const flagged = booking.size_mismatch && !booking.size_mismatch_resolved_at;
  const due = booking.adjusted_amount_cents ?? booking.quoted_amount_cents ?? booking.price_cents;
  const chargeAttempt = randomUUID();
  const captureLabel = captureChargeLabel({
    authorizationState: booking.authorization_state,
    dueCents: due,
    balanceDueCents: booking.balance_due_cents,
  });
  const bedrooms = booking.arrival_bedrooms ?? booking.customer_bedrooms;
  const bathrooms = booking.arrival_bathrooms ?? booking.customer_bathrooms;
  const sqft = booking.arrival_sqft ?? booking.customer_sqft;

  return (
    <section className={styles.arrivalCheck}>
      <h2 className={styles.arrivalTitle}>Home size</h2>
      {flagged ? (
        <p className={styles.flag}>Home details differ from the public record and need a look.</p>
      ) : null}
      <p className={styles.arrivalNote}>
        Customer entered{' '}
        {sizeText(booking.customer_bedrooms, booking.customer_bathrooms, booking.customer_sqft)}.
        Public record{' '}
        {sizeText(booking.record_bedrooms, booking.record_bathrooms, booking.record_sqft)}.
      </p>
      <p className={styles.arrivalNote}>
        Quoted ${formatCentsAsDollars(booking.quoted_amount_cents ?? booking.price_cents)}
        {booking.adjusted_amount_cents != null
          ? ` · Adjusted $${formatCentsAsDollars(booking.adjusted_amount_cents)}`
          : ''}
        {booking.authorization_state === 'authorized' && booking.authorization_amount_cents != null
          ? ` · Card hold $${formatCentsAsDollars(booking.authorization_amount_cents)}`
          : ''}
        {booking.balance_due_cents > 0
          ? ` · Still due $${formatCentsAsDollars(booking.balance_due_cents)}`
          : ''}
      </p>
      <form action={saveArrivalSizeAction} className={styles.arrivalGrid}>
        <input type="hidden" name="tenant_slug" value={tenantSlug} />
        <input type="hidden" name="visit_id" value={visitId} />
        <label>
          Bedrooms
          <input name="bedrooms" inputMode="numeric" defaultValue={bedrooms ?? ''} />
        </label>
        <label>
          Bathrooms
          <input name="bathrooms" inputMode="decimal" defaultValue={bathrooms ?? ''} />
        </label>
        <label>
          Square feet
          <input name="sqft" inputMode="numeric" defaultValue={sqft ?? ''} />
        </label>
        <button type="submit">Save size and price</button>
      </form>
      {canCapture &&
      (booking.authorization_state === 'authorized' ||
        booking.authorization_state === 'setup_saved' ||
        booking.authorization_state === 'captured_extra_due') ? (
        <CaptureBookingForm
          tenantSlug={tenantSlug}
          bookingId={booking.id}
          label={captureLabel.label}
          chargeAttempt={chargeAttempt}
          blockedMessage={
            booking.review_status === 'declined' ? DECLINED_BOOKING_CAPTURE_MESSAGE : null
          }
        />
      ) : null}
    </section>
  );
}
