'use client';

import Link from 'next/link';
import {
  useActionState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { useRouter } from 'next/navigation';
import * as Dialog from '@radix-ui/react-dialog';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import {
  ProofPhotoCapture,
  revokeProofPhotoPreviews,
  type ProofPhotoCaptureItem,
} from '@/components/visits/ProofPhotoCapture';
import {
  formatCustomerPreferredBilling,
  isElectronicPreferredBilling,
  isInPersonPreferredBilling,
} from '@/lib/tenant/customerBillingPreference';
import {
  CUSTOMER_PAYMENT_METHOD_LABEL,
  CUSTOMER_PAYMENT_METHOD_VALUES,
  type TenantPaymentMethod,
} from '@/lib/tenant/operationalSettings';
import { formatCentsAsDollars } from '@/lib/billing/parseMoney';
import { useServerActionVisitPatch } from '@/lib/hooks/useServerActionVisitPatch';
import type { VisitDetailPatch } from '@/lib/tenant/visitDetailPatch';
import {
  appendCheckInLocationToFormData,
  captureDeviceLocation,
} from '@/lib/schedule/captureDeviceLocation';
import { completeVisitWithPaymentAction, type VisitFieldActionState } from './visitFieldActions';
import {
  PORTAL_INTERACTION_FLOWS,
  endPortalInteraction,
  startPortalInteraction,
} from '@/lib/performance/portalInteractionPerf';
import {
  billedCentsAfterExtraSelection,
  type QuoteLineForExtras,
  type QuotePricingForExtras,
  type VisitExtraService,
} from '@/lib/visits/visitExtraServices';
import {
  completionPaymentReferenceField,
  parseCompletionPaymentAmountCents,
  parseCompletionPaymentReference,
} from '@/lib/visits/visitCompletionPayment';
import styles from './completeVisitModal.module.scss';

const initial: VisitFieldActionState = {};

type CollectedChoice = 'yes' | 'no';

type StepId =
  'extra-services' | 'collected' | 'payment-method' | 'payment-details' | 'send-invoice';

const STEP_LABELS: Record<StepId, string> = {
  'extra-services': 'Extra services',
  collected: 'Payment collected?',
  'payment-method': 'Payment type',
  'payment-details': 'Payment details',
  'send-invoice': 'Send invoice',
};

function stepSequence(
  hasExtras: boolean,
  collected: CollectedChoice | null,
  method: TenantPaymentMethod | null,
): StepId[] {
  const start: StepId[] = hasExtras ? ['extra-services'] : [];
  if (!collected) return [...start, 'collected'];
  if (collected === 'no') return [...start, 'collected', 'send-invoice'];
  if (!method) return [...start, 'collected', 'payment-method'];
  return [...start, 'collected', 'payment-method', 'payment-details'];
}

export function CompleteVisitPaymentModal({
  tenantSlug,
  visitId,
  preferredPaymentMethod,
  defaultAmountCents,
  customerHasEmail,
  canAttachProofPhotos,
  canUseGpsCheckIn = false,
  proofPhotosSharedWithCustomers,
  isFieldEmployee = false,
  isConsultation = false,
  initialNotes = '',
  coverageKind = null,
  extraServices = [],
  extrasIncludedInPrice = false,
  quotePricing = null,
  quoteLines = [],
  onVisitPatch,
}: {
  tenantSlug: string;
  visitId: string;
  preferredPaymentMethod: TenantPaymentMethod | null;
  defaultAmountCents: number | null;
  customerHasEmail: boolean;
  canAttachProofPhotos: boolean;
  canUseGpsCheckIn?: boolean;
  proofPhotosSharedWithCustomers: boolean;
  isFieldEmployee?: boolean;
  isConsultation?: boolean;
  initialNotes?: string;
  coverageKind?: 'covered' | 'waiting' | 'makeup' | 'extra' | null;
  extraServices?: VisitExtraService[];
  extrasIncludedInPrice?: boolean;
  quotePricing?: QuotePricingForExtras | null;
  quoteLines?: QuoteLineForExtras[];
  onVisitPatch?: (patch: VisitDetailPatch) => void;
}) {
  const [open, setOpen] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [collected, setCollected] = useState<CollectedChoice | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<TenantPaymentMethod | null>(null);
  const [paymentReference, setPaymentReference] = useState('');
  const [paymentAmountDollars, setPaymentAmountDollars] = useState('');
  const [selectedExtraIds, setSelectedExtraIds] = useState<string[]>(() =>
    extraServices.map((extra) => extra.id),
  );
  const [stepError, setStepError] = useState<string | null>(null);
  const [proofPhotos, setProofPhotos] = useState<ProofPhotoCaptureItem[]>([]);
  const [tipDollars, setTipDollars] = useState('');
  const [locating, setLocating] = useState(false);
  const skipLocationRef = useRef(false);
  const [completedInvoiceId, setCompletedInvoiceId] = useState<string | null>(null);
  const [completedMessage, setCompletedMessage] = useState<string | null>(null);

  const router = useRouter();
  const [state, formAction, pending] = useActionState(completeVisitWithPaymentAction, initial);
  useFeedbackToast([{ error: state.error, pending }, { error: stepError }]);
  useServerActionVisitPatch(state.success, state.visitPatch, onVisitPatch);

  const billedAmountCents = useMemo(() => {
    if (defaultAmountCents == null || defaultAmountCents <= 0) return defaultAmountCents;
    const billed = billedCentsAfterExtraSelection({
      jobPriceCents: defaultAmountCents,
      extraServices,
      selectedIds: selectedExtraIds,
      extrasIncluded: extrasIncludedInPrice,
      quote: quotePricing,
      lines: quoteLines,
    });
    return 'error' in billed ? defaultAmountCents : billed.billedCents;
  }, [
    defaultAmountCents,
    extraServices,
    extrasIncludedInPrice,
    quoteLines,
    quotePricing,
    selectedExtraIds,
  ]);

  const billedAmountDollars =
    billedAmountCents != null && billedAmountCents > 0
      ? formatCentsAsDollars(billedAmountCents)
      : '';
  const preferredLabel = formatCustomerPreferredBilling(preferredPaymentMethod);
  const electronicHint = isElectronicPreferredBilling(preferredPaymentMethod);
  const inPersonHint = isInPersonPreferredBilling(preferredPaymentMethod);
  const hasExtras = extraServices.length > 0;
  const referenceField = paymentMethod
    ? completionPaymentReferenceField(paymentMethod)
    : completionPaymentReferenceField('other');

  const steps = useMemo(
    () => stepSequence(hasExtras, collected, paymentMethod),
    [hasExtras, collected, paymentMethod],
  );
  const currentStep = steps[stepIndex] ?? (hasExtras ? 'extra-services' : 'collected');
  const isLastStep = stepIndex === steps.length - 1;
  const totalSteps = steps.length;

  const resetFlow = useCallback(() => {
    setStepIndex(0);
    setCollected(null);
    setPaymentMethod(null);
    setPaymentReference('');
    setPaymentAmountDollars(billedAmountDollars);
    setSelectedExtraIds(extraServices.map((extra) => extra.id));
    setStepError(null);
    skipLocationRef.current = false;
    setCompletedInvoiceId(null);
    setCompletedMessage(null);
    setProofPhotos((current) => {
      revokeProofPhotoPreviews(current);
      return [];
    });
  }, [billedAmountDollars, extraServices]);

  function handleOpenChange(next: boolean) {
    if (!next && (pending || locating) && !completedMessage) return;
    setOpen(next);
    if (!next) resetFlow();
    else {
      setSelectedExtraIds(extraServices.map((extra) => extra.id));
      setPaymentAmountDollars(
        defaultAmountCents != null && defaultAmountCents > 0
          ? formatCentsAsDollars(defaultAmountCents)
          : '',
      );
    }
  }

  useEffect(() => {
    if (state.redirectTo) {
      endPortalInteraction(PORTAL_INTERACTION_FLOWS.visitComplete, { success: true });
      router.replace(state.redirectTo);
      return;
    }
    if (state.success) {
      endPortalInteraction(PORTAL_INTERACTION_FLOWS.visitComplete, { success: true });
      setCompletedMessage(state.success);
      setCompletedInvoiceId(state.invoiceId ?? state.visitPatch?.completionInvoiceId ?? null);
    } else if (state.error && !pending) {
      endPortalInteraction(PORTAL_INTERACTION_FLOWS.visitComplete, {
        success: false,
        error: state.error,
      });
    }
  }, [
    state.success,
    state.error,
    state.redirectTo,
    state.invoiceId,
    state.visitPatch?.completionInvoiceId,
    pending,
    router,
  ]);

  function validateCurrentStep(): string | null {
    if (currentStep === 'extra-services') return null;
    if (currentStep === 'collected') {
      if (!collected) return 'Select whether payment was collected.';
      if (collected === 'no' && !customerHasEmail) {
        return 'This customer has no email on file. Add an email before sending an invoice.';
      }
      return null;
    }
    if (currentStep === 'payment-method') {
      if (!paymentMethod) return 'Select how the customer paid.';
      return null;
    }
    if (currentStep === 'payment-details' && paymentMethod) {
      const amount = parseCompletionPaymentAmountCents(
        paymentAmountDollars,
        billedAmountCents ?? 0,
      );
      if ('error' in amount) return amount.error;
      const reference = parseCompletionPaymentReference(paymentReference, paymentMethod);
      if ('error' in reference) return reference.error;
      return null;
    }
    return null;
  }

  function goNext() {
    const err = validateCurrentStep();
    if (err) {
      setStepError(err);
      return;
    }
    setStepError(null);
    if (currentStep === 'extra-services') {
      setPaymentAmountDollars(billedAmountDollars);
    }
    if (isLastStep) return;
    setStepIndex((i) => Math.min(i + 1, steps.length - 1));
  }

  function goBack() {
    setStepError(null);
    setStepIndex((i) => Math.max(0, i - 1));
  }

  async function attachGpsIfNeeded(formData: FormData) {
    if (!canUseGpsCheckIn || skipLocationRef.current) {
      if (skipLocationRef.current) {
        appendCheckInLocationToFormData(formData, {
          status: 'unavailable',
          lat: null,
          lng: null,
          accuracyM: null,
        });
      }
      return;
    }
    setLocating(true);
    try {
      const location = await Promise.race([
        captureDeviceLocation(),
        new Promise<Awaited<ReturnType<typeof captureDeviceLocation>>>((resolve) => {
          const started = Date.now();
          const timer = window.setInterval(() => {
            if (skipLocationRef.current || Date.now() - started > 4500) {
              window.clearInterval(timer);
              resolve({ status: 'unavailable', lat: null, lng: null, accuracyM: null });
            }
          }, 100);
        }),
      ]);
      appendCheckInLocationToFormData(formData, location);
    } finally {
      setLocating(false);
    }
  }

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isLastStep) {
      goNext();
      return;
    }
    void handleSubmit(event);
  }

  async function handleSubmit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const err = validateCurrentStep();
    if (err) {
      setStepError(err);
      return;
    }
    setStepError(null);

    const formData = new FormData();
    formData.set('tenant_slug', tenantSlug);
    formData.set('visit_id', visitId);
    formData.set('payment_collected', collected ?? '');
    formData.set('collected_method', paymentMethod ?? '');
    formData.set('check_number', paymentMethod === 'check' ? paymentReference : '');
    formData.set('payment_reference', paymentReference);
    formData.set('amount_dollars', paymentAmountDollars || billedAmountDollars);
    formData.set('tip_dollars', tipDollars);
    if (hasExtras) {
      formData.set('extra_services_present', '1');
      for (const extraId of selectedExtraIds) {
        formData.append('applied_extra_service_id', extraId);
      }
    }

    if (canAttachProofPhotos) {
      for (const photo of proofPhotos) {
        formData.append('proof_photos', photo.file);
      }
    }

    await attachGpsIfNeeded(formData);
    startPortalInteraction(PORTAL_INTERACTION_FLOWS.visitComplete, { visitId });
    formAction(formData);
  }

  async function handleConsultationSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    await attachGpsIfNeeded(formData);
    formAction(formData);
  }

  function toggleExtra(extraId: string) {
    setSelectedExtraIds((current) =>
      current.includes(extraId) ? current.filter((id) => id !== extraId) : [...current, extraId],
    );
    setStepError(null);
  }

  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      <Dialog.Trigger asChild>
        <Button
          type="button"
          variant={isFieldEmployee ? 'primary' : 'secondary'}
          fullWidth={isFieldEmployee}
          className={styles.completeTrigger}
        >
          {isConsultation ? 'Complete consultation' : 'Complete job'}
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className={styles.overlay} />
        <Dialog.Content className={styles.content} aria-describedby={undefined}>
          <Dialog.Title className={styles.title}>
            {completedMessage
              ? isConsultation
                ? 'Consultation complete'
                : 'Job complete'
              : isConsultation
                ? 'Complete consultation'
                : 'Complete job'}
          </Dialog.Title>

          {completedMessage ? (
            <div className={styles.form}>
              <p className={styles.fieldHint} role="status">
                {completedMessage}
              </p>
              <div className={styles.actions}>
                {completedInvoiceId && !isFieldEmployee ? (
                  <Button
                    as={Link}
                    href={`/billing/invoices/${completedInvoiceId}`}
                    variant="primary"
                  >
                    Open invoice
                  </Button>
                ) : null}
                <Dialog.Close asChild>
                  <Button type="button" variant={completedInvoiceId ? 'secondary' : 'primary'}>
                    Done
                  </Button>
                </Dialog.Close>
              </div>
            </div>
          ) : coverageKind === 'covered' ||
            coverageKind === 'waiting' ||
            coverageKind === 'makeup' ? (
            <form action={formAction} className={styles.form}>
              <input type="hidden" name="tenant_slug" value={tenantSlug} />
              <input type="hidden" name="visit_id" value={visitId} />
              <p className={styles.fieldHint}>
                {coverageKind === 'waiting'
                  ? 'Waiting on this period’s subscription charge. The base clean is not invoiced.'
                  : coverageKind === 'makeup'
                    ? 'This clean covers a visit the company still owed. The base clean is not invoiced.'
                    : 'Included in the subscription. The base clean is not invoiced.'}
              </p>
              <label className={styles.label} htmlFor="coverage_tip_dollars">
                Tip (optional)
                <input
                  id="coverage_tip_dollars"
                  name="tip_dollars"
                  className={styles.input}
                  inputMode="decimal"
                  placeholder="0.00"
                />
              </label>
              <label className={styles.label} htmlFor="addon_dollars">
                Extra work amount (optional)
                <input
                  id="addon_dollars"
                  name="addon_dollars"
                  className={styles.input}
                  inputMode="decimal"
                  placeholder="0.00"
                />
              </label>
              <div className={styles.actions}>
                <Dialog.Close asChild>
                  <Button type="button" variant="ghost" disabled={pending}>
                    Cancel
                  </Button>
                </Dialog.Close>
                <Button type="submit" variant="primary" disabled={pending}>
                  {pending ? 'Saving…' : 'Mark complete'}
                </Button>
              </div>
            </form>
          ) : isConsultation ? (
            <form action={formAction} className={styles.form} onSubmit={handleConsultationSubmit}>
              <input type="hidden" name="tenant_slug" value={tenantSlug} />
              <input type="hidden" name="visit_id" value={visitId} />
              <input type="hidden" name="payment_collected" value="no" />
              <p className={styles.fieldHint}>
                Mark this consultation complete when the walkthrough is finished. No payment or
                invoice is collected for consultations.
                {isFieldEmployee
                  ? ' You’ll go back to today’s jobs when this is saved.'
                  : ' You’ll open a new quote for this customer next.'}
                {canUseGpsCheckIn
                  ? ' Your phone may ask for location so the office gets arrival proof.'
                  : null}
              </p>
              <label className={styles.label} htmlFor="consultation_complete_notes">
                Property notes
              </label>
              <textarea
                id="consultation_complete_notes"
                name="notes"
                className={styles.textarea}
                rows={4}
                defaultValue={initialNotes}
                placeholder="Access, parking, pets, condition, square footage cues…"
              />
              <p className={styles.fieldHint}>
                Saved on this visit and merged into the property’s site notes for quoting.
              </p>
              <div className={styles.actions}>
                <Dialog.Close asChild>
                  <Button type="button" variant="ghost" disabled={pending || locating}>
                    Cancel
                  </Button>
                </Dialog.Close>
                <Button type="submit" variant="primary" disabled={pending || locating}>
                  {pending || locating
                    ? locating
                      ? 'Getting location…'
                      : 'Saving…'
                    : 'Mark complete'}
                </Button>
                {locating ? (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      skipLocationRef.current = true;
                      setLocating(false);
                    }}
                  >
                    Continue without location
                  </Button>
                ) : null}
              </div>
            </form>
          ) : (
            <>
              <div className={styles.stepHeader}>
                <p className={styles.stepIndicator}>
                  Step {stepIndex + 1} of {totalSteps}
                </p>
                <p className={styles.stepTitle}>{STEP_LABELS[currentStep]}</p>
              </div>

              {canAttachProofPhotos &&
              (currentStep === 'send-invoice' || currentStep === 'payment-details') ? (
                <ProofPhotoCapture
                  photos={proofPhotos}
                  onPhotosChange={setProofPhotos}
                  sharedWithCustomers={proofPhotosSharedWithCustomers}
                  disabled={pending}
                />
              ) : null}

              {billedAmountDollars ? (
                <p className={styles.preferenceHint}>
                  Job amount: <strong>${billedAmountDollars}</strong>
                  {isFieldEmployee ? ' — set by your office.' : null}
                </p>
              ) : null}

              {preferredPaymentMethod && currentStep === 'collected' ? (
                <p className={styles.preferenceHint}>
                  Customer billing preference: <strong>{preferredLabel}</strong>
                  {electronicHint ? ' — expect to invoice online after service.' : null}
                  {inPersonHint ? ' — usually pays on site with cash or check.' : null}
                </p>
              ) : null}

              <form action={formAction} className={styles.form} onSubmit={handleFormSubmit}>
                {currentStep === 'extra-services' ? (
                  <fieldset className={styles.fieldset}>
                    <legend className={styles.legend}>
                      Which extra services did you complete?
                    </legend>
                    <p className={styles.fieldHint}>
                      Extra services start checked. Uncheck any that were not done on this visit.
                    </p>
                    <ul className={styles.extraList}>
                      {extraServices.map((extra) => {
                        const checked = selectedExtraIds.includes(extra.id);
                        return (
                          <li key={extra.id}>
                            <label className={styles.extraItem}>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleExtra(extra.id)}
                              />
                              <span>
                                {extra.label}
                                <span className={styles.extraAmount}>
                                  ${formatCentsAsDollars(extra.amountCents)}
                                </span>
                              </span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  </fieldset>
                ) : null}

                {currentStep === 'collected' ? (
                  <fieldset className={styles.fieldset}>
                    <legend className={styles.legend}>
                      Did you collect payment from the customer?
                    </legend>
                    <div className={styles.choiceRow}>
                      <button
                        type="button"
                        className={collected === 'yes' ? styles.choiceActive : styles.choice}
                        onClick={() => {
                          setCollected('yes');
                          setPaymentMethod(null);
                          setStepError(null);
                        }}
                      >
                        Yes
                      </button>
                      <button
                        type="button"
                        className={collected === 'no' ? styles.choiceActive : styles.choice}
                        onClick={() => {
                          setCollected('no');
                          setPaymentMethod(null);
                          setStepError(null);
                        }}
                      >
                        No
                      </button>
                    </div>
                  </fieldset>
                ) : null}

                {currentStep === 'payment-method' ? (
                  <fieldset className={styles.fieldset}>
                    <legend className={styles.legend}>How did the customer pay?</legend>
                    <p className={styles.fieldHint}>
                      Choose the method used on this visit, even if it is not the customer’s usual
                      preference.
                    </p>
                    <div className={styles.choiceGrid}>
                      {CUSTOMER_PAYMENT_METHOD_VALUES.map((method) => (
                        <button
                          key={method}
                          type="button"
                          className={paymentMethod === method ? styles.choiceActive : styles.choice}
                          onClick={() => {
                            setPaymentMethod(method);
                            setPaymentAmountDollars(billedAmountDollars);
                            setPaymentReference('');
                            setStepError(null);
                          }}
                        >
                          {CUSTOMER_PAYMENT_METHOD_LABEL[method]}
                        </button>
                      ))}
                    </div>
                  </fieldset>
                ) : null}

                {currentStep === 'payment-details' && paymentMethod ? (
                  <div className={styles.stepFields}>
                    <div className={styles.field}>
                      <label className={styles.label} htmlFor="payment_amount_dollars">
                        Amount (USD)
                      </label>
                      <input
                        id="payment_amount_dollars"
                        className={styles.input}
                        inputMode="decimal"
                        value={paymentAmountDollars}
                        onChange={(event) => setPaymentAmountDollars(event.target.value)}
                        autoComplete="off"
                      />
                    </div>
                    <div className={styles.field}>
                      <label className={styles.label} htmlFor="payment_reference_input">
                        {referenceField.label}
                        {referenceField.required ? '' : ' (optional)'}
                      </label>
                      <input
                        id="payment_reference_input"
                        className={styles.input}
                        value={paymentReference}
                        onChange={(event) => setPaymentReference(event.target.value)}
                        autoComplete="off"
                        placeholder={referenceField.placeholder}
                        autoFocus
                      />
                    </div>
                  </div>
                ) : null}

                {isLastStep && !isConsultation ? (
                  <label className={styles.label} htmlFor="tip_dollars">
                    Tip (optional)
                    <input
                      id="tip_dollars"
                      className={styles.input}
                      inputMode="decimal"
                      placeholder="0.00"
                      value={tipDollars}
                      onChange={(event) => setTipDollars(event.target.value)}
                    />
                  </label>
                ) : null}

                {currentStep === 'send-invoice' ? (
                  <div className={styles.reviewBlock}>
                    <p className={styles.reviewLine}>
                      Amount to invoice: <strong>${billedAmountDollars}</strong>
                    </p>
                    <p className={styles.invoiceHint}>
                      An invoice will be emailed immediately so the customer can pay online via
                      Stripe.
                    </p>
                  </div>
                ) : null}

                <div className={styles.actions}>
                  {stepIndex > 0 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={pending || locating}
                      onClick={goBack}
                    >
                      Back
                    </Button>
                  ) : (
                    <Dialog.Close asChild>
                      <Button type="button" variant="ghost" disabled={pending || locating}>
                        Cancel
                      </Button>
                    </Dialog.Close>
                  )}
                  {isLastStep ? (
                    <Button
                      type="button"
                      variant="primary"
                      disabled={pending || locating}
                      onClick={() => {
                        setStepError(null);
                        void handleSubmit();
                      }}
                    >
                      {pending || locating
                        ? locating
                          ? 'Getting location…'
                          : proofPhotos.length > 0
                            ? 'Uploading photos…'
                            : 'Completing…'
                        : 'Mark complete'}
                    </Button>
                  ) : null}
                  {locating ? (
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        skipLocationRef.current = true;
                        setLocating(false);
                      }}
                    >
                      Continue without location
                    </Button>
                  ) : null}
                  {isLastStep ? null : (
                    <Button type="button" variant="primary" onClick={goNext}>
                      Continue
                    </Button>
                  )}
                </div>
              </form>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
