'use client';

import { useActionState, useEffect, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { Button } from '@/components/ui/Button';
import { SmsOptInCheckboxLabel } from '@/components/legal/SmsOptInCheckboxLabel';
import {
  groupSlotsByDate,
  previewFeedback,
  previewMatchesOffer,
} from '@/lib/booking/bookingGuards';
import { CUSTOMER_ARRIVAL_NOTE } from '@/lib/booking/bookingSafeguards';
import { IMAGE_BATCH_MAX_BYTES, imageBatchError } from '@/lib/images/imageFiles';
import { PROOF_PHOTO_MAX_BYTES } from '@/lib/visits/proofPhotoLimits';
import {
  confirmInstantBookingAction,
  previewInstantBookingAction,
  type InstantConfirmState,
  type InstantPreviewState,
} from './instantActions';
import { BookingTurnstile } from './BookingTurnstile';
import styles from './book.module.scss';

type Offer = {
  id: string;
  name: string;
  durationMinutes: number;
  pricingMethod: 'flat' | 'per_sqft' | 'beds_baths';
};

type Frequency = {
  value: string;
  label: string;
};

const previewInitial: InstantPreviewState = {};
const confirmInitial: InstantConfirmState = {};

const DETAIL_FIELDS = [
  'name',
  'email',
  'phone',
  'address_line1',
  'city',
  'state',
  'postal_code',
  'bedrooms',
  'bathrooms',
  'sqft',
] as const;

function PreviewButton({ blocked }: { blocked: boolean }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant="primary" disabled={pending || blocked}>
      {pending ? 'Checking times…' : 'See times and price'}
    </Button>
  );
}

