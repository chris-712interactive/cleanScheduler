export const FRAUD_PLAYBOOK_STEPS = [
  'high_risk',
  'suspend',
  'freeze_charges',
  'block_email',
  'stripe',
] as const;

export type FraudPlaybookStepName = (typeof FRAUD_PLAYBOOK_STEPS)[number];
export type FraudPlaybookStripeAction = 'none' | 'restrict' | 'reject';
export type FraudPlaybookOutcome = 'applied' | 'partial' | 'failed';

export type FraudPlaybookStep = {
  step: FraudPlaybookStepName;
  ok: boolean;
  detail: string;
};

export type FraudPlaybookStepResult = { ok: true; detail?: string } | { ok: false; error: string };

export function playbookOutcome(steps: FraudPlaybookStep[]): FraudPlaybookOutcome {
  const okCount = steps.filter((step) => step.ok).length;
  if (okCount === steps.length) return 'applied';
  if (okCount === 0) return 'failed';
  return 'partial';
}

export function normalizePlaybookReason(reason: string | null | undefined): string | null {
  const trimmed = reason?.trim() ?? '';
  if (trimmed.length < 3) return null;
  return trimmed.slice(0, 500);
}

async function runStep(
  step: FraudPlaybookStepName,
  fn: () => Promise<FraudPlaybookStepResult>,
): Promise<FraudPlaybookStep> {
  try {
    const result = await fn();
    if (result.ok) {
      return { step, ok: true, detail: result.detail ?? 'applied' };
    }
    return { step, ok: false, detail: result.error.slice(0, 240) };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Step failed';
    return { step, ok: false, detail: message.slice(0, 240) };
  }
}

/**
 * Runs every playbook step even when an earlier step throws or returns an error.
 * Stripe suppression is a successful safe-fail (`detail: suppressed`), not a crash.
 */
export async function executeFraudPlaybook(
  input: {
    blockOwnerEmail: boolean;
    hasOwnerEmail: boolean;
    stripeAction: FraudPlaybookStripeAction;
    hasConnectAccount: boolean;
    connectEnforcementStatus: 'none' | 'restricted' | 'rejected';
  },
  deps: {
    setHighRisk: () => Promise<FraudPlaybookStepResult>;
    suspend: () => Promise<FraudPlaybookStepResult>;
    freeze: () => Promise<FraudPlaybookStepResult>;
    blockEmail: () => Promise<FraudPlaybookStepResult>;
    enforceStripe: () => Promise<FraudPlaybookStepResult>;
  },
): Promise<{ outcome: FraudPlaybookOutcome; steps: FraudPlaybookStep[] }> {
  const steps: FraudPlaybookStep[] = [];
  steps.push(await runStep('high_risk', deps.setHighRisk));
  steps.push(await runStep('suspend', deps.suspend));
  steps.push(await runStep('freeze_charges', deps.freeze));
  steps.push(
    await runStep('block_email', async () => {
      if (!input.blockOwnerEmail) return { ok: true, detail: 'not_requested' };
      if (!input.hasOwnerEmail) return { ok: true, detail: 'no_owner_email' };
      return deps.blockEmail();
    }),
  );
  steps.push(
    await runStep('stripe', async () => {
      if (input.stripeAction === 'none') return { ok: true, detail: 'not_requested' };
      if (!input.hasConnectAccount) return { ok: true, detail: 'no_connect_account' };
      if (input.connectEnforcementStatus === 'rejected') {
        return { ok: true, detail: 'already_rejected' };
      }
      return deps.enforceStripe();
    }),
  );
  return { outcome: playbookOutcome(steps), steps };
}
