import type { GeocodeResult, StoredGeocode } from './censusGeocode.ts';
import {
  propertyGeocodePatchFromResult,
  type PropertyGeocodePatch,
} from './propertyGeocodePatch.ts';
import { isMissingColumnError, selectWithoutColumn } from '@/lib/supabase/optionalColumn';

/** New columns on tenants. geocode_reason already exists. */
export const ADDRESS_GEOCODE_METADATA_COLUMNS = [
  'geocode_status',
  'geocode_source',
  'geocode_accuracy',
  'geocoded_at',
] as const;

/** New columns on cleaner homes. home_geocode_reason already exists. */
export const HOME_GEOCODE_METADATA_COLUMNS = [
  'home_geocode_status',
  'home_geocode_source',
  'home_geocode_accuracy',
  'home_geocoded_at',
] as const;

/**
 * New columns on named route places.
 * geocode_status and geocode_reason already exist from 0134.
 */
export const ROUTE_PLACE_GEOCODE_METADATA_COLUMNS = [
  'geocode_source',
  'geocode_accuracy',
  'geocoded_at',
] as const;

type ColumnError = {
  code?: string | null;
  message?: string | null;
  details?: string | null;
  hint?: string | null;
};

export function selectWithoutColumns(selectSql: string, columns: readonly string[]): string {
  return columns
    .reduce((current, column) => selectWithoutColumn(current, column), selectSql)
    .replace(/,\s*,/g, ',')
    .replace(/^\s*,\s*/, '')
    .replace(/\s*,\s*$/, '');
}

export function errorMissesAnyColumn(
  error: ColumnError | null | undefined,
  columns: readonly string[],
): boolean {
  return columns.some((column) => isMissingColumnError(error, column));
}

export function omitColumns<T extends Record<string, unknown>>(
  row: T,
  columns: readonly string[],
): T {
  const next = { ...row };
  for (const column of columns) {
    delete next[column];
  }
  return next;
}

/**
 * Column patch for one lookup.
 * A reused older point keeps its stored timestamp, including null when none was saved.
 */
export function addressGeocodeColumnsFromResult(
  result: GeocodeResult,
  recordedAt: string,
  previous?: StoredGeocode | null,
): PropertyGeocodePatch {
  const patch = propertyGeocodePatchFromResult(result, recordedAt);
  if (!result.reused) return patch;
  return {
    ...patch,
    geocoded_at: previous?.geocodedAt ?? null,
  };
}

/** Home columns use the home_ prefix. The point and the reason stay beside the metadata. */
export function homeGeocodeColumns(patch: PropertyGeocodePatch): {
  home_latitude: number | null;
  home_longitude: number | null;
  home_geocode_reason: string | null;
  home_geocode_status: PropertyGeocodePatch['geocode_status'];
  home_geocode_source: PropertyGeocodePatch['geocode_source'];
  home_geocode_accuracy: string | null;
  home_geocoded_at: string | null;
} {
  return {
    home_latitude: patch.latitude,
    home_longitude: patch.longitude,
    home_geocode_reason: patch.geocode_reason,
    home_geocode_status: patch.geocode_status,
    home_geocode_source: patch.geocode_source,
    home_geocode_accuracy: patch.geocode_accuracy,
    home_geocoded_at: patch.geocoded_at,
  };
}
