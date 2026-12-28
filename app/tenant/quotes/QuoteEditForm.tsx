'use client';

import { useActionState, useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import { submitServerActionForm } from '@/lib/forms/submitServerActionForm';
import { useServerActionQuoteSnapshot } from '@/lib/hooks/useServerActionQuoteSnapshot';
import type { QuoteEditSnapshot } from '@/lib/tenant/loadQuoteEditSnapshot';
import type { JobTypeCatalogEntry } from '@/lib/tenant/jobTypeCatalog';
import { PROPERTY_KIND_LABEL } from '@/lib/tenant/propertyKindLabels';
import type { CustomerPropertyKind } from '@/lib/tenant/propertyKindLabels';
import { customerLocationEditHref } from '@/lib/tenant/customerLocationHref';
import {
  capabilitiesForSegment,
  defaultPropertyKind,
  locationPropertyKindDeniedMessage,
  pricingPropertyKind,
  quoteLocationKindLock,
  type TenantServiceSegment,
} from '@/lib/tenant/serviceSegment';
import { updateTenantQuote, type QuoteFormState } from './actions';
import type { QuoteCustomerOption } from './QuoteCreateForm';
import type { CustomerPropertyGroup } from './QuoteCreateForm';
import { QUOTE_STATUS_LABEL, TENANT_QUOTE_STATUS_EDIT_OPTIONS } from '@/lib/tenant/quoteLabels';
import { QuoteLineItemsEditor } from './QuoteLineItemsEditorLoadable';
import { QuoteHeaderPricingFields } from './QuoteHeaderPricingFields';
import { QuoteCrewSizeField } from './QuoteCrewSizeField';
import {
  QuoteConsultationPrompt,
  type QuoteConsultationPromptInfo,
} from './QuoteConsultationPrompt';
import styles from './quotes.module.scss';

export type { QuoteEditSnapshot, QuoteEditLineItem } from '@/lib/tenant/loadQuoteEditSnapshot';
export type { QuoteHeaderPricingDefaults } from './QuoteHeaderPricingFields';

const initial: QuoteFormState = {};

function formatAmountField(cents: number | null): string {
  if (cents == null) return '';
  return (cents / 100).toFixed(2);
}

export function QuoteEditForm({
  tenantSlug,
  customerOptions,
  customerPropertyGroups,
  snapshot: initialSnapshot,
  readOnly = false,
  jobTypeCatalog = [],
  quotePropertyKind = null,
  autoScheduleEnabled = false,
  consultationPrompt = null,
  sqftBidsEnabled = false,
  defaultSqft = null,
  serviceSegment = 'both',
  canManageSchedule = true,
}: {
  tenantSlug: string;
  customerOptions: QuoteCustomerOption[];
  customerPropertyGroups: CustomerPropertyGroup[];
  snapshot: QuoteEditSnapshot;
  /** When true, quote was accepted (frozen); show notice instead of the form. */
  readOnly?: boolean;
  jobTypeCatalog?: JobTypeCatalogEntry[];
  quotePropertyKind?: CustomerPropertyKind | null;
  autoScheduleEnabled?: boolean;
  consultationPrompt?: QuoteConsultationPromptInfo | null;
  sqftBidsEnabled?: boolean;
  defaultSqft?: number | null;
  serviceSegment?: TenantServiceSegment;
  canManageSchedule?: boolean;
}) {
  const router = useRouter();
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [rowsRevision, setRowsRevision] = useState(0);
  const [state, formAction, pending] = useActionState(updateTenantQuote, initial);
  useFeedbackToast({
    error: state.schedulePath ? null : state.error,
    success: state.success,
    successMessage: 'Saved.',
    pending,
  });

  useEffect(() => {
    if (!state.success || state.error) return;
    const notice = state.warning ? `?notice=${encodeURIComponent(state.warning)}` : '';
    router.push(`/quotes${notice}`);
    router.refresh();
  }, [state.success, state.error, state.warning, router]);

  useEffect(() => {
    setSnapshot(initialSnapshot);
  }, [initialSnapshot]);

  const onQuoteSnapshot = useCallback((next: QuoteEditSnapshot) => {
    setSnapshot(next);
    setRowsRevision((revision) => revision + 1);
  }, []);

  useServerActionQuoteSnapshot(state.success, state.quoteSnapshot, onQuoteSnapshot);

  const [customerId, setCustomerId] = useState(initialSnapshot.customerId);

  useEffect(() => {
    setCustomerId(snapshot.customerId);
  }, [snapshot.customerId]);

  const propertyOptions = useMemo(() => {
    return customerPropertyGroups.find((g) => g.customerId === customerId)?.options ?? [];
  }, [customerPropertyGroups, customerId]);

  const propertyDefault = propertyOptions.some((p) => p.id === snapshot.propertyId)
    ? snapshot.propertyId
    : '';
  const [editPropertyId, setEditPropertyId] = useState(propertyDefault);
  useEffect(() => {
    setEditPropertyId(propertyDefault);
  }, [propertyDefault, customerId]);
  const selectedLocation = propertyOptions.find((option) => option.id === editPropertyId);
  const capabilities = capabilitiesForSegment(serviceSegment);
  const kindLock = quoteLocationKindLock({
    locationKind: selectedLocation?.propertyKind ?? null,
    capabilities,
  });
  const [locationKindCorrection, setLocationKindCorrection] = useState<CustomerPropertyKind>(() =>
    defaultPropertyKind(capabilities),
  );
  useEffect(() => {
    setLocationKindCorrection(defaultPropertyKind(capabilitiesForSegment(serviceSegment)));
  }, [selectedLocation?.id, serviceSegment]);
  const effectivePropertyKind = kindLock.disallowedKind
    ? locationKindCorrection
    : (pricingPropertyKind({
        locationKind: selectedLocation?.propertyKind ?? null,
        manualKind: quotePropertyKind,
      }) ?? quotePropertyKind);

  const statusSelectOptions = useMemo(() => {
    const base = [...TENANT_QUOTE_STATUS_EDIT_OPTIONS];
    if (!base.some((o) => o.value === snapshot.status)) {
      base.unshift({
        value: snapshot.status,
        label: `${QUOTE_STATUS_LABEL[snapshot.status]} (current)`,
      });
    }
    return base;
  }, [snapshot.status]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    submitServerActionForm(event, formAction);
  };

  if (readOnly) {
    return (
      <div className={styles.readOnlyNotice} role="status">
        This quote can no longer be edited here. Accepted quotes are frozen for the record, expired
        quotes cannot be reopened, and a replaced version stays in history. Open the latest version
        to change terms, or create a new quote for the customer.
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className={styles.form}>
      <input type="hidden" name="tenant_slug" value={tenantSlug} />
      <input type="hidden" name="quote_id" value={snapshot.quoteId} />
      {state.error && state.schedulePath ? (
        <QuoteConsultationPrompt
          customerId={customerId}
          propertyId={propertyDefault || null}
          schedulePathOverride={state.schedulePath}
          errorMessage={state.error}
          returnTo={`/quotes/${snapshot.quoteId}`}
          canManageSchedule={canManageSchedule}
        />
      ) : null}
      {consultationPrompt && !state.schedulePath ? (
        <QuoteConsultationPrompt
          customerId={customerId}
          propertyId={propertyDefault || null}
          prompt={consultationPrompt}
          returnTo={`/quotes/${snapshot.quoteId}`}
          canManageSchedule={canManageSchedule}
        />
      ) : null}

      <label className={styles.label} htmlFor="edit_quote_title">
        Title
      </label>
      <input
        id="edit_quote_title"
        name="title"
        className={styles.input}
        required
        defaultValue={snapshot.title}
      />

      <label className={styles.label} htmlFor="edit_quote_status">
        Status
      </label>
      <select
        id="edit_quote_status"
        name="status"
        className={styles.select}
        defaultValue={snapshot.status}
      >
        {statusSelectOptions.map(({ value, label }) => (
          <option
            key={value}
            value={value}
            disabled={!TENANT_QUOTE_STATUS_EDIT_OPTIONS.some((o) => o.value === value)}
          >
            {label}
          </option>
        ))}
      </select>

      <label className={styles.label} htmlFor="edit_quote_customer">
        Customer
      </label>
      <select
        id="edit_quote_customer"
        name="customer_id"
        className={styles.select}
        required
        value={customerId}
        onChange={(e) => setCustomerId(e.target.value)}
      >
        <option value="" disabled>
          — Select —
        </option>
        {customerOptions.map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
      </select>

      <label className={styles.label} htmlFor="edit_quote_property">
        Service location (optional)
      </label>
      <select
        key={`edit_prop_${customerId || 'none'}`}
        id="edit_quote_property"
        name="property_id"
        className={styles.select}
        value={editPropertyId}
        onChange={(event) => setEditPropertyId(event.target.value)}
        disabled={!customerId || propertyOptions.length === 0}
      >
        <option value="">— None —</option>
        {propertyOptions.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label}
            {p.propertyKind && !capabilities.propertyKinds.includes(p.propertyKind)
              ? ` (${PROPERTY_KIND_LABEL[p.propertyKind]})`
              : ''}
          </option>
        ))}
      </select>
      {kindLock.disallowedKind && selectedLocation ? (
        <div>
          <p className={styles.error} role="alert">
            {locationPropertyKindDeniedMessage(
              capabilities,
              selectedLocation.storedLabel ?? '',
              kindLock.disallowedKind,
            )}{' '}
            <Link href={customerLocationEditHref(customerId, selectedLocation.id)}>
              Edit this location
            </Link>
          </p>
          <label className={styles.label} htmlFor="edit_correct_location_property_kind">
            Property type
          </label>
          <select
            id="edit_correct_location_property_kind"
            name="correct_location_property_kind"
            className={styles.select}
            value={locationKindCorrection}
            onChange={(event) =>
              setLocationKindCorrection(event.target.value as CustomerPropertyKind)
            }
          >
            {capabilities.propertyKinds.map((kind) => (
              <option key={kind} value={kind}>
                {PROPERTY_KIND_LABEL[kind]}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      {customerId && propertyOptions.length === 0 ? (
        <p className={styles.hint}>Add service locations on the customer profile first.</p>
      ) : null}

      <QuoteCrewSizeField id="edit_quote_crew_size" defaultValue={snapshot.requiredCrewSize} />

      <QuoteLineItemsEditor
        initialRows={snapshot.lineItems}
        rowsRevision={rowsRevision}
        jobTypeCatalog={jobTypeCatalog}
        quotePropertyKind={effectivePropertyKind}
        autoScheduleEnabled={autoScheduleEnabled}
        sqftBidsEnabled={sqftBidsEnabled && effectivePropertyKind === 'commercial'}
        defaultSqft={editPropertyId ? (selectedLocation?.sqft ?? null) : defaultSqft}
      />

      <QuoteHeaderPricingFields defaults={snapshot.headerPricing} />

      <label className={styles.label} htmlFor="edit_quote_amount">
        Amount (USD, optional if lines above)
      </label>
      <p className={styles.hint}>
        When line items are present, the saved total is computed from those lines (after line
        discounts), then quote-level discount and tax. This field is only used when there are no
        line items.
      </p>
      <input
        id="edit_quote_amount"
        name="amount_dollars"
        className={styles.input}
        inputMode="decimal"
        defaultValue={formatAmountField(snapshot.amountCents)}
      />

      <label className={styles.label} htmlFor="edit_quote_valid">
        Valid until
      </label>
      <input
        id="edit_quote_valid"
        name="valid_until"
        className={styles.input}
        type="date"
        defaultValue={snapshot.validUntilYmd}
      />

      <label className={styles.label} htmlFor="edit_quote_notes">
        Notes
      </label>
      <textarea
        id="edit_quote_notes"
        name="notes"
        className={styles.textarea}
        defaultValue={snapshot.notes}
      />

      <button type="submit" className={styles.submit} disabled={pending}>
        {pending ? 'Saving…' : 'Save changes'}
      </button>
    </form>
  );
}
