'use client';

import { useActionState, useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import { submitBookingRequestAction, type BookingRequestActionState } from './actions';
import type { BookingServiceOption } from '@/lib/tenant/serviceSegment';
import { BOOKING_PREFERRED_TIME_OPTIONS } from '@/lib/booking/preferredTimeOptions';
import { formatLeadPreferredDate } from '@/lib/booking/bookingRequestDetails';
import { BookingTurnstile } from './BookingTurnstile';
import styles from './book.module.scss';

const initial: BookingRequestActionState = {};

function RequiredMark() {
  return (
    <>
      {' '}
      <span className={styles.requiredMark} aria-hidden="true">
        *
      </span>
      <span className={styles.srOnly}> required</span>
    </>
  );
}

export function BookingRequestForm({
  tenantSlug,
  services,
  turnstileSiteKey = null,
}: {
  tenantSlug: string;
  services: BookingServiceOption[];
  turnstileSiteKey?: string | null;
}) {
  const [state, formAction, pending] = useActionState(submitBookingRequestAction, initial);
  const [challengeToken, setChallengeToken] = useState('');
  const [hideConfirmation, setHideConfirmation] = useState(false);
  useEffect(() => {
    if (pending) setHideConfirmation(false);
  }, [pending]);
  useFeedbackToast({
    error: state.error,
    success: state.success,
    successMessage: 'Thanks — we received your request and will follow up soon.',
    pending,
  });

  if (state.success && !hideConfirmation) {
    const confirmation = state.confirmation;
    return (
      <div className={styles.form} role="status">
        <h2 className={styles.stepTitle}>Thanks — we received your request</h2>
        <p className={styles.confirmLead}>
          The office will follow up with a quote. This does not book a time on the calendar.
        </p>
        {confirmation ? (
          <dl className={styles.confirmList}>
            <div>
              <dt>Name</dt>
              <dd>{confirmation.name}</dd>
            </div>
            <div>
              <dt>Email</dt>
              <dd>{confirmation.email}</dd>
            </div>
            {confirmation.phone ? (
              <div>
                <dt>Phone</dt>
                <dd>{confirmation.phone}</dd>
              </div>
            ) : null}
            {confirmation.serviceInterest ? (
              <div>
                <dt>Service</dt>
                <dd>{confirmation.serviceInterest}</dd>
              </div>
            ) : null}
            {confirmation.preferredDate ? (
              <div>
                <dt>Preferred date</dt>
                <dd>{formatLeadPreferredDate(confirmation.preferredDate)}</dd>
              </div>
            ) : null}
            {confirmation.homeSize ? (
              <div>
                <dt>Home size</dt>
                <dd>{confirmation.homeSize}</dd>
              </div>
            ) : null}
          </dl>
        ) : null}
        <p className={styles.confirmLead}>
          What happens next: the office reviews the request and contacts you.
        </p>
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            setChallengeToken('');
            setHideConfirmation(true);
          }}
        >
          Submit another request
        </Button>
      </div>
    );
  }

  return (
    <form action={formAction} className={styles.form}>
      <input type="hidden" name="tenant_slug" value={tenantSlug} />
      <p className={styles.requiredHint}>
        Required fields are marked with <span aria-hidden="true">*</span>
        <span className={styles.srOnly}> an asterisk</span>.
      </p>
      <div className={styles.honeypot} aria-hidden="true">
        <label>
          Company
          <input type="text" name="company" tabIndex={-1} autoComplete="off" />
        </label>
      </div>

      <label className={styles.field}>
        <span>
          Name
          <RequiredMark />
        </span>
        <input
          type="text"
          name="name"
          required
          aria-required="true"
          autoComplete="name"
          disabled={pending}
        />
      </label>
      <label className={styles.field}>
        <span>
          Email
          <RequiredMark />
        </span>
        <input
          type="email"
          name="email"
          required
          aria-required="true"
          autoComplete="email"
          disabled={pending}
        />
      </label>
      <label className={styles.field}>
        <span>Phone</span>
        <input type="tel" name="phone" autoComplete="tel" disabled={pending} />
      </label>
      <label className={styles.field}>
        <span>Service address</span>
        <input type="text" name="address_line1" autoComplete="street-address" disabled={pending} />
      </label>
      <div className={styles.row}>
        <label className={styles.field}>
          <span>City</span>
          <input type="text" name="city" autoComplete="address-level2" disabled={pending} />
        </label>
        <label className={styles.field}>
          <span>State</span>
          <input type="text" name="state" autoComplete="address-level1" disabled={pending} />
        </label>
        <label className={styles.field}>
          <span>ZIP</span>
          <input type="text" name="postal_code" autoComplete="postal-code" disabled={pending} />
        </label>
      </div>
      <fieldset className={styles.homeSize}>
        <legend>Home size (optional)</legend>
        <p className={styles.fieldHint}>
          Beds, baths, and approximate square feet help the office prepare an accurate quote.
        </p>
        <div className={styles.homeSizeRow}>
          <label className={styles.field}>
            <span>Bedrooms</span>
            <input type="text" name="bedrooms" inputMode="decimal" disabled={pending} />
          </label>
          <label className={styles.field}>
            <span>Bathrooms</span>
            <input type="text" name="bathrooms" inputMode="decimal" disabled={pending} />
          </label>
          <label className={styles.field}>
            <span>Approx. sq ft</span>
            <input type="text" name="sqft" inputMode="numeric" disabled={pending} />
          </label>
        </div>
      </fieldset>
      <label className={styles.field}>
        <span>Preferred date (optional)</span>
        <input type="date" name="preferred_date" disabled={pending} />
      </label>
      <label className={styles.field}>
        <span>Service type (optional)</span>
        <select name="service_interest" defaultValue="" disabled={pending}>
          <option value="">Select a service</option>
          {services.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <label className={styles.field}>
        <span>Preferred time (optional)</span>
        <select name="preferred_time_window" defaultValue="" disabled={pending}>
          {BOOKING_PREFERRED_TIME_OPTIONS.map((option) => (
            <option key={option.value || 'flexible'} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <label className={styles.field}>
        <span>
          How can we help?
          <RequiredMark />
        </span>
        <textarea name="message" rows={4} required aria-required="true" disabled={pending} />
      </label>
      <BookingTurnstile siteKey={turnstileSiteKey} onToken={setChallengeToken} />
      <Button
        type="submit"
        variant="primary"
        disabled={pending || (Boolean(turnstileSiteKey) && !challengeToken)}
      >
        {pending ? 'Sending…' : 'Request a quote'}
      </Button>
    </form>
  );
}
