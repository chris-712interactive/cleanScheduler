import { beforeAll, describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';
import {
  SAVED_CARD_FORBIDDEN,
  SAVED_CARD_PERMISSION_DENIED,
  authorizeSavedCardActor,
  savedCardBrandLabel,
} from '@/lib/billing/savedPaymentMethodAccess';
import {
  chargeInvoiceWithSavedCard,
  completeCardSetupIntent,
  createBankSetupIntent,
  createCardSetupIntent,
  displayFromBankAccount,
  displayFromPaymentMethod,
  finalizeSavedCardPayment,
  INVOICE_PAYMENT_IN_PROGRESS,
  listSavedCards,
  removeSavedCard,
  setDefaultSavedCard,
  syncSavedCards,
  type SavedCardInvoice,
  type SavedCardRow,
  type SavedPaymentMethodDb,
} from '@/lib/billing/savedPaymentMethods';

const TENANT_A = 'tenant-a';
const TENANT_B = 'tenant-b';
const CUSTOMER_A = 'customer-a';
const CUSTOMER_B = 'customer-b';

function card(
  partial: Partial<SavedCardRow> & Pick<SavedCardRow, 'id' | 'tenantId' | 'customerId'>,
): SavedCardRow {
  return {
    stripePaymentMethodId: 'pm_card',
    stripeCustomerId: 'cus_a',
    methodType: 'card',
    brand: 'visa',
    last4: '4242',
    expMonth: 12,
    expYear: 2030,
    bankName: null,
    accountType: null,
    isDefault: false,
    ...partial,
  };
}

function invoice(partial: Partial<SavedCardInvoice> = {}): SavedCardInvoice {
  return {
    id: 'inv-a',
    tenantId: TENANT_A,
    customerId: CUSTOMER_A,
    status: 'open',
    currency: 'usd',
    amountCents: 5000,
    amountPaidCents: 0,
    promoDiscountCents: 0,
    walletCreditAppliedCents: 0,
    ...partial,
  };
}

function memoryDb(seed?: {
  cards?: SavedCardRow[];
  invoices?: SavedCardInvoice[];
  stripeCustomers?: Record<string, string>;
  accounts?: Record<string, string | null>;
  contacts?: Record<string, { email: string; name: string } | null>;
}): SavedPaymentMethodDb & {
  cards: SavedCardRow[];
  payments: {
    tenantId: string;
    invoiceId: string;
    amountCents: number;
    pi: string;
    notes: string;
  }[];
  receipts: number;
  attempts: {
    id: string;
    status: string;
    stripePaymentIntentId: string | null;
  }[];
} {
  const cards = [...(seed?.cards ?? [])];
  const invoices = [...(seed?.invoices ?? [invoice()])];
  const stripeCustomers = {
    ...(seed?.stripeCustomers ?? { [`${TENANT_A}:${CUSTOMER_A}`]: 'cus_a' }),
  };
  const accounts = { ...(seed?.accounts ?? { [TENANT_A]: 'acct_a', [TENANT_B]: 'acct_b' }) };
  const contacts = {
    ...(seed?.contacts ?? {
      [`${TENANT_A}:${CUSTOMER_A}`]: { email: 'a@example.test', name: 'Ada' },
    }),
  };
  const payments: {
    tenantId: string;
    invoiceId: string;
    amountCents: number;
    pi: string;
    notes: string;
  }[] = [];
  let receipts = 0;
  let seq = 1;
  const attempts: {
    id: string;
    tenantId: string;
    invoiceId: string;
    kind: 'saved_card' | 'checkout';
    status: 'open' | 'succeeded' | 'failed';
    amountCents: number;
    currency: string;
    cardId: string | null;
    customerPresent: boolean | null;
    idempotencyKey: string;
    stripePaymentIntentId: string | null;
  }[] = [];
  const refunds: string[] = [];

  const db: SavedPaymentMethodDb & {
    cards: SavedCardRow[];
    payments: typeof payments;
    receipts: number;
    attempts: typeof attempts;
    refunds: string[];
  } = {
    cards,
    payments,
    get receipts() {
      return receipts;
    },
    async connectReady(tenantId) {
      const stripeAccountId = accounts[tenantId];
      if (!stripeAccountId) return { ok: false, error: 'Stripe Connect is not linked.' };
      return { ok: true, stripeAccountId };
    },
    async stripeCustomerId(tenantId, customerId) {
      return stripeCustomers[`${tenantId}:${customerId}`] ?? null;
    },
    async customerContact(tenantId, customerId) {
      return contacts[`${tenantId}:${customerId}`] ?? null;
    },
    async saveStripeCustomer(tenantId, customerId, stripeCustomerId) {
      stripeCustomers[`${tenantId}:${customerId}`] = stripeCustomerId;
      return { ok: true };
    },
    async listCards(tenantId, customerId) {
      return {
        ok: true,
        value: cards.filter((row) => row.tenantId === tenantId && row.customerId === customerId),
      };
    },
    async getCard(tenantId, customerId, cardId) {
      const row = cards.find((item) => item.id === cardId) ?? null;
      if (row && (row.tenantId !== tenantId || row.customerId !== customerId)) {
        return { ok: true, value: row };
      }
      return { ok: true, value: row && row.tenantId === tenantId ? row : null };
    },
    async upsertCard(next) {
      const clash = cards.find((row) => row.stripePaymentMethodId === next.stripePaymentMethodId);
      if (clash && (clash.tenantId !== next.tenantId || clash.customerId !== next.customerId)) {
        return { ok: false, missing: false, error: SAVED_CARD_FORBIDDEN };
      }
      if (clash) {
        Object.assign(clash, next, { id: clash.id });
        return { ok: true, value: clash };
      }
      const row = { ...next, id: `card-${seq++}` };
      cards.push(row);
      return { ok: true, value: row };
    },
    async setOnlyDefault(tenantId, customerId, cardId) {
      const match = cards.find(
        (row) => row.id === cardId && row.tenantId === tenantId && row.customerId === customerId,
      );
      if (!match) return { ok: false, missing: false, error: 'That card was not found.' };
      for (const row of cards) {
        if (row.tenantId === tenantId && row.customerId === customerId)
          row.isDefault = row.id === cardId;
      }
      return { ok: true, value: true };
    },
    async clearDefault(tenantId, customerId) {
      for (const row of cards) {
        if (row.tenantId === tenantId && row.customerId === customerId) row.isDefault = false;
      }
      return { ok: true, value: true };
    },
    async deleteCard(tenantId, customerId, cardId) {
      const index = cards.findIndex(
        (row) => row.id === cardId && row.tenantId === tenantId && row.customerId === customerId,
      );
      if (index >= 0) cards.splice(index, 1);
      return { ok: true, value: true };
    },
    async deleteCardsExcept(tenantId, customerId, ids) {
      const keep = new Set(ids);
      for (let i = cards.length - 1; i >= 0; i -= 1) {
        const row = cards[i];
        if (!row) continue;
        if (
          row.tenantId === tenantId &&
          row.customerId === customerId &&
          !keep.has(row.stripePaymentMethodId)
        ) {
          cards.splice(i, 1);
        }
      }
      return { ok: true, value: true };
    },
    async getInvoice(tenantId, invoiceId) {
      return invoices.find((row) => row.tenantId === tenantId && row.id === invoiceId) ?? null;
    },
    async findCardPayment(paymentIntentId) {
      const row = payments.find((item) => item.pi === paymentIntentId);
      return row ? { tenantId: row.tenantId, invoiceId: row.invoiceId } : null;
    },
    async insertCardPayment(input) {
      if (payments.some((item) => item.pi === input.stripePaymentIntentId)) {
        const row = payments.find((item) => item.pi === input.stripePaymentIntentId);
        if (row && row.invoiceId === input.invoiceId && row.tenantId === input.tenantId) {
          return { ok: true, duplicate: true };
        }
        return { ok: false, error: 'This charge is already recorded.' };
      }
      payments.push({
        tenantId: input.tenantId,
        invoiceId: input.invoiceId,
        amountCents: input.amountCents,
        pi: input.stripePaymentIntentId,
        notes: input.notes,
      });
      return { ok: true, duplicate: false };
    },
    async settleInvoiceIfCovered() {},
    async afterCardPayment() {
      receipts += 1;
    },
    attempts,
    refunds,
    async claimCardAttempt(input) {
      const open = attempts.find(
        (row) =>
          row.tenantId === input.tenantId &&
          row.invoiceId === input.invoiceId &&
          row.status === 'open',
      );
      if (open) {
        const sameCard =
          open.kind === 'saved_card' &&
          input.kind === 'saved_card' &&
          open.cardId === input.cardId &&
          open.customerPresent === input.customerPresent &&
          open.amountCents === input.amountCents &&
          open.currency === input.currency.toLowerCase();
        if (!sameCard) return { ok: false, error: INVOICE_PAYMENT_IN_PROGRESS };
        return {
          ok: true,
          attemptId: open.id,
          idempotencyKey: open.idempotencyKey,
          reused: true,
          stripePaymentIntentId: open.stripePaymentIntentId,
          stripeCheckoutSessionId: null,
        };
      }
      const id = `attempt-${seq++}`;
      const idempotencyKey = `card-attempt:${id}`;
      attempts.push({
        id,
        tenantId: input.tenantId,
        invoiceId: input.invoiceId,
        kind: input.kind,
        status: 'open',
        amountCents: input.amountCents,
        currency: input.currency.toLowerCase(),
        cardId: input.cardId,
        customerPresent: input.customerPresent,
        idempotencyKey,
        stripePaymentIntentId: null,
      });
      return {
        ok: true,
        attemptId: id,
        idempotencyKey,
        reused: false,
        stripePaymentIntentId: null,
        stripeCheckoutSessionId: null,
      };
    },
    async finishCardAttempt(input) {
      const row = attempts.find((item) => item.id === input.attemptId && item.status === 'open');
      if (!row) return;
      row.status = input.status;
      if (input.stripePaymentIntentId) row.stripePaymentIntentId = input.stripePaymentIntentId;
    },
    async noteCardAttemptProcessor(input) {
      const row = attempts.find((item) => item.id === input.attemptId && item.status === 'open');
      if (row && input.stripePaymentIntentId)
        row.stripePaymentIntentId = input.stripePaymentIntentId;
    },
    async completeCardAttemptForIntent(input) {
      for (const row of attempts) {
        if (row.status !== 'open' || row.tenantId !== input.tenantId) continue;
        if (
          row.id === input.attemptId ||
          row.stripePaymentIntentId === input.stripePaymentIntentId
        ) {
          row.status = input.status;
          row.stripePaymentIntentId = input.stripePaymentIntentId;
        }
      }
    },
    async refundSettledCapture(input) {
      refunds.push(input.paymentIntentId);
    },
  };
  return db;
}

function paymentMethod(
  partial: Partial<Stripe.PaymentMethod> & { id: string },
): Stripe.PaymentMethod {
  return {
    object: 'payment_method',
    type: 'card',
    customer: 'cus_a',
    card: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2030 },
    ...partial,
  } as Stripe.PaymentMethod;
}

