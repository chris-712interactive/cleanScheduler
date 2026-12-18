import { isPlatformAdminRole } from '@/lib/auth/platformRoles';
import type { AppRole } from '@/lib/auth/types';

export const FRAUD_SIGNAL_KEYS = [
  'dispute_count',
  'velocity_blocks',
  'checkout_burst',
  'card_payment_burst',
  'checkout_anomaly',
] as const;

export type FraudSignalKey = (typeof FRAUD_SIGNAL_KEYS)[number];
export type FraudSignalSeverity = 'watch' | 'high';
export type FraudSignalStatus = 'open' | 'dismissed' | 'confirmed';
export type FraudSignalDecision = 'confirm' | 'dismiss';

export const FRAUD_SIGNAL_CONFIRMED_AUDIT = 'fraud.signal_confirmed';
export const FRAUD_SIGNAL_DISMISSED_AUDIT = 'fraud.signal_dismissed';
export const FRAUD_HIGH_RISK_SET_AUDIT = 'fraud.high_risk_set';
export const FRAUD_HIGH_RISK_CLEARED_AUDIT = 'fraud.high_risk_cleared';
export const FRAUD_PLAYBOOK_AUDIT = 'fraud.playbook_ran';
export const CONNECT_ACCOUNT_RESTRICTED_AUDIT = 'connect.account_restricted';
export const CONNECT_ACCOUNT_REJECTED_AUDIT = 'connect.account_rejected';
export const CONNECT_ENFORCEMENT_FAILED_AUDIT = 'connect.enforcement_failed';

export type FraudSignalCounts = {
  disputeCount30d: number | null;
  velocityBlockCount7d: number | null;
  checkoutStarts24h: number | null;
  cardPayments24h: number | null;
};

export type FraudSignalDraft = {
  signalKey: FraudSignalKey;
  score: number;
  severity: FraudSignalSeverity;
  title: string;
  detail: string;
};

export type StoredFraudSignal = {
  signalKey: FraudSignalKey;
  windowStart: string;
  status: FraudSignalStatus;
  score: number;
};

export type FraudSignalWrite =
  | { op: 'insert'; draft: FraudSignalDraft; windowStart: string }
  | { op: 'update'; draft: FraudSignalDraft; windowStart: string };

const HIGH_SCORE = 70;

function severityFor(score: number): FraudSignalSeverity {
  return score >= HIGH_SCORE ? 'high' : 'watch';
}

function countDetail(count: number, singular: string, plural: string, windowLabel: string): string {
  const noun = count === 1 ? singular : plural;
  return `${count} ${noun} in ${windowLabel}`;
}

/**
 * Score platform fraud signals from counts the app already stores.
 * A null count is unknown and is skipped, so a failed read does not invent risk.
 */
export function evaluateFraudSignals(counts: FraudSignalCounts): FraudSignalDraft[] {
  const signals: FraudSignalDraft[] = [];

  if (counts.disputeCount30d != null && counts.disputeCount30d >= 1) {
    const score = counts.disputeCount30d >= 2 ? 80 : 45;
    signals.push({
      signalKey: 'dispute_count',
      score,
      severity: severityFor(score),
      title: 'Connect disputes',
      detail: countDetail(counts.disputeCount30d, 'dispute', 'disputes', '30 days'),
    });
  }

  if (counts.velocityBlockCount7d != null && counts.velocityBlockCount7d >= 1) {
    const score = counts.velocityBlockCount7d >= 3 ? 85 : 55;
    signals.push({
      signalKey: 'velocity_blocks',
      score,
      severity: severityFor(score),
      title: 'Connect velocity blocks',
      detail: countDetail(
        counts.velocityBlockCount7d,
        'velocity block',
        'velocity blocks',
        '7 days',
      ),
    });
  }

  if (counts.checkoutStarts24h != null && counts.checkoutStarts24h >= 4) {
    const score = counts.checkoutStarts24h >= 8 ? 80 : 50;
    signals.push({
      signalKey: 'checkout_burst',
      score,
      severity: severityFor(score),
      title: 'Checkout burst',
      detail: countDetail(
        counts.checkoutStarts24h,
        'checkout start',
        'checkout starts',
        '24 hours',
      ),
    });
  }

  if (counts.cardPayments24h != null && counts.cardPayments24h >= 4) {
    const score = counts.cardPayments24h >= 6 ? 75 : 50;
    signals.push({
      signalKey: 'card_payment_burst',
      score,
      severity: severityFor(score),
      title: 'Card payment burst',
      detail: countDetail(counts.cardPayments24h, 'card payment', 'card payments', '24 hours'),
    });
  }

  if (
    counts.checkoutStarts24h != null &&
    counts.cardPayments24h != null &&
    counts.checkoutStarts24h >= 5 &&
    counts.cardPayments24h === 0
  ) {
    signals.push({
      signalKey: 'checkout_anomaly',
      score: 70,
      severity: 'high',
      title: 'Checkout attempts without card payments',
      detail: `${counts.checkoutStarts24h} checkout starts and no card payments in 24 hours`,
    });
  }

  return signals;
}

export function fraudSignalScore(signals: FraudSignalDraft[]): number {
  return signals.reduce((max, signal) => Math.max(max, signal.score), 0);
}

export function fraudSignalBand(score: number): 'clear' | 'watch' | 'high' {
  if (score >= HIGH_SCORE) return 'high';
  if (score >= 40) return 'watch';
  return 'clear';
}

/** Confirmed and dismissed rows for this window stay put. Open rows refresh. */
export function planFraudSignalWrites(
  existing: StoredFraudSignal[],
  drafts: FraudSignalDraft[],
  windowStart: string,
): FraudSignalWrite[] {
  const writes: FraudSignalWrite[] = [];
  for (const draft of drafts) {
    const row = existing.find(
      (item) => item.signalKey === draft.signalKey && item.windowStart === windowStart,
    );
    if (!row) {
      writes.push({ op: 'insert', draft, windowStart });
      continue;
    }
    if (row.status !== 'open') continue;
    writes.push({ op: 'update', draft, windowStart });
  }
  return writes;
}

export function fraudReviewRoleError(role: AppRole | null | undefined): string | null {
  if (isPlatformAdminRole(role)) return null;
  return 'Platform admin only.';
}

export function planFraudSignalReview(input: {
  status: FraudSignalStatus;
  decision: FraudSignalDecision;
  note: string | null;
  signalKey: FraudSignalKey;
  score: number;
}):
  | { ok: false; error: string }
  | {
      ok: true;
      status: 'confirmed' | 'dismissed';
      setHighRisk: boolean;
      auditAction: string;
      auditPayload: { signal_key: FraudSignalKey; score: number; note: string | null };
    } {
  if (input.status !== 'open') {
    return { ok: false, error: 'This signal was already reviewed.' };
  }
  const note = input.note?.trim() ? input.note.trim().slice(0, 500) : null;
  if (input.decision === 'confirm') {
    return {
      ok: true,
      status: 'confirmed',
      setHighRisk: true,
      auditAction: FRAUD_SIGNAL_CONFIRMED_AUDIT,
      auditPayload: { signal_key: input.signalKey, score: input.score, note },
    };
  }
  return {
    ok: true,
    status: 'dismissed',
    setHighRisk: false,
    auditAction: FRAUD_SIGNAL_DISMISSED_AUDIT,
    auditPayload: { signal_key: input.signalKey, score: input.score, note },
  };
}

export function isFraudSignalKey(value: string): value is FraudSignalKey {
  return (FRAUD_SIGNAL_KEYS as readonly string[]).includes(value);
}

export function utcWindowStart(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}
