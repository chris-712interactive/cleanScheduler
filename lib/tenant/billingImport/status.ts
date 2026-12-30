import type { BillingImportKind, BillingImportSource } from '@/lib/tenant/billingImport/types';

export type QuoteStatusDecision =
  | { action: 'import'; status: 'draft' | 'sent'; unchecked?: boolean; reason?: string }
  | { action: 'skip'; reason: string };

export type InvoiceStatusDecision =
  { action: 'import'; unchecked?: boolean; reason?: string } | { action: 'skip'; reason: string };

function norm(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/[_-]+/g, ' ');
}

/** Housecall Pro stores Finished as a timestamp on completed jobs. */
function housecallFinishedTimestamp(raw: string | null | undefined): boolean {
  const value = (raw ?? '').trim();
  if (!value) return false;
  const flag = value.toLowerCase();
  if (flag === 'true' || flag === 'yes' || flag === '1') return false;
  if (flag === 'false' || flag === 'no' || flag === '0') return false;
  if (/^\d+(\.\d+)?$/.test(value)) return false;
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return false;
  const year = new Date(parsed).getUTCFullYear();
  return year >= 1990 && year <= 2100;
}

export function decideQuoteStatus(params: {
  source: BillingImportSource;
  statusRaw: string;
  validUntil: string | null;
  includeDraftQuotes: boolean;
  saveAsDrafts: boolean;
  now?: Date;
}): QuoteStatusDecision {
  const status = norm(params.statusRaw);
  const now = params.now ?? new Date();
  if (params.validUntil && new Date(params.validUntil).getTime() < now.getTime()) {
    return { action: 'skip', reason: 'This quote is past its expiry date.' };
  }
  if (!status) return { action: 'skip', reason: 'Status is missing.' };

  if (status === 'changes requested' || status === 'change requested') {
    return {
      action: 'import',
      status: 'draft',
      unchecked: true,
      reason: 'Changes requested quotes import as drafts and stay unchecked until you choose them.',
    };
  }
  if (status === 'draft') {
    if (!params.includeDraftQuotes) {
      return { action: 'skip', reason: 'Draft quotes are skipped unless you include them.' };
    }
    return { action: 'import', status: 'draft' };
  }
  if (
    [
      'approved',
      'converted',
      'declined',
      'archived',
      'expired',
      'accepted',
      'won',
      'lost',
    ].includes(status)
  ) {
    return { action: 'skip', reason: `Quotes with status ${params.statusRaw} are not imported.` };
  }

  const sentLike = ['sent', 'open', 'awaiting response', 'awaiting', 'pending', 'viewed'].includes(
    status,
  );
  if (!sentLike) {
    return { action: 'skip', reason: `Status ${params.statusRaw} is not recognized.` };
  }
  if (params.saveAsDrafts) return { action: 'import', status: 'draft' };
  return { action: 'import', status: 'sent' };
}

export function decideInvoiceStatus(params: {
  source: BillingImportSource;
  statusRaw: string;
  jobStatus: string | null;
  finished: string | null;
  paymentStatus: string | null;
  invoiceSent: string | null;
  remainingCents: number | null;
}): InvoiceStatusDecision {
  const status = norm(params.statusRaw);
  const job = norm(params.jobStatus);
  const payment = norm(params.paymentStatus);
  const finished = norm(params.finished);

  if (payment.includes('pending')) {
    return { action: 'skip', reason: 'Housecall Pro invoices with a pending payment are skipped.' };
  }
  if (['paid', 'void', 'canceled', 'cancelled', 'draft', 'closed'].includes(status)) {
    return { action: 'skip', reason: `Invoices with status ${params.statusRaw} are not imported.` };
  }
  if (params.remainingCents != null && params.remainingCents <= 0) {
    return { action: 'skip', reason: 'Zero-balance invoices are not imported.' };
  }

  if (params.source === 'housecall') {
    const finishedFlagOff = finished === 'false' || finished === 'no' || finished === '0';
    const finishedTimestamp = housecallFinishedTimestamp(params.finished);
    const finishedOk =
      !finishedFlagOff &&
      (finished === 'true' ||
        finished === 'yes' ||
        finished === '1' ||
        finishedTimestamp ||
        job === 'done' ||
        status === 'done' ||
        job.includes('complete') ||
        job.includes('finished') ||
        status.includes('complete'));
    if (!finishedOk) {
      return {
        action: 'skip',
        reason: 'Only finished Housecall Pro jobs with a remaining balance are imported.',
      };
    }
    if (!params.invoiceSent) {
      return {
        action: 'import',
        unchecked: true,
        reason:
          'This Housecall Pro job has no Invoice Sent value. Uncheck it if the customer should not see it.',
      };
    }
  }

  if (
    !status ||
    [
      'open',
      'unpaid',
      'partial',
      'partially paid',
      'overdue',
      'past due',
      'awaiting payment',
      'sent',
      'complete',
      'completed',
      'finished',
    ].includes(status) ||
    params.source === 'housecall'
  ) {
    return { action: 'import' };
  }
  return { action: 'skip', reason: `Status ${params.statusRaw} is not recognized.` };
}

export function invoiceAmounts(params: {
  totalCents: number;
  balanceCents: number | null;
  paidCents: number | null;
}): { ok: true; remainingCents: number; paidCents: number } | { ok: false; reason: string } {
  if (params.balanceCents == null && params.paidCents == null) {
    return { ok: false, reason: 'Map a remaining balance or a previous paid amount.' };
  }
  const remaining = params.balanceCents ?? Math.max(0, params.totalCents - (params.paidCents ?? 0));
  const paid = params.paidCents ?? params.totalCents - remaining;
  if (remaining < 0 || paid < 0) {
    return { ok: false, reason: 'Amounts cannot be negative.' };
  }
  if (remaining > params.totalCents) {
    return { ok: false, reason: 'The remaining balance is higher than the total.' };
  }
  if (params.balanceCents != null && params.paidCents != null) {
    if (params.balanceCents + params.paidCents !== params.totalCents) {
      return {
        ok: false,
        reason: 'The remaining balance and previous payments do not add up to the total.',
      };
    }
  }
  if (paid !== params.totalCents - remaining) {
    return { ok: false, reason: 'The remaining balance and previous payments do not agree.' };
  }
  if (remaining === 0) {
    return { ok: false, reason: 'Zero-balance invoices are not imported.' };
  }
  return { ok: true, remainingCents: remaining, paidCents: paid };
}

export function invoiceLineItems(params: {
  title: string;
  totalCents: number;
  taxCents: number | null;
  discountCents: number | null;
}): Array<{ label: string; amountCents: number; kind: 'base' | 'discount' | 'tax' }> {
  const tax = params.taxCents ?? 0;
  const discount = params.discountCents ?? 0;
  const base = params.totalCents + discount - tax;
  if (tax > 0 || discount > 0) {
    if (base > 0 && base - discount + tax === params.totalCents) {
      const lines: Array<{
        label: string;
        amountCents: number;
        kind: 'base' | 'discount' | 'tax';
      }> = [{ label: params.title || 'Imported invoice', amountCents: base, kind: 'base' }];
      if (discount > 0) lines.push({ label: 'Discount', amountCents: -discount, kind: 'discount' });
      if (tax > 0) lines.push({ label: 'Tax', amountCents: tax, kind: 'tax' });
      return lines;
    }
  }
  return [
    { label: params.title || 'Imported invoice', amountCents: params.totalCents, kind: 'base' },
  ];
}

export function kindLabel(kind: BillingImportKind): string {
  return kind === 'quote' ? 'quote' : 'invoice';
}
