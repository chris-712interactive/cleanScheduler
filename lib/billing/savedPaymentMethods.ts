import type { SupabaseClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import { requireConnectForOnlinePayments } from '@/lib/billing/requireConnect';
import {
  parseConnectApplicationFeeBps,
  paymentIntentApplicationFeeAmountCents,
} from '@/lib/billing/connectApplicationFee';
import { invoiceCollectibleCents } from '@/lib/promotions/invoiceCollectible';
import { afterInvoicePaymentRecorded } from '@/lib/integrations/emitInvoiceWebhook';
import { sendInvoiceReceiptEmail } from '@/lib/email/invoiceReceiptEmail';
import { isOutboundSuppressed, OUTBOUND_SUPPRESSED_MESSAGE } from '@/lib/outbound/suppression';
import type { Database } from '@/lib/supabase/database.types';
import { getStripe } from '@/lib/stripe/server';
import { refundCaptureOnSettledInvoice } from '@/lib/billing/invoiceOverpay';
import {
  SAVED_CARD_FORBIDDEN,
  savedCardBrandLabel,
  type SavedCardSummary,
  type SavedMethodType,
} from '@/lib/billing/savedPaymentMethodAccess';

type Admin = SupabaseClient<Database>;

const SETUP_KIND = 'saved_payment_method';
const PAY_KIND = 'tenant_invoice_saved_card';
const UNAVAILABLE = 'Saved cards are not available yet.';
const NOT_FOUND = 'That payment method was not found.';
const INVOICE_NOT_FOUND = 'Invoice not found.';
const ALREADY_PAID = 'Invoice is already paid.';
const CARD_DECLINED = 'The card could not be charged.';
const BANK_DECLINED = 'The bank account could not be charged.';
const NEEDS_CUSTOMER = 'This card needs the customer to approve the charge.';
const BANK_NEEDS_CUSTOMER = 'This bank account needs the customer to approve the charge.';
const CURRENCY_MISMATCH = 'The charge currency does not match the invoice.';
const ACH_USD_ONLY = 'A bank account can pay a US dollar invoice only.';
const BANK_PENDING =
  'This bank account is waiting for verification. It can be charged after the deposits are confirmed.';
const ACH_PROCESSING =
  'The bank payment is processing. The invoice stays open until the bank confirms it.';

export const INVOICE_PAYMENT_IN_PROGRESS = 'A payment is already in progress for this invoice.';
export const SAVED_CARD_ATTEMPT_TTL_MS = 15 * 60 * 1000;
export const CHECKOUT_ATTEMPT_TTL_MS = 31 * 60 * 1000;

const BRAND_PATTERN = /^(visa|mastercard|amex|discover|diners|jcb|unionpay|unknown)$/;
const PM_PATTERN = /^pm_[A-Za-z0-9]+$/;
const SETUP_PATTERN = /^seti_[A-Za-z0-9]+$/;
const PI_PATTERN = /^pi_[A-Za-z0-9]+$/;
const CUS_PATTERN = /^cus_[A-Za-z0-9]+$/;

export type SavedCardRow = {
  id: string;
  tenantId: string;
  customerId: string;
  stripePaymentMethodId: string;
  stripeCustomerId: string;
  methodType: SavedMethodType;
  brand: string;
  last4: string;
  expMonth: number | null;
  expYear: number | null;
  bankName: string | null;
  accountType: string | null;
  isDefault: boolean;
};

export type SavedCardInvoice = {
  id: string;
  tenantId: string;
  customerId: string;
  status: string;
  currency: string;
  amountCents: number;
  amountPaidCents: number;
  promoDiscountCents: number;
  walletCreditAppliedCents: number;
};

export type CardDisplay = {
  methodType: 'card';
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
  bankName: null;
  accountType: null;
};

export type BankDisplay = {
  methodType: 'us_bank_account';
  brand: string;
  last4: string;
  expMonth: null;
  expYear: null;
  bankName: string;
  accountType: string | null;
};

export type SavedMethodDisplay = CardDisplay | BankDisplay;

type Fail = { ok: false; error: string };
type MissingAware<T> = { ok: true; value: T } | { ok: false; missing: boolean; error: string };

export type SavedPaymentMethodDb = {
  connectReady(
    tenantId: string,
  ): Promise<{ ok: true; stripeAccountId: string } | { ok: false; error: string }>;
  stripeCustomerId(tenantId: string, customerId: string): Promise<string | null>;
  customerContact(
    tenantId: string,
    customerId: string,
  ): Promise<{ email: string; name: string } | null>;
  saveStripeCustomer(
    tenantId: string,
    customerId: string,
    stripeCustomerId: string,
  ): Promise<{ ok: true } | Fail>;
  listCards(tenantId: string, customerId: string): Promise<MissingAware<SavedCardRow[]>>;
  getCard(
    tenantId: string,
    customerId: string,
    cardId: string,
  ): Promise<MissingAware<SavedCardRow | null>>;
  upsertCard(card: Omit<SavedCardRow, 'id'>): Promise<MissingAware<SavedCardRow>>;
  setOnlyDefault(tenantId: string, customerId: string, cardId: string): Promise<MissingAware<true>>;
  clearDefault(tenantId: string, customerId: string): Promise<MissingAware<true>>;
  deleteCard(tenantId: string, customerId: string, cardId: string): Promise<MissingAware<true>>;
  deleteCardsExcept(
    tenantId: string,
    customerId: string,
    stripePaymentMethodIds: string[],
  ): Promise<MissingAware<true>>;
  getInvoice(tenantId: string, invoiceId: string): Promise<SavedCardInvoice | null>;
  findCardPayment(paymentIntentId: string): Promise<{ tenantId: string; invoiceId: string } | null>;
  insertCardPayment(input: {
    tenantId: string;
    invoiceId: string;
    amountCents: number;
    notes: string;
    stripePaymentIntentId: string;
    grossAmountCents: number;
    stripeChargeId: string | null;
    stripeFeeCents: number | null;
    applicationFeeCents: number | null;
    netAmountCents: number | null;
    balanceTransactionId: string | null;
    method: 'card' | 'ach';
    recordedVia: 'stripe_saved_card' | 'stripe_saved_ach';
  }): Promise<{ ok: true; duplicate: boolean } | Fail>;
  afterCardPayment(tenantId: string, invoiceId: string, amountCents: number): Promise<void>;
  settleInvoiceIfCovered(invoice: SavedCardInvoice, appliedCents: number): Promise<void>;
  claimCardAttempt(input: {
    tenantId: string;
    invoiceId: string;
    customerId: string;
    kind: 'saved_card' | 'checkout';
    amountCents: number;
    currency: string;
    cardId: string | null;
    stripePaymentMethodId: string | null;
    customerPresent: boolean | null;
    ttlMs: number;
  }): Promise<
    | {
        ok: true;
        attemptId: string;
        idempotencyKey: string;
        reused: boolean;
        stripePaymentIntentId: string | null;
        stripeCheckoutSessionId: string | null;
      }
    | Fail
  >;
  finishCardAttempt(input: {
    attemptId: string;
    tenantId: string;
    status: 'succeeded' | 'failed';
    stripePaymentIntentId?: string | null;
    stripeCheckoutSessionId?: string | null;
  }): Promise<void>;
  noteCardAttemptProcessor(input: {
    attemptId: string;
    tenantId: string;
    stripePaymentIntentId?: string | null;
    stripeCheckoutSessionId?: string | null;
  }): Promise<void>;
  completeCardAttemptForIntent(input: {
    tenantId: string;
    attemptId: string | null;
    stripePaymentIntentId: string;
    status: 'succeeded' | 'failed';
  }): Promise<void>;
  refundSettledCapture(input: {
    stripe: Stripe;
    connectAccountId: string;
    tenantId: string;
    invoiceId: string;
    paymentIntentId: string;
    amountCents: number;
    source: 'checkout' | 'saved_card';
  }): Promise<void>;
  foundingBlocksBank?(tenantId: string): Promise<boolean>;
};

export type SavedCardDeps = {
  stripe: Stripe;
  db: SavedPaymentMethodDb;
};

type QueryError = { code?: string | null; message?: string | null } | null;

function unavailable(error: QueryError): boolean {
  if (!error) return false;
  if (error.code === '42P01' || error.code === 'PGRST205') return true;
  const text = (error.message ?? '').toLowerCase();
  return (
    (text.includes('tenant_customer_payment_methods') ||
      text.includes('method_type') ||
      text.includes('bank_name') ||
      text.includes('account_type')) &&
    (text.includes('does not exist') || text.includes('schema cache'))
  );
}

function failFromQuery(error: QueryError, fallback: string): MissingAware<never> {
  if (unavailable(error)) return { ok: false, missing: true, error: UNAVAILABLE };
  return { ok: false, missing: false, error: error?.message || fallback };
}

function stripeResourceId(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value;
  if (value && typeof value === 'object' && 'id' in value) {
    const id = (value as { id?: unknown }).id;
    if (typeof id === 'string' && id.trim()) return id;
  }
  return null;
}

export function displayFromPaymentMethod(pm: Stripe.PaymentMethod): CardDisplay | null {
  if (pm.type !== 'card' || !pm.card) return null;
  const last4 = pm.card.last4 ?? '';
  if (!/^[0-9]{4}$/.test(last4)) return null;
  const expMonth = pm.card.exp_month;
  const expYear = pm.card.exp_year;
  if (
    !Number.isInteger(expMonth) ||
    !Number.isInteger(expYear) ||
    expMonth < 1 ||
    expMonth > 12 ||
    expYear < 2000 ||
    expYear > 2100
  ) {
    return null;
  }
  const raw = (pm.card.brand ?? 'unknown').toLowerCase();
  return {
    methodType: 'card',
    brand: BRAND_PATTERN.test(raw) ? raw : 'unknown',
    last4,
    expMonth,
    expYear,
    bankName: null,
    accountType: null,
  };
}

export function displayFromBankAccount(pm: Stripe.PaymentMethod): BankDisplay | null {
  if (pm.type !== 'us_bank_account' || !pm.us_bank_account) return null;
  const last4 = pm.us_bank_account.last4 ?? '';
  if (!/^[0-9]{4}$/.test(last4)) return null;
  const bankName = (pm.us_bank_account.bank_name ?? '').trim() || 'Bank account';
  if (bankName.length > 80) return null;
  const accountType = pm.us_bank_account.account_type;
  return {
    methodType: 'us_bank_account',
    brand: 'ach',
    last4,
    expMonth: null,
    expYear: null,
    bankName,
    accountType: accountType === 'checking' || accountType === 'savings' ? accountType : null,
  };
}

export function displayFromSavedMethod(pm: Stripe.PaymentMethod): SavedMethodDisplay | null {
  return displayFromPaymentMethod(pm) ?? displayFromBankAccount(pm);
}

export function toSavedCardSummary(row: SavedCardRow): SavedCardSummary {
  const methodType = row.methodType === 'us_bank_account' ? 'us_bank_account' : 'card';
  return {
    id: row.id,
    methodType,
    brand: row.brand,
    brandLabel:
      methodType === 'us_bank_account'
        ? row.bankName?.trim() || 'Bank account'
        : savedCardBrandLabel(row.brand),
    last4: row.last4,
    expMonth: row.expMonth,
    expYear: row.expYear,
    bankName: row.bankName,
    accountType: row.accountType,
    isDefault: row.isDefault,
  };
}

function methodTypeOf(row: SavedCardRow): SavedMethodType {
  return row.methodType === 'us_bank_account' ? 'us_bank_account' : 'card';
}

function declinedMessage(row: SavedCardRow): string {
  return methodTypeOf(row) === 'us_bank_account' ? BANK_DECLINED : CARD_DECLINED;
}

function needsCustomerMessage(row: SavedCardRow): string {
  return methodTypeOf(row) === 'us_bank_account' ? BANK_NEEDS_CUSTOMER : NEEDS_CUSTOMER;
}

function scoped(
  row: SavedCardRow | null,
  tenantId: string,
  customerId: string,
): SavedCardRow | null {
  if (!row) return null;
  if (row.tenantId !== tenantId || row.customerId !== customerId) return null;
  return row;
}

function stripeMessage(error: unknown, fallback: string): string {
  if (!error || typeof error !== 'object') return fallback;
  const row = error as { type?: string; code?: string; message?: string };
  if (row.type === 'card_error' && row.message && row.message.length <= 180) return row.message;
  if (row.message === OUTBOUND_SUPPRESSED_MESSAGE) return OUTBOUND_SUPPRESSED_MESSAGE;
  return fallback;
}

function paymentIntentOnError(error: unknown): Stripe.PaymentIntent | null {
  if (!error || typeof error !== 'object' || !('payment_intent' in error)) return null;
  const pi = (error as { payment_intent?: unknown }).payment_intent;
  if (!pi || typeof pi !== 'object' || !('id' in pi)) return null;
  return pi as Stripe.PaymentIntent;
}

function suppressed(): Fail | null {
  if (!isOutboundSuppressed()) return null;
  return { ok: false, error: OUTBOUND_SUPPRESSED_MESSAGE };
}

async function accountFor(
  deps: SavedCardDeps,
  tenantId: string,
): Promise<{ ok: true; stripeAccountId: string } | Fail> {
  const blocked = suppressed();
  if (blocked) return blocked;
  return deps.db.connectReady(tenantId);
}

async function ensureStripeCustomer(
  deps: SavedCardDeps,
  tenantId: string,
  customerId: string,
  stripeAccountId: string,
): Promise<{ ok: true; stripeCustomerId: string } | Fail> {
  const existing = await deps.db.stripeCustomerId(tenantId, customerId);
  if (existing && CUS_PATTERN.test(existing)) return { ok: true, stripeCustomerId: existing };
  if (existing) return { ok: false, error: 'Saved cards are not available for this customer yet.' };

  const contact = await deps.db.customerContact(tenantId, customerId);
  if (!contact) return { ok: false, error: 'Customer not found.' };
  if (!contact.email) {
    return { ok: false, error: 'Add an email on the customer before saving a payment method.' };
  }

  let created: Stripe.Customer;
  try {
    created = await deps.stripe.customers.create(
      {
        email: contact.email,
        name: contact.name || undefined,
        metadata: {
          tenant_id: tenantId,
          customer_id: customerId,
          kind: SETUP_KIND,
        },
      },
      {
        stripeAccount: stripeAccountId,
        idempotencyKey: `saved-customer:${tenantId}:${customerId}`,
      },
    );
  } catch (error) {
    return { ok: false, error: stripeMessage(error, 'Could not start card setup.') };
  }

  const saved = await deps.db.saveStripeCustomer(tenantId, customerId, created.id);
  if (!saved.ok) return saved;
  return { ok: true, stripeCustomerId: created.id };
}

export async function listSavedCards(
  db: SavedPaymentMethodDb,
  tenantId: string,
  customerId: string,
): Promise<{ ok: true; cards: SavedCardSummary[] } | Fail> {
  const listed = await db.listCards(tenantId, customerId);
  if (!listed.ok) return { ok: false, error: listed.error };
  const cards = listed.value
    .filter((row) => row.tenantId === tenantId && row.customerId === customerId)
    .map(toSavedCardSummary)
    .sort(
      (a, b) =>
        Number(b.isDefault) - Number(a.isDefault) || a.brandLabel.localeCompare(b.brandLabel),
    );
  return { ok: true, cards };
}

export async function syncSavedCards(
  deps: SavedCardDeps,
  tenantId: string,
  customerId: string,
): Promise<{ ok: true; cards: SavedCardSummary[] } | Fail> {
  if (isOutboundSuppressed()) return listSavedCards(deps.db, tenantId, customerId);

  const ready = await deps.db.connectReady(tenantId);
  if (!ready.ok) return listSavedCards(deps.db, tenantId, customerId);
  const stripeCustomerId = await deps.db.stripeCustomerId(tenantId, customerId);
  if (!stripeCustomerId || !CUS_PATTERN.test(stripeCustomerId)) {
    return listSavedCards(deps.db, tenantId, customerId);
  }

  const methods: Stripe.PaymentMethod[] = [];
  let defaultId: string | null = null;
  try {
    for (const type of ['card', 'us_bank_account'] as const) {
      let startingAfter: string | undefined;
      let listed = 0;
      do {
        const page = await deps.stripe.paymentMethods.list(
          {
            customer: stripeCustomerId,
            type,
            limit: 20,
            ...(startingAfter ? { starting_after: startingAfter } : {}),
          },
          { stripeAccount: ready.stripeAccountId },
        );
        methods.push(...page.data);
        listed += page.data.length;
        if (!page.has_more || listed >= 40) break;
        startingAfter = page.data[page.data.length - 1]?.id;
        if (!startingAfter) break;
      } while (listed < 40);
    }

    const customer = await deps.stripe.customers.retrieve(
      stripeCustomerId,
      {},
      { stripeAccount: ready.stripeAccountId },
    );
    if (!customer.deleted) {
      defaultId = stripeResourceId(customer.invoice_settings?.default_payment_method);
    }
  } catch {
    return listSavedCards(deps.db, tenantId, customerId);
  }

  const kept: string[] = [];
  for (const pm of methods) {
    if (stripeResourceId(pm.customer) !== stripeCustomerId) continue;
    if (!PM_PATTERN.test(pm.id)) continue;
    const display = displayFromSavedMethod(pm);
    if (!display) continue;
    const saved = await deps.db.upsertCard({
      tenantId,
      customerId,
      stripePaymentMethodId: pm.id,
      stripeCustomerId,
      ...display,
      isDefault: false,
    });
    if (!saved.ok) return { ok: false, error: saved.error };
    kept.push(pm.id);
  }

  const removed = await deps.db.deleteCardsExcept(tenantId, customerId, kept);
  if (!removed.ok) return { ok: false, error: removed.error };

  if (!defaultId && kept.length === 1) {
    const only = kept[0];
    if (only) {
      try {
        await deps.stripe.customers.update(
          stripeCustomerId,
          { invoice_settings: { default_payment_method: only } },
          { stripeAccount: ready.stripeAccountId },
        );
        defaultId = only;
      } catch {
        defaultId = null;
      }
    }
  }

  if (defaultId && kept.includes(defaultId)) {
    const rows = await deps.db.listCards(tenantId, customerId);
    if (!rows.ok) return { ok: false, error: rows.error };
    const match = rows.value.find(
      (row) => row.tenantId === tenantId && row.stripePaymentMethodId === defaultId,
    );
    if (match) {
      const marked = await deps.db.setOnlyDefault(tenantId, customerId, match.id);
      if (!marked.ok) return { ok: false, error: marked.error };
    }
  } else {
    const cleared = await deps.db.clearDefault(tenantId, customerId);
    if (!cleared.ok) return { ok: false, error: cleared.error };
  }

  return listSavedCards(deps.db, tenantId, customerId);
}

export async function createCardSetupIntent(
  deps: SavedCardDeps,
  tenantId: string,
  customerId: string,
  foundingAttemptKey?: string | null,
): Promise<{ ok: true; clientSecret: string; stripeAccountId: string } | Fail> {
  const account = await accountFor(deps, tenantId);
  if (!account.ok) return account;
  const customer = await ensureStripeCustomer(deps, tenantId, customerId, account.stripeAccountId);
  if (!customer.ok) return customer;

  try {
    const setup = await deps.stripe.setupIntents.create(
      {
        customer: customer.stripeCustomerId,
        usage: 'off_session',
        payment_method_types: ['card'],
        metadata: {
          kind: SETUP_KIND,
          tenant_id: tenantId,
          customer_id: customerId,
          ...(foundingAttemptKey ? { founding_card_attempt_key: foundingAttemptKey } : {}),
        },
      },
      { stripeAccount: account.stripeAccountId },
    );
    if (!setup.client_secret) return { ok: false, error: 'Could not start card setup.' };
    return {
      ok: true,
      clientSecret: setup.client_secret,
      stripeAccountId: account.stripeAccountId,
    };
  } catch (error) {
    return { ok: false, error: stripeMessage(error, 'Could not start card setup.') };
  }
}

export async function createBankSetupIntent(
  deps: SavedCardDeps,
  tenantId: string,
  customerId: string,
): Promise<{ ok: true; clientSecret: string; stripeAccountId: string } | Fail> {
  const account = await accountFor(deps, tenantId);
  if (!account.ok) return account;
  if (deps.db.foundingBlocksBank && (await deps.db.foundingBlocksBank(tenantId))) {
    return { ok: false, error: 'Bank payments stay off during the founding free month.' };
  }
  const customer = await ensureStripeCustomer(deps, tenantId, customerId, account.stripeAccountId);
  if (!customer.ok) return customer;

  try {
    const setup = await deps.stripe.setupIntents.create(
      {
        customer: customer.stripeCustomerId,
        usage: 'off_session',
        payment_method_types: ['us_bank_account'],
        payment_method_options: {
          us_bank_account: {
            verification_method: 'automatic',
            financial_connections: { permissions: ['payment_method'] },
          },
        },
        metadata: {
          kind: SETUP_KIND,
          tenant_id: tenantId,
          customer_id: customerId,
        },
      },
      { stripeAccount: account.stripeAccountId },
    );
    if (!setup.client_secret) return { ok: false, error: 'Could not start bank account setup.' };
    return {
      ok: true,
      clientSecret: setup.client_secret,
      stripeAccountId: account.stripeAccountId,
    };
  } catch (error) {
    return { ok: false, error: stripeMessage(error, 'Could not start bank account setup.') };
  }
}

export async function completeCardSetupIntent(
  deps: SavedCardDeps,
  input: { tenantId: string; customerId: string; setupIntentId: string },
): Promise<{ ok: true; card: SavedCardSummary } | Fail> {
  if (!SETUP_PATTERN.test(input.setupIntentId)) {
    return { ok: false, error: 'Payment method setup could not be confirmed.' };
  }
  const account = await accountFor(deps, input.tenantId);
  if (!account.ok) return account;
  const stripeCustomerId = await deps.db.stripeCustomerId(input.tenantId, input.customerId);
  if (!stripeCustomerId) return { ok: false, error: 'Customer not found.' };

  let setup: Stripe.SetupIntent;
  try {
    setup = await deps.stripe.setupIntents.retrieve(
      input.setupIntentId,
      { expand: ['payment_method'] },
      { stripeAccount: account.stripeAccountId },
    );
  } catch (error) {
    return {
      ok: false,
      error: stripeMessage(error, 'Payment method setup could not be confirmed.'),
    };
  }

  if (
    setup.metadata?.kind !== SETUP_KIND ||
    setup.metadata.tenant_id !== input.tenantId ||
    setup.metadata.customer_id !== input.customerId
  ) {
    return { ok: false, error: SAVED_CARD_FORBIDDEN };
  }
  if (setup.status === 'requires_action') {
    return { ok: false, error: BANK_PENDING };
  }
  if (setup.status !== 'succeeded') {
    return { ok: false, error: 'Payment method setup is not finished.' };
  }
  if (stripeResourceId(setup.customer) !== stripeCustomerId) {
    return { ok: false, error: SAVED_CARD_FORBIDDEN };
  }

  const pm =
    setup.payment_method && typeof setup.payment_method === 'object' ? setup.payment_method : null;
  if (!pm || !PM_PATTERN.test(pm.id)) {
    return { ok: false, error: 'Payment method setup could not be confirmed.' };
  }
  if (stripeResourceId(pm.customer) !== stripeCustomerId) {
    return { ok: false, error: SAVED_CARD_FORBIDDEN };
  }
  const display = displayFromSavedMethod(pm);
  if (!display) return { ok: false, error: 'Only a card or a US bank account can be saved.' };

  const existing = await deps.db.listCards(input.tenantId, input.customerId);
  if (!existing.ok) return { ok: false, error: existing.error };
  const own = existing.value.filter(
    (row) => row.tenantId === input.tenantId && row.customerId === input.customerId,
  );
  const makeDefault = !own.some((row) => row.isDefault);

  const saved = await deps.db.upsertCard({
    tenantId: input.tenantId,
    customerId: input.customerId,
    stripePaymentMethodId: pm.id,
    stripeCustomerId,
    ...display,
    isDefault: false,
  });
  if (!saved.ok) return { ok: false, error: saved.error };

  if (makeDefault) {
    try {
      await deps.stripe.customers.update(
        stripeCustomerId,
        { invoice_settings: { default_payment_method: pm.id } },
        { stripeAccount: account.stripeAccountId },
      );
    } catch (error) {
      return {
        ok: false,
        error: stripeMessage(error, 'The card was saved but could not be made the default.'),
      };
    }
    const marked = await deps.db.setOnlyDefault(input.tenantId, input.customerId, saved.value.id);
    if (!marked.ok) return { ok: false, error: marked.error };
    return { ok: true, card: toSavedCardSummary({ ...saved.value, isDefault: true }) };
  }

  return { ok: true, card: toSavedCardSummary(saved.value) };
}

export async function persistSucceededSavedMethodSetup(
  deps: SavedCardDeps,
  setup: Stripe.SetupIntent,
): Promise<void> {
  if (setup.metadata?.kind !== SETUP_KIND) return;
  const tenantId = setup.metadata.tenant_id?.trim();
  const customerId = setup.metadata.customer_id?.trim();
  if (!tenantId || !customerId || !SETUP_PATTERN.test(setup.id)) return;
  await completeCardSetupIntent(deps, {
    tenantId,
    customerId,
    setupIntentId: setup.id,
  });
}

export async function setDefaultSavedCard(
  deps: SavedCardDeps,
  input: { tenantId: string; customerId: string; cardId: string },
): Promise<{ ok: true } | Fail> {
  const account = await accountFor(deps, input.tenantId);
  if (!account.ok) return account;
  const loaded = await deps.db.getCard(input.tenantId, input.customerId, input.cardId);
  if (!loaded.ok) return { ok: false, error: loaded.error };
  const card = scoped(loaded.value, input.tenantId, input.customerId);
  if (!card) return { ok: false, error: NOT_FOUND };

  try {
    await deps.stripe.customers.update(
      card.stripeCustomerId,
      { invoice_settings: { default_payment_method: card.stripePaymentMethodId } },
      { stripeAccount: account.stripeAccountId },
    );
  } catch (error) {
    return { ok: false, error: stripeMessage(error, 'Could not change the default card.') };
  }

  const marked = await deps.db.setOnlyDefault(input.tenantId, input.customerId, card.id);
  if (!marked.ok) return { ok: false, error: marked.error };
  return { ok: true };
}

export async function removeSavedCard(
  deps: SavedCardDeps,
  input: { tenantId: string; customerId: string; cardId: string },
): Promise<{ ok: true } | Fail> {
  const account = await accountFor(deps, input.tenantId);
  if (!account.ok) return account;
  const loaded = await deps.db.getCard(input.tenantId, input.customerId, input.cardId);
  if (!loaded.ok) return { ok: false, error: loaded.error };
  const card = scoped(loaded.value, input.tenantId, input.customerId);
  if (!card) return { ok: false, error: NOT_FOUND };

  try {
    await deps.stripe.paymentMethods.detach(
      card.stripePaymentMethodId,
      {},
      {
        stripeAccount: account.stripeAccountId,
      },
    );
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: string }).code)
        : '';
    if (code !== 'resource_missing') {
      return { ok: false, error: stripeMessage(error, 'Could not remove that card.') };
    }
  }

  const deleted = await deps.db.deleteCard(input.tenantId, input.customerId, card.id);
  if (!deleted.ok) return { ok: false, error: deleted.error };

  if (!card.isDefault) return { ok: true };

  const rest = await deps.db.listCards(input.tenantId, input.customerId);
  if (!rest.ok) return { ok: false, error: rest.error };
  const next = rest.value.find(
    (row) => row.tenantId === input.tenantId && row.customerId === input.customerId,
  );
  if (!next) {
    try {
      const clearDefault = {
        invoice_settings: { default_payment_method: null },
      } as unknown as Stripe.CustomerUpdateParams;
      await deps.stripe.customers.update(card.stripeCustomerId, clearDefault, {
        stripeAccount: account.stripeAccountId,
      });
    } catch (error) {
      return {
        ok: false,
        error: stripeMessage(error, 'The card was removed, but the default could not be cleared.'),
      };
    }
    return { ok: true };
  }

  try {
    await deps.stripe.customers.update(
      next.stripeCustomerId,
      { invoice_settings: { default_payment_method: next.stripePaymentMethodId } },
      { stripeAccount: account.stripeAccountId },
    );
  } catch (error) {
    return {
      ok: false,
      error: stripeMessage(error, 'The card was removed, but a new default could not be set.'),
    };
  }
  const marked = await deps.db.setOnlyDefault(input.tenantId, input.customerId, next.id);
  if (!marked.ok) return { ok: false, error: marked.error };
  return { ok: true };
}

