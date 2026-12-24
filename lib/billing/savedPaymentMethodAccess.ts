/**
 * Who may see or change a customer's saved cards.
 * Customer portal users only match a link they already have.
 * Office staff stay inside their workspace and need billing permissions.
 * This does not read user_metadata.
 */

export const SAVED_CARD_FORBIDDEN = 'You do not have access to this card.';

export const SAVED_CARD_PERMISSION_DENIED = 'You do not have permission to manage billing.';

export type SavedCardLink = {
  tenantId: string;
  customerId: string;
};

export type SavedCardActor =
  | { kind: 'customer'; links: readonly SavedCardLink[] }
  | { kind: 'office'; tenantId: string; canView: boolean; canManage: boolean };

export type SavedCardAccess = { ok: true } | { ok: false; error: string };

const BRAND_LABELS: Record<string, string> = {
  visa: 'Visa',
  mastercard: 'Mastercard',
  amex: 'American Express',
  discover: 'Discover',
  diners: 'Diners Club',
  jcb: 'JCB',
  unionpay: 'UnionPay',
  unknown: 'Card',
};

export function savedCardBrandLabel(brand: string): string {
  const key = brand.trim().toLowerCase();
  return BRAND_LABELS[key] ?? 'Card';
}

export function savedCardExpiryLabel(month: number, year: number): string {
  const mm = String(month).padStart(2, '0');
  const yy = String(year).slice(-2);
  return `${mm}/${yy}`;
}

export function savedBankAccountTypeLabel(accountType: string | null | undefined): string {
  if (accountType === 'savings') return 'Savings';
  if (accountType === 'checking') return 'Checking';
  return 'Bank account';
}

export function savedMethodDetailLabel(method: SavedCardSummary): string {
  if (method.methodType === 'us_bank_account') {
    return savedBankAccountTypeLabel(method.accountType);
  }
  if (method.expMonth && method.expYear) {
    return `Expires ${savedCardExpiryLabel(method.expMonth, method.expYear)}`;
  }
  return 'Card';
}

export function savedMethodOptionLabel(method: SavedCardSummary): string {
  const detail =
    method.methodType === 'us_bank_account'
      ? savedBankAccountTypeLabel(method.accountType)
      : method.expMonth && method.expYear
        ? savedCardExpiryLabel(method.expMonth, method.expYear)
        : 'Card';
  return `${method.brandLabel} •••• ${method.last4} · ${detail}${method.isDefault ? ' · Default' : ''}`;
}

export function authorizeSavedCardActor(
  actor: SavedCardActor,
  target: SavedCardLink,
  mode: 'view' | 'manage',
): SavedCardAccess {
  if (!target.tenantId || !target.customerId) {
    return { ok: false, error: SAVED_CARD_FORBIDDEN };
  }

  if (actor.kind === 'customer') {
    const allowed = actor.links.some(
      (link) => link.tenantId === target.tenantId && link.customerId === target.customerId,
    );
    if (!allowed) return { ok: false, error: SAVED_CARD_FORBIDDEN };
    return { ok: true };
  }

  if (actor.tenantId !== target.tenantId) {
    return { ok: false, error: SAVED_CARD_FORBIDDEN };
  }

  if (mode === 'manage') {
    if (!actor.canManage) return { ok: false, error: SAVED_CARD_PERMISSION_DENIED };
    return { ok: true };
  }

  if (!actor.canView && !actor.canManage) {
    return { ok: false, error: SAVED_CARD_FORBIDDEN };
  }
  return { ok: true };
}

/** Safe display row. Stripe payment method ids stay on the server. */
export type SavedMethodType = 'card' | 'us_bank_account';

export type SavedCardSummary = {
  id: string;
  methodType: SavedMethodType;
  brand: string;
  brandLabel: string;
  last4: string;
  expMonth: number | null;
  expYear: number | null;
  bankName: string | null;
  accountType: string | null;
  isDefault: boolean;
};

export type SavedCardPayResult =
  | { ok: true; processing?: boolean }
  | { ok: false; error: string }
  | {
      ok: false;
      requiresAction: true;
      clientSecret: string;
      stripeAccountId: string;
      paymentIntentId: string;
      methodType: SavedMethodType;
    };

export function isSavedCardActionRequired(
  result: SavedCardPayResult,
): result is Extract<SavedCardPayResult, { requiresAction: true }> {
  return result.ok === false && 'requiresAction' in result && result.requiresAction === true;
}

export function isSavedPaymentProcessing(
  result: SavedCardPayResult,
): result is { ok: true; processing: true } {
  return result.ok === true && result.processing === true;
}
