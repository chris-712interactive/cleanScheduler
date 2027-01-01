/** Notes written by job completion always include this phrase. */
export function isJobCompletionPaymentNote(notes: string | null | undefined): boolean {
  return (notes ?? '').toLowerCase().includes('collected at job completion');
}

export function completionPaymentAlreadyRecorded(
  payments: Array<{ notes: string | null }>,
): boolean {
  return payments.some((payment) => isJobCompletionPaymentNote(payment.notes));
}

/** Cap a completion collection at the invoice's remaining balance. */
export function cappedCompletionPaymentCents(
  requestedCents: number,
  remainingCents: number,
): number {
  const requested = Math.max(0, Math.trunc(requestedCents));
  const remaining = Math.max(0, Math.trunc(remainingCents));
  return Math.min(requested, remaining);
}
