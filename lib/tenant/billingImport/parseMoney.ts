import { collapseWhitespace } from '@/lib/tenant/customerImport/normalize';

export type ParsedMoney = { ok: true; cents: number | null } | { ok: false; error: string };

/** Strict money parse. Blank is null. Malformed values are rejected, not treated as zero. */
export function parseStrictMoneyCents(raw: string | null | undefined): ParsedMoney {
  const value = collapseWhitespace(raw ?? '');
  if (!value) return { ok: true, cents: null };
  const normalized = value.replace(/[$,\s]/g, '');
  if (!/^-?\d+(\.\d{1,2})?$/.test(normalized)) {
    return { ok: false, error: `Amount "${value}" is not a valid dollar amount.` };
  }
  const dollars = Number(normalized);
  if (!Number.isFinite(dollars)) {
    return { ok: false, error: `Amount "${value}" is not a valid dollar amount.` };
  }
  return { ok: true, cents: Math.round(dollars * 100) };
}

export function parseStrictPercent(raw: string | null | undefined): ParsedMoney {
  const value = collapseWhitespace(raw ?? '').replace(/%/g, '');
  if (!value) return { ok: true, cents: null };
  if (!/^-?\d+(\.\d{1,4})?$/.test(value)) {
    return { ok: false, error: `Percent "${raw}" is not a valid number.` };
  }
  const amount = Number(value);
  if (!Number.isFinite(amount)) {
    return { ok: false, error: `Percent "${raw}" is not a valid number.` };
  }
  return { ok: true, cents: Math.round(amount * 100) };
}
