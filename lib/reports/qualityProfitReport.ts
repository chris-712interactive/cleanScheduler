export type QualityKind = 'complaint' | 'reclean';

export type QualityQuote = {
  customerId: string;
  status: 'draft' | 'sent' | 'accepted' | 'declined' | 'expired';
};

export type QualityPayment = {
  invoiceId: string;
  amountCents: number;
  chargeId: string | null;
};

export type QualityInvoice = {
  id: string;
  customerId: string;
  visitId: string | null;
};

export type QualityEvent = {
  customerId: string;
  cleanerUserId: string | null;
  kind: QualityKind;
};

export type QualityRefund = {
  amountCents: number;
  chargeId: string | null;
};

export type QualityAssignee = {
  visitId: string;
  userId: string;
};

export type QualityRating = {
  visitId: string;
  customerId: string;
  rating: number;
  comment: string | null;
  createdAt: string;
};

export type QualityReportInput = {
  quotes: QualityQuote[];
  payments: QualityPayment[];
  invoices: QualityInvoice[];
  events: QualityEvent[];
  refunds: QualityRefund[];
  assignees: QualityAssignee[];
  customerNames: Record<string, string>;
  cleanerNames: Record<string, string>;
  ratings?: QualityRating[];
  lowScoreThreshold?: number;
};

export type QualityBreakdownRow = {
  id: string;
  label: string;
  revenueCents: number;
  refundCents: number;
  quotesSent: number;
  quotesAccepted: number;
  closeRate: number | null;
  complaints: number;
  recleans: number;
  ratingCount: number;
  ratingAverage: number | null;
};

export type QualityReport = {
  revenueCents: number;
  refundCents: number;
  quotesSent: number;
  quotesAccepted: number;
  closeRate: number | null;
  complaints: number;
  recleans: number;
  ratingCount: number;
  ratingAverage: number | null;
  clients: QualityBreakdownRow[];
  cleaners: QualityBreakdownRow[];
  lowRatings: {
    visitId: string;
    customerLabel: string;
    rating: number;
    comment: string | null;
    createdAt: string;
  }[];
};

export function qualityCloseRate(accepted: number, sent: number): number | null {
  if (sent <= 0) return null;
  return accepted / sent;
}

export function formatCloseRate(rate: number | null): string {
  if (rate == null) return '—';
  return `${Math.round(rate * 1000) / 10}%`;
}

export function formatRatingAverage(average: number | null): string {
  if (average == null) return '—';
  return (Math.round(average * 10) / 10).toFixed(1);
}

type Bucket = {
  id: string;
  label: string;
  revenueCents: number;
  refundCents: number;
  quotesSent: number;
  quotesAccepted: number;
  complaints: number;
  recleans: number;
  ratingSum: number;
  ratingCount: number;
};

function bucket(map: Map<string, Bucket>, id: string, label: string): Bucket {
  const existing = map.get(id);
  if (existing) return existing;
  const created: Bucket = {
    id,
    label,
    revenueCents: 0,
    refundCents: 0,
    quotesSent: 0,
    quotesAccepted: 0,
    complaints: 0,
    recleans: 0,
    ratingSum: 0,
    ratingCount: 0,
  };
  map.set(id, created);
  return created;
}

const UNATTRIBUTED_ID = 'unattributed';

/** Equal shares in integer cents. The first remainder cents go one each so the parts sum to the total. */
export function splitCents(totalCents: number, parts: number): number[] {
  if (parts <= 0) return [];
  const total = Math.max(0, Math.trunc(totalCents));
  const base = Math.floor(total / parts);
  let remainder = total - base * parts;
  return Array.from({ length: parts }, () => {
    const share = base + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder -= 1;
    return share;
  });
}

function toRow(row: Bucket, includeQuotes: boolean): QualityBreakdownRow {
  return {
    id: row.id,
    label: row.label,
    revenueCents: row.revenueCents,
    refundCents: row.refundCents,
    quotesSent: includeQuotes ? row.quotesSent : 0,
    quotesAccepted: includeQuotes ? row.quotesAccepted : 0,
    closeRate: includeQuotes ? qualityCloseRate(row.quotesAccepted, row.quotesSent) : null,
    complaints: row.complaints,
    recleans: row.recleans,
    ratingCount: includeQuotes ? 0 : row.ratingCount,
    ratingAverage: !includeQuotes && row.ratingCount > 0 ? row.ratingSum / row.ratingCount : null,
  };
}

/**
 * Quotes that are not drafts count as sent. Accepted is a subset of those.
 * There is no sent_at column, so the caller already limited rows to the date range.
 * Cleaner rows do not repeat quote close rate. Quotes are not assigned to a cleaner.
 * A payment on a visit is split evenly across that visit's assignees.
 */
