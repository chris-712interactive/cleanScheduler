import type { LaunchApplicationStatus } from '@/lib/programs/newBusinessLaunch';

export type OpenLaunchApplication = {
  id: string;
  email: string;
  registrationKey: string;
};

/** One open (not rejected) application per email and per registration number in a cycle. */
export function openApplicationConflict(
  existing: OpenLaunchApplication[],
  candidate: { email: string; registrationKey: string },
): 'email' | 'registration' | null {
  for (const row of existing) {
    if (row.email === candidate.email) return 'email';
  }
  for (const row of existing) {
    if (row.registrationKey === candidate.registrationKey) return 'registration';
  }
  return null;
}

export function duplicateConstraintKind(
  error: { code?: string | null; message?: string | null } | null,
): 'email' | 'registration' | 'winner' | null {
  if (!error || error.code !== '23505') return null;
  const message = error.message ?? '';
  if (message.includes('cycle_email')) return 'email';
  if (message.includes('cycle_registration')) return 'registration';
  if (message.includes('one_winner')) return 'winner';
  return null;
}

export function winnerChangeAllowed(input: {
  applicationId: string;
  nextStatus: LaunchApplicationStatus;
  currentWinnerId: string | null;
}): { ok: true } | { ok: false; error: string } {
  if (input.nextStatus !== 'winner') return { ok: true };
  if (input.currentWinnerId && input.currentWinnerId !== input.applicationId) {
    return { ok: false, error: 'This month already has a winner. Change that application first.' };
  }
  return { ok: true };
}

export function winnerScoresReady(
  score: { need: number; planQuality: number; localImpact: number } | null,
): boolean {
  if (!score) return false;
  return [score.need, score.planQuality, score.localImpact].every(
    (value) => Number.isInteger(value) && value >= 1 && value <= 5,
  );
}