function chargeNotes(card: SavedCardRow): string {
  if (methodTypeOf(card) === 'us_bank_account') {
    return `Saved bank account ${card.bankName?.trim() || 'Bank account'} •••• ${card.last4}`;
  }
  return `Saved card ${savedCardBrandLabel(card.brand)} •••• ${card.last4}`;
}

function paymentRecordFields(card: SavedCardRow): {
  method: 'card' | 'ach';
  recordedVia: 'stripe_saved_card' | 'stripe_saved_ach';
} {
  if (methodTypeOf(card) === 'us_bank_account') {
    return { method: 'ach', recordedVia: 'stripe_saved_ach' };
  }
  return { method: 'card', recordedVia: 'stripe_saved_card' };
}

function feeSnapshot(pi: Stripe.PaymentIntent): {
  grossAmountCents: number;
  stripeChargeId: string | null;
  stripeFeeCents: number | null;
  applicationFeeCents: number | null;
  netAmountCents: number | null;
  balanceTransactionId: string | null;
} {
  const charge = pi.latest_charge && typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
  const balance =
    charge?.balance_transaction && typeof charge.balance_transaction === 'object'
      ? charge.balance_transaction
      : null;
  return {
    grossAmountCents: pi.amount_received > 0 ? pi.amount_received : pi.amount,
    stripeChargeId: stripeResourceId(pi.latest_charge),
    stripeFeeCents: balance && 'fee' in balance ? balance.fee : null,
    applicationFeeCents:
      typeof pi.application_fee_amount === 'number' ? pi.application_fee_amount : null,
    netAmountCents: balance && 'net' in balance ? balance.net : null,
    balanceTransactionId: balance && 'id' in balance ? balance.id : null,
  };
}

