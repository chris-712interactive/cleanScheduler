/**
 * Paid-shadow record for one applicant.
 * The row is not a visit assignee and agreed pay does not enter payroll export.
 */

export const SHADOW_OUTCOMES = [
  'pending',
  'completed',
  'applicant_no_show',
  'company_canceled',
] as const;

export type ShadowOutcome = (typeof SHADOW_OUTCOMES)[number];

export const SHADOW_OUTCOME_LABEL: Record<ShadowOutcome, string> = {
  pending: 'Pending',
  completed: 'Completed',
  applicant_no_show: 'Applicant no-show',
  company_canceled: 'Company canceled',
};

/** Shadow pay is a note. Payroll export does not read it. */
export const SHADOW_PAY_ENTERS_PAYROLL_EXPORT = false;

export const MAX_SHADOW_PAY_CENTS = 1_000_000;
export const MAX_SHADOW_MEETING_TEXT = 500;

export type ShadowSaveRow = {
  application_id: string;
  slot_id: string;
  visit_id: string | null;
  accompanied_by_user_id: string | null;
  meeting_text: string;
  customer_site: boolean;
  background_check_attested_at: string | null;
  background_check_attested_by: string | null;
  agreed_duration_minutes: number | null;
  agreed_pay_cents: number | null;
  outcome: ShadowOutcome;
  outcome_recorded_at: string | null;
  outcome_recorded_by: string | null;
};

export type ExistingShadow = {
  outcome: ShadowOutcome;
  backgroundCheckAttestedAt: string | null;
  backgroundCheckAttestedBy: string | null;
  outcomeRecordedAt: string | null;
  outcomeRecordedBy: string | null;
};

export type ShadowSaveInput = {
  openingKind: string;
  interviewKind: string;
  applicationId: string;
  slot: { id: string; heldByApplicationId: string | null } | null;
  requestedVisitId: string | null;
  visit: { id: string; propertyAddressLine1: string | null } | null;
  accompaniedByUserId: string | null;
  accompanyingMemberActive: boolean;
  meetingText: string;
  customerSite: boolean;
  backgroundCheckStarted: boolean;
  agreedDurationMinutes: number | null;
  agreedPayCents: number | null;
  outcome: string;
  actorUserId: string;
  now: Date;
  existing: ExistingShadow | null;
};

export type ShadowFormFields = {
  slotId: string;
  visitId: string;
  accompaniedByUserId: string;
  meetingText: string;
  customerSite: boolean;
  backgroundCheckStarted: boolean;
  durationRaw: string;
  payRaw: string;
  outcome: string;
};

export type ParsedShadowForm = {
  slotId: string;
  visitId: string | null;
  accompaniedByUserId: string | null;
  meetingText: string;
  customerSite: boolean;
  backgroundCheckStarted: boolean;
  agreedDurationMinutes: number | null;
  agreedPayCents: number | null;
  outcome: ShadowOutcome;
};

type Ok<T> = { ok: true; value: T };
type Err = { ok: false; error: string };

export function isShadowOutcome(value: string): value is ShadowOutcome {
  return (SHADOW_OUTCOMES as readonly string[]).includes(value);
}

export function isHiringShadowSchemaMissing(
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!error) return false;
  const text = (error.message ?? '').toLowerCase();
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    text.includes('tenant_hiring_shadows') ||
    text.includes('does not exist') ||
    text.includes('schema cache')
  );
}

export function centsToPayInput(cents: number | null): string {
  if (cents === null) return '';
  return (cents / 100).toFixed(2);
}

export function meetingTextLooksLikeStreetAddress(text: string): boolean {
  return (
    /\d/.test(text) &&
    /\b(st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|way|ct|court)\b/i.test(text)
  );
}

/**
 * The stored meeting point is the office text only.
 * A customer property address is never substituted in, and an exact copy is rejected.
 */
export function resolveShadowMeetingText(
  officeText: string,
  propertyAddressLine1: string | null,
): Ok<string> | Err {
  const meetingText = officeText.trim().replace(/\s+/g, ' ');
  if (meetingText.length > MAX_SHADOW_MEETING_TEXT) {
    return { ok: false, error: 'Keep the meeting point under 500 characters.' };
  }
  const address = (propertyAddressLine1 ?? '').trim().replace(/\s+/g, ' ');
  if (address.length >= 6 && meetingText.toLowerCase() === address.toLowerCase()) {
    return {
      ok: false,
      error:
        'Do not put the customer address in the meeting point. The address is not copied onto the shadow.',
    };
  }
  return { ok: true, value: meetingText };
}

export function parseAgreedPayCents(raw: string): Ok<number | null> | Err {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) {
    return { ok: false, error: 'Enter the agreed pay in dollars, such as 36 or 36.50.' };
  }
  const [dollarsPart, centsPart = ''] = trimmed.split('.');
  const dollars = Number(dollarsPart);
  const cents = Number(centsPart.padEnd(2, '0'));
  if (!Number.isSafeInteger(dollars) || !Number.isSafeInteger(cents)) {
    return { ok: false, error: 'Enter the agreed pay in dollars, such as 36 or 36.50.' };
  }
  const total = dollars * 100 + cents;
  if (total > MAX_SHADOW_PAY_CENTS) {
    return { ok: false, error: 'Agreed shadow pay cannot be more than $10,000.' };
  }
  return { ok: true, value: total };
}

export function parseAgreedDurationMinutes(raw: string): Ok<number | null> | Err {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, error: 'Duration has to be a whole number of minutes.' };
  }
  const minutes = Number(trimmed);
  if (minutes < 15 || minutes > 480) {
    return { ok: false, error: 'Duration has to be between 15 and 480 minutes.' };
  }
  return { ok: true, value: minutes };
}