function succeededIntent(partial: Partial<Stripe.PaymentIntent> = {}): Stripe.PaymentIntent {
  return {
    id: 'pi_saved',
    object: 'payment_intent',
    status: 'succeeded',
    amount: 5000,
    amount_received: 5000,
    currency: 'usd',
    customer: 'cus_a',
    payment_method: 'pm_card',
    client_secret: 'pi_saved_secret',
    application_fee_amount: null,
    latest_charge: 'ch_saved',
    metadata: {
      kind: 'tenant_invoice_saved_card',
      tenant_id: TENANT_A,
      customer_id: CUSTOMER_A,
      invoice_id: 'inv-a',
    },
    ...partial,
  } as Stripe.PaymentIntent;
}

describe('authorizeSavedCardActor', () => {
  const links = [{ tenantId: TENANT_A, customerId: CUSTOMER_A }];

  it('lets a customer manage only their own link', () => {
    const actor = { kind: 'customer' as const, links };
    expect(authorizeSavedCardActor(actor, links[0]!, 'manage')).toEqual({ ok: true });
    expect(
      authorizeSavedCardActor(actor, { tenantId: TENANT_A, customerId: CUSTOMER_B }, 'view'),
    ).toEqual({ ok: false, error: SAVED_CARD_FORBIDDEN });
    expect(
      authorizeSavedCardActor(actor, { tenantId: TENANT_B, customerId: CUSTOMER_A }, 'manage'),
    ).toEqual({ ok: false, error: SAVED_CARD_FORBIDDEN });
  });

  it('keeps office staff inside their workspace and permission', () => {
    const viewer = { kind: 'office' as const, tenantId: TENANT_A, canView: true, canManage: false };
    expect(authorizeSavedCardActor(viewer, links[0]!, 'view')).toEqual({ ok: true });
    expect(authorizeSavedCardActor(viewer, links[0]!, 'manage')).toEqual({
      ok: false,
      error: SAVED_CARD_PERMISSION_DENIED,
    });
    expect(
      authorizeSavedCardActor(viewer, { tenantId: TENANT_B, customerId: CUSTOMER_A }, 'view'),
    ).toEqual({ ok: false, error: SAVED_CARD_FORBIDDEN });
    const locked = {
      kind: 'office' as const,
      tenantId: TENANT_A,
      canView: false,
      canManage: false,
    };
    expect(authorizeSavedCardActor(locked, links[0]!, 'view')).toEqual({
      ok: false,
      error: SAVED_CARD_FORBIDDEN,
    });
  });
});

