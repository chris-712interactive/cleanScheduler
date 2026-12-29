import { parseCentsFromDollars } from '@/lib/billing/parseMoney';
import type { CustomerPropertyKind } from '@/lib/tenant/propertyKindLabels';
import { parseCustomerPropertyKind } from '@/lib/tenant/quoteStructuredFields';
import type { QuoteLineFrequency } from '@/lib/tenant/quoteLineFrequency';
import { parseQuoteLineFrequency } from '@/lib/tenant/quoteLineFrequency';
import type { ServiceImportPricing } from '@/lib/tenant/serviceImport/types';

export function parseServiceMoney(raw: string): { ok: true; cents: number | null } | { ok: false } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, cents: null };
  const cleaned = trimmed.replace(/[$,]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return { ok: false };
  const cents = parseCentsFromDollars(cleaned);
  if (cents == null) return { ok: false };
  return { ok: true, cents };
}

export function parseServiceDurationMinutes(
  raw: string,
): { ok: true; minutes: number | null } | { ok: false } {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return { ok: true, minutes: null };
  const hoursMatch = trimmed.match(/^(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours)$/);
  if (hoursMatch) {
    const hours = Number(hoursMatch[1]);
    if (!Number.isFinite(hours) || hours <= 0 || hours > 24) return { ok: false };
    return { ok: true, minutes: Math.round(hours * 60) };
  }
  const minutesMatch = trimmed.match(/^(\d+(?:\.\d+)?)\s*(m|min|mins|minute|minutes)?$/);
  if (!minutesMatch) return { ok: false };
  const minutes = Number(minutesMatch[1]);
  if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 1440) return { ok: false };
  return { ok: true, minutes: Math.round(minutes) };
}

export function parseServiceCrewSize(
  raw: string,
): { ok: true; size: number | null } | { ok: false } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, size: null };
  if (!/^\d+$/.test(trimmed)) return { ok: false };
  const size = Number(trimmed);
  if (!Number.isInteger(size) || size < 1 || size > 8) return { ok: false };
  return { ok: true, size };
}

export function parseServicePropertyKind(
  raw: string,
  fallback: CustomerPropertyKind,
): { ok: true; kind: CustomerPropertyKind } | { ok: false } {
  const trimmed = raw.trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (!trimmed) return { ok: true, kind: fallback };
  if (trimmed === 'residential' || trimmed === 'home' || trimmed === 'house') {
    return { ok: true, kind: 'residential' };
  }
  if (trimmed === 'commercial' || trimmed === 'office') {
    return { ok: true, kind: 'commercial' };
  }
  if (trimmed === 'short term rental' || trimmed === 'str' || trimmed === 'airbnb') {
    return { ok: true, kind: 'short_term_rental' };
  }
  if (trimmed === 'other') return { ok: true, kind: 'other' };
  const parsed = parseCustomerPropertyKind(raw);
  if (parsed) return { ok: true, kind: parsed };
  return { ok: false };
}

export function parseServicePricing(
  pricingRaw: string,
  unitRaw: string,
): { ok: true; method: ServiceImportPricing; flaggedUnit: boolean } | { ok: false; unit: string } {
  const pricing = pricingRaw.trim().toLowerCase().replace(/[_-]+/g, ' ');
  const unit = unitRaw.trim().toLowerCase().replace(/[_-]+/g, ' ');
  const token = pricing || unit;
  if (!token) return { ok: true, method: 'flat', flaggedUnit: false };
  if (
    token === 'flat' ||
    token === 'each' ||
    token === 'ea' ||
    token === 'fixed' ||
    token === 'job'
  ) {
    return { ok: true, method: 'flat', flaggedUnit: false };
  }
  if (
    token === 'hourly' ||
    token === 'hour' ||
    token === 'hr' ||
    token === 'hrs' ||
    token === 'h'
  ) {
    return { ok: true, method: 'hourly', flaggedUnit: false };
  }
  if (
    token === 'per sqft' ||
    token === 'per sq ft' ||
    token === 'sqft' ||
    token === 'sq ft' ||
    token === 'square foot' ||
    token === 'square feet' ||
    token === 'per square foot'
  ) {
    return { ok: true, method: 'per_sqft', flaggedUnit: false };
  }
  if (
    token === 'beds baths' ||
    token === 'beds and baths' ||
    token === 'bedroom bathroom' ||
    token === 'bed bath' ||
    token === 'beds_baths'
  ) {
    return { ok: true, method: 'beds_baths', flaggedUnit: false };
  }
  if (unit && !pricing) return { ok: false, unit: unitRaw.trim() };
  return { ok: false, unit: pricingRaw.trim() || unitRaw.trim() };
}

export function parseServiceFrequency(raw: string): QuoteLineFrequency | null {
  const trimmed = raw.trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (!trimmed) return null;
  if (trimmed === 'one time' || trimmed === 'once' || trimmed === 'one_time') return 'one_time';
  if (trimmed === 'weekly' || trimmed === 'week') return 'weekly';
  if (trimmed === 'biweekly' || trimmed === 'every 2 weeks' || trimmed === 'fortnightly') {
    return 'biweekly';
  }
  if (trimmed === 'monthly' || trimmed === 'month') return 'monthly';
  if (trimmed === 'custom') return 'custom';
  const parsed = parseQuoteLineFrequency(raw);
  return parsed === 'one_time' && trimmed !== 'one_time' ? null : parsed;
}

export function isJobberMaterialCategory(raw: string | null): boolean {
  const value = raw?.trim().toLowerCase() ?? '';
  return value === 'material' || value === 'materials';
}

export function isJobberServiceOrLabor(raw: string | null): boolean {
  const value = raw?.trim().toLowerCase() ?? '';
  if (!value) return true;
  return value === 'service' || value === 'services' || value === 'labor' || value === 'labour';
}
