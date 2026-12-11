'use client';

import { useActionState, useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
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
import type { TenantPaymentMethod } from '@/lib/tenant/operationalSettings';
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
import styles from './completeVisitModal.module.scss';

const initial: VisitFieldActionState = {};

type CollectedChoice = 'yes' | 'no';
type OnSiteMethod = 'cash' | 'check';

type StepId = 'collected' | 'payment-method' | 'check-details' | 'send-invoice';

const STEP_LABELS: Record<StepId, string> = {
  collected: 'Payment collected?',
  'payment-method': 'Payment type',
  'check-details': 'Check details',
  'send-invoice': 'Send invoice',
};

function stepSequence(collected: CollectedChoice | null, method: OnSiteMethod | null): StepId[] {
  if (!collected) return ['collected'];
  if (collected === 'no') return ['collected', 'send-invoice'];
  if (!method) return ['collected', 'payment-method'];
  if (method === 'cash') return ['collected', 'payment-method'];
  return ['collected', 'payment-method', 'check-details'];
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
  onVisitPatch?: (patch: VisitDetailPatch) => void;
}) {
  const [open, setOpen] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [collected, setCollected] = useState<CollectedChoice | null>(null);
  const [onSiteMethod, setOnSiteMethod] = useState<OnSiteMethod | null>(null);
  const [checkNumber, setCheckNumber] = useState('');
  const [checkAmountDollars, setCheckAmountDollars] = useState('');
  const [stepError, setStepError] = useState<string | null>(null);
  const [proofPhotos, setProofPhotos] = useState<ProofPhotoCaptureItem[]>([]);
  const [tipDollars, setTipDollars] = useState('');
  const [locating, setLocating] = useState(false);

  const router = useRouter();
  const [state, formAction, pending] = useActionState(completeVisitWithPaymentAction, initial);
  useFeedbackToast([{ error: state.error, pending }, { error: stepError }]);
  useServerActionVisitPatch(state.success, state.visitPatch, onVisitPatch);

  const defaultAmountDollars =
    defaultAmountCents != null && defaultAmountCents > 0
      ? formatCentsAsDollars(defaultAmountCents)
      : '';
  const preferredLabel = formatCustomerPreferredBilling(preferredPaymentMethod);
  const electronicHint = isElectronicPreferredBilling(preferredPaymentMethod);
  const inPersonHint = isInPersonPreferredBilling(preferredPaymentMethod);

  const steps = useMemo(() => stepSequence(collected, onSiteMethod), [collected, onSiteMethod]);
  const currentStep = steps[stepIndex] ?? 'collected';
  const isLastStep = stepIndex === steps.length - 1;
  const totalSteps = steps.length;

  const resetFlow = useCallback(() => {
    setStepIndex(0);
    setCollected(null);
    setOnSiteMethod(null);
    setCheckNumber('');
    setCheckAmountDollars(defaultAmountDollars);
    setStepError(null);
    setProofPhotos((current) => {
      revokeProofPhotoPreviews(current);
      return [];
    });
  }, [defaultAmountDollars]);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) resetFlow();
    else setCheckAmountDollars(defaultAmountDollars);
  }

  useEffect(() => {
    if (state.redirectTo) {
      endPortalInteraction(PORTAL_INTERACTION_FLOWS.visitComplete, { success: true });
      router.replace(state.redirectTo);
      return;
    }
    if (state.success) {
      endPortalInteraction(PORTAL_INTERACTION_FLOWS.visitComplete, { success: true });
      setOpen(false);
      resetFlow();
    } else if (state.error && !pending) {
      endPortalInteraction(PORTAL_INTERACTION_FLOWS.visitComplete, {
        success: false,
        error: state.error,
      });
    }
  }, [state.success, state.error, state.redirectTo, pending, resetFlow, router]);

  function validateCurrentStep(): string | null {
    if (currentStep === 'collected') {
      if (!collected) return 'Select whether payment was collected.';
      if (collected === 'no' && !customerHasEmail) {
        return 'This customer has no email on file. Add an email before sending an invoice.';
      }
      return null;
    }
    if (currentStep === 'payment-method') {
      if (!onSiteMethod) return 'Select cash or check.';
      return null;
    }
    if (currentStep === 'check-details') {
      if (!checkNumber.trim()) return 'Enter the check number.';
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
    if (isLastStep) return;
    setStepIndex((i) => Math.min(i + 1, steps.length - 1));
  }

  function goBack() {
    setStepError(null);
    setStepIndex((i) => Math.max(0, i - 1));
  }

  async function attachGpsIfNeeded(formData: FormData) {
    if (!canUseGpsCheckIn) return;
    setLocating(true);
    try {
      const location = await captureDeviceLocation();
      appendCheckInLocationToFormData(formData, location);
    } finally {
      setLocating(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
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
    formData.set('collected_method', onSiteMethod ?? '');
    formData.set('check_number', checkNumber);
    formData.set('amount_dollars', defaultAmountDollars);
    formData.set('tip_dollars', tipDollars);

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
            {isConsultation ? 'Complete consultation' : 'Complete job'}
          </Dialog.Title>

          {coverageKind === 'covered' || coverageKind === 'waiting' || coverageKind === 'makeup' ? (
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

              {canAttachProofPhotos ? (
                <ProofPhotoCapture
                  photos={proofPhotos}
                  onPhotosChange={setProofPhotos}
                  sharedWithCustomers={proofPhotosSharedWithCustomers}
                  disabled={pending}
                />
              ) : null}

              {defaultAmountDollars ? (
                <p className={styles.preferenceHint}>
                  Job amount: <strong>${defaultAmountDollars}</strong>
                  {isFieldEmployee ? ' — set by your office.' : null}
                </p>
              ) : null}

              {preferredPaymentMethod && stepIndex === 0 ? (
                <p className={styles.preferenceHint}>
                  Customer billing preference: <strong>{preferredLabel}</strong>
                  {electronicHint ? ' — expect to invoice online after service.' : null}
                  {inPersonHint ? ' — usually pays on site with cash or check.' : null}
                </p>
              ) : null}

              <form action={formAction} className={styles.form} onSubmit={handleSubmit}>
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
                          setOnSiteMethod(null);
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
                          setOnSiteMethod(null);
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
                      Job amount: <strong>${defaultAmountDollars}</strong>
                    </p>
                    <div className={styles.choiceRow}>
                      <button
                        type="button"
                        className={onSiteMethod === 'cash' ? styles.choiceActive : styles.choice}
                        onClick={() => {
                          setOnSiteMethod('cash');
                          setStepError(null);
                        }}
                      >
                        Cash
                      </button>
                      <button
                        type="button"
                        className={onSiteMethod === 'check' ? styles.choiceActive : styles.choice}
                        onClick={() => {
                          setOnSiteMethod('check');
                          setCheckAmountDollars(defaultAmountDollars);
                          setStepError(null);
                        }}
                      >
                        Check
                      </button>
                    </div>
                  </fieldset>
                ) : null}

                {currentStep === 'check-details' ? (
                  <div className={styles.stepFields}>
                    <p className={styles.fieldHint}>
                      Job amount: <strong>${defaultAmountDollars}</strong> — confirm the amount on
                      the check matches.
                    </p>
                    <div className={styles.field}>
                      <label className={styles.label} htmlFor="check_number_input">
                        Check number
                      </label>
                      <input
                        id="check_number_input"
                        className={styles.input}
                        value={checkNumber}
                        onChange={(e) => setCheckNumber(e.target.value)}
                        autoComplete="off"
                        placeholder="1234"
                        autoFocus
                      />
                    </div>
                    <div className={styles.field}>
                      <label className={styles.label} htmlFor="check_amount_dollars">
                        Check amount (USD)
                      </label>
                      <input
                        id="check_amount_dollars"
                        type="number"
                        className={styles.input}
                        min="0"
                        step="0.01"
                        value={checkAmountDollars}
                        readOnly
                        tabIndex={-1}
                        aria-readonly="true"
                      />
                      <p className={styles.fieldHint}>
                        Amount comes from the job price set by your office — not entered at
                        close-out.
                      </p>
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
                      Amount to invoice: <strong>${defaultAmountDollars}</strong>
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
                      type="submit"
                      variant="primary"
                      disabled={pending || locating}
                      onClick={() => setStepError(null)}
                    >
                      {pending || locating
                        ? locating
                          ? 'Getting location…'
                          : proofPhotos.length > 0
                            ? 'Uploading photos…'
                            : 'Completing…'
                        : 'Mark complete'}
                    </Button>
                  ) : (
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