export function parseShadowFormFields(fields: ShadowFormFields): Ok<ParsedShadowForm> | Err {
  const slotId = fields.slotId.trim();
  if (!slotId) return { ok: false, error: 'Pick the paid-shadow time.' };
  const outcome = fields.outcome.trim();
  if (!isShadowOutcome(outcome)) {
    return { ok: false, error: 'Choose a shadow outcome.' };
  }
  const duration = parseAgreedDurationMinutes(fields.durationRaw);
  if (!duration.ok) return duration;
  const pay = parseAgreedPayCents(fields.payRaw);
  if (!pay.ok) return pay;
  const visitId = fields.visitId.trim();
  const accompaniedByUserId = fields.accompaniedByUserId.trim();
  return {
    ok: true,
    value: {
      slotId,
      visitId: visitId || null,
      accompaniedByUserId: accompaniedByUserId || null,
      meetingText: fields.meetingText,
      customerSite: fields.customerSite,
      backgroundCheckStarted: fields.backgroundCheckStarted,
      agreedDurationMinutes: duration.value,
      agreedPayCents: pay.value,
      outcome,
    },
  };
}

export function planShadowSave(
  input: ShadowSaveInput,
): { ok: true; row: ShadowSaveRow; eventType: 'shadow_saved' | 'shadow_outcome' } | Err {
  if (input.openingKind !== 'field' || input.interviewKind !== 'paid_shadow') {
    return {
      ok: false,
      error: 'A shadow can only be recorded on a field role that uses a paid shadow.',
    };
  }
  if (!input.slot) {
    return { ok: false, error: 'Pick a paid-shadow time on this role.' };
  }
  if (input.slot.heldByApplicationId && input.slot.heldByApplicationId !== input.applicationId) {
    return { ok: false, error: 'That time is held by someone else.' };
  }
  if (input.requestedVisitId && (!input.visit || input.visit.id !== input.requestedVisitId)) {
    return { ok: false, error: 'That visit is not in this workspace.' };
  }

  const meeting = resolveShadowMeetingText(
    input.meetingText,
    input.visit?.propertyAddressLine1 ?? null,
  );
  if (!meeting.ok) return meeting;

  if (
    input.agreedDurationMinutes !== null &&
    (input.agreedDurationMinutes < 15 || input.agreedDurationMinutes > 480)
  ) {
    return { ok: false, error: 'Duration has to be between 15 and 480 minutes.' };
  }
  if (
    input.agreedPayCents !== null &&
    (input.agreedPayCents < 0 || input.agreedPayCents > MAX_SHADOW_PAY_CENTS)
  ) {
    return { ok: false, error: 'Agreed shadow pay cannot be more than $10,000.' };
  }
  if (!isShadowOutcome(input.outcome)) {
    return { ok: false, error: 'Choose a shadow outcome.' };
  }
  if (input.existing && input.existing.outcome !== 'pending' && input.outcome === 'pending') {
    return { ok: false, error: 'A recorded outcome stays on the shadow.' };
  }

  if (input.customerSite) {
    if (!input.accompaniedByUserId || !input.accompanyingMemberActive) {
      return {
        ok: false,
        error: 'A customer-site shadow needs an accompanying team member from this workspace.',
      };
    }
    if (!input.backgroundCheckStarted) {
      return {
        ok: false,
        error: 'A customer-site shadow needs a background check started before it can be saved.',
      };
    }
  }

  if (input.accompaniedByUserId && !input.accompanyingMemberActive) {
    return {
      ok: false,
      error: 'That team member is not an active member of this workspace.',
    };
  }
  if (!input.accompaniedByUserId) {
    return { ok: false, error: 'Choose the team member who will be with them.' };
  }

  const nowIso = input.now.toISOString();
  let attestedAt: string | null = null;
  let attestedBy: string | null = null;
  if (input.backgroundCheckStarted) {
    attestedAt = input.existing?.backgroundCheckAttestedAt ?? nowIso;
    attestedBy = input.existing?.backgroundCheckAttestedBy ?? input.actorUserId;
  }

  let outcomeRecordedAt: string | null = null;
  let outcomeRecordedBy: string | null = null;
  if (input.outcome !== 'pending') {
    const unchanged = input.existing?.outcome === input.outcome;
    outcomeRecordedAt = unchanged ? (input.existing?.outcomeRecordedAt ?? nowIso) : nowIso;
    outcomeRecordedBy = unchanged
      ? (input.existing?.outcomeRecordedBy ?? input.actorUserId)
      : input.actorUserId;
  }

  const outcomeChanged = (input.existing?.outcome ?? 'pending') !== input.outcome;
  const row: ShadowSaveRow = {
    application_id: input.applicationId,
    slot_id: input.slot.id,
    visit_id: input.requestedVisitId,
    accompanied_by_user_id: input.accompaniedByUserId,
    meeting_text: meeting.value,
    customer_site: input.customerSite,
    background_check_attested_at: attestedAt,
    background_check_attested_by: attestedBy,
    agreed_duration_minutes: input.agreedDurationMinutes,
    agreed_pay_cents: input.agreedPayCents,
    outcome: input.outcome,
    outcome_recorded_at: outcomeRecordedAt,
    outcome_recorded_by: outcomeRecordedBy,
  };

  return {
    ok: true,
    row,
    eventType: outcomeChanged ? 'shadow_outcome' : 'shadow_saved',
  };
}