async function recordSucceededPayment(
  deps: SavedCardDeps,
  input: {
    invoice: SavedCardInvoice;
    card: SavedCardRow;
    paymentIntent: Stripe.PaymentIntent;
  },
): Promise<{ ok: true } | Fail> {
  const collectible = invoiceCollectibleCents({
    amount_cents: input.invoice.amountCents,
    amount_paid_cents: input.invoice.amountPaidCents,
    promo_discount_cents: input.invoice.promoDiscountCents,
    wallet_credit_applied_cents: input.invoice.walletCreditAppliedCents,
  });
  if (input.paymentIntent.status === 'processing') {
    return { ok: false, error: ACH_PROCESSING };
  }
  if (input.paymentIntent.status !== 'succeeded') {
    return { ok: false, error: declinedMessage(input.card) };
  }
  if (
    input.paymentIntent.metadata?.kind !== PAY_KIND ||
    input.paymentIntent.metadata.tenant_id !== input.invoice.tenantId ||
    input.paymentIntent.metadata.invoice_id !== input.invoice.id ||
    input.paymentIntent.metadata.customer_id !== input.invoice.customerId
  ) {
    return { ok: false, error: SAVED_CARD_FORBIDDEN };
  }
  if (stripeResourceId(input.paymentIntent.customer) !== input.card.stripeCustomerId) {
    return { ok: false, error: SAVED_CARD_FORBIDDEN };
  }
  if (stripeResourceId(input.paymentIntent.payment_method) !== input.card.stripePaymentMethodId) {
    return { ok: false, error: SAVED_CARD_FORBIDDEN };
  }
  const invoiceCurrency = (input.invoice.currency || 'usd').toLowerCase();
  const chargedCurrency = (input.paymentIntent.currency || '').toLowerCase();
  if (!chargedCurrency || chargedCurrency !== invoiceCurrency) {
    return { ok: false, error: CURRENCY_MISMATCH };
  }
  if (collectible <= 0) return { ok: false, error: ALREADY_PAID };

  const already = await deps.db.findCardPayment(input.paymentIntent.id);
  if (already) {
    if (already.tenantId === input.invoice.tenantId && already.invoiceId === input.invoice.id) {
      return { ok: true };
    }
    return { ok: false, error: SAVED_CARD_FORBIDDEN };
  }
  if (input.paymentIntent.amount !== collectible) {
    return { ok: false, error: 'The charge amount does not match the invoice.' };
  }

  const fees = feeSnapshot(input.paymentIntent);
  const inserted = await deps.db.insertCardPayment({
    tenantId: input.invoice.tenantId,
    invoiceId: input.invoice.id,
    amountCents: collectible,
    notes: chargeNotes(input.card),
    stripePaymentIntentId: input.paymentIntent.id,
    grossAmountCents: fees.grossAmountCents,
    stripeChargeId: fees.stripeChargeId,
    stripeFeeCents: fees.stripeFeeCents,
    applicationFeeCents: fees.applicationFeeCents,
    netAmountCents: fees.netAmountCents,
    balanceTransactionId: fees.balanceTransactionId,
    ...paymentRecordFields(input.card),
  });
  if (!inserted.ok) return inserted;
  if (!inserted.duplicate) {
    await deps.db.settleInvoiceIfCovered(input.invoice, collectible);
    await deps.db.afterCardPayment(input.invoice.tenantId, input.invoice.id, collectible);
  }
  return { ok: true };
}

