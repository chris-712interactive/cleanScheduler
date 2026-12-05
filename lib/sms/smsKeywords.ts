/**
 * Sent's default CTIA/TCPA keywords.
 * https://docs.sent.dm/reference/two-way-messaging
 *
 * The entire trimmed body must equal the keyword. Case is ignored.
 * "Please stop" does not match. HELP and INFO do not change consent.
 * Sent records the opt-out on its contact and also fires message.received.
 */

const OPT_OUT_KEYWORDS = new Set(['STOP', 'CANCEL', 'UNSUBSCRIBE', 'QUIT', 'END']);
const OPT_IN_KEYWORDS = new Set(['START', 'UNSTOP', 'SUBSCRIBE']);
const HELP_KEYWORDS = new Set(['HELP', 'INFO']);

export type SmsKeywordAction = 'opt_out' | 'opt_in' | 'help';

export function classifySmsKeyword(text: string | null | undefined): SmsKeywordAction | null {
  const keyword = (text ?? '').trim().toUpperCase();
  if (!keyword) return null;
  if (OPT_OUT_KEYWORDS.has(keyword)) return 'opt_out';
  if (OPT_IN_KEYWORDS.has(keyword)) return 'opt_in';
  if (HELP_KEYWORDS.has(keyword)) return 'help';
  return null;
}

/** A later envelope timestamp replaces stored consent. The same instant does not. */
export function consentEventReplaces(
  currentEventAt: string | null | undefined,
  nextEventAt: string | null | undefined,
): boolean {
  const nextMs = parseEventTime(nextEventAt);
  if (nextMs == null) return false;
  const currentMs = parseEventTime(currentEventAt);
  if (currentMs == null) return true;
  return nextMs > currentMs;
}

function parseEventTime(value: string | null | undefined): number | null {
  const raw = value?.trim();
  if (!raw) return null;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}
