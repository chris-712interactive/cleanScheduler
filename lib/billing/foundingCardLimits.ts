/** Founding free-month card limits. Amounts are USD cents. Day means rolling 24 hours. */

export const FOUNDING_CARD_MIN_CENTS = 2000;
export const FOUNDING_CARD_MAX_CENTS = 50000;
export const FOUNDING_CARD_DAY_CENTS = 100000;
export const FOUNDING_CARD_DAY_COUNT = 6;
export const FOUNDING_CARD_MONTH_CENTS = 150000;
export const FOUNDING_CARD_MONTH_COUNT = 24;
export const FOUNDING_CARD_FAIL_INVOICE = 3;
export const FOUNDING_CARD_FAIL_IP = 4;
export const FOUNDING_CARD_FAIL_WORKSPACE = 5;
export const FOUNDING_CARD_INVOICE_HOUR_ALERT = 10;
export const FOUNDING_CARD_INVOICE_DAY_ALERT = 20;
export const FOUNDING_CARD_INVOICE_DAY_PAUSE = 40;
export const FOUNDING_CARD_SESSION_DAY_CAP = 20;
export const FOUNDING_CARD_PAGE_IP_LIMIT = 60;
export const FOUNDING_CARD_START_IP_LIMIT = 5;
export const FOUNDING_CARD_RATE_WINDOW_SECONDS = 10 * 60;
export const FOUNDING_CARD_CHECKOUT_TTL_SECONDS = 31 * 60;
export const FOUNDING_CARD_POST_CONVERT_ALERT_DAYS = 14;

export const FOUNDING_CARD_CUSTOMER_UNAVAILABLE =
  'This card payment cannot be completed online. Contact the business.';

export const FOUNDING_CARD_PAUSED_MESSAGE =
  'Card payments are temporarily unavailable. Contact the business.';

export const FOUNDING_CARD_OFFICE_PAUSED_MESSAGE =
  'Card payments are paused for this workspace. Record cash or check, or contact support.';

export type FoundingCardControlState = 'off' | 'enabled' | 'paused' | 'converted';

export type FoundingCardLimitSnapshot = {
  state: FoundingCardControlState;
  verified: boolean;
  amountCents: number;
  dayCount: number;
  dayCents: number;
  monthCount: number;
  monthCents: number;
  monthCapCents?: number;
  invoiceFailures: number;
  ipFailures: number;
  workspaceFailures: number;
  sessionCount: number;
  kind?: 'charge' | 'setup' | 'capture';
};

export type FoundingCardLimitDecision =
  | { ok: true }
  | {
      ok: false;
      reason:
        | 'off'
        | 'paused'
        | 'unverified'
        | 'amount_low'
        | 'amount_high'
        | 'daily_cap'
        | 'month_cap'
        | 'invoice_locked'
        | 'ip_blocked'
        | 'workspace_paused'
        | 'session_cap';
    };

export function evaluateFoundingCardLimits(
  snapshot: FoundingCardLimitSnapshot,
): FoundingCardLimitDecision {
  if (snapshot.state === 'paused') return { ok: false, reason: 'paused' };
  if (snapshot.state === 'off') return { ok: false, reason: 'off' };
  if (!snapshot.verified) return { ok: false, reason: 'unverified' };
  if (snapshot.state === 'converted') return { ok: true };

  if (snapshot.invoiceFailures >= FOUNDING_CARD_FAIL_INVOICE) {
    return { ok: false, reason: 'invoice_locked' };
  }
  if (snapshot.ipFailures >= FOUNDING_CARD_FAIL_IP) {
    return { ok: false, reason: 'ip_blocked' };
  }
  if (snapshot.workspaceFailures >= FOUNDING_CARD_FAIL_WORKSPACE) {
    return { ok: false, reason: 'workspace_paused' };
  }
  if (snapshot.sessionCount >= FOUNDING_CARD_SESSION_DAY_CAP) {
    return { ok: false, reason: 'session_cap' };
  }

  if (snapshot.kind === 'setup' || snapshot.kind === 'capture') {
    return { ok: true };
  }

  if (snapshot.amountCents < FOUNDING_CARD_MIN_CENTS) {
    return { ok: false, reason: 'amount_low' };
  }
  if (snapshot.amountCents > FOUNDING_CARD_MAX_CENTS) {
    return { ok: false, reason: 'amount_high' };
  }
  if (
    snapshot.dayCount >= FOUNDING_CARD_DAY_COUNT ||
    snapshot.dayCents + snapshot.amountCents > FOUNDING_CARD_DAY_CENTS
  ) {
    return { ok: false, reason: 'daily_cap' };
  }
  const monthCap = snapshot.monthCapCents ?? FOUNDING_CARD_MONTH_CENTS;
  if (
    snapshot.monthCount >= FOUNDING_CARD_MONTH_COUNT ||
    snapshot.monthCents + snapshot.amountCents > monthCap
  ) {
    return { ok: false, reason: 'month_cap' };
  }
  return { ok: true };
}

export function foundingCardCustomerMessage(
  reason: FoundingCardLimitDecision extends { ok: false; reason: infer R } ? R : never,
): string {
  if (reason === 'paused' || reason === 'workspace_paused') {
    return FOUNDING_CARD_PAUSED_MESSAGE;
  }
  return FOUNDING_CARD_CUSTOMER_UNAVAILABLE;
}

export function evaluateInvoiceBurst(counts: { hour: number; day: number }): {
  alertHour: boolean;
  alertDay: boolean;
  pause: boolean;
} {
  return {
    alertHour: counts.hour >= FOUNDING_CARD_INVOICE_HOUR_ALERT,
    alertDay: counts.day >= FOUNDING_CARD_INVOICE_DAY_ALERT,
    pause: counts.day >= FOUNDING_CARD_INVOICE_DAY_PAUSE,
  };
}

export function foundingFreeMonthCardsApply(input: {
  marked: boolean;
  firstPaidAt: string | null | undefined;
  freeEndsAt: string | null | undefined;
  now?: Date;
}): boolean {
  if (!input.marked) return false;
  if (input.firstPaidAt) return false;
  if (!input.freeEndsAt) return true;
  const ends = new Date(input.freeEndsAt).getTime();
  if (Number.isNaN(ends)) return true;
  return (input.now ?? new Date()).getTime() < ends;
}
