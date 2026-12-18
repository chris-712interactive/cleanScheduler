import { describe, expect, it, vi } from 'vitest';
import { executeFraudPlaybook, playbookOutcome } from '@/lib/admin/fraudPlaybook';

describe('executeFraudPlaybook', () => {
  it('keeps going when Stripe throws and records suppression as a safe-fail', async () => {
    const order: string[] = [];
    const result = await executeFraudPlaybook(
      {
        blockOwnerEmail: true,
        hasOwnerEmail: true,
        stripeAction: 'reject',
        hasConnectAccount: true,
        connectEnforcementStatus: 'none',
      },
      {
        setHighRisk: async () => {
          order.push('high_risk');
          return { ok: true };
        },
        suspend: async () => {
          order.push('suspend');
          throw new Error('membership write failed');
        },
        freeze: async () => {
          order.push('freeze');
          return { ok: true };
        },
        blockEmail: async () => {
          order.push('email');
          return { ok: true, detail: 'blocked' };
        },
        enforceStripe: async () => {
          order.push('stripe');
          return { ok: true, detail: 'suppressed' };
        },
      },
    );

    expect(order).toEqual(['high_risk', 'suspend', 'freeze', 'email', 'stripe']);
    expect(result.outcome).toBe('partial');
    expect(result.steps.find((step) => step.step === 'suspend')).toEqual({
      step: 'suspend',
      ok: false,
      detail: 'membership write failed',
    });
    expect(result.steps.find((step) => step.step === 'stripe')?.detail).toBe('suppressed');
    expect(playbookOutcome(result.steps)).toBe('partial');
  });

  it('does not call Stripe when the playbook leaves enforcement off', async () => {
    const enforceStripe = vi.fn(async () => ({ ok: true as const, detail: 'rejected' }));
    const result = await executeFraudPlaybook(
      {
        blockOwnerEmail: false,
        hasOwnerEmail: false,
        stripeAction: 'none',
        hasConnectAccount: true,
        connectEnforcementStatus: 'none',
      },
      {
        setHighRisk: async () => ({ ok: true }),
        suspend: async () => ({ ok: true }),
        freeze: async () => ({ ok: true }),
        blockEmail: async () => ({ ok: true, detail: 'blocked' }),
        enforceStripe,
      },
    );
    expect(enforceStripe).not.toHaveBeenCalled();
    expect(result.outcome).toBe('applied');
    expect(result.steps.map((step) => step.detail)).toContain('not_requested');
  });

  it('does not call Stripe again after a reject', async () => {
    const enforceStripe = vi.fn(async () => ({ ok: true as const }));
    const result = await executeFraudPlaybook(
      {
        blockOwnerEmail: false,
        hasOwnerEmail: true,
        stripeAction: 'restrict',
        hasConnectAccount: true,
        connectEnforcementStatus: 'rejected',
      },
      {
        setHighRisk: async () => ({ ok: true }),
        suspend: async () => ({ ok: true }),
        freeze: async () => ({ ok: true }),
        blockEmail: async () => ({ ok: true }),
        enforceStripe,
      },
    );
    expect(enforceStripe).not.toHaveBeenCalled();
    expect(result.steps.find((step) => step.step === 'stripe')?.detail).toBe('already_rejected');
  });
});