describe('saved card stripe flows', () => {
  beforeAll(() => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  });

  it('labels a card brand and rejects a method without a last4', () => {
    expect(savedCardBrandLabel('amex')).toBe('American Express');
    expect(displayFromPaymentMethod(paymentMethod({ id: 'pm_ok' }))).toMatchObject({
      brand: 'visa',
      last4: '4242',
    });
    expect(
      displayFromPaymentMethod(
        paymentMethod({
          id: 'pm_bad',
          card: {
            brand: 'visa',
            last4: '',
            exp_month: 1,
            exp_year: 2030,
          } as Stripe.PaymentMethod.Card,
        }),
      ),
    ).toBeNull();
  });

  it('creates a SetupIntent for the connected customer', async () => {
    const db = memoryDb();
    const setupIntents = {
      create: vi.fn(async () => ({ id: 'seti_new', client_secret: 'seti_secret' })),
      retrieve: vi.fn(),
    };
    const stripe = {
      setupIntents,
      customers: { create: vi.fn(), update: vi.fn() },
    } as unknown as Stripe;
    const result = await createCardSetupIntent({ stripe, db }, TENANT_A, CUSTOMER_A);
    expect(result).toEqual({ ok: true, clientSecret: 'seti_secret', stripeAccountId: 'acct_a' });
    expect(setupIntents.create).toHaveBeenCalledWith(
      expect.objectContaining({
        customer: 'cus_a',
        usage: 'off_session',
        payment_method_types: ['card'],
        metadata: { kind: 'saved_payment_method', tenant_id: TENANT_A, customer_id: CUSTOMER_A },
      }),
      { stripeAccount: 'acct_a' },
    );
  });

  it('saves a succeeded SetupIntent and refuses another tenant on the same intent', async () => {
    const db = memoryDb({
      cards: [],
      stripeCustomers: {
        [`${TENANT_A}:${CUSTOMER_A}`]: 'cus_a',
        [`${TENANT_B}:${CUSTOMER_A}`]: 'cus_a',
      },
    });
    const pm = paymentMethod({ id: 'pm_new' });
    const setup = {
      id: 'seti_new',
      status: 'succeeded',
      customer: 'cus_a',
      payment_method: pm,
      metadata: { kind: 'saved_payment_method', tenant_id: TENANT_A, customer_id: CUSTOMER_A },
    };
    const stripe = {
      setupIntents: { retrieve: vi.fn(async () => setup) },
      customers: { update: vi.fn(async () => ({})) },
    } as unknown as Stripe;
    const saved = await completeCardSetupIntent(
      { stripe, db },
      { tenantId: TENANT_A, customerId: CUSTOMER_A, setupIntentId: 'seti_new' },
    );
    expect(saved.ok).toBe(true);
    if (saved.ok) {
      expect(saved.card).toMatchObject({ brand: 'visa', last4: '4242', isDefault: true });
    }
    expect(stripe.customers.update).toHaveBeenCalled();

    const rejected = await completeCardSetupIntent(
      { stripe, db },
      { tenantId: TENANT_B, customerId: CUSTOMER_A, setupIntentId: 'seti_new' },
    );
    expect(rejected).toEqual({ ok: false, error: SAVED_CARD_FORBIDDEN });
    expect(db.cards.filter((row) => row.tenantId === TENANT_B)).toHaveLength(0);
  });

  it('lists, sets the default, and detaches a card', async () => {
    const db = memoryDb({
      cards: [
        card({ id: 'card-1', tenantId: TENANT_A, customerId: CUSTOMER_A, isDefault: true }),
        card({
          id: 'card-2',
          tenantId: TENANT_A,
          customerId: CUSTOMER_A,
          stripePaymentMethodId: 'pm_second',
          brand: 'mastercard',
          last4: '4444',
        }),
        card({
          id: 'card-other',
          tenantId: TENANT_B,
          customerId: CUSTOMER_B,
          stripePaymentMethodId: 'pm_other',
          stripeCustomerId: 'cus_b',
        }),
      ],
    });
    const listed = await listSavedCards(db, TENANT_A, CUSTOMER_A);
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.cards.map((row) => row.id)).toEqual(['card-1', 'card-2']);
      expect(listed.cards[0]).toMatchObject({
        last4: '4242',
        isDefault: true,
        brandLabel: 'Visa',
        methodType: 'card',
      });
    }

    const stripe = {
      customers: { update: vi.fn(async () => ({})) },
      paymentMethods: { detach: vi.fn(async () => ({})) },
    } as unknown as Stripe;
    const updated = await setDefaultSavedCard(
      { stripe, db },
      { tenantId: TENANT_A, customerId: CUSTOMER_A, cardId: 'card-2' },
    );
    expect(updated).toEqual({ ok: true });
    expect(db.cards.find((row) => row.id === 'card-2')?.isDefault).toBe(true);
    expect(db.cards.find((row) => row.id === 'card-1')?.isDefault).toBe(false);

    const removed = await removeSavedCard(
      { stripe, db },
      { tenantId: TENANT_A, customerId: CUSTOMER_A, cardId: 'card-2' },
    );
    expect(removed).toEqual({ ok: true });
    expect(stripe.paymentMethods.detach).toHaveBeenCalledWith(
      'pm_second',
      {},
      { stripeAccount: 'acct_a' },
    );
    expect(db.cards.find((row) => row.id === 'card-2')).toBeUndefined();
    expect(db.cards.find((row) => row.id === 'card-1')?.isDefault).toBe(true);
    expect(db.cards.find((row) => row.id === 'card-other')).toBeTruthy();
  });

  it('syncs Stripe cards and drops a method that belongs to another customer', async () => {
    const db = memoryDb({
      cards: [
        card({
          id: 'stale',
          tenantId: TENANT_A,
          customerId: CUSTOMER_A,
          stripePaymentMethodId: 'pm_stale',
        }),
      ],
    });
    const stripe = {
      paymentMethods: {
        list: vi.fn(async (params: { type?: string }) => ({
          data:
            params.type === 'us_bank_account'
              ? []
              : [
                  paymentMethod({ id: 'pm_live' }),
                  paymentMethod({ id: 'pm_foreign', customer: 'cus_other' }),
                ],
          has_more: false,
        })),
      },
      customers: {
        retrieve: vi.fn(async () => ({
          id: 'cus_a',
          deleted: false,
          invoice_settings: { default_payment_method: 'pm_live' },
        })),
      },
    } as unknown as Stripe;
    const synced = await syncSavedCards({ stripe, db }, TENANT_A, CUSTOMER_A);
    expect(synced.ok).toBe(true);
    if (synced.ok) {
      expect(synced.cards.map((row) => row.last4)).toEqual(['4242']);
      expect(synced.cards[0]?.isDefault).toBe(true);
    }
    expect(db.cards.some((row) => row.stripePaymentMethodId === 'pm_stale')).toBe(false);
    expect(db.cards.some((row) => row.stripePaymentMethodId === 'pm_foreign')).toBe(false);
  });

  it('charges an open invoice with the saved card and ignores a second record of the same intent', async () => {
    const db = memoryDb({
      cards: [card({ id: 'card-1', tenantId: TENANT_A, customerId: CUSTOMER_A, isDefault: true })],
    });
    const create = vi.fn(async () => succeededIntent());
    const stripe = { paymentIntents: { create, retrieve: vi.fn() } } as unknown as Stripe;
    const charged = await chargeInvoiceWithSavedCard(
      { stripe, db },
      {
        tenantId: TENANT_A,
        customerId: CUSTOMER_A,
        invoiceId: 'inv-a',
        cardId: 'card-1',
        customerPresent: true,
      },
    );
    expect(charged).toEqual({ ok: true });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 5000,
        customer: 'cus_a',
        payment_method: 'pm_card',
        confirm: true,
        off_session: false,
        payment_method_types: ['card'],
      }),
      expect.objectContaining({ stripeAccount: 'acct_a' }),
    );
    expect(db.payments).toHaveLength(1);
    expect(db.payments[0]?.notes).toBe('Saved card Visa •••• 4242');
    expect(db.receipts).toBe(1);

    const again = await finalizeSavedCardPayment(
      {
        stripe: {
          paymentIntents: { retrieve: vi.fn(async () => succeededIntent()) },
        } as unknown as Stripe,
        db,
      },
      {
        tenantId: TENANT_A,
        customerId: CUSTOMER_A,
        invoiceId: 'inv-a',
        paymentIntentId: 'pi_saved',
      },
    );
    expect(again).toEqual({ ok: true });
    expect(db.payments).toHaveLength(1);
    expect(db.receipts).toBe(1);
  });

  it('does not charge when the card or invoice belongs to someone else', async () => {
    const db = memoryDb({
      cards: [
        card({ id: 'card-a', tenantId: TENANT_A, customerId: CUSTOMER_A }),
        card({
          id: 'card-b',
          tenantId: TENANT_B,
          customerId: CUSTOMER_B,
          stripePaymentMethodId: 'pm_b',
          stripeCustomerId: 'cus_b',
        }),
      ],
      invoices: [invoice(), invoice({ id: 'inv-b', tenantId: TENANT_B, customerId: CUSTOMER_B })],
      stripeCustomers: {
        [`${TENANT_A}:${CUSTOMER_A}`]: 'cus_a',
        [`${TENANT_B}:${CUSTOMER_B}`]: 'cus_b',
      },
    });
    db.getCard = async () => ({ ok: true, value: db.cards[1]! });
    const create = vi.fn();
    const stripe = { paymentIntents: { create } } as unknown as Stripe;
    const crossTenant = await chargeInvoiceWithSavedCard(
      { stripe, db },
      {
        tenantId: TENANT_A,
        customerId: CUSTOMER_A,
        invoiceId: 'inv-a',
        cardId: 'card-b',
        customerPresent: false,
      },
    );
    expect(crossTenant).toEqual({ ok: false, error: 'That payment method was not found.' });

    db.getCard = async (tenantId, customerId, cardId) => {
      const row = db.cards.find((item) => item.id === cardId) ?? null;
      return { ok: true, value: row };
    };
    const crossCustomer = await chargeInvoiceWithSavedCard(
      { stripe, db },
      {
        tenantId: TENANT_A,
        customerId: CUSTOMER_B,
        invoiceId: 'inv-a',
        cardId: 'card-a',
        customerPresent: false,
      },
    );
    expect(crossCustomer).toEqual({ ok: false, error: SAVED_CARD_FORBIDDEN });
    expect(create).not.toHaveBeenCalled();
    expect(db.payments).toHaveLength(0);
  });

  it('asks the customer to confirm when the bank requires authentication', async () => {
    const db = memoryDb({
      cards: [card({ id: 'card-1', tenantId: TENANT_A, customerId: CUSTOMER_A })],
    });
    const actionIntent = succeededIntent({
      status: 'requires_action',
      client_secret: 'pi_secret_action',
    });
    const stripe = {
      paymentIntents: {
        create: vi.fn(async () => {
          const error = new Error('authentication') as Error & {
            code: string;
            payment_intent: Stripe.PaymentIntent;
          };
          error.code = 'authentication_required';
          error.payment_intent = actionIntent;
          throw error;
        }),
        cancel: vi.fn(async () => ({})),
      },
    } as unknown as Stripe;
    const customer = await chargeInvoiceWithSavedCard(
      { stripe, db },
      {
        tenantId: TENANT_A,
        customerId: CUSTOMER_A,
        invoiceId: 'inv-a',
        cardId: 'card-1',
        customerPresent: true,
      },
    );
    expect(customer).toMatchObject({
      ok: false,
      requiresAction: true,
      clientSecret: 'pi_secret_action',
      paymentIntentId: 'pi_saved',
    });
    expect(db.attempts.filter((row) => row.status === 'open')).toHaveLength(1);
    expect(db.payments).toHaveLength(0);
  });

  it('rejects a void invoice, a paid invoice, and a second card while a charge is open', async () => {
    const db = memoryDb({
      cards: [
        card({ id: 'card-1', tenantId: TENANT_A, customerId: CUSTOMER_A }),
        card({
          id: 'card-2',
          tenantId: TENANT_A,
          customerId: CUSTOMER_A,
          stripePaymentMethodId: 'pm_second',
          last4: '4444',
        }),
      ],
      invoices: [
        invoice({ id: 'inv-void', status: 'void' }),
        invoice({ id: 'inv-paid', amountPaidCents: 5000 }),
        invoice({ id: 'inv-open' }),
      ],
    });
    const create = vi.fn(async () =>
      succeededIntent({ id: 'pi_open', status: 'requires_action', client_secret: 'secret_open' }),
    );
    const stripe = { paymentIntents: { create, cancel: vi.fn() } } as unknown as Stripe;
    const voided = await chargeInvoiceWithSavedCard(
      { stripe, db },
      {
        tenantId: TENANT_A,
        customerId: CUSTOMER_A,
        invoiceId: 'inv-void',
        cardId: 'card-1',
        customerPresent: true,
      },
    );
    const paid = await chargeInvoiceWithSavedCard(
      { stripe, db },
      {
        tenantId: TENANT_A,
        customerId: CUSTOMER_A,
        invoiceId: 'inv-paid',
        cardId: 'card-1',
        customerPresent: true,
      },
    );
    expect(voided).toEqual({ ok: false, error: 'Invoice not found.' });
    expect(paid).toEqual({ ok: false, error: 'Invoice is already paid.' });

    const first = await chargeInvoiceWithSavedCard(
      { stripe, db },
      {
        tenantId: TENANT_A,
        customerId: CUSTOMER_A,
        invoiceId: 'inv-open',
        cardId: 'card-1',
        customerPresent: true,
      },
    );
    expect(first).toMatchObject({ ok: false, requiresAction: true });
    const secondCard = await chargeInvoiceWithSavedCard(
      { stripe, db },
      {
        tenantId: TENANT_A,
        customerId: CUSTOMER_A,
        invoiceId: 'inv-open',
        cardId: 'card-2',
        customerPresent: true,
      },
    );
    expect(secondCard).toEqual({ ok: false, error: INVOICE_PAYMENT_IN_PROGRESS });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('saves a US bank account and refuses another tenant on the same setup', async () => {
    const db = memoryDb({
      cards: [],
      stripeCustomers: {
        [`${TENANT_A}:${CUSTOMER_A}`]: 'cus_a',
        [`${TENANT_B}:${CUSTOMER_A}`]: 'cus_a',
      },
    });
    const setupIntents = {
      create: vi.fn(async () => ({ id: 'seti_bank', client_secret: 'seti_bank_secret' })),
      retrieve: vi.fn(),
    };
    const stripe = {
      setupIntents,
      customers: { create: vi.fn(), update: vi.fn(async () => ({})) },
    } as unknown as Stripe;
    const started = await createBankSetupIntent({ stripe, db }, TENANT_A, CUSTOMER_A);
    expect(started).toEqual({
      ok: true,
      clientSecret: 'seti_bank_secret',
      stripeAccountId: 'acct_a',
    });
    expect(setupIntents.create).toHaveBeenCalledWith(
      expect.objectContaining({
        customer: 'cus_a',
        payment_method_types: ['us_bank_account'],
        usage: 'off_session',
      }),
      { stripeAccount: 'acct_a' },
    );

    const bank = {
      object: 'payment_method',
      id: 'pm_bank',
      type: 'us_bank_account',
      customer: 'cus_a',
      us_bank_account: { bank_name: 'Test Bank', last4: '6789', account_type: 'checking' },
    } as Stripe.PaymentMethod;
    expect(displayFromBankAccount(bank)).toMatchObject({
      methodType: 'us_bank_account',
      last4: '6789',
      bankName: 'Test Bank',
    });
    setupIntents.retrieve = vi.fn(async () => ({
      id: 'seti_bank',
      status: 'succeeded',
      customer: 'cus_a',
      payment_method: bank,
      metadata: { kind: 'saved_payment_method', tenant_id: TENANT_A, customer_id: CUSTOMER_A },
    }));
    const saved = await completeCardSetupIntent(
      { stripe, db },
      { tenantId: TENANT_A, customerId: CUSTOMER_A, setupIntentId: 'seti_bank' },
    );
    expect(saved.ok).toBe(true);
    if (saved.ok) {
      expect(saved.card).toMatchObject({
        methodType: 'us_bank_account',
        last4: '6789',
        brandLabel: 'Test Bank',
        isDefault: true,
      });
    }
    const rejected = await completeCardSetupIntent(
      { stripe, db },
      { tenantId: TENANT_B, customerId: CUSTOMER_A, setupIntentId: 'seti_bank' },
    );
    expect(rejected).toEqual({ ok: false, error: SAVED_CARD_FORBIDDEN });
    expect(db.cards.filter((row) => row.tenantId === TENANT_B)).toHaveLength(0);
  });

  it('does not save a bank account that is still waiting on microdeposits', async () => {
    const db = memoryDb({ cards: [] });
    const stripe = {
      setupIntents: {
        retrieve: vi.fn(async () => ({
          id: 'seti_pending',
          status: 'requires_action',
          customer: 'cus_a',
          payment_method: 'pm_bank',
          metadata: { kind: 'saved_payment_method', tenant_id: TENANT_A, customer_id: CUSTOMER_A },
        })),
      },
    } as unknown as Stripe;
    const pending = await completeCardSetupIntent(
      { stripe, db },
      { tenantId: TENANT_A, customerId: CUSTOMER_A, setupIntentId: 'seti_pending' },
    );
    expect(pending.ok).toBe(false);
    if (!pending.ok) expect(pending.error).toMatch(/verification/);
    expect(db.cards).toHaveLength(0);
  });

  it('charges a saved bank account and leaves the invoice open while ACH is processing', async () => {
    const db = memoryDb({
      cards: [
        card({
          id: 'bank-1',
          tenantId: TENANT_A,
          customerId: CUSTOMER_A,
          stripePaymentMethodId: 'pm_bank',
          methodType: 'us_bank_account',
          brand: 'ach',
          last4: '6789',
          expMonth: null,
          expYear: null,
          bankName: 'Test Bank',
          accountType: 'checking',
          isDefault: true,
        }),
      ],
    });
    const create = vi.fn(async () =>
      succeededIntent({
        id: 'pi_ach',
        status: 'processing',
        payment_method: 'pm_bank',
        amount_received: 0,
      }),
    );
    const processingIntent = succeededIntent({
      id: 'pi_ach',
      status: 'processing',
      payment_method: 'pm_bank',
      amount_received: 0,
    });
    const retrieve = vi.fn(async () => processingIntent);
    const stripe = { paymentIntents: { create, retrieve } } as unknown as Stripe;
    const charged = await chargeInvoiceWithSavedCard(
      { stripe, db },
      {
        tenantId: TENANT_A,
        customerId: CUSTOMER_A,
        invoiceId: 'inv-a',
        cardId: 'bank-1',
        customerPresent: true,
      },
    );
    expect(charged).toEqual({ ok: true, processing: true });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        payment_method: 'pm_bank',
        payment_method_types: ['us_bank_account'],
        confirm: true,
      }),
      expect.objectContaining({ stripeAccount: 'acct_a' }),
    );
    expect(db.payments).toHaveLength(0);
    expect(db.attempts.filter((row) => row.status === 'open')).toHaveLength(1);

    const again = await chargeInvoiceWithSavedCard(
      { stripe, db },
      {
        tenantId: TENANT_A,
        customerId: CUSTOMER_A,
        invoiceId: 'inv-a',
        cardId: 'bank-1',
        customerPresent: true,
      },
    );
    expect(again).toEqual({ ok: true, processing: true });
    expect(create).toHaveBeenCalledTimes(1);
    expect(retrieve).toHaveBeenCalledWith(
      'pi_ach',
      { expand: ['latest_charge.balance_transaction'] },
      { stripeAccount: 'acct_a' },
    );
    expect(db.payments).toHaveLength(0);
  });

  it('retrieves a stored processing payment intent on a reused attempt and does not create another', async () => {
    const db = memoryDb({
      cards: [
        card({
          id: 'bank-1',
          tenantId: TENANT_A,
          customerId: CUSTOMER_A,
          stripePaymentMethodId: 'pm_bank',
          methodType: 'us_bank_account',
          brand: 'ach',
          last4: '6789',
          expMonth: null,
          expYear: null,
          bankName: 'Test Bank',
          accountType: 'checking',
          isDefault: true,
        }),
      ],
    });
    const processingIntent = succeededIntent({
      id: 'pi_ach',
      status: 'processing',
      payment_method: 'pm_bank',
      amount_received: 0,
    });
    const create = vi.fn(async () => processingIntent);
    const retrieve = vi.fn(async () => processingIntent);
    const stripe = { paymentIntents: { create, retrieve } } as unknown as Stripe;
    const first = await chargeInvoiceWithSavedCard(
      { stripe, db },
      {
        tenantId: TENANT_A,
        customerId: CUSTOMER_A,
        invoiceId: 'inv-a',
        cardId: 'bank-1',
        customerPresent: true,
      },
    );
    expect(first).toEqual({ ok: true, processing: true });
    expect(db.attempts[0]?.stripePaymentIntentId).toBe('pi_ach');

    const reused = await chargeInvoiceWithSavedCard(
      { stripe, db },
      {
        tenantId: TENANT_A,
        customerId: CUSTOMER_A,
        invoiceId: 'inv-a',
        cardId: 'bank-1',
        customerPresent: true,
      },
    );
    expect(reused).toEqual({ ok: true, processing: true });
    expect(create).toHaveBeenCalledTimes(1);
    expect(retrieve).toHaveBeenCalledTimes(1);
    expect(retrieve).toHaveBeenCalledWith(
      'pi_ach',
      { expand: ['latest_charge.balance_transaction'] },
      { stripeAccount: 'acct_a' },
    );
    expect(db.payments).toHaveLength(0);
    expect(db.attempts.filter((row) => row.status === 'open')).toHaveLength(1);
  });

  it('does not charge a succeeded card again when the open attempt already stored that payment intent', async () => {
    const db = memoryDb({
      cards: [card({ id: 'card-1', tenantId: TENANT_A, customerId: CUSTOMER_A, isDefault: true })],
    });
    const intent = succeededIntent();
    const create = vi.fn(async () => intent);
    const retrieve = vi.fn(async () => intent);
    const stripe = { paymentIntents: { create, retrieve } } as unknown as Stripe;
    const first = await chargeInvoiceWithSavedCard(
      { stripe, db },
      {
        tenantId: TENANT_A,
        customerId: CUSTOMER_A,
        invoiceId: 'inv-a',
        cardId: 'card-1',
        customerPresent: true,
      },
    );
    expect(first).toEqual({ ok: true });
    expect(create).toHaveBeenCalledTimes(1);
    expect(db.payments).toHaveLength(1);

    db.attempts[0]!.status = 'open';
    db.attempts[0]!.stripePaymentIntentId = 'pi_saved';
    const again = await chargeInvoiceWithSavedCard(
      { stripe, db },
      {
        tenantId: TENANT_A,
        customerId: CUSTOMER_A,
        invoiceId: 'inv-a',
        cardId: 'card-1',
        customerPresent: true,
      },
    );
    expect(again).toEqual({ ok: true });
    expect(create).toHaveBeenCalledTimes(1);
    expect(retrieve).toHaveBeenCalledWith(
      'pi_saved',
      { expand: ['latest_charge.balance_transaction'] },
      { stripeAccount: 'acct_a' },
    );
    expect(db.payments).toHaveLength(1);
  });

  it('records a succeeded ACH charge once and keeps the same payment intent from charging twice', async () => {
    const db = memoryDb({
      cards: [
        card({
          id: 'bank-1',
          tenantId: TENANT_A,
          customerId: CUSTOMER_A,
          stripePaymentMethodId: 'pm_bank',
          methodType: 'us_bank_account',
          brand: 'ach',
          last4: '6789',
          expMonth: null,
          expYear: null,
          bankName: 'Test Bank',
          accountType: 'checking',
        }),
      ],
    });
    const intent = succeededIntent({
      id: 'pi_achdone',
      payment_method: 'pm_bank',
    });
    const stripe = {
      paymentIntents: { create: vi.fn(async () => intent), retrieve: vi.fn(async () => intent) },
    } as unknown as Stripe;
    const charged = await chargeInvoiceWithSavedCard(
      { stripe, db },
      {
        tenantId: TENANT_A,
        customerId: CUSTOMER_A,
        invoiceId: 'inv-a',
        cardId: 'bank-1',
        customerPresent: false,
      },
    );
    expect(charged).toEqual({ ok: true });
    expect(db.payments).toHaveLength(1);
    expect(db.payments[0]?.notes).toBe('Saved bank account Test Bank •••• 6789');
    const again = await finalizeSavedCardPayment(
      { stripe, db },
      {
        tenantId: TENANT_A,
        customerId: CUSTOMER_A,
        invoiceId: 'inv-a',
        paymentIntentId: 'pi_achdone',
      },
    );
    expect(again).toEqual({ ok: true });
    expect(db.payments).toHaveLength(1);
  });

  it('refuses a bank charge when the invoice is not in US dollars', async () => {
    const db = memoryDb({
      cards: [
        card({
          id: 'bank-1',
          tenantId: TENANT_A,
          customerId: CUSTOMER_A,
          stripePaymentMethodId: 'pm_bank',
          methodType: 'us_bank_account',
          brand: 'ach',
          last4: '6789',
          expMonth: null,
          expYear: null,
          bankName: 'Test Bank',
          accountType: 'checking',
        }),
      ],
      invoices: [invoice({ currency: 'cad' })],
    });
    const create = vi.fn();
    const stripe = { paymentIntents: { create } } as unknown as Stripe;
    const charged = await chargeInvoiceWithSavedCard(
      { stripe, db },
      {
        tenantId: TENANT_A,
        customerId: CUSTOMER_A,
        invoiceId: 'inv-a',
        cardId: 'bank-1',
        customerPresent: true,
      },
    );
    expect(charged).toEqual({
      ok: false,
      error: 'A bank account can pay a US dollar invoice only.',
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('uses a new idempotency key after an office decline when the customer pays on session', async () => {
    const db = memoryDb({
      cards: [card({ id: 'card-1', tenantId: TENANT_A, customerId: CUSTOMER_A })],
    });
    const keys: string[] = [];
    const stripe = {
      paymentIntents: {
        create: vi.fn(async (_params: unknown, options: { idempotencyKey?: string }) => {
          keys.push(options.idempotencyKey ?? '');
          if (keys.length === 1) {
            const error = new Error('authentication') as Error & {
              code: string;
              payment_intent: Stripe.PaymentIntent;
            };
            error.code = 'authentication_required';
            error.payment_intent = succeededIntent({
              id: 'pi_office',
              status: 'requires_action',
              client_secret: 'secret_office',
            });
            throw error;
          }
          return succeededIntent({ id: 'pi_customer' });
        }),
        cancel: vi.fn(async () => ({})),
      },
    } as unknown as Stripe;
    const office = await chargeInvoiceWithSavedCard(
      { stripe, db },
      {
        tenantId: TENANT_A,
        customerId: CUSTOMER_A,
        invoiceId: 'inv-a',
        cardId: 'card-1',
        customerPresent: false,
      },
    );
    expect(office).toEqual({
      ok: false,
      error: 'This card needs the customer to approve the charge.',
    });
    const customer = await chargeInvoiceWithSavedCard(
      { stripe, db },
      {
        tenantId: TENANT_A,
        customerId: CUSTOMER_A,
        invoiceId: 'inv-a',
        cardId: 'card-1',
        customerPresent: true,
      },
    );
    expect(customer).toEqual({ ok: true });
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
    expect(keys[0]?.startsWith('card-attempt:')).toBe(true);
    expect(stripe.paymentIntents.create).toHaveBeenCalledWith(
      expect.objectContaining({ off_session: true }),
      expect.objectContaining({ idempotencyKey: keys[0] }),
    );
    expect(stripe.paymentIntents.create).toHaveBeenCalledWith(
      expect.objectContaining({ off_session: false }),
      expect.objectContaining({ idempotencyKey: keys[1] }),
    );
  });
});
