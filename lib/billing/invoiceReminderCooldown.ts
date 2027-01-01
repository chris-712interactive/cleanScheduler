/** The reminder log check allows only overdue and due_soon. Office reminders reuse due_soon. */
export const MANUAL_INVOICE_REMINDER_KIND = 'due_soon';
export const MANUAL_INVOICE_REMINDER_COOLDOWN_MS = 60 * 60 * 1000;

export function invoiceReminderOnCooldown(
  lastSentAt: string | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!lastSentAt) return false;
  const sentMs = Date.parse(lastSentAt);
  if (!Number.isFinite(sentMs)) return false;
  return nowMs - sentMs < MANUAL_INVOICE_REMINDER_COOLDOWN_MS;
}