async function loadInvoiceAndCard(
  deps: SavedCardDeps,
  input: { tenantId: string; customerId: string; invoiceId: string; cardId: string },
): Promise<
  { ok: true; invoice: SavedCardInvoice; card: SavedCardRow; collectible: number } | Fail
> {
  const invoice = await deps.db.getInvoice(input.tenantId, input.invoiceId);
  if (!invoice || invoice.tenantId !== input.tenantId) {
    return { ok: false, error: INVOICE_NOT_FOUND };
  }
  if (invoice.customerId !== input.customerId) return { ok: false, error: SAVED_CARD_FORBIDDEN };
  if (invoice.status === 'void') return { ok: false, error: INVOICE_NOT_FOUND };

  const collectible = invoiceCollectibleCents({
    amount_cents: invoice.amountCents,
    amount_paid_cents: invoice.amountPaidCents,
    promo_discount_cents: invoice.promoDiscountCents,
    wallet_credit_applied_cents: invoice.walletCreditAppliedCents,
  });
  if (collectible <= 0) return { ok: false, error: ALREADY_PAID };

  const loaded = await deps.db.getCard(input.tenantId, input.customerId, input.cardId);
  if (!loaded.ok) return { ok: false, error: loaded.error };
  const card = scoped(loaded.value, input.tenantId, input.customerId);
  if (!card) return { ok: false, error: NOT_FOUND };

  const link = await deps.db.stripeCustomerId(input.tenantId, input.customerId);
  if (!link || card.stripeCustomerId !== link) return { ok: false, error: SAVED_CARD_FORBIDDEN };
  return { ok: true, invoice, card, collectible };
}

