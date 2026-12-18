export const GEOCODE_REASONS = [
  'outside_us',
  'incomplete',
  'no_match',
  'google_denied',
  'google_quota',
  'lookup_failed',
] as const;

export type GeocodeReason = (typeof GEOCODE_REASONS)[number];

export type GoogleLookupFailure = 'skipped' | 'no_match' | 'denied' | 'quota' | 'failed';

export type CensusLookupFailure = 'no_match' | 'failed';

/** Why a lookup with no point failed, after Google and Census have both run. */
export function geocodeReasonFromLookups(
  google: GoogleLookupFailure,
  census: CensusLookupFailure,
): GeocodeReason {
  if (google === 'denied') return 'google_denied';
  if (google === 'quota') return 'google_quota';
  if (google === 'no_match' || census === 'no_match') return 'no_match';
  return 'lookup_failed';
}

export function geocodeReasonDetail(reason: string | null | undefined): string | null {
  switch (reason) {
    case 'outside_us':
      return 'Outside the United States. Only US addresses are looked up.';
    case 'incomplete':
      return 'Too short to look up. Add a street, city, and state.';
    case 'no_match':
      return "Couldn't locate this address. Check the street, city, state, and postal code.";
    case 'google_denied':
      return 'Google rejected the geocoding key.';
    case 'google_quota':
      return 'Google geocoding is over its limit. Save this address again later.';
    case 'lookup_failed':
      return 'Lookup pending. The geocoding service did not respond. It will be tried again.';
    default:
      return null;
  }
}

/** The lookup finished and the address itself did not match. An outage is not this. */
export function couldNotLocateAddress(reason: string | null | undefined): boolean {
  return reason === 'no_match';
}

/** Short label on the service location card. */
export function geocodeBadgeLabel(reason: string | null | undefined): string {
  if (couldNotLocateAddress(reason)) return "Couldn't locate this address";
  if (reason === 'lookup_failed') return 'Lookup will retry';
  return 'Missing map point';
}

export type GeocodePinCue = 'approximate' | 'low_confidence';

const PRECISE_ACCURACY = new Set(['address', 'rooftop', 'point']);
const LOW_CONFIDENCE_ACCURACY = new Set(['place', 'county', 'state']);

/**
 * How much to trust a stored match. Null accuracy is an older point and stays quiet.
 * Census `address` and Geocodio `rooftop` / `point` are precise.
 * A street-range or interpolated match is approximate.
 * A place, county, state, or a score under 0.6 is low confidence.
 */
export function geocodePinCue(accuracy: string | null | undefined): GeocodePinCue | null {
  const raw = accuracy?.trim().toLowerCase() ?? '';
  if (!raw) return null;
  const head = raw.split(':')[0] ?? raw;
  if (PRECISE_ACCURACY.has(head)) return null;
  if (/^-?\d+(\.\d+)?$/.test(raw)) {
    const numeric = Number(raw);
    if (!Number.isFinite(numeric)) return 'approximate';
    if (numeric >= 0.8) return null;
    if (numeric >= 0.6) return 'approximate';
    return 'low_confidence';
  }
  if (LOW_CONFIDENCE_ACCURACY.has(head)) return 'low_confidence';
  return 'approximate';
}

/** Short badge when a saved point is not a rooftop or address match. */
export function geocodePinBadge(accuracy: string | null | undefined): string | null {
  const cue = geocodePinCue(accuracy);
  if (cue === 'low_confidence') return 'Low-confidence pin';
  if (cue === 'approximate') return 'Approximate pin';
  return null;
}

/** Sentence under the badge. Stands alone on a form that has no badge. */
export function geocodePinNote(accuracy: string | null | undefined): string | null {
  const cue = geocodePinCue(accuracy);
  if (cue === 'low_confidence') {
    return 'Low-confidence pin. The match is only a city, county, or rough area. Check the address before routing from it.';
  }
  if (cue === 'approximate') {
    return 'Approximate pin. The match is a street range, so the door may be nearby.';
  }
  return null;
}

/** Badge and note for a saved address. A missing point wins over match quality. */
export function geocodeNotice(input: {
  reason?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  addressParts: Array<string | null | undefined>;
  accuracy?: string | null;
}): { badge: string | null; note: string | null } {
  const missing = missingGeocodeMessage(input);
  if (missing) {
    return { badge: geocodeBadgeLabel(input.reason), note: missing };
  }
  const hasPoint = input.latitude != null && input.longitude != null;
  if (!hasPoint) return { badge: null, note: null };
  return { badge: geocodePinBadge(input.accuracy), note: geocodePinNote(input.accuracy) };
}

/** Sentence for an address that has text but no saved map point. */
export function missingGeocodeMessage(input: {
  reason?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  addressParts: Array<string | null | undefined>;
}): string | null {
  const hasPoint = input.latitude != null && input.longitude != null;
  const hasAddress = input.addressParts.some((part) => (part ?? '').trim().length > 0);
  if (hasPoint || !hasAddress) return null;
  const detail = geocodeReasonDetail(input.reason);
  if (detail) return `Missing map point. ${detail}`;
  return 'Missing map point. Save this address again to look it up.';
}
