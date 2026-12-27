const DETAIL_LINE =
  /^(Service interest|Preferred date|Preferred time|Home size|Bedrooms|Bathrooms|Approximate sq ft):\s*(.+)$/i;

export type BookingHomeSize = {
  bedrooms: string | null;
  bathrooms: string | null;
  sqft: string | null;
};

export type ParsedBookingLeadMessage = {
  customerNote: string;
  serviceInterest: string | null;
  preferredDate: string | null;
  preferredTime: string | null;
  homeSize: BookingHomeSize;
};

function trimOrNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed ? trimmed : null;
}

export function parseHomeSizeFromForm(formData: FormData): BookingHomeSize {
  return {
    bedrooms: trimOrNull(String(formData.get('bedrooms') ?? '')),
    bathrooms: trimOrNull(String(formData.get('bathrooms') ?? '')),
    sqft: trimOrNull(String(formData.get('sqft') ?? '')),
  };
}

export function formatHomeSizeLine(size: BookingHomeSize): string | null {
  const parts = [
    size.bedrooms ? `${size.bedrooms} bed` : null,
    size.bathrooms ? `${size.bathrooms} bath` : null,
    size.sqft ? `${size.sqft} sq ft` : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : null;
}

/** Persist the homeowner note plus structured extras that have no lead column. */
export function composeBookingLeadMessage(input: {
  message: string;
  preferredDate: string | null;
  homeSize: BookingHomeSize;
}): string {
  const extras = [
    input.preferredDate ? `Preferred date: ${input.preferredDate}` : null,
    input.homeSize.bedrooms ? `Bedrooms: ${input.homeSize.bedrooms}` : null,
    input.homeSize.bathrooms ? `Bathrooms: ${input.homeSize.bathrooms}` : null,
    input.homeSize.sqft ? `Approximate sq ft: ${input.homeSize.sqft}` : null,
  ].filter(Boolean);
  return extras.length > 0 ? `${input.message}\n\n${extras.join('\n')}` : input.message;
}

function parseHomeSizeValue(raw: string): BookingHomeSize {
  const bedrooms = raw.match(/(\d+(?:\.\d+)?)\s*bed/i)?.[1] ?? null;
  const bathrooms = raw.match(/(\d+(?:\.\d+)?)\s*bath/i)?.[1] ?? null;
  const sqft = raw.match(/(\d+(?:\.\d+)?)\s*sq/i)?.[1] ?? null;
  return { bedrooms, bathrooms, sqft };
}

/**
 * Split a stored lead message into the homeowner note and structured extras.
 * Older `/book` rows concatenated service, date, and time onto the note.
 */
export function parseBookingLeadMessage(
  message: string | null | undefined,
): ParsedBookingLeadMessage {
  const homeSize: BookingHomeSize = { bedrooms: null, bathrooms: null, sqft: null };
  const empty: ParsedBookingLeadMessage = {
    customerNote: '',
    serviceInterest: null,
    preferredDate: null,
    preferredTime: null,
    homeSize,
  };
  const raw = message?.trim() ?? '';
  if (!raw) return empty;

  const kept: string[] = [];
  let serviceInterest: string | null = null;
  let preferredDate: string | null = null;
  let preferredTime: string | null = null;

  for (const line of raw.split('\n')) {
    const match = line.trim().match(DETAIL_LINE);
    if (!match) {
      kept.push(line);
      continue;
    }
    const key = match[1]!.toLowerCase();
    const value = match[2]!.trim();
    if (key === 'service interest') serviceInterest = value;
    else if (key === 'preferred date') preferredDate = value;
    else if (key === 'preferred time') preferredTime = value;
    else if (key === 'home size') {
      const parsed = parseHomeSizeValue(value);
      homeSize.bedrooms = parsed.bedrooms;
      homeSize.bathrooms = parsed.bathrooms;
      homeSize.sqft = parsed.sqft;
    } else if (key === 'bedrooms') homeSize.bedrooms = value;
    else if (key === 'bathrooms') homeSize.bathrooms = value;
    else if (key === 'approximate sq ft') homeSize.sqft = value;
  }

  return {
    customerNote: kept.join('\n').trim(),
    serviceInterest,
    preferredDate,
    preferredTime,
    homeSize,
  };
}

export function formatLeadServiceInterest(value: string | null | undefined): string | null {
  return trimOrNull(value);
}

export function formatLeadPreferredDate(value: string | null | undefined): string | null {
  const raw = trimOrNull(value);
  if (!raw) return null;
  const ymd = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!ymd) return raw;
  const date = new Date(Date.UTC(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3])));
  if (Number.isNaN(date.getTime())) return raw;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

export function formatLeadAddress(lead: {
  service_address_line1?: string | null;
  service_city?: string | null;
  service_state?: string | null;
  service_postal_code?: string | null;
}): string | null {
  const line = [
    lead.service_address_line1,
    lead.service_city,
    lead.service_state,
    lead.service_postal_code,
  ]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(', ');
  return line || null;
}

export function splitLeadName(name: string): { firstName: string; lastName: string } {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: '', lastName: '' };
  if (parts.length === 1) return { firstName: parts[0]!, lastName: '' };
  return { firstName: parts[0]!, lastName: parts.slice(1).join(' ') };
}