async function releaseFailedAttempt(
  deps: SavedCardDeps,
  input: {
    attemptId: string;
    tenantId: string;
    stripeAccountId: string;
    paymentIntent: Stripe.PaymentIntent | null;
  },
): Promise<void> {
  const pi = input.paymentIntent;
  if (pi && pi.status !== 'succeeded' && pi.status !== 'canceled') {
    try {
      await deps.stripe.paymentIntents.cancel(pi.id, {}, { stripeAccount: input.stripeAccountId });
    } catch {
      // A processor that already finished is closed by the webhook.
    }
  }
  await deps.db.finishCardAttempt({
    attemptId: input.attemptId,
    tenantId: input.tenantId,
    status: 'failed',
    stripePaymentIntentId: pi?.id ?? null,
  });
}

export async function chargeInvoiceWithSavedCard(
  deps: SavedCardDeps,
  input: {
    tenantId: string;
    customerId: string;
    invoiceId: string;
    cardId: string;
    customerPresent: boolean;
    foundingAttemptKey?: string | null;
  },
): Promise<
  | { ok: true; processing?: boolean }
  | Fail
  | {
      ok: false;
      requiresAction: true;
      clientSecret: string;
      stripeAccountId: string;
      paymentIntentId: string;
      methodType: SavedMethodType;
    }
> {
  const loaded = await loadInvoiceAndCard(deps, input);
  if (!loaded.ok) return loaded;
  const account = await accountFor(deps, input.tenantId);
  if (!account.ok) return account;

  const currency = (loaded.invoice.currency || 'usd').toLowerCase();
  const methodType = methodTypeOf(loaded.card);
  if (methodType === 'us_bank_account' && currency !== 'usd') {
    return { ok: false, error: ACH_USD_ONLY };
  }
  if (
    methodType === 'us_bank_account' &&
    deps.db.foundingBlocksBank &&
    (await deps.db.foundingBlocksBank(input.tenantId))
  ) {
    return { ok: false, error: 'Bank payments stay off during the founding free month.' };
  }
  const claim = await deps.db.claimCardAttempt({
    tenantId: input.tenantId,
    invoiceId: input.invoiceId,
    customerId: input.customerId,
    kind: 'saved_card',
    amountCents: loaded.collectible,
    currency,
    cardId: loaded.card.id,
    stripePaymentMethodId: loaded.card.stripePaymentMethodId,
    customerPresent: input.customerPresent,
    ttlMs: SAVED_CARD_ATTEMPT_TTL_MS,
  });
  if (!claim.ok) return claim;

  const fee = paymentIntentApplicationFeeAmountCents(
    loaded.collectible,
    parseConnectApplicationFeeBps(),
  );
  const params: Stripe.PaymentIntentCreateParams = {
    amount: loaded.collectible,
    currency,
    customer: loaded.card.stripeCustomerId,
    payment_method: loaded.card.stripePaymentMethodId,
    payment_method_types: [methodType],
    confirm: true,
    off_session: !input.customerPresent,
    metadata: {
      kind: PAY_KIND,
      tenant_id: input.tenantId,
      customer_id: input.customerId,
      invoice_id: input.invoiceId,
      attempt_id: claim.attemptId,
      ...(input.foundingAttemptKey ? { founding_card_attempt_key: input.foundingAttemptKey } : {}),
    },
    ...(fee ? { application_fee_amount: fee } : {}),
    expand: ['latest_charge.balance_transaction'],
  };
  const requestOptions: Stripe.RequestOptions = {
    stripeAccount: account.stripeAccountId,
    idempotencyKey: claim.idempotencyKey,
  };

  let paymentIntent: Stripe.PaymentIntent;
  try {
    if (claim.reused && claim.stripePaymentIntentId) {
      if (!PI_PATTERN.test(claim.stripePaymentIntentId)) {
        return { ok: false, error: declinedMessage(loaded.card) };
      }
      paymentIntent = await deps.stripe.paymentIntents.retrieve(
        claim.stripePaymentIntentId,
        { expand: ['latest_charge.balance_transaction'] },
        { stripeAccount: account.stripeAccountId },
      );
    } else {
      paymentIntent = await deps.stripe.paymentIntents.create(params, requestOptions);
    }
  } catch (error) {
    const onError = paymentIntentOnError(error);
    const code =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: string }).code)
        : '';
    const needsAuthentication =
      code === 'authentication_required' || onError?.status === 'requires_action';
    if (input.customerPresent && needsAuthentication && onError?.client_secret) {
      await deps.db.noteCardAttemptProcessor({
        attemptId: claim.attemptId,
        tenantId: input.tenantId,
        stripePaymentIntentId: onError.id,
      });
      return {
        ok: false,
        requiresAction: true,
        clientSecret: onError.client_secret,
        stripeAccountId: account.stripeAccountId,
        paymentIntentId: onError.id,
        methodType,
      };
    }
    await releaseFailedAttempt(deps, {
      attemptId: claim.attemptId,
      tenantId: input.tenantId,
      stripeAccountId: account.stripeAccountId,
      paymentIntent: onError,
    });
    if (!input.customerPresent && needsAuthentication) {
      return { ok: false, error: needsCustomerMessage(loaded.card) };
    }
    return { ok: false, error: stripeMessage(error, declinedMessage(loaded.card)) };
  }

  if (paymentIntent.status === 'requires_action' && paymentIntent.client_secret) {
    if (!input.customerPresent) {
      await releaseFailedAttempt(deps, {
        attemptId: claim.attemptId,
        tenantId: input.tenantId,
        stripeAccountId: account.stripeAccountId,
        paymentIntent,
      });
      return { ok: false, error: needsCustomerMessage(loaded.card) };
    }
    await deps.db.noteCardAttemptProcessor({
      attemptId: claim.attemptId,
      tenantId: input.tenantId,
      stripePaymentIntentId: paymentIntent.id,
    });
    return {
      ok: false,
      requiresAction: true,
      clientSecret: paymentIntent.client_secret,
      stripeAccountId: account.stripeAccountId,
      paymentIntentId: paymentIntent.id,
      methodType,
    };
  }
  if (paymentIntent.status === 'processing') {
    await deps.db.noteCardAttemptProcessor({
      attemptId: claim.attemptId,
      tenantId: input.tenantId,
      stripePaymentIntentId: paymentIntent.id,
    });
    return { ok: true, processing: true };
  }
  if (paymentIntent.status !== 'succeeded') {
    await releaseFailedAttempt(deps, {
      attemptId: claim.attemptId,
      tenantId: input.tenantId,
      stripeAccountId: account.stripeAccountId,
      paymentIntent,
    });
    return { ok: false, error: declinedMessage(loaded.card) };
  }
  const recorded = await recordSucceededPayment(deps, {
    invoice: loaded.invoice,
    card: loaded.card,
    paymentIntent,
  });
  if (recorded.ok) {
    await deps.db.finishCardAttempt({
      attemptId: claim.attemptId,
      tenantId: input.tenantId,
      status: 'succeeded',
      stripePaymentIntentId: paymentIntent.id,
    });
    return recorded;
  }
  if (recorded.error === ALREADY_PAID || recorded.error === CURRENCY_MISMATCH) {
    try {
      await deps.db.refundSettledCapture({
        stripe: deps.stripe,
        connectAccountId: account.stripeAccountId,
        tenantId: input.tenantId,
        invoiceId: input.invoiceId,
        paymentIntentId: paymentIntent.id,
        amountCents: paymentIntent.amount,
        source: 'saved_card',
      });
    } catch (error) {
      console.error('[invoice-overpay] refund failed', error);
    }
  }
  await deps.db.finishCardAttempt({
    attemptId: claim.attemptId,
    tenantId: input.tenantId,
    status: 'failed',
    stripePaymentIntentId: paymentIntent.id,
  });
  return recorded;
}