export function buildQualityReport(input: QualityReportInput): QualityReport {
  const invoiceById = new Map(input.invoices.map((invoice) => [invoice.id, invoice]));
  const assigneesByVisit = new Map<string, string[]>();
  for (const assignee of input.assignees) {
    const list = assigneesByVisit.get(assignee.visitId) ?? [];
    if (!list.includes(assignee.userId)) list.push(assignee.userId);
    assigneesByVisit.set(assignee.visitId, list);
  }
  const customerByCharge = new Map<string, string>();
  const cleanersByCharge = new Map<string, string[]>();
  for (const payment of input.payments) {
    if (!payment.chargeId) continue;
    const invoice = invoiceById.get(payment.invoiceId);
    if (!invoice) continue;
    customerByCharge.set(payment.chargeId, invoice.customerId);
    cleanersByCharge.set(
      payment.chargeId,
      invoice.visitId ? (assigneesByVisit.get(invoice.visitId) ?? []) : [],
    );
  }

  const clients = new Map<string, Bucket>();
  const cleaners = new Map<string, Bucket>();
  let revenueCents = 0;
  let refundCents = 0;
  let quotesSent = 0;
  let quotesAccepted = 0;
  let complaints = 0;
  let recleans = 0;

  for (const quote of input.quotes) {
    if (quote.status === 'draft') continue;
    quotesSent += 1;
    const accepted = quote.status === 'accepted';
    if (accepted) quotesAccepted += 1;
    const row = bucket(
      clients,
      quote.customerId,
      input.customerNames[quote.customerId] ?? 'Client',
    );
    row.quotesSent += 1;
    if (accepted) row.quotesAccepted += 1;
  }

  for (const payment of input.payments) {
    const amount = Math.max(0, payment.amountCents);
    revenueCents += amount;
    const invoice = invoiceById.get(payment.invoiceId);
    if (!invoice) continue;
    bucket(
      clients,
      invoice.customerId,
      input.customerNames[invoice.customerId] ?? 'Client',
    ).revenueCents += amount;
    const crew = invoice.visitId ? (assigneesByVisit.get(invoice.visitId) ?? []) : [];
    const shares = splitCents(amount, crew.length);
    crew.forEach((userId, index) => {
      bucket(cleaners, userId, input.cleanerNames[userId] ?? 'Cleaner').revenueCents +=
        shares[index] ?? 0;
    });
  }

  for (const refund of input.refunds) {
    const amount = Math.max(0, Math.trunc(refund.amountCents));
    refundCents += amount;
    const customerId = refund.chargeId ? customerByCharge.get(refund.chargeId) : undefined;
    if (customerId) {
      bucket(clients, customerId, input.customerNames[customerId] ?? 'Client').refundCents +=
        amount;
    } else {
      bucket(clients, UNATTRIBUTED_ID, 'Unattributed').refundCents += amount;
    }
    const crew = refund.chargeId ? (cleanersByCharge.get(refund.chargeId) ?? []) : [];
    const shares = splitCents(amount, crew.length);
    if (shares.length === 0) {
      bucket(cleaners, UNATTRIBUTED_ID, 'Unattributed').refundCents += amount;
    } else {
      crew.forEach((userId, index) => {
        bucket(cleaners, userId, input.cleanerNames[userId] ?? 'Cleaner').refundCents +=
          shares[index] ?? 0;
      });
    }
  }

  for (const event of input.events) {
    if (event.kind === 'complaint') complaints += 1;
    else recleans += 1;
    const client = bucket(
      clients,
      event.customerId,
      input.customerNames[event.customerId] ?? 'Client',
    );
    if (event.kind === 'complaint') client.complaints += 1;
    else client.recleans += 1;
    if (!event.cleanerUserId) continue;
    const cleaner = bucket(
      cleaners,
      event.cleanerUserId,
      input.cleanerNames[event.cleanerUserId] ?? 'Cleaner',
    );
    if (event.kind === 'complaint') cleaner.complaints += 1;
    else cleaner.recleans += 1;
  }

  const ratings = input.ratings ?? [];
  let ratingSum = 0;
  for (const rating of ratings) {
    ratingSum += rating.rating;
    const crew = assigneesByVisit.get(rating.visitId) ?? [];
    for (const userId of crew) {
      const cleaner = bucket(cleaners, userId, input.cleanerNames[userId] ?? 'Cleaner');
      cleaner.ratingSum += rating.rating;
      cleaner.ratingCount += 1;
    }
  }
  const threshold = input.lowScoreThreshold ?? 3;
  const lowRatings = ratings
    .filter((rating) => rating.rating <= threshold)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    .slice(0, 10)
    .map((rating) => ({
      visitId: rating.visitId,
      customerLabel: input.customerNames[rating.customerId] ?? 'Client',
      rating: rating.rating,
      comment: rating.comment,
      createdAt: rating.createdAt,
    }));

  const byLabel = (left: Bucket, right: Bucket) => left.label.localeCompare(right.label);
  return {
    revenueCents,
    refundCents,
    quotesSent,
    quotesAccepted,
    closeRate: qualityCloseRate(quotesAccepted, quotesSent),
    complaints,
    recleans,
    ratingCount: ratings.length,
    ratingAverage: ratings.length > 0 ? ratingSum / ratings.length : null,
    clients: [...clients.values()].sort(byLabel).map((row) => toRow(row, true)),
    cleaners: [...cleaners.values()].sort(byLabel).map((row) => toRow(row, false)),
    lowRatings,
  };
}
