import { describe, expect, it } from 'vitest';
import {
  evaluateFoundingCardLimits,
  evaluateInvoiceBurst,
  foundingFreeMonthCardsApply,
  FOUNDING_CARD_DAY_CENTS,
  FOUNDING_CARD_MAX_CENTS,
  FOUNDING_CARD_MIN_CENTS,
  FOUNDING_CARD_MONTH_CENTS,
} from '@/lib/billing/foundingCardLimits';
import { evaluateConnectOnlinePaymentsGate } from '@/lib/billing/requireConnect';

const base = {
  state: 'enabled' as const,
  verified: true,
  amountCents: 17600,
  dayCount: 0,
  dayCents: 0,
  monthCount: 0,
  monthCents: 0,
  invoiceFailures: 0,
  ipFailures: 0,
  workspaceFailures: 0,
  sessionCount: 0,
};

describe('founding card limit boundaries', () => {
  it('allows the $20 minimum and refuses one cent below', () => {
    expect(evaluateFoundingCardLimits({ ...base, amountCents: FOUNDING_CARD_MIN_CENTS }).ok).toBe(
      true,
    );
    expect(
      evaluateFoundingCardLimits({ ...base, amountCents: FOUNDING_CARD_MIN_CENTS - 1 }),
    ).toEqual({ ok: false, reason: 'amount_low' });
  });

  it('allows the $500 maximum and refuses one cent above', () => {
    expect(evaluateFoundingCardLimits({ ...base, amountCents: FOUNDING_CARD_MAX_CENTS }).ok).toBe(
      true,
    );
    expect(
      evaluateFoundingCardLimits({ ...base, amountCents: FOUNDING_CARD_MAX_CENTS + 1 }),
    ).toEqual({ ok: false, reason: 'amount_high' });
  });

  it('allows a sixth payment and $1,000 in a day, then refuses the next', () => {
    expect(
      evaluateFoundingCardLimits({
        ...base,
        dayCount: 5,
        dayCents: FOUNDING_CARD_DAY_CENTS - 17600,
        amountCents: 17600,
      }).ok,
    ).toBe(true);
    expect(evaluateFoundingCardLimits({ ...base, dayCount: 6 }).ok).toBe(false);
    expect(
      evaluateFoundingCardLimits({
        ...base,
        dayCents: FOUNDING_CARD_DAY_CENTS,
        amountCents: 2000,
      }),
    ).toEqual({ ok: false, reason: 'daily_cap' });
  });

  it('allows $1,500 and 24 payments in the free month, then refuses the next', () => {
    expect(
      evaluateFoundingCardLimits({
        ...base,
        monthCount: 23,
        monthCents: FOUNDING_CARD_MONTH_CENTS - 2000,
        amountCents: 2000,
      }).ok,
    ).toBe(true);
    expect(evaluateFoundingCardLimits({ ...base, monthCount: 24 })).toEqual({
      ok: false,
      reason: 'month_cap',
    });
    expect(
      evaluateFoundingCardLimits({
        ...base,
        monthCents: FOUNDING_CARD_MONTH_CENTS,
        amountCents: 2000,
      }),
    ).toEqual({ ok: false, reason: 'month_cap' });
  });

  it('locks an invoice at 3 failures, an IP at 4, and a workspace at 5', () => {
    expect(evaluateFoundingCardLimits({ ...base, invoiceFailures: 2 }).ok).toBe(true);
    expect(evaluateFoundingCardLimits({ ...base, invoiceFailures: 3 })).toEqual({
      ok: false,
      reason: 'invoice_locked',
    });
    expect(evaluateFoundingCardLimits({ ...base, ipFailures: 3 }).ok).toBe(true);
    expect(evaluateFoundingCardLimits({ ...base, ipFailures: 4 })).toEqual({
      ok: false,
      reason: 'ip_blocked',
    });
    expect(evaluateFoundingCardLimits({ ...base, workspaceFailures: 4 }).ok).toBe(true);
    expect(evaluateFoundingCardLimits({ ...base, workspaceFailures: 5 })).toEqual({
      ok: false,
      reason: 'workspace_paused',
    });
  });

  it('alerts at 10 invoices an hour or 20 a day and pauses at 40 a day', () => {
    expect(evaluateInvoiceBurst({ hour: 9, day: 19 })).toEqual({
      alertHour: false,
      alertDay: false,
      pause: false,
    });
    expect(evaluateInvoiceBurst({ hour: 10, day: 10 }).alertHour).toBe(true);
    expect(evaluateInvoiceBurst({ hour: 10, day: 20 }).alertDay).toBe(true);
    expect(evaluateInvoiceBurst({ hour: 10, day: 40 }).pause).toBe(true);
  });

  it('keeps founding cards off, paused, or unverified blocked', () => {
    expect(evaluateFoundingCardLimits({ ...base, state: 'off' })).toEqual({
      ok: false,
      reason: 'off',
    });
    expect(evaluateFoundingCardLimits({ ...base, state: 'paused' })).toEqual({
      ok: false,
      reason: 'paused',
    });
    expect(evaluateFoundingCardLimits({ ...base, verified: false })).toEqual({
      ok: false,
      reason: 'unverified',
    });
  });
});

describe('founding Connect gate', () => {
  it('still blocks a regular trial', () => {
    const result = evaluateConnectOnlinePaymentsGate({
      billingStatus: 'trialing',
      connectStatus: 'complete',
    });
    expect(result.ok).toBe(false);
  });

  it('lets an approved founding workspace through while trialing', () => {
    const result = evaluateConnectOnlinePaymentsGate({
      billingStatus: 'trialing',
      connectStatus: 'complete',
      foundingCardsAllowed: true,
    });
    expect(result).toEqual({ ok: true, status: 'complete' });
  });

  it('blocks a paused founding workspace', () => {
    const result = evaluateConnectOnlinePaymentsGate({
      billingStatus: 'trialing',
      connectStatus: 'complete',
      foundingCardsAllowed: true,
      foundingCardsPaused: true,
    });
    expect(result.ok).toBe(false);
  });

  it('lets the existing freeze win over an approved founding workspace', () => {
    const result = evaluateConnectOnlinePaymentsGate({
      billingStatus: 'trialing',
      connectStatus: 'complete',
      foundingCardsAllowed: true,
      connectChargesFrozen: true,
    });
    expect(result.ok).toBe(false);
  });

  it('treats the free month as over after first payment or free-end', () => {
    expect(
      foundingFreeMonthCardsApply({
        marked: true,
        firstPaidAt: null,
        freeEndsAt: '2027-02-01T00:00:00.000Z',
        now: new Date('2027-01-15T00:00:00.000Z'),
      }),
    ).toBe(true);
    expect(
      foundingFreeMonthCardsApply({
        marked: true,
        firstPaidAt: '2027-01-20T00:00:00.000Z',
        freeEndsAt: '2027-02-01T00:00:00.000Z',
        now: new Date('2027-01-21T00:00:00.000Z'),
      }),
    ).toBe(false);
  });
});