export async function finalizeSavedCardPayment(
  deps: SavedCardDeps,
  input: { tenantId: string; customerId: string; invoiceId: string; paymentIntentId: string },
): Promise<{ ok: true; processing?: boolean } | Fail> {
  if (!PI_PATTERN.test(input.paymentIntentId)) {
    return { ok: false, error: 'The payment could not be confirmed.' };
  }

  const invoice = await deps.db.getInvoice(input.tenantId, input.invoiceId);
  if (!invoice || invoice.tenantId !== input.tenantId || invoice.customerId !== input.customerId) {
    return { ok: false, error: invoice ? SAVED_CARD_FORBIDDEN : INVOICE_NOT_FOUND };
  }
  if (invoice.status === 'void') return { ok: false, error: INVOICE_NOT_FOUND };

  const account = await accountFor(deps, input.tenantId);
  if (!account.ok) return account;

  let paymentIntent: Stripe.PaymentIntent;
  try {
    paymentIntent = await deps.stripe.paymentIntents.retrieve(
      input.paymentIntentId,
      { expand: ['latest_charge.balance_transaction'] },
      { stripeAccount: account.stripeAccountId },
    );
  } catch (error) {
    return { ok: false, error: stripeMessage(error, 'The payment could not be confirmed.') };
  }

  if (paymentIntent.status === 'processing') {
    return { ok: true, processing: true };
  }

  const pmId = stripeResourceId(paymentIntent.payment_method);
  if (!pmId) return { ok: false, error: 'The payment could not be confirmed.' };
  const rows = await deps.db.listCards(input.tenantId, input.customerId);
  if (!rows.ok) return { ok: false, error: rows.error };
  const card = rows.value.find(
    (row) =>
      row.tenantId === input.tenantId &&
      row.customerId === input.customerId &&
      row.stripePaymentMethodId === pmId,
  );
  if (!card) return { ok: false, error: SAVED_CARD_FORBIDDEN };

  return recordSucceededPayment(deps, { invoice, card, paymentIntent });
}

function mapCard(
  row: Database['public']['Tables']['tenant_customer_payment_methods']['Row'],
): SavedCardRow {
  const methodType = row.method_type === 'us_bank_account' ? 'us_bank_account' : 'card';
  return {
    id: row.id,
    tenantId: row.tenant_id,
    customerId: row.customer_id,
    stripePaymentMethodId: row.stripe_payment_method_id,
    stripeCustomerId: row.stripe_customer_id,
    methodType,
    brand: row.brand,
    last4: row.last4,
    expMonth: row.exp_month,
    expYear: row.exp_year,
    bankName: row.bank_name,
    accountType: row.account_type,
    isDefault: row.is_default,
  };
}

export async function loadSavedCardsForCustomer(
  admin: Admin,
  tenantId: string,
  customerId: string,
): Promise<{ ok: true; cards: SavedCardSummary[] } | Fail> {
  const db = savedPaymentMethodDb(admin);
  const stripe = getStripe();
  if (!stripe) return listSavedCards(db, tenantId, customerId);
  return syncSavedCards({ stripe, db }, tenantId, customerId);
}

