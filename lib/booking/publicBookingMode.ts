/**
 * Public /book mode. `public_booking_mode` is the source of truth.
 * A missing settings row matches the historical default: the request form is on.
 */
export const PUBLIC_BOOKING_UNAVAILABLE = 'Online booking is unavailable right now.';

export type PublicBookingMode = 'off' | 'request' | 'instant' | 'hybrid';

export type PublicBookingAction = 'request' | 'instant';

export function parsePublicBookingMode(raw: string | null | undefined): PublicBookingMode | null {
  if (raw === 'off' || raw === 'request' || raw === 'instant' || raw === 'hybrid') return raw;
  return null;
}

export function publicBookingModeFromRow(
  row: {
    public_booking_mode?: string | null;
    public_booking_request_enabled?: boolean | null;
  } | null,
): PublicBookingMode {
  const parsed = parsePublicBookingMode(row?.public_booking_mode);
  if (parsed) return parsed;
  if (row?.public_booking_request_enabled === false) return 'off';
  return 'request';
}

export function publicBookingModeUsesInstantSettings(mode: PublicBookingMode): boolean {
  return mode === 'instant' || mode === 'hybrid';
}

export function publicBookingModeAllowsRequest(mode: PublicBookingMode): boolean {
  return mode === 'request' || mode === 'hybrid';
}

export function publicBookingModeAllowsInstant(mode: PublicBookingMode): boolean {
  return mode === 'instant' || mode === 'hybrid';
}

/** Null when the action is allowed by mode alone. Hybrid instant still needs a customer check. */
export function publicBookingModeError(
  mode: PublicBookingMode,
  action: PublicBookingAction,
): string | null {
  if (mode === 'off') return PUBLIC_BOOKING_UNAVAILABLE;
  if (action === 'instant' && !publicBookingModeAllowsInstant(mode)) {
    return PUBLIC_BOOKING_UNAVAILABLE;
  }
  if (action === 'request' && mode === 'instant') return PUBLIC_BOOKING_UNAVAILABLE;
  if (action === 'request' && !publicBookingModeAllowsRequest(mode) && mode !== 'instant') {
    return PUBLIC_BOOKING_UNAVAILABLE;
  }
  return null;
}

export function publicBookingPageOpen(mode: PublicBookingMode): boolean {
  return mode !== 'off';
}