export function InstantBookingFlow({
  tenantSlug,
  offers,
  frequencies,
  collectCard,
  depositConfigured,
  authorizeQuote = false,
  priceTerms,
  priceTermsVersion,
  requirePhotos = false,
  minPhotos = 3,
  turnstileSiteKey = null,
}: {
  tenantSlug: string;
  offers: Offer[];
  frequencies: Frequency[];
  collectCard: boolean;
  depositConfigured: boolean;
  authorizeQuote?: boolean;
  priceTerms: string;
  priceTermsVersion: number;
  requirePhotos?: boolean;
  minPhotos?: number;
  turnstileSiteKey?: string | null;
}) {
  const [offerId, setOfferId] = useState(offers[0]?.id ?? '');
  const [preview, previewAction] = useActionState(previewInstantBookingAction, previewInitial);
  const [confirmState, confirmAction, confirmPending] = useActionState(
    confirmInstantBookingAction,
    confirmInitial,
  );
  const [details, setDetails] = useState<Record<string, string>>({});
  const [slotToken, setSlotToken] = useState('');
  const [frequency, setFrequency] = useState(frequencies[0]?.value ?? 'one_time');
  const [previewOfferId, setPreviewOfferId] = useState<string | null>(null);

  const [previewChallenge, setPreviewChallenge] = useState('');
  const [confirmChallenge, setConfirmChallenge] = useState('');
  const [prefill, setPrefill] = useState({ bedrooms: '', bathrooms: '', sqft: '' });
  const [sizeKey, setSizeKey] = useState(0);
  const [photoError, setPhotoError] = useState<string | null>(null);

  async function lookupPropertyRecord(form: HTMLFormElement) {
    const data = new FormData(form);
    const addressLine1 = String(data.get('address_line1') ?? '').trim();
    const city = String(data.get('city') ?? '').trim();
    const state = String(data.get('state') ?? '').trim();
    const postalCode = String(data.get('postal_code') ?? '').trim();
    if (!addressLine1 || !city || !state || !postalCode) return;
    try {
      const response = await fetch('/book/property-record', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tenantSlug, addressLine1, city, state, postalCode }),
      });
      if (!response.ok) return;
      const body = (await response.json()) as {
        bedrooms?: number | null;
        bathrooms?: number | null;
        sqft?: number | null;
      };
      const currentBeds = String(data.get('bedrooms') ?? '').trim();
      const currentBaths = String(data.get('bathrooms') ?? '').trim();
      const currentSqft = String(data.get('sqft') ?? '').trim();
      setPrefill({
        bedrooms: currentBeds || (body.bedrooms == null ? '' : String(body.bedrooms)),
        bathrooms: currentBaths || (body.bathrooms == null ? '' : String(body.bathrooms)),
        sqft: currentSqft || (body.sqft == null ? '' : String(body.sqft)),
      });
      setSizeKey((value) => value + 1);
    } catch {
      // Manual entry stays available when the lookup cannot run.
    }
  }
  const offer = offers.find((item) => item.id === offerId) ?? offers[0];
  const slots = previewMatchesOffer(previewOfferId, offer?.id ?? '') ? (preview.slots ?? []) : [];
  const selected = slots.find((slot) => slot.token === slotToken);

  useEffect(() => {
    if (confirmState.checkoutUrl) window.location.assign(confirmState.checkoutUrl);
  }, [confirmState.checkoutUrl]);

  if (confirmState.checkoutUrl) {
    return <p className={styles.lead}>Sending you to secure checkout…</p>;
  }

  if (confirmState.success) {
    return (
      <div className={styles.form} role="status">
        <h2 className={styles.stepTitle}>You&apos;re booked</h2>
        <p>
          {confirmState.title} is on the calendar
          {confirmState.whenLabel ? ` for ${confirmState.whenLabel}` : ''}.
          {confirmState.priceLabel ? ` Price ${confirmState.priceLabel}.` : ''} A confirmation is on
          its way.
        </p>
      </div>
    );
  }

  return (
    <div className={styles.stack}>
      <form
        action={previewAction}
        className={styles.form}
        onSubmit={(event) => {
          const data = new FormData(event.currentTarget);
          const next: Record<string, string> = {};
          for (const key of DETAIL_FIELDS) next[key] = String(data.get(key) ?? '');
          next.sms_opt_in = data.get('sms_opt_in') === 'on' ? 'on' : '';
          setDetails(next);
          setPreviewOfferId(offer?.id ?? null);
          setSlotToken('');
        }}
      >
        <input type="hidden" name="tenant_slug" value={tenantSlug} />
        <input type="hidden" name="offer_id" value={offer?.id ?? ''} />
        <div className={styles.honeypot} aria-hidden="true">
          <label>
            Company
            <input type="text" name="company" tabIndex={-1} autoComplete="off" />
          </label>
        </div>

        <fieldset className={styles.choiceSet}>
          <legend className={styles.stepTitle}>Service</legend>
          {offers.map((item) => (
            <label key={item.id} className={styles.choice}>
              <input
                type="radio"
                name="offer_choice"
                value={item.id}
                checked={item.id === offer?.id}
                onChange={() => {
                  setOfferId(item.id);
                  setSlotToken('');
                }}
              />
              <span>
                {item.name}
                <span className={styles.choiceMeta}>
                  {item.durationMinutes} min
                  {item.pricingMethod === 'per_sqft' ? ' · priced by square feet' : ''}
                  {item.pricingMethod === 'beds_baths' ? ' · priced by beds and baths' : ''}
                </span>
              </span>
            </label>
          ))}
        </fieldset>

        <label className={styles.field}>
          Your name
          <input name="name" required autoComplete="name" defaultValue={details.name ?? ''} />
        </label>
        <label className={styles.field}>
          Email
          <input
            name="email"
            type="email"
            required
            autoComplete="email"
            defaultValue={details.email ?? ''}
          />
        </label>
        <label className={styles.field}>
          Phone
          <input name="phone" type="tel" autoComplete="tel" defaultValue={details.phone ?? ''} />
        </label>
        <label className={styles.field}>
          Street address
          <input
            name="address_line1"
            required
            autoComplete="address-line1"
            defaultValue={details.address_line1 ?? ''}
          />
        </label>
        <div className={styles.row}>
          <label className={styles.field}>
            City
            <input
              name="city"
              required
              autoComplete="address-level2"
              defaultValue={details.city ?? ''}
            />
          </label>
          <label className={styles.field}>
            State
            <input
              name="state"
              required
              autoComplete="address-level1"
              maxLength={32}
              defaultValue={details.state ?? ''}
            />
          </label>
          <label className={styles.field}>
            ZIP
            <input
              name="postal_code"
              required
              autoComplete="postal-code"
              inputMode="numeric"
              defaultValue={details.postal_code ?? ''}
              onBlur={(event) => {
                const form = event.currentTarget.form;
                if (form) void lookupPropertyRecord(form);
              }}
            />
          </label>
        </div>
        <div className={styles.row}>
          <label className={styles.field}>
            Bedrooms
            <input
              key={`bedrooms-${sizeKey}`}
              name="bedrooms"
              inputMode="numeric"
              required={offer?.pricingMethod === 'beds_baths'}
              defaultValue={prefill.bedrooms || details.bedrooms || ''}
            />
          </label>
          <label className={styles.field}>
            Bathrooms
            <input
              key={`bathrooms-${sizeKey}`}
              name="bathrooms"
              inputMode="decimal"
              required={offer?.pricingMethod === 'beds_baths'}
              defaultValue={prefill.bathrooms || details.bathrooms || ''}
            />
          </label>
          <label className={styles.field}>
            Square feet
            <input
              key={`sqft-${sizeKey}`}
              name="sqft"
              inputMode="numeric"
              required={offer?.pricingMethod === 'per_sqft'}
              defaultValue={prefill.sqft || details.sqft || ''}
            />
          </label>
        </div>
        <p className={styles.lead}>{CUSTOMER_ARRIVAL_NOTE}</p>

        <label className={styles.choice}>
          <input type="checkbox" name="sms_opt_in" value="on" />
          <SmsOptInCheckboxLabel />
        </label>
        {previewFeedback({
          error: preview.error,
          slotCount: preview.slots ? preview.slots.length : null,
          offerMatches: previewMatchesOffer(previewOfferId, offer?.id ?? ''),
        }) === 'error' ? (
          <p className={styles.error}>{preview.error}</p>
        ) : null}
        <BookingTurnstile siteKey={turnstileSiteKey} onToken={setPreviewChallenge} />
        <PreviewButton blocked={Boolean(turnstileSiteKey) && !previewChallenge} />
      </form>

      {slots.length > 0 && preview.priceLabel ? (
        <form
          action={confirmAction}
          className={styles.form}
          onSubmit={(event) => {
            if (!requirePhotos) {
              setPhotoError(null);
              return;
            }
            const selected = new FormData(event.currentTarget)
              .getAll('booking_photos')
              .filter((entry): entry is File => entry instanceof File && entry.size > 0);
            const message = imageBatchError(selected, {
              maxEachBytes: PROOF_PHOTO_MAX_BYTES,
              maxTotalBytes: IMAGE_BATCH_MAX_BYTES,
            });
            if (message) {
              event.preventDefault();
              setPhotoError(message);
              return;
            }
            setPhotoError(null);
          }}
        >
          <input type="hidden" name="tenant_slug" value={tenantSlug} />
          <input type="hidden" name="offer_id" value={offer?.id ?? ''} />
          {DETAIL_FIELDS.map((key) => (
            <input key={key} type="hidden" name={key} value={details[key] ?? ''} />
          ))}
          {details.sms_opt_in === 'on' ? (
            <input type="hidden" name="sms_opt_in" value="on" />
          ) : null}
          <h2 className={styles.stepTitle}>
            {preview.priceLabel}
            {preview.depositLabel ? ` · ${preview.depositLabel} due today` : ''}
          </h2>
          <fieldset className={styles.choiceSet}>
            <legend className={styles.stepTitle}>Time</legend>
            {groupSlotsByDate(slots).map((day) => (
              <div key={day.date} className={styles.dayGroup}>
                <h3 className={styles.dayHeading}>{day.date}</h3>
                <div className={styles.timeGrid}>
                  {day.slots.map((slot) => (
                    <label key={slot.token} className={styles.timeChoice}>
                      <input
                        type="radio"
                        name="slot_token"
                        value={slot.token}
                        checked={slotToken === slot.token}
                        onChange={() => setSlotToken(slot.token)}
                        aria-label={`${day.date} at ${slot.timeLabel}`}
                        required
                      />
                      <span>{slot.timeLabel}</span>
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </fieldset>

          <label className={styles.field}>
            How often
            <select
              name="frequency"
              value={frequency}
              onChange={(event) => setFrequency(event.target.value)}
            >
              {frequencies.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>

          {requirePhotos ? (
            <label className={styles.field}>
              Photos of the home
              <input
                name="booking_photos"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                required
              />
              <span className={styles.choiceMeta}>Add at least {minPhotos}.</span>
            </label>
          ) : null}

          <label className={styles.choice}>
            <input type="checkbox" name="price_terms_accepted" value="on" required />
            <span>{priceTerms}</span>
          </label>
          <input type="hidden" name="price_terms_version" value={String(priceTermsVersion)} />
          <p className={styles.lead}>{CUSTOMER_ARRIVAL_NOTE}</p>

          {photoError || confirmState.error ? (
            <p className={styles.error}>{photoError || confirmState.error}</p>
          ) : null}
          <BookingTurnstile siteKey={turnstileSiteKey} onToken={setConfirmChallenge} />
          <Button
            type="submit"
            variant="primary"
            disabled={
              confirmPending || !selected || (Boolean(turnstileSiteKey) && !confirmChallenge)
            }
          >
            {confirmPending
              ? 'Booking…'
              : authorizeQuote
                ? 'Continue to card authorization'
                : depositConfigured
                  ? 'Continue to payment'
                  : collectCard
                    ? 'Save a card to hold this time'
                    : 'Confirm visit'}
          </Button>
        </form>
      ) : null}

      {previewFeedback({
        error: undefined,
        slotCount: preview.slots ? preview.slots.length : null,
        offerMatches: previewMatchesOffer(previewOfferId, offer?.id ?? ''),
      }) === 'empty' ? (
        <p className={styles.error}>
          No open times in the booking window. Contact the office and they can find another day.
        </p>
      ) : null}
    </div>
  );
}