export function savedPaymentMethodDb(admin: Admin): SavedPaymentMethodDb {
  return {
    async connectReady(tenantId) {
      const gate = await requireConnectForOnlinePayments(admin, tenantId);
      if (!gate.ok) return { ok: false, error: gate.message };
      const { data, error } = await admin
        .from('tenant_stripe_connect_accounts')
        .select('stripe_account_id')
        .eq('tenant_id', tenantId)
        .maybeSingle();
      if (error || !data?.stripe_account_id) {
        return { ok: false, error: 'Stripe Connect is not linked.' };
      }
      return { ok: true, stripeAccountId: data.stripe_account_id };
    },
    async foundingBlocksBank(tenantId) {
      const { foundingFreeMonthCardOnly } = await import('@/lib/billing/connectChargeGuard');
      return foundingFreeMonthCardOnly(admin, tenantId);
    },
    async stripeCustomerId(tenantId, customerId) {
      const { data } = await admin
        .from('tenant_customer_stripe_customers')
        .select('stripe_customer_id')
        .eq('tenant_id', tenantId)
        .eq('customer_id', customerId)
        .maybeSingle();
      return data?.stripe_customer_id ?? null;
    },
    async customerContact(tenantId, customerId) {
      const { data } = await admin
        .from('customers')
        .select(
          `
          id,
          customer_identities ( email, full_name, first_name, last_name ),
          tenant_customer_profiles ( company_name )
        `,
        )
        .eq('id', customerId)
        .eq('tenant_id', tenantId)
        .maybeSingle();
      if (!data) return null;
      const identityRaw = data.customer_identities as
        | {
            email: string | null;
            full_name: string | null;
            first_name: string | null;
            last_name: string | null;
          }
        | {
            email: string | null;
            full_name: string | null;
            first_name: string | null;
            last_name: string | null;
          }[]
        | null;
      const identity = Array.isArray(identityRaw) ? (identityRaw[0] ?? null) : identityRaw;
      const profileRaw = data.tenant_customer_profiles as
        { company_name: string | null } | { company_name: string | null }[] | null;
      const profile = Array.isArray(profileRaw) ? (profileRaw[0] ?? null) : profileRaw;
      const email = identity?.email?.trim() ?? '';
      const person =
        identity?.full_name?.trim() ||
        [identity?.first_name, identity?.last_name].filter(Boolean).join(' ').trim();
      const name = person || profile?.company_name?.trim() || email;
      return { email, name };
    },
    async saveStripeCustomer(tenantId, customerId, stripeCustomerId) {
      const { error } = await admin.from('tenant_customer_stripe_customers').upsert(
        {
          tenant_id: tenantId,
          customer_id: customerId,
          stripe_customer_id: stripeCustomerId,
        },
        { onConflict: 'tenant_id,customer_id' },
      );
      if (error) return { ok: false, error: 'Could not save the card customer.' };
      return { ok: true };
    },
    async listCards(tenantId, customerId) {
      const { data, error } = await admin
        .from('tenant_customer_payment_methods')
        .select('*')
        .eq('tenant_id', tenantId)
        .eq('customer_id', customerId);
      if (error) return failFromQuery(error, 'Could not load saved cards.');
      return { ok: true, value: (data ?? []).map(mapCard) };
    },
    async getCard(tenantId, customerId, cardId) {
      const { data, error } = await admin
        .from('tenant_customer_payment_methods')
        .select('*')
        .eq('id', cardId)
        .eq('tenant_id', tenantId)
        .eq('customer_id', customerId)
        .maybeSingle();
      if (error) return failFromQuery(error, NOT_FOUND);
      return { ok: true, value: data ? mapCard(data) : null };
    },
    async upsertCard(card) {
      const { data: existing, error: readError } = await admin
        .from('tenant_customer_payment_methods')
        .select('*')
        .eq('stripe_payment_method_id', card.stripePaymentMethodId)
        .maybeSingle();
      if (readError) return failFromQuery(readError, 'Could not save the card.');
      if (
        existing &&
        (existing.tenant_id !== card.tenantId || existing.customer_id !== card.customerId)
      ) {
        return { ok: false, missing: false, error: SAVED_CARD_FORBIDDEN };
      }
      if (existing) {
        const { data, error } = await admin
          .from('tenant_customer_payment_methods')
          .update({
            brand: card.brand,
            last4: card.last4,
            exp_month: card.expMonth,
            exp_year: card.expYear,
            stripe_customer_id: card.stripeCustomerId,
            method_type: card.methodType,
            bank_name: card.bankName,
            account_type: card.accountType,
          })
          .eq('id', existing.id)
          .eq('tenant_id', card.tenantId)
          .eq('customer_id', card.customerId)
          .select('*')
          .single();
        if (error || !data) return failFromQuery(error, 'Could not save the card.');
        return { ok: true, value: mapCard(data) };
      }
      const { data, error } = await admin
        .from('tenant_customer_payment_methods')
        .insert({
          tenant_id: card.tenantId,
          customer_id: card.customerId,
          stripe_payment_method_id: card.stripePaymentMethodId,
          stripe_customer_id: card.stripeCustomerId,
          brand: card.brand,
          last4: card.last4,
          exp_month: card.expMonth,
          exp_year: card.expYear,
          method_type: card.methodType,
          bank_name: card.bankName,
          account_type: card.accountType,
          is_default: false,
        })
        .select('*')
        .single();
      if (error || !data) return failFromQuery(error, 'Could not save the card.');
      return { ok: true, value: mapCard(data) };
    },
    async setOnlyDefault(tenantId, customerId, cardId) {
      const cleared = await admin
        .from('tenant_customer_payment_methods')
        .update({ is_default: false })
        .eq('tenant_id', tenantId)
        .eq('customer_id', customerId);
      if (cleared.error) return failFromQuery(cleared.error, 'Could not change the default card.');
      const marked = await admin
        .from('tenant_customer_payment_methods')
        .update({ is_default: true })
        .eq('id', cardId)
        .eq('tenant_id', tenantId)
        .eq('customer_id', customerId)
        .select('id')
        .maybeSingle();
      if (marked.error) return failFromQuery(marked.error, 'Could not change the default card.');
      if (!marked.data) return { ok: false, missing: false, error: NOT_FOUND };
      return { ok: true, value: true };
    },
    async clearDefault(tenantId, customerId) {
      const cleared = await admin
        .from('tenant_customer_payment_methods')
        .update({ is_default: false })
        .eq('tenant_id', tenantId)
        .eq('customer_id', customerId);
      if (cleared.error) return failFromQuery(cleared.error, 'Could not change the default card.');
      return { ok: true, value: true };
    },
    async deleteCard(tenantId, customerId, cardId) {
      const { error } = await admin
        .from('tenant_customer_payment_methods')
        .delete()
        .eq('id', cardId)
        .eq('tenant_id', tenantId)
        .eq('customer_id', customerId);
      if (error) return failFromQuery(error, 'Could not remove that card.');
      return { ok: true, value: true };
    },
    async deleteCardsExcept(tenantId, customerId, stripePaymentMethodIds) {
      const safe = stripePaymentMethodIds.filter((id) => PM_PATTERN.test(id));
      let query = admin
        .from('tenant_customer_payment_methods')
        .delete()
        .eq('tenant_id', tenantId)
        .eq('customer_id', customerId);
      if (safe.length) {
        query = query.not('stripe_payment_method_id', 'in', `(${safe.join(',')})`);
      }
      const { error } = await query;
      if (error) return failFromQuery(error, 'Could not refresh saved cards.');
      return { ok: true, value: true };
    },
    async findCardPayment(paymentIntentId) {
      const { data } = await admin
        .from('tenant_invoice_payments')
        .select('invoice_id, tenant_id')
        .eq('stripe_payment_intent_id', paymentIntentId)
        .maybeSingle();
      if (!data) return null;
      return { tenantId: data.tenant_id, invoiceId: data.invoice_id };
    },
    async getInvoice(tenantId, invoiceId) {
      const { data, error } = await admin
        .from('tenant_invoices')
        .select(
          'id, tenant_id, customer_id, status, currency, amount_cents, amount_paid_cents, promo_discount_cents, wallet_credit_applied_cents',
        )
        .eq('id', invoiceId)
        .eq('tenant_id', tenantId)
        .maybeSingle();
      if (error || !data) return null;
      return {
        id: data.id,
        tenantId: data.tenant_id,
        customerId: data.customer_id,
        status: data.status,
        currency: data.currency,
        amountCents: data.amount_cents,
        amountPaidCents: data.amount_paid_cents,
        promoDiscountCents: data.promo_discount_cents ?? 0,
        walletCreditAppliedCents: data.wallet_credit_applied_cents ?? 0,
      };
    },
    async insertCardPayment(input) {
      const { error } = await admin.from('tenant_invoice_payments').insert({
        tenant_id: input.tenantId,
        invoice_id: input.invoiceId,
        amount_cents: input.amountCents,
        method: input.method,
        notes: input.notes,
        recorded_via: input.recordedVia,
        stripe_payment_intent_id: input.stripePaymentIntentId,
        gross_amount_cents: input.grossAmountCents,
        stripe_charge_id: input.stripeChargeId,
        stripe_fee_cents: input.stripeFeeCents,
        application_fee_cents: input.applicationFeeCents,
        net_amount_cents: input.netAmountCents,
        stripe_balance_transaction_id: input.balanceTransactionId,
      });
      if (error?.code === '23505') {
        const { data } = await admin
          .from('tenant_invoice_payments')
          .select('invoice_id, tenant_id')
          .eq('stripe_payment_intent_id', input.stripePaymentIntentId)
          .maybeSingle();
        if (data && data.invoice_id === input.invoiceId && data.tenant_id === input.tenantId) {
          return { ok: true, duplicate: true };
        }
        return { ok: false, error: 'This charge is already recorded.' };
      }
      if (error)
        return {
          ok: false,
          error: 'The charge succeeded but could not be recorded. Refresh before trying again.',
        };
      return { ok: true, duplicate: false };
    },
    async settleInvoiceIfCovered(invoice, appliedCents) {
      const settled =
        invoice.amountPaidCents +
        appliedCents +
        invoice.promoDiscountCents +
        invoice.walletCreditAppliedCents;
      if (appliedCents <= 0 || settled < invoice.amountCents) return;
      await admin
        .from('tenant_invoices')
        .update({ status: 'paid' })
        .eq('id', invoice.id)
        .eq('tenant_id', invoice.tenantId)
        .neq('status', 'void');
    },
    async afterCardPayment(tenantId, invoiceId, amountCents) {
      try {
        await afterInvoicePaymentRecorded(admin, { tenantId, invoiceId });
        await sendInvoiceReceiptEmail(admin, {
          tenantId,
          invoiceId,
          paymentAmountCents: amountCents,
        });
      } catch {
        // The payment row is already stored. A receipt failure does not undo the charge.
      }
    },
    async claimCardAttempt(input) {
      const now = new Date().toISOString();
      const expired = await admin
        .from('tenant_invoice_card_attempts')
        .update({ status: 'expired' })
        .eq('tenant_id', input.tenantId)
        .eq('invoice_id', input.invoiceId)
        .eq('status', 'open')
        .is('stripe_payment_intent_id', null)
        .is('stripe_checkout_session_id', null)
        .lt('expires_at', now);
      if (expired.error && !missingAttemptTable(expired.error)) {
        return { ok: false, error: 'Could not start the payment.' };
      }
      if (expired.error && missingAttemptTable(expired.error)) {
        return { ok: false, error: UNAVAILABLE };
      }
      const attemptId = crypto.randomUUID();
      const idempotencyKey = `card-attempt:${attemptId}`;
      const { error } = await admin.from('tenant_invoice_card_attempts').insert({
        id: attemptId,
        tenant_id: input.tenantId,
        invoice_id: input.invoiceId,
        customer_id: input.customerId,
        kind: input.kind,
        status: 'open',
        amount_cents: input.amountCents,
        currency: input.currency.toLowerCase(),
        saved_card_id: input.cardId,
        stripe_payment_method_id: input.stripePaymentMethodId,
        customer_present: input.customerPresent,
        idempotency_key: `card-attempt:${attemptId}`,
        expires_at: new Date(Date.now() + input.ttlMs).toISOString(),
      });
      if (error?.code === '23505') {
        const { data: open } = await admin
          .from('tenant_invoice_card_attempts')
          .select(
            'id, kind, amount_cents, currency, saved_card_id, customer_present, idempotency_key, stripe_payment_intent_id, stripe_checkout_session_id',
          )
          .eq('tenant_id', input.tenantId)
          .eq('invoice_id', input.invoiceId)
          .eq('status', 'open')
          .maybeSingle();
        const sameSavedCard =
          open?.kind === 'saved_card' &&
          input.kind === 'saved_card' &&
          open.saved_card_id === input.cardId &&
          open.customer_present === input.customerPresent &&
          open.amount_cents === input.amountCents &&
          open.currency === input.currency.toLowerCase();
        const sameCheckout =
          open?.kind === 'checkout' &&
          input.kind === 'checkout' &&
          open.amount_cents === input.amountCents &&
          open.currency === input.currency.toLowerCase();
        if (open && (sameSavedCard || sameCheckout)) {
          return {
            ok: true,
            attemptId: open.id,
            idempotencyKey: open.idempotency_key,
            reused: true,
            stripePaymentIntentId: open.stripe_payment_intent_id,
            stripeCheckoutSessionId: open.stripe_checkout_session_id,
          };
        }
        return { ok: false, error: INVOICE_PAYMENT_IN_PROGRESS };
      }
      if (error) {
        if (missingAttemptTable(error)) return { ok: false, error: UNAVAILABLE };
        return { ok: false, error: 'Could not start the payment.' };
      }
      return {
        ok: true,
        attemptId,
        idempotencyKey,
        reused: false,
        stripePaymentIntentId: null,
        stripeCheckoutSessionId: null,
      };
    },
    async finishCardAttempt(input) {
      await admin
        .from('tenant_invoice_card_attempts')
        .update({
          status: input.status,
          ...(input.stripePaymentIntentId
            ? { stripe_payment_intent_id: input.stripePaymentIntentId }
            : {}),
          ...(input.stripeCheckoutSessionId
            ? { stripe_checkout_session_id: input.stripeCheckoutSessionId }
            : {}),
        })
        .eq('id', input.attemptId)
        .eq('tenant_id', input.tenantId)
        .eq('status', 'open');
    },
    async noteCardAttemptProcessor(input) {
      await admin
        .from('tenant_invoice_card_attempts')
        .update({
          ...(input.stripePaymentIntentId
            ? { stripe_payment_intent_id: input.stripePaymentIntentId }
            : {}),
          ...(input.stripeCheckoutSessionId
            ? { stripe_checkout_session_id: input.stripeCheckoutSessionId }
            : {}),
        })
        .eq('id', input.attemptId)
        .eq('tenant_id', input.tenantId)
        .eq('status', 'open');
    },
    async completeCardAttemptForIntent(input) {
      if (input.attemptId) {
        await admin
          .from('tenant_invoice_card_attempts')
          .update({
            status: input.status,
            stripe_payment_intent_id: input.stripePaymentIntentId,
          })
          .eq('id', input.attemptId)
          .eq('tenant_id', input.tenantId)
          .eq('status', 'open');
      }
      await admin
        .from('tenant_invoice_card_attempts')
        .update({ status: input.status })
        .eq('tenant_id', input.tenantId)
        .eq('stripe_payment_intent_id', input.stripePaymentIntentId)
        .eq('status', 'open');
    },
    async refundSettledCapture(input) {
      await refundCaptureOnSettledInvoice({ admin, ...input });
    },
  };
}

