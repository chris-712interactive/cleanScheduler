import { describe, expect, it } from 'vitest';
import {
  evaluateFraudSignals,
  fraudReviewRoleError,
  fraudSignalBand,
  fraudSignalScore,
  planFraudSignalReview,
  planFraudSignalWrites,
} from '@/lib/admin/fraudSignals';
import { fraudAuditAlertCopy } from '@/lib/admin/loadAdminFraudAlerts';
import { FRAUD_HIGH_RISK_SET_AUDIT, FRAUD_PLAYBOOK_AUDIT } from '@/lib/admin/fraudSignals';

describe('evaluateFraudSignals', () => {
  it('skips unknown counts instead of inventing risk', () => {
    expect(
      evaluateFraudSignals({
        disputeCount30d: null,
        velocityBlockCount7d: null,
        checkoutStarts24h: null,
        cardPayments24h: null,
      }),
    ).toEqual([]);
    expect(fraudSignalBand(0)).toBe('clear');
  });

  it('scores one dispute as watch and two as high', () => {
    const one = evaluateFraudSignals({
      disputeCount30d: 1,
      velocityBlockCount7d: 0,
      checkoutStarts24h: 0,
      cardPayments24h: 0,
    });
    expect(one).toEqual([
      expect.objectContaining({ signalKey: 'dispute_count', score: 45, severity: 'watch' }),
    ]);
    const two = evaluateFraudSignals({
      disputeCount30d: 2,
      velocityBlockCount7d: 0,
      checkoutStarts24h: 1,
      cardPayments24h: 1,
    });
    expect(fraudSignalScore(two)).toBe(80);
    expect(fraudSignalBand(80)).toBe('high');
  });

  it('flags checkout attempts with no card payments as an anomaly', () => {
    const signals = evaluateFraudSignals({
      disputeCount30d: 0,
      velocityBlockCount7d: 0,
      checkoutStarts24h: 5,
      cardPayments24h: 0,
    });
    expect(signals.map((signal) => signal.signalKey)).toEqual([
      'checkout_burst',
      'checkout_anomaly',
    ]);
    expect(signals.find((signal) => signal.signalKey === 'checkout_anomaly')?.severity).toBe(
      'high',
    );
  });

  it('does not raise the anomaly when the payment count is unknown', () => {
    const signals = evaluateFraudSignals({
      disputeCount30d: 0,
      velocityBlockCount7d: 2,
      checkoutStarts24h: 6,
      cardPayments24h: null,
    });
    expect(signals.map((signal) => signal.signalKey)).toEqual([
      'velocity_blocks',
      'checkout_burst',
    ]);
  });
});

describe('planFraudSignalWrites', () => {
  const draft = {
    signalKey: 'velocity_blocks' as const,
    score: 55,
    severity: 'watch' as const,
    title: 'Connect velocity blocks',
    detail: '1 velocity block in 7 days',
  };

  it('inserts a new open signal', () => {
    expect(planFraudSignalWrites([], [draft], '2026-12-18')).toEqual([
      { op: 'insert', draft, windowStart: '2026-12-18' },
    ]);
  });

  it('refreshes an open row and leaves a dismissed override in place', () => {
    const writes = planFraudSignalWrites(
      [
        {
          signalKey: 'velocity_blocks',
          windowStart: '2026-12-18',
          status: 'dismissed',
          score: 55,
        },
      ],
      [draft],
      '2026-12-18',
    );
    expect(writes).toEqual([]);
  });
});

describe('fraud review RBAC', () => {
  it('allows platform admins and refuses sales, employees, and customers', () => {
    expect(fraudReviewRoleError('super_admin')).toBeNull();
    expect(fraudReviewRoleError('admin')).toBeNull();
    expect(fraudReviewRoleError('sales')).toBe('Platform admin only.');
    expect(fraudReviewRoleError('employee')).toBe('Platform admin only.');
    expect(fraudReviewRoleError('customer')).toBe('Platform admin only.');
    expect(fraudReviewRoleError(null)).toBe('Platform admin only.');
  });

  it('confirm sets high risk and dismiss does not', () => {
    const confirmed = planFraudSignalReview({
      status: 'open',
      decision: 'confirm',
      note: '  spike  ',
      signalKey: 'dispute_count',
      score: 80,
    });
    expect(confirmed).toMatchObject({ ok: true, setHighRisk: true, status: 'confirmed' });
    const dismissed = planFraudSignalReview({
      status: 'open',
      decision: 'dismiss',
      note: null,
      signalKey: 'dispute_count',
      score: 45,
    });
    expect(dismissed).toMatchObject({ ok: true, setHighRisk: false, status: 'dismissed' });
  });

  it('refuses a second review', () => {
    expect(
      planFraudSignalReview({
        status: 'confirmed',
        decision: 'dismiss',
        note: null,
        signalKey: 'dispute_count',
        score: 80,
      }),
    ).toEqual({ ok: false, error: 'This signal was already reviewed.' });
  });
});

describe('fraudAuditAlertCopy', () => {
  it('maps phase 2 audit actions into the inbox', () => {
    expect(fraudAuditAlertCopy(FRAUD_HIGH_RISK_SET_AUDIT, 'spike')?.kind).toBe('high_risk');
    expect(fraudAuditAlertCopy(FRAUD_PLAYBOOK_AUDIT, 'applied')?.title).toBe(
      'Incident playbook ran',
    );
    expect(fraudAuditAlertCopy('not.an.action', null)).toBeNull();
  });
});
