import { parseCentsFromDollars } from '@/lib/billing/parseMoney';

/** Largest tip the completion form will store. $10,000. */
export const MAX_VISIT_TIP_CENTS = 1_000_000;

export function parseVisitTipCents(raw: string): { cents: number } | { error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { cents: 0 };
  const cents = parseCentsFromDollars(trimmed);
  if (cents == null) return { error: 'Enter a tip of zero or more.' };
  if (cents > MAX_VISIT_TIP_CENTS) return { error: 'Enter a tip of $10,000 or less.' };
  return { cents };
}