function missingAttemptTable(error: QueryError): boolean {
  if (!error) return false;
  if (error.code === '42P01' || error.code === 'PGRST205') return true;
  const text = (error.message ?? '').toLowerCase();
  return (
    text.includes('tenant_invoice_card_attempts') &&
    (text.includes('does not exist') || text.includes('schema cache'))
  );
}

export async function beginInvoiceCheckoutAttempt(
  admin: Admin,
  input: {
    tenantId: string;
    invoiceId: string;
    customerId: string;
    amountCents: number;
    currency: string;
  },
): Promise<
  | { ok: true; skipped: true }
  | {
      ok: true;
      skipped: false;
      attemptId: string;
      stripeCheckoutSessionId: string | null;
    }
  | Fail
> {
  const db = savedPaymentMethodDb(admin);
  const claim = await db.claimCardAttempt({
    tenantId: input.tenantId,
    invoiceId: input.invoiceId,
    customerId: input.customerId,
    kind: 'checkout',
    amountCents: input.amountCents,
    currency: input.currency,
    cardId: null,
    stripePaymentMethodId: null,
    customerPresent: null,
    ttlMs: CHECKOUT_ATTEMPT_TTL_MS,
  });
  if (!claim.ok) {
    if (claim.error === UNAVAILABLE) return { ok: true, skipped: true };
    return claim;
  }
  return {
    ok: true,
    skipped: false,
    attemptId: claim.attemptId,
    stripeCheckoutSessionId: claim.stripeCheckoutSessionId,
  };
}

export async function handleSavedCardPaymentIntentSucceeded(
  admin: Admin,
  paymentIntent: Stripe.PaymentIntent,
  options: { stripe: Stripe; connectAccountId: string },
): Promise<void> {
  if (paymentIntent.metadata?.kind !== PAY_KIND) return;
  const tenantId = paymentIntent.metadata.tenant_id;
  const invoiceId = paymentIntent.metadata.invoice_id;
  const customerId = paymentIntent.metadata.customer_id;
  const attemptId = paymentIntent.metadata.attempt_id?.trim() || null;
  if (!tenantId || !invoiceId || !customerId) return;

  const db = savedPaymentMethodDb(admin);
  const invoice = await db.getInvoice(tenantId, invoiceId);
  if (!invoice || invoice.tenantId !== tenantId || invoice.customerId !== customerId) {
    console.error('[saved-card] payment intent invoice was not found', {
      tenantId,
      invoiceId,
      paymentIntentId: paymentIntent.id,
    });
    return;
  }

  const already = await db.findCardPayment(paymentIntent.id);
  if (already?.tenantId === tenantId && already.invoiceId === invoiceId) {
    await db.completeCardAttemptForIntent({
      tenantId,
      attemptId,
      stripePaymentIntentId: paymentIntent.id,
      status: 'succeeded',
    });
    return;
  }

  const collectible = invoiceCollectibleCents({
    amount_cents: invoice.amountCents,
    amount_paid_cents: invoice.amountPaidCents,
    promo_discount_cents: invoice.promoDiscountCents,
    wallet_credit_applied_cents: invoice.walletCreditAppliedCents,
  });
  const invoiceCurrency = (invoice.currency || 'usd').toLowerCase();
  const chargedCurrency = (paymentIntent.currency || '').toLowerCase();
  if (
    invoice.status === 'void' ||
    collectible <= 0 ||
    !chargedCurrency ||
    chargedCurrency !== invoiceCurrency
  ) {
    await refundCaptureOnSettledInvoice({
      admin,
      stripe: options.stripe,
      connectAccountId: options.connectAccountId,
      tenantId,
      invoiceId,
      paymentIntentId: paymentIntent.id,
      amountCents: paymentIntent.amount_received || paymentIntent.amount,
      source: 'saved_card',
    });
    await db.completeCardAttemptForIntent({
      tenantId,
      attemptId,
      stripePaymentIntentId: paymentIntent.id,
      status: 'failed',
    });
    return;
  }

  const pmId = stripeResourceId(paymentIntent.payment_method);
  const rows = await db.listCards(tenantId, customerId);
  const stored = rows.ok
    ? rows.value.find(
        (row) =>
          row.tenantId === tenantId &&
          row.customerId === customerId &&
          row.stripePaymentMethodId === pmId,
      )
    : null;
  let fallbackType: SavedMethodType = 'card';
  if (!stored && pmId) {
    try {
      const pm = await options.stripe.paymentMethods.retrieve(
        pmId,
        {},
        { stripeAccount: options.connectAccountId },
      );
      if (pm.type === 'us_bank_account') fallbackType = 'us_bank_account';
    } catch {
      fallbackType = 'card';
    }
  }
  const card: SavedCardRow = stored ?? {
    id: attemptId ?? paymentIntent.id,
    tenantId,
    customerId,
    stripePaymentMethodId: pmId ?? 'pm_unknown',
    stripeCustomerId: stripeResourceId(paymentIntent.customer) ?? 'cus_unknown',
    methodType: fallbackType,
    brand: fallbackType === 'us_bank_account' ? 'ach' : 'unknown',
    last4: '0000',
    expMonth: fallbackType === 'us_bank_account' ? null : 1,
    expYear: fallbackType === 'us_bank_account' ? null : 2000,
    bankName: fallbackType === 'us_bank_account' ? 'Bank account' : null,
    accountType: null,
    isDefault: false,
  };
  if (!pmId || (stored && stripeResourceId(paymentIntent.customer) !== stored.stripeCustomerId)) {
    throw new Error('Saved-card payment intent does not match the card on file.');
  }
  const recorded = await recordSucceededPayment(
    { stripe: options.stripe, db },
    { invoice, card, paymentIntent },
  );
  if (!recorded.ok) {
    if (recorded.error === ALREADY_PAID || recorded.error === CURRENCY_MISMATCH) {
      await refundCaptureOnSettledInvoice({
        admin,
        stripe: options.stripe,
        connectAccountId: options.connectAccountId,
        tenantId,
        invoiceId,
        paymentIntentId: paymentIntent.id,
        amountCents: paymentIntent.amount,
        source: 'saved_card',
      });
      await db.completeCardAttemptForIntent({
        tenantId,
        attemptId,
        stripePaymentIntentId: paymentIntent.id,
        status: 'failed',
      });
      return;
    }
    throw new Error(recorded.error);
  }
  await db.completeCardAttemptForIntent({
    tenantId,
    attemptId,
    stripePaymentIntentId: paymentIntent.id,
    status: 'succeeded',
  });
}

export async function handleSavedCardPaymentIntentFailed(
  admin: Admin,
  paymentIntent: Stripe.PaymentIntent,
): Promise<void> {
  if (paymentIntent.metadata?.kind !== PAY_KIND) return;
  const tenantId = paymentIntent.metadata.tenant_id;
  const attemptId = paymentIntent.metadata.attempt_id?.trim() || null;
  if (!tenantId) return;
  const db = savedPaymentMethodDb(admin);
  await db.completeCardAttemptForIntent({
    tenantId,
    attemptId,
    stripePaymentIntentId: paymentIntent.id,
    status: 'failed',
  });
}

export async function handleSavedMethodSetupIntentSucceeded(
  admin: Admin,
  setup: Stripe.SetupIntent,
  options: { stripe: Stripe; connectAccountId: string },
): Promise<void> {
  if (setup.metadata?.kind !== SETUP_KIND) return;
  const tenantId = setup.metadata.tenant_id?.trim();
  if (!tenantId) return;
  const db = savedPaymentMethodDb(admin);
  const ready = await db.connectReady(tenantId);
  if (!ready.ok || ready.stripeAccountId !== options.connectAccountId) return;
  await persistSucceededSavedMethodSetup({ stripe: options.stripe, db }, setup);
}
