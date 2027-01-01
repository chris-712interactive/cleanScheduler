'use client';

import { useActionState, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { Button } from '@/components/ui/Button';
import { PROPERTY_KIND_LABEL, PROPERTY_KIND_OPTIONS } from '@/lib/tenant/propertyKindLabels';
import type { QuoteScopeTemplateId } from '@/lib/tenant/quoteScopeTemplates';
import type { QuoteAddonTemplate } from '@/lib/tenant/quoteScopeTemplates';
import {
  capabilitiesForSegment,
  defaultPropertyKind,
  locationPropertyKindDeniedMessage,
  pricingPropertyKind,
  propertyKindFamily,
  quoteLocationKindLock,
  sqftBidAllowedForProperty,
  type TenantServiceSegment,
} from '@/lib/tenant/serviceSegment';
import { customerLocationEditHref } from '@/lib/tenant/customerLocationHref';
import { useTenantSegmentCapabilities } from '@/lib/tenant/useTenantSegmentCapabilities';
import { PropertyKindBadge } from '@/components/tenant/PropertyKindBadge';
import { quoteLineDraftsForTotalsPreview } from '@/lib/tenant/parseQuoteLineDrafts';
import {
  claimQuoteSubmit,
  clearQuoteCreateIdempotencyKey,
  markQuoteCreateIdempotencySubmitted,
  quoteCreateWarningKeepsIdempotencyKey,
  readQuoteCreateHistoryVisitId,
  createBrowserUuid,
  resolveQuoteCreateIdempotencyKey,
  withQuoteCreateHistoryVisit,
} from '@/lib/tenant/quoteCreateIdempotency';
import { quoteSaveNotice } from '@/lib/tenant/quoteStructuredFields';
import { createTenantQuote, type QuoteFormState } from './actions';
import { loadPropertyAccessCodesAction } from './propertyAccessCodeActions';
import {
  QuoteLineItemsEditor,
  createEmptyQuoteLineDraft,
  type QuoteLineItemDraft,
} from './QuoteLineItemsEditorLoadable';
import {
  QuoteHeaderPricingFields,
  defaultQuoteHeaderPricingValues,
  type QuoteHeaderPricingValues,
} from './QuoteHeaderPricingFields';
import { QuoteLiveTotalSidebar } from './QuoteLiveTotalSidebar';
import { QuoteCrewSizeField } from './QuoteCrewSizeField';
import type { CustomerPropertyGroup, QuoteCustomerOption } from './quoteFormTypes';
import type { JobTypeCatalogEntry } from '@/lib/tenant/jobTypeCatalog';
import type { JobTypeQuotePrice } from '@/lib/tenant/serviceImport/quotePrefill';
import type { CustomerPropertyKind } from '@/lib/tenant/propertyKindLabels';
import type { ConsultationQuotePrefill } from '@/lib/visits/consultationIntake';
import {
  leadQuoteLinePrefill,
  mergeLeadAndConsultationQuotePrefill,
} from '@/lib/booking/leadQuotePrefill';
import { quoteCreateShowsConsultationSendWarning } from '@/lib/tenant/quoteCreateConsultationWarning';
import { buildScheduleConsultationPath } from '@/lib/tenant/customerConsultation';
import {
  QuoteConsultationPrompt,
  type QuoteConsultationPromptInfo,
} from './QuoteConsultationPrompt';
import styles from './quotes.module.scss';

const initial: QuoteFormState = {};

const STEPS = [
  { id: 'who', label: 'Who & where' },
  { id: 'property', label: 'Property' },
  { id: 'scope', label: 'Scope' },
  { id: 'pricing', label: 'Pricing' },
  { id: 'terms', label: 'Terms & send' },
] as const;

type StepId = (typeof STEPS)[number]['id'];

function defaultValidUntil(): string {
  const d = new Date();
  d.setDate(d.getDate() + 30);
  return d.toISOString().slice(0, 10);
}

function stepIndexFor(id: StepId): number {
  return STEPS.findIndex((s) => s.id === id);
}

export function QuoteCreateWizard({
  tenantSlug,
  customerOptions,
  customerPropertyGroups,
  jobTypeCatalog = [],
  jobTypePrices = {},
  autoScheduleEnabled = false,
  consultationByCustomerId = {},
  defaults,
  serviceSegment = 'both',
  requireConsultationBeforeQuote = false,
  existingCustomerEmails = [],
  canManageSchedule = true,
}: {
  tenantSlug: string;
  customerOptions: QuoteCustomerOption[];
  customerPropertyGroups: CustomerPropertyGroup[];
  jobTypeCatalog?: JobTypeCatalogEntry[];
  jobTypePrices?: Record<string, JobTypeQuotePrice>;
  autoScheduleEnabled?: boolean;
  consultationByCustomerId?: Record<string, QuoteConsultationPromptInfo>;
  serviceSegment?: TenantServiceSegment;
  requireConsultationBeforeQuote?: boolean;
  existingCustomerEmails?: { customerId: string; displayName: string; email: string }[];
  canManageSchedule?: boolean;
  defaults?: {
    customerId?: string;
    propertyId?: string;
    consultationPrefill?: ConsultationQuotePrefill | null;
    leadId?: string;
    customerSource?: 'existing' | 'new';
    title?: string;
    inlineFirstName?: string;
    inlineLastName?: string;
    inlineEmail?: string;
    inlinePhone?: string;
    inlineAddress?: string;
    inlineCity?: string;
    inlineState?: string;
    inlinePostal?: string;
    officeNotes?: string;
    bedrooms?: string;
    bathrooms?: string;
    sqft?: string;
    leadServiceInterest?: string;
  };
}) {
  const consultationPrefill = defaults?.consultationPrefill ?? null;
  const fromLead = Boolean(defaults?.leadId);
  const mergedLeadPrefill = fromLead
    ? mergeLeadAndConsultationQuotePrefill({
        leadBedrooms: defaults?.bedrooms,
        leadBathrooms: defaults?.bathrooms,
        leadSqft: defaults?.sqft,
        leadOfficeNotes: defaults?.officeNotes,
        consultationPrefill,
      })
    : null;
  const leadLinePrefill = fromLead
    ? leadQuoteLinePrefill({
        serviceInterest: defaults?.leadServiceInterest,
        consultationPrefill,
      })
    : null;
  const router = useRouter();
  const [state, formAction, pending] = useActionState(createTenantQuote, initial);
  const navigatedToQuoteRef = useRef(false);
  /** Set in the click handler, before requestSubmit, so a second click cannot start another create. */
  const submitLock = useRef({ held: false });
  const submitArmedRef = useRef(false);
  const [idempotencyKey, setIdempotencyKey] = useState('');

  useEffect(() => {
    const key = resolveQuoteCreateIdempotencyKey({
      storage: window.sessionStorage,
      createId: () => createBrowserUuid(),
      historyVisitId: readQuoteCreateHistoryVisitId(window.history.state),
    });
    if (readQuoteCreateHistoryVisitId(window.history.state) !== key) {
      window.history.replaceState(withQuoteCreateHistoryVisit(window.history.state, key), '');
    }
    setIdempotencyKey(key);
  }, []);

  useEffect(() => {
    if (state.quoteId || !state.error) return;
    submitLock.current.held = false;
    submitArmedRef.current = false;
  }, [state.error, state.quoteId]);

  useEffect(() => {
    if (!state.quoteId) return;
    if (!quoteCreateWarningKeepsIdempotencyKey(state.warning)) {
      clearQuoteCreateIdempotencyKey(window.sessionStorage);
    }
    if (navigatedToQuoteRef.current) return;
    navigatedToQuoteRef.current = true;
    const notice = state.warning ? `?notice=${encodeURIComponent(state.warning)}` : '';
    router.replace(`/quotes${notice}`);
  }, [state.quoteId, state.warning, router]);

  const [step, setStep] = useState<StepId>('who');
  const [stepError, setStepError] = useState<string | null>(null);
  useFeedbackToast([
    { error: state.schedulePath ? null : state.error, pending },
    { error: stepError },
  ]);
  /** Prevents the Pricing → Terms Continue click from landing on Save draft. */
  const [termsActionsReady, setTermsActionsReady] = useState(false);
  const blockSubmitRef = useRef(false);

  useEffect(() => {
    if (step !== 'terms') {
      setTermsActionsReady(false);
      return;
    }
    blockSubmitRef.current = true;
    const timer = window.setTimeout(() => {
      blockSubmitRef.current = false;
      setTermsActionsReady(true);
    }, 100);
    return () => window.clearTimeout(timer);
  }, [step]);

  const [customerSource, setCustomerSource] = useState<'existing' | 'new'>(
    defaults?.customerSource ?? (defaults?.customerId ? 'existing' : 'existing'),
  );
  const [propertySource, setPropertySource] = useState<'existing' | 'new'>(
    defaults?.customerId && !defaults?.propertyId && defaults?.inlineAddress
      ? 'new'
      : defaults?.propertyId
        ? 'existing'
        : defaults?.customerSource === 'new'
          ? 'new'
          : 'existing',
  );
  const [customerId, setCustomerId] = useState(defaults?.customerId ?? '');
  const [title, setTitle] = useState(defaults?.title ?? '');
  const [propertyId, setPropertyId] = useState(defaults?.propertyId ?? '');
  const saveIntentRef = useRef<'draft' | 'send'>('draft');
  const saveIntentInputRef = useRef<HTMLInputElement>(null);
  const [pendingIntent, setPendingIntent] = useState<'draft' | 'send' | null>(null);

  const [inlineFirstName, setInlineFirstName] = useState(defaults?.inlineFirstName ?? '');
  const [inlineLastName, setInlineLastName] = useState(defaults?.inlineLastName ?? '');
  const [inlineEmail, setInlineEmail] = useState(defaults?.inlineEmail ?? '');
  const [inlinePhone, setInlinePhone] = useState(defaults?.inlinePhone ?? '');
  const [inlineAddress, setInlineAddress] = useState(defaults?.inlineAddress ?? '');
  const [inlineCity, setInlineCity] = useState(defaults?.inlineCity ?? '');
  const [inlineState, setInlineState] = useState(defaults?.inlineState ?? '');
  const [inlinePostal, setInlinePostal] = useState(defaults?.inlinePostal ?? '');
  const capabilities = useTenantSegmentCapabilities(serviceSegment);
  const propertyKindOptions = PROPERTY_KIND_OPTIONS.filter((option) =>
    capabilities.propertyKinds.includes(option.value),
  );
  const scopeTemplates = capabilities.scopeTemplates;
  const [inlinePropertyKind, setInlinePropertyKind] = useState(() =>
    defaultPropertyKind(capabilitiesForSegment(serviceSegment)),
  );

  const [quotePropertyType, setQuotePropertyType] = useState<string>(
    consultationPrefill?.propertyKind ??
      defaultPropertyKind(capabilitiesForSegment(serviceSegment)),
  );
  const [quotePropertySqft, setQuotePropertySqft] = useState(
    mergedLeadPrefill?.sqft || consultationPrefill?.sqft || defaults?.sqft || '',
  );
  const [quotePropertyBedrooms, setQuotePropertyBedrooms] = useState(
    mergedLeadPrefill?.bedrooms || consultationPrefill?.bedrooms || defaults?.bedrooms || '',
  );
  const [quotePropertyBathrooms, setQuotePropertyBathrooms] = useState(
    mergedLeadPrefill?.bathrooms || consultationPrefill?.bathrooms || defaults?.bathrooms || '',
  );
  const [quotePropertyStories, setQuotePropertyStories] = useState(
    consultationPrefill?.stories ?? '',
  );
  const [accessNotes, setAccessNotes] = useState(consultationPrefill?.accessNotes ?? '');
  const [gateCode, setGateCode] = useState('');
  const [doorCode, setDoorCode] = useState('');
  const [garageCode, setGarageCode] = useState('');
  const [accessCodesReady, setAccessCodesReady] = useState(false);
  const [accessCodeNotice, setAccessCodeNotice] = useState<string | null>(null);

  useEffect(() => {
    if (propertySource === 'new' || !propertyId) {
      setGateCode('');
      setDoorCode('');
      setGarageCode('');
      setAccessCodeNotice(null);
      setAccessCodesReady(propertySource === 'new');
      return;
    }

    let cancelled = false;
    setAccessCodesReady(false);
    setAccessCodeNotice(null);
    void loadPropertyAccessCodesAction(tenantSlug, propertyId).then((result) => {
      if (cancelled) return;
      if (result.error) {
        setGateCode('');
        setDoorCode('');
        setGarageCode('');
        setAccessCodeNotice(result.error);
        setAccessCodesReady(false);
        return;
      }
      setGateCode(result.codes.gateCode);
      setDoorCode(result.codes.doorCode);
      setGarageCode(result.codes.garageCode);
      setAccessCodesReady(true);
    });

    return () => {
      cancelled = true;
    };
  }, [propertyId, propertySource, tenantSlug]);

  const [scopeTemplateId, setScopeTemplateId] = useState<QuoteScopeTemplateId>(
    consultationPrefill?.scopeInclusions.length ? 'custom' : (scopeTemplates[0]?.id ?? 'custom'),
  );
  const [scopeInclusions, setScopeInclusions] = useState<string[]>(() =>
    consultationPrefill?.scopeInclusions.length
      ? consultationPrefill.scopeInclusions
      : (scopeTemplates[0]?.inclusions ?? []),
  );
  const [scopeExclusions, setScopeExclusions] = useState(
    () => consultationPrefill?.scopeExclusions ?? scopeTemplates[0]?.defaultExclusions ?? '',
  );

  const consultationCrew = consultationPrefill?.crewSize ?? '';
  const [crewSize, setCrewSize] = useState(consultationCrew || '1');
  const crewSizeTouched = useRef(consultationCrew !== '');

  const [lineRows, setLineRows] = useState<QuoteLineItemDraft[]>(() => {
    const row = createEmptyQuoteLineDraft();
    if (leadLinePrefill) {
      return [
        {
          ...row,
          service_label: leadLinePrefill.serviceLabel,
          frequency: leadLinePrefill.frequency,
          frequency_detail: leadLinePrefill.frequencyDetail,
          estimated_hours: leadLinePrefill.estimatedHours,
        },
      ];
    }
    if (!consultationPrefill) return [row];
    return [
      {
        ...row,
        service_label: consultationPrefill.serviceLabel,
        frequency: consultationPrefill.frequency,
        frequency_detail: consultationPrefill.frequencyDetail,
        estimated_hours: consultationPrefill.estimatedHours,
      },
    ];
  });
  const [pricing, setPricing] = useState<QuoteHeaderPricingValues>(() =>
    defaultQuoteHeaderPricingValues(),
  );

  const [validUntil, setValidUntil] = useState(defaultValidUntil);
  const [officeNotes, setOfficeNotes] = useState(
    mergedLeadPrefill?.officeNotes ||
      consultationPrefill?.officeNotes ||
      defaults?.officeNotes ||
      '',
  );
  const matchedExistingCustomer = existingCustomerEmails.find(
    (row) => row.email === inlineEmail.trim().toLowerCase(),
  );
  const formRef = useRef<HTMLFormElement>(null);

  const propertyOptions = useMemo(() => {
    return customerPropertyGroups.find((g) => g.customerId === customerId)?.options ?? [];
  }, [customerPropertyGroups, customerId]);
  const selectedLocation =
    propertySource === 'existing'
      ? (propertyOptions.find((option) => option.id === propertyId) ?? null)
      : null;
  const creatingLocation = customerSource === 'new' || propertySource === 'new';
  const kindLock = quoteLocationKindLock({
    locationKind: selectedLocation?.propertyKind ?? null,
    capabilities,
  });
  const [locationKindCorrection, setLocationKindCorrection] = useState<CustomerPropertyKind>(() =>
    defaultPropertyKind(capabilitiesForSegment(serviceSegment)),
  );
  useEffect(() => {
    setLocationKindCorrection(defaultPropertyKind(capabilitiesForSegment(serviceSegment)));
  }, [selectedLocation?.id, serviceSegment]);
  const effectivePropertyKind = kindLock.disallowedKind
    ? locationKindCorrection
    : (pricingPropertyKind({
        locationKind:
          selectedLocation?.propertyKind ?? (creatingLocation ? inlinePropertyKind : null),
        manualKind: quotePropertyType as CustomerPropertyKind,
      }) ?? (quotePropertyType as CustomerPropertyKind));
  const locationKindLocked = kindLock.locked;

  useEffect(() => {
    if (crewSizeTouched.current) return;
    if (propertySource !== 'existing' || !propertyId) {
      setCrewSize('1');
      return;
    }
    const match = propertyOptions.find((option) => option.id === propertyId);
    setCrewSize(String(match?.requiredCrewSize ?? 1));
  }, [propertyId, propertyOptions, propertySource]);

  useEffect(() => {
    if (customerSource !== 'existing' || !customerId) return;
    if (propertyOptions.length === 0) {
      setPropertySource('new');
      setPropertyId('');
    }
  }, [customerId, customerSource, propertyOptions.length]);

  useEffect(() => {
    if (!pending) {
      setPendingIntent(null);
    }
  }, [pending]);

  const effectiveCustomerId = customerSource === 'existing' ? customerId : '';
  const hasServiceAddress =
    customerSource === 'new'
      ? Boolean(inlineAddress.trim())
      : propertySource === 'new'
        ? Boolean(inlineAddress.trim())
        : propertyOptions.length === 0
          ? Boolean(inlineAddress.trim())
          : Boolean(propertyId);

  const applyScopeTemplate = (id: QuoteScopeTemplateId) => {
    const template = scopeTemplates.find((t) => t.id === id);
    if (!template) return;
    setScopeTemplateId(id);
    setScopeInclusions(template.inclusions);
    setScopeExclusions(template.defaultExclusions);
  };

  const toggleInclusion = (item: string) => {
    setScopeInclusions((prev) =>
      prev.includes(item) ? prev.filter((i) => i !== item) : [...prev, item],
    );
  };

  const addAddonLine = (addon: QuoteAddonTemplate) => {
    setLineRows((prev) => [
      ...prev,
      {
        ...createEmptyQuoteLineDraft(),
        service_label: addon.service_label,
        frequency: addon.frequency,
        frequency_detail: addon.frequency_detail ?? '',
        amount_dollars: addon.amount_dollars,
      },
    ]);
  };

  const pricedLineCount = quoteLineDraftsForTotalsPreview(lineRows).length;

  const completeness = useMemo(
    () => [
      {
        id: 'customer',
        label: 'Customer & service address',
        done:
          customerSource === 'existing'
            ? Boolean(customerId) && hasServiceAddress
            : Boolean(inlineFirstName.trim() && inlineEmail.trim() && inlineAddress.trim()),
      },
      {
        id: 'lines',
        label: 'At least one priced service line',
        done: pricedLineCount > 0,
      },
      {
        id: 'scope',
        label: 'Scope inclusions documented',
        done: scopeInclusions.length > 0 || scopeExclusions.trim().length > 0,
      },
      {
        id: 'valid',
        label: 'Valid until set',
        done: Boolean(validUntil.trim()),
      },
    ],
    [
      customerId,
      customerSource,
      hasServiceAddress,
      inlineAddress,
      inlineEmail,
      inlineFirstName,
      pricedLineCount,
      scopeExclusions,
      scopeInclusions.length,
      validUntil,
    ],
  );

  const validateStep = (current: StepId): string | null => {
    if (current === 'who') {
      if (!title.trim()) return 'Enter a quote title before continuing.';
      if (customerSource === 'existing' && !customerId) {
        return 'Select a customer or switch to new customer.';
      }
      if (customerSource === 'existing') {
        if (propertySource === 'existing' && propertyOptions.length > 0 && !propertyId) {
          return 'Select a saved service location or choose to add a new one.';
        }
        if ((propertySource === 'new' || propertyOptions.length === 0) && !inlineAddress.trim()) {
          return 'Enter the street address for the service location.';
        }
      }
      if (customerSource === 'new') {
        if (!inlineFirstName.trim()) return 'First name is required for a new customer.';
        if (!inlineEmail.trim()) return 'Email is required so we can send quote notifications.';
        if (!inlineAddress.trim()) return 'Service address is required for a new customer.';
      }
    }
    return null;
  };

  const validateBeforeSave = (): string | null => {
    for (const s of STEPS) {
      const err = validateStep(s.id);
      if (err) return err;
    }
    return null;
  };

  const validateBeforeSend = (): string | null => {
    const base = validateBeforeSave();
    if (base) return base;
    if (pricedLineCount === 0) {
      return 'Add at least one priced service line before sending to the customer.';
    }
    if (!validUntil.trim()) {
      return 'Set a valid-until date before sending to the customer.';
    }
    return null;
  };

  const goNext = () => {
    const err = validateStep(step);
    if (err) {
      setStepError(err);
      return;
    }
    setStepError(null);
    const idx = stepIndexFor(step);
    if (idx < STEPS.length - 1) {
      // Defer step change so the Continue click cannot fall through onto a
      // submit button rendered in the same spot on the final step.
      window.setTimeout(() => {
        setStep(STEPS[idx + 1]!.id);
      }, 0);
    }
  };

  const goBack = () => {
    setStepError(null);
    const idx = stepIndexFor(step);
    if (idx > 0) {
      setStep(STEPS[idx - 1]!.id);
    }
  };

  const submitQuote = (intent: 'draft' | 'send') => {
    if (
      !idempotencyKey ||
      submitLock.current.held ||
      state.quoteId ||
      blockSubmitRef.current ||
      !termsActionsReady
    ) {
      return;
    }
    const err = intent === 'send' ? validateBeforeSend() : validateBeforeSave();
    if (err) {
      setStepError(err);
      return;
    }
    if (!claimQuoteSubmit(submitLock.current)) return;
    markQuoteCreateIdempotencySubmitted(window.sessionStorage, window.location.pathname);
    setStepError(null);
    saveIntentRef.current = intent;
    setPendingIntent(intent);
    if (saveIntentInputRef.current) {
      saveIntentInputRef.current.value = intent;
    }
    submitArmedRef.current = true;
    formRef.current?.requestSubmit();
  };

  const handleFormSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    if (state.quoteId || blockSubmitRef.current || step !== 'terms') {
      event.preventDefault();
      if (!state.quoteId) {
        submitLock.current.held = false;
        submitArmedRef.current = false;
      }
      return;
    }
    if (submitLock.current.held && !submitArmedRef.current) {
      event.preventDefault();
      return;
    }
    const err = validateBeforeSave();
    if (err) {
      event.preventDefault();
      submitLock.current.held = false;
      submitArmedRef.current = false;
      setStepError(err);
      return;
    }
    if (!submitLock.current.held && !claimQuoteSubmit(submitLock.current)) {
      event.preventDefault();
      return;
    }
    submitArmedRef.current = false;
  };

  const handleFormKeyDown = (event: React.KeyboardEvent<HTMLFormElement>) => {
    if (event.key !== 'Enter') return;
    if (event.target instanceof HTMLTextAreaElement) return;
    if (step !== 'terms' || !termsActionsReady) {
      event.preventDefault();
    }
  };

  const renderInlinePropertyFields = (idPrefix: string) => (
    <>
      <label className={styles.label} htmlFor={`${idPrefix}_inline_property_address_line1`}>
        Service address
      </label>
      <input
        id={`${idPrefix}_inline_property_address_line1`}
        name="inline_property_address_line1"
        className={styles.input}
        value={inlineAddress}
        onChange={(e) => setInlineAddress(e.target.value)}
        placeholder="Street address"
      />
      <div className={styles.wizardGridThree}>
        <div>
          <label className={styles.label} htmlFor={`${idPrefix}_inline_property_city`}>
            City
          </label>
          <input
            id={`${idPrefix}_inline_property_city`}
            name="inline_property_city"
            className={styles.input}
            value={inlineCity}
            onChange={(e) => setInlineCity(e.target.value)}
          />
        </div>
        <div>
          <label className={styles.label} htmlFor={`${idPrefix}_inline_property_state`}>
            State
          </label>
          <input
            id={`${idPrefix}_inline_property_state`}
            name="inline_property_state"
            className={styles.input}
            value={inlineState}
            onChange={(e) => setInlineState(e.target.value)}
          />
        </div>
        <div>
          <label className={styles.label} htmlFor={`${idPrefix}_inline_property_postal_code`}>
            ZIP
          </label>
          <input
            id={`${idPrefix}_inline_property_postal_code`}
            name="inline_property_postal_code"
            className={styles.input}
            value={inlinePostal}
            onChange={(e) => setInlinePostal(e.target.value)}
          />
        </div>
      </div>
      <label className={styles.label} htmlFor={`${idPrefix}_inline_property_kind`}>
        Property type
      </label>
      <select
        id={`${idPrefix}_inline_property_kind`}
        name="inline_property_kind"
        className={styles.select}
        value={inlinePropertyKind}
        onChange={(e) => setInlinePropertyKind(e.target.value as CustomerPropertyKind)}
      >
        {propertyKindOptions.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </>
  );

  const savedNotice = quoteSaveNotice(state.warning);
  const savedQuoteMessage = state.quoteId
    ? savedNotice
      ? `${savedNotice} Returning to the quotes board.`
      : 'Quote saved. Returning to the quotes board…'
    : null;

  return (
    <form
      ref={formRef}
      action={formAction}
      className={styles.wizardForm}
      noValidate
      onSubmit={handleFormSubmit}
      onKeyDown={handleFormKeyDown}
    >
      {/* Earlier steps stay mounted but hidden. Native required fields there
          (line_service_template_id) are not focusable, which blocks submit. */}
      <input type="hidden" name="tenant_slug" value={tenantSlug} />
      <input type="hidden" name="create_idempotency_key" value={idempotencyKey} />
      <input type="hidden" name="customer_source" value={customerSource} />
      {defaults?.leadId ? <input type="hidden" name="lead_id" value={defaults.leadId} /> : null}
      <input type="hidden" name="property_source" value={propertySource} />
      <input ref={saveIntentInputRef} type="hidden" name="save_intent" defaultValue="draft" />
      <input type="hidden" name="scope_inclusions" value={JSON.stringify(scopeInclusions)} />
      <input type="hidden" name="scope_template_id" value={scopeTemplateId} />
      <input type="hidden" name="quote_property_kind" value={effectivePropertyKind} />
      {kindLock.disallowedKind ? (
        <input type="hidden" name="correct_location_property_kind" value={locationKindCorrection} />
      ) : null}

      {savedQuoteMessage ? (
        <p className={styles.error} role="status">
          {savedQuoteMessage}
        </p>
      ) : null}

      {quoteCreateShowsConsultationSendWarning({
        requireConsultationBeforeQuote,
        customerSource,
        customerId,
        customersNeedingConsultation: consultationByCustomerId,
      }) ? (
        <div className={styles.consultationPrompt} role="status">
          <div className={styles.consultationPromptCopy}>
            <strong>Consultation required before sending</strong>
            <p>
              This workspace requires a completed consultation before a quote can be sent. You can
              still save a draft. If you choose Send to customer before the consultation is
              complete, the quote is saved as a draft so this form is not lost.
            </p>
          </div>
          {canManageSchedule && customerSource === 'existing' && customerId ? (
            <Button
              as={Link}
              href={buildScheduleConsultationPath(customerId, propertyId || null, {
                returnTo: '/quotes/new',
              })}
              variant="primary"
            >
              Schedule consultation
            </Button>
          ) : canManageSchedule && customerSource === 'new' ? (
            <p>Save the customer first, then schedule the consultation.</p>
          ) : null}
        </div>
      ) : null}

      {state.error && state.schedulePath ? (
        <QuoteConsultationPrompt
          customerId={customerSource === 'existing' ? customerId : ''}
          propertyId={propertyId || null}
          schedulePathOverride={state.schedulePath}
          errorMessage={state.error}
          returnTo="/quotes/new"
          canManageSchedule={canManageSchedule}
        />
      ) : null}

      <nav className={styles.wizardNav} aria-label="Quote steps">
        {STEPS.map((s, i) => {
          const active = s.id === step;
          const past = stepIndexFor(step) > i;
          return (
            <button
              key={s.id}
              type="button"
              className={[
                styles.wizardNavStep,
                active ? styles.wizardNavStepActive : '',
                past ? styles.wizardNavStepPast : '',
              ]
                .filter(Boolean)
                .join(' ')}
              onClick={() => {
                setStepError(null);
                setStep(s.id);
              }}
            >
              <span className={styles.wizardNavBadge}>{i + 1}</span>
              {s.label}
            </button>
          );
        })}
      </nav>

      <div className={styles.wizardLayout}>
        <div className={styles.wizardMain}>
          <section
            className={step === 'who' ? styles.wizardStep : styles.wizardStepHidden}
            aria-hidden={step !== 'who'}
          >
            <h2 className={styles.wizardStepTitle}>Who is this quote for?</h2>
            <p className={styles.hint}>
              Customer is required before sending. The list includes customers you imported and
              customers who have completed a consultation form. You can also create a profile with a
              service address in one pass.
            </p>

            <div className={styles.customerSourceRow}>
              <label className={styles.customerSourceOption}>
                <input
                  type="radio"
                  name="customer_source_radio"
                  checked={customerSource === 'existing'}
                  onChange={() => {
                    setCustomerSource('existing');
                    setStepError(null);
                  }}
                />
                <span>Existing customer</span>
              </label>
              <label className={styles.customerSourceOption}>
                <input
                  type="radio"
                  name="customer_source_radio"
                  checked={customerSource === 'new'}
                  onChange={() => {
                    setCustomerSource('new');
                    setCustomerId('');
                    setPropertyId('');
                    setPropertySource('new');
                    setStepError(null);
                  }}
                />
                <span>New customer</span>
              </label>
            </div>

            <label className={styles.label} htmlFor="quote_title">
              Quote title
            </label>
            <input
              id="quote_title"
              name="title"
              className={styles.input}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Bi-weekly maintenance — Chen residence"
            />

            {customerSource === 'existing' ? (
              <>
                <SearchableSelect
                  id="quote_customer_search"
                  name="customer_id"
                  label="Customer"
                  options={customerOptions.map((c) => ({ value: c.id, label: c.label }))}
                  value={customerId}
                  onValueChange={(v) => {
                    setCustomerId(v);
                    setPropertyId('');
                    setPropertySource('existing');
                  }}
                  placeholder="Search by name, email, phone…"
                  emptyText="No customers match"
                />
                {effectiveCustomerId ? (
                  <>
                    {consultationByCustomerId[effectiveCustomerId] && !state.error ? (
                      <QuoteConsultationPrompt
                        customerId={effectiveCustomerId}
                        propertyId={propertyId || null}
                        prompt={consultationByCustomerId[effectiveCustomerId]}
                        returnTo="/quotes/new"
                        canManageSchedule={canManageSchedule}
                      />
                    ) : null}
                    <fieldset className={styles.propertySourceFieldset}>
                      <legend className={styles.label}>Service location</legend>
                      <div className={styles.customerSourceRow}>
                        <label className={styles.customerSourceOption}>
                          <input
                            type="radio"
                            name="property_source_radio"
                            checked={propertySource === 'existing'}
                            disabled={propertyOptions.length === 0}
                            onChange={() => {
                              setPropertySource('existing');
                              setStepError(null);
                            }}
                          />
                          <span>Use saved location</span>
                        </label>
                        <label className={styles.customerSourceOption}>
                          <input
                            type="radio"
                            name="property_source_radio"
                            checked={propertySource === 'new'}
                            onChange={() => {
                              setPropertySource('new');
                              setPropertyId('');
                              setStepError(null);
                            }}
                          />
                          <span>Add new location</span>
                        </label>
                      </div>
                    </fieldset>
                    {propertySource === 'existing' && propertyOptions.length > 0 ? (
                      <>
                        <label className={styles.label} htmlFor="quote_property">
                          Saved locations
                        </label>
                        <select
                          key={`prop_${effectiveCustomerId}`}
                          id="quote_property"
                          name="property_id"
                          className={styles.select}
                          value={propertyId}
                          onChange={(e) => setPropertyId(e.target.value)}
                        >
                          <option value="">— Select location —</option>
                          {propertyOptions.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.label}
                              {p.propertyKind &&
                              !capabilities.propertyKinds.includes(p.propertyKind)
                                ? ` (${PROPERTY_KIND_LABEL[p.propertyKind]})`
                                : ''}
                            </option>
                          ))}
                        </select>
                      </>
                    ) : (
                      <>
                        <input type="hidden" name="property_id" value="" />
                        {renderInlinePropertyFields('existing')}
                      </>
                    )}
                  </>
                ) : null}
              </>
            ) : (
              <>
                <input type="hidden" name="customer_id" value="" />
                <div className={styles.wizardGridTwo}>
                  <div>
                    <label className={styles.label} htmlFor="inline_customer_first_name">
                      First name
                    </label>
                    <input
                      id="inline_customer_first_name"
                      name="inline_customer_first_name"
                      className={styles.input}
                      value={inlineFirstName}
                      onChange={(e) => setInlineFirstName(e.target.value)}
                      autoComplete="given-name"
                      placeholder="Jane"
                    />
                  </div>
                  <div>
                    <label className={styles.label} htmlFor="inline_customer_last_name">
                      Last name (optional)
                    </label>
                    <input
                      id="inline_customer_last_name"
                      name="inline_customer_last_name"
                      className={styles.input}
                      value={inlineLastName}
                      onChange={(e) => setInlineLastName(e.target.value)}
                      autoComplete="family-name"
                      placeholder="Customer"
                    />
                  </div>
                </div>
                <div className={styles.wizardGridTwo}>
                  <div>
                    <label className={styles.label} htmlFor="inline_customer_email">
                      Email
                    </label>
                    <input
                      id="inline_customer_email"
                      name="inline_customer_email"
                      type="email"
                      className={styles.input}
                      value={inlineEmail}
                      onChange={(e) => setInlineEmail(e.target.value)}
                      autoComplete="email"
                      placeholder="jane@email.com"
                    />
                  </div>
                  <div>
                    <label className={styles.label} htmlFor="inline_customer_phone">
                      Phone (optional)
                    </label>
                    <input
                      id="inline_customer_phone"
                      name="inline_customer_phone"
                      type="tel"
                      className={styles.input}
                      value={inlinePhone}
                      onChange={(e) => setInlinePhone(e.target.value)}
                      autoComplete="tel"
                      placeholder="555-0100"
                    />
                  </div>
                </div>
                {matchedExistingCustomer ? (
                  <p className={styles.error} role="status">
                    {matchedExistingCustomer.displayName} already uses this email. Saving will reuse
                    that customer and keep the quote on their portal account. A new service location
                    is added when the address is different.
                  </p>
                ) : null}
                {renderInlinePropertyFields('new')}
              </>
            )}
          </section>

          <section
            className={step === 'property' ? styles.wizardStep : styles.wizardStepHidden}
            aria-hidden={step !== 'property'}
          >
            <h2 className={styles.wizardStepTitle}>Property details</h2>
            <p className={styles.hint}>
              {fromLead
                ? 'Filled from the website request. Consultation details fill any fields the request left blank.'
                : consultationPrefill
                  ? 'Filled from the saved consultation. Adjust anything before you price the quote.'
                  : 'Pricing inputs for this quote. Stored on the quote notes until dedicated property snapshot fields ship.'}
            </p>
            <div className={styles.wizardGridFour}>
              <div>
                {kindLock.disallowedKind && selectedLocation ? (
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
                ) : null}
                <label className={styles.label} htmlFor="quote_property_type_select">
                  Property type
                  {capabilities.offersBoth ? (
                    <>
                      {' '}
                      <PropertyKindBadge kind={effectivePropertyKind} compact />
                    </>
                  ) : null}
                </label>
                <select
                  id="quote_property_type_select"
                  className={styles.select}
                  value={kindLock.disallowedKind ? locationKindCorrection : effectivePropertyKind}
                  disabled={locationKindLocked}
                  onChange={(e) => {
                    const next = e.target.value as CustomerPropertyKind;
                    if (kindLock.disallowedKind) {
                      setLocationKindCorrection(next);
                      return;
                    }
                    setQuotePropertyType(next);
                    if (creatingLocation) setInlinePropertyKind(next);
                  }}
                >
                  {propertyKindOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              {capabilities.showSqft &&
              propertyKindFamily(effectivePropertyKind) !== 'residential' ? (
                <div>
                  <label className={styles.label} htmlFor="quote_property_sqft">
                    Sq ft (cleanable)
                  </label>
                  <input
                    id="quote_property_sqft"
                    name="quote_property_sqft"
                    className={styles.input}
                    inputMode="numeric"
                    value={quotePropertySqft}
                    onChange={(e) => setQuotePropertySqft(e.target.value)}
                    placeholder="2400"
                  />
                </div>
              ) : quotePropertySqft ? (
                <input type="hidden" name="quote_property_sqft" value={quotePropertySqft} />
              ) : null}
              {capabilities.showBedsBaths &&
              propertyKindFamily(effectivePropertyKind) === 'residential' ? (
                <>
                  <div>
                    <label className={styles.label} htmlFor="quote_property_bedrooms">
                      Bedrooms
                    </label>
                    <input
                      id="quote_property_bedrooms"
                      name="quote_property_bedrooms"
                      className={styles.input}
                      inputMode="numeric"
                      value={quotePropertyBedrooms}
                      onChange={(e) => setQuotePropertyBedrooms(e.target.value)}
                      placeholder="3"
                    />
                  </div>
                  <div>
                    <label className={styles.label} htmlFor="quote_property_bathrooms">
                      Bathrooms
                    </label>
                    <input
                      id="quote_property_bathrooms"
                      name="quote_property_bathrooms"
                      className={styles.input}
                      inputMode="decimal"
                      value={quotePropertyBathrooms}
                      onChange={(e) => setQuotePropertyBathrooms(e.target.value)}
                      placeholder="2.5"
                    />
                  </div>
                </>
              ) : null}
              <div>
                <label className={styles.label} htmlFor="quote_property_stories">
                  Stories
                </label>
                <input
                  id="quote_property_stories"
                  name="quote_property_stories"
                  className={styles.input}
                  inputMode="numeric"
                  value={quotePropertyStories}
                  onChange={(e) => setQuotePropertyStories(e.target.value)}
                  placeholder="2"
                />
              </div>
            </div>
            <label className={styles.label} htmlFor="access_notes">
              Access notes (optional, shown to the customer)
            </label>
            <textarea
              id="access_notes"
              name="access_notes"
              className={styles.textarea}
              rows={4}
              value={accessNotes}
              onChange={(e) => setAccessNotes(e.target.value)}
              placeholder="Parking, pets, supplies under the sink…"
            />
            <h3 className={styles.wizardSubheading}>Entry codes</h3>
            <p className={styles.hint}>
              Optional. Saved on the service location for your office and crew, encrypted in the
              database, and left off the customer quote.
            </p>
            {accessCodeNotice ? (
              <p className={styles.error} role="alert">
                {accessCodeNotice}
              </p>
            ) : null}
            <input type="hidden" name="save_access_codes" value={accessCodesReady ? '1' : ''} />
            <div className={styles.wizardGridFour}>
              <div>
                <label className={styles.label} htmlFor="gate_code">
                  Gate code
                </label>
                <input
                  id="gate_code"
                  name="gate_code"
                  className={styles.input}
                  maxLength={80}
                  autoComplete="off"
                  spellCheck={false}
                  value={gateCode}
                  onChange={(event) => setGateCode(event.target.value)}
                />
              </div>
              <div>
                <label className={styles.label} htmlFor="door_code">
                  Door code
                </label>
                <input
                  id="door_code"
                  name="door_code"
                  className={styles.input}
                  maxLength={80}
                  autoComplete="off"
                  spellCheck={false}
                  value={doorCode}
                  onChange={(event) => setDoorCode(event.target.value)}
                />
              </div>
              <div>
                <label className={styles.label} htmlFor="garage_code">
                  Garage code
                </label>
                <input
                  id="garage_code"
                  name="garage_code"
                  className={styles.input}
                  maxLength={80}
                  autoComplete="off"
                  spellCheck={false}
                  value={garageCode}
                  onChange={(event) => setGarageCode(event.target.value)}
                />
              </div>
            </div>
          </section>

          <section
            className={step === 'scope' ? styles.wizardStep : styles.wizardStepHidden}
            aria-hidden={step !== 'scope'}
          >
            <h2 className={styles.wizardStepTitle}>Scope of work</h2>
            <p className={styles.hint}>
              Start from a template, then adjust inclusions and exclusions. Saved on the quote for
              the customer to review.
            </p>
            <div className={styles.scopeTemplateRow}>
              {scopeTemplates.map((template) => (
                <button
                  key={template.id}
                  type="button"
                  className={[
                    styles.scopeTemplatePill,
                    scopeTemplateId === template.id ? styles.scopeTemplatePillActive : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() => applyScopeTemplate(template.id)}
                >
                  {template.label}
                </button>
              ))}
            </div>
            <div className={styles.wizardGridTwo}>
              <div>
                <h3 className={styles.wizardSubheading}>Inclusions</h3>
                {scopeTemplateId === 'custom' ? (
                  <textarea
                    className={styles.textarea}
                    rows={8}
                    value={scopeInclusions.join('\n')}
                    onChange={(e) =>
                      setScopeInclusions(
                        e.target.value
                          .split('\n')
                          .map((line) => line.trim())
                          .filter(Boolean),
                      )
                    }
                    placeholder="One inclusion per line"
                  />
                ) : (
                  <ul className={styles.scopeChecklist}>
                    {scopeTemplates
                      .find((t) => t.id === scopeTemplateId)
                      ?.inclusions.map((item) => (
                        <li key={item}>
                          <label className={styles.scopeCheckItem}>
                            <input
                              type="checkbox"
                              checked={scopeInclusions.includes(item)}
                              onChange={() => toggleInclusion(item)}
                            />
                            <span>{item}</span>
                          </label>
                        </li>
                      ))}
                  </ul>
                )}
              </div>
              <div>
                <h3 className={styles.wizardSubheading}>Exclusions (customer-visible)</h3>
                <textarea
                  name="scope_exclusions"
                  className={styles.textarea}
                  rows={8}
                  value={scopeExclusions}
                  onChange={(e) => setScopeExclusions(e.target.value)}
                />
              </div>
            </div>
          </section>

          <section
            className={step === 'pricing' ? styles.wizardStep : styles.wizardStepHidden}
            aria-hidden={step !== 'pricing'}
          >
            <h2 className={styles.wizardStepTitle}>Services &amp; pricing</h2>
            <p className={styles.hint}>
              Add priced service lines. Field employees receive amounts from scheduled visits — set
              prices here, not in the field.
            </p>
            <QuoteCrewSizeField
              id="quote_crew_size"
              value={crewSize}
              onChange={(next) => {
                crewSizeTouched.current = true;
                setCrewSize(next);
              }}
            />
            <QuoteLineItemsEditor
              layout="cards"
              rows={lineRows}
              onRowsChange={setLineRows}
              hideLegend
              jobTypeCatalog={jobTypeCatalog}
              quotePropertyKind={effectivePropertyKind}
              autoScheduleEnabled={autoScheduleEnabled}
              sqftBidsEnabled={sqftBidAllowedForProperty(capabilities, effectivePropertyKind)}
              defaultSqft={
                Number.isInteger(Number(quotePropertySqft)) && Number(quotePropertySqft) > 0
                  ? Number(quotePropertySqft)
                  : null
              }
              jobTypePrices={jobTypePrices}
              defaultBedrooms={
                quotePropertyBedrooms.trim() !== '' &&
                Number.isInteger(Number(quotePropertyBedrooms)) &&
                Number(quotePropertyBedrooms) >= 0
                  ? Number(quotePropertyBedrooms)
                  : null
              }
              defaultBathrooms={
                quotePropertyBathrooms.trim() !== '' &&
                Number.isFinite(Number(quotePropertyBathrooms)) &&
                Number(quotePropertyBathrooms) >= 0
                  ? Number(quotePropertyBathrooms)
                  : null
              }
              prefillPrices
            />
            {capabilities.addons.length > 0 ? (
              <>
                <h3 className={styles.wizardSubheading}>Home add-ons</h3>
                <div className={styles.addonLibraryRow}>
                  {capabilities.addons.map((addon) => (
                    <Button
                      key={addon.service_label}
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => addAddonLine(addon)}
                    >
                      + {addon.service_label} (${addon.amount_dollars.replace('.00', '')})
                    </Button>
                  ))}
                </div>
              </>
            ) : null}
            <details className={styles.wizardDetails}>
              <summary>Tax &amp; quote-level discount</summary>
              <QuoteHeaderPricingFields
                compact
                values={pricing}
                onValuesChange={(patch) => setPricing((prev) => ({ ...prev, ...patch }))}
              />
            </details>
          </section>

          <section
            className={step === 'terms' ? styles.wizardStep : styles.wizardStepHidden}
            aria-hidden={step !== 'terms'}
          >
            <h2 className={styles.wizardStepTitle}>Terms &amp; send</h2>
            <p className={styles.hint}>
              Set validity and office-only notes. Save as a draft to finish later, or send now to
              email the customer a link to review and accept.
            </p>
            <div className={styles.wizardGridTwo}>
              <div>
                <label className={styles.label} htmlFor="quote_valid">
                  Valid until
                </label>
                <input
                  id="quote_valid"
                  name="valid_until"
                  className={styles.input}
                  type="date"
                  value={validUntil}
                  onChange={(e) => setValidUntil(e.target.value)}
                />
              </div>
            </div>
            <label className={styles.label} htmlFor="office_notes">
              Internal notes (office only)
            </label>
            <textarea
              id="office_notes"
              name="office_notes"
              className={styles.textarea}
              rows={4}
              value={officeNotes}
              onChange={(e) => setOfficeNotes(e.target.value)}
              placeholder="Walkthrough notes, margin targets, follow-up reminders…"
            />
            <h3 className={styles.wizardSubheading}>Ready to save or send?</h3>
            {customerSource === 'existing' &&
            customerId &&
            consultationByCustomerId[customerId] &&
            !state.error ? (
              <QuoteConsultationPrompt
                customerId={customerId}
                propertyId={propertyId || null}
                prompt={consultationByCustomerId[customerId]}
                returnTo="/quotes/new"
                canManageSchedule={canManageSchedule}
              />
            ) : null}
            <ul className={styles.completenessList}>
              {completeness.map((item) => (
                <li
                  key={item.id}
                  className={item.done ? styles.completenessDone : styles.completenessPending}
                >
                  {item.done ? '✓' : '○'} {item.label}
                </li>
              ))}
            </ul>
          </section>

          <div className={styles.wizardActions}>
            {step === 'who' ? (
              <span />
            ) : (
              <Button type="button" variant="ghost" onClick={goBack}>
                Back
              </Button>
            )}
            <div className={styles.wizardActionsEnd}>
              {step !== 'terms' || !termsActionsReady ? (
                <Button
                  type="button"
                  variant="primary"
                  disabled={step === 'terms'}
                  onClick={goNext}
                >
                  Continue
                </Button>
              ) : (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    loading={pending && pendingIntent === 'draft'}
                    disabled={pending || Boolean(state.quoteId)}
                    onClick={() => submitQuote('draft')}
                  >
                    {pending && pendingIntent === 'draft' ? 'Saving…' : 'Save as draft'}
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    loading={pending && pendingIntent === 'send'}
                    disabled={pending || Boolean(state.quoteId)}
                    onClick={() => submitQuote('send')}
                  >
                    {pending && pendingIntent === 'send' ? 'Sending…' : 'Send to customer'}
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>

        <QuoteLiveTotalSidebar lineRows={lineRows} pricing={pricing} />
      </div>
    </form>
  );
}
