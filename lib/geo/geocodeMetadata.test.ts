import { describe, expect, it } from 'vitest';
import { resolveGeocodedPoint } from './censusGeocode';
import {
  addressGeocodeColumnsFromResult,
  errorMissesAnyColumn,
  HOME_GEOCODE_METADATA_COLUMNS,
  homeGeocodeColumns,
  omitColumns,
  selectWithoutColumns,
} from './geocodeMetadata';
import { normalizeGeocodeMetadata, propertyGeocodePatchFromResult } from './propertyGeocodePatch';
import { geocodeNotice, geocodePinBadge, geocodePinCue } from './geocodeStatus';

describe('geocode pin quality', () => {
  it('stays quiet when accuracy is missing or the match is a rooftop or address', () => {
    expect(geocodePinCue(null)).toBeNull();
    expect(geocodePinCue('')).toBeNull();
    expect(geocodePinCue('  ')).toBeNull();
    expect(geocodePinBadge('address:L')).toBeNull();
    expect(geocodePinBadge('rooftop')).toBeNull();
    expect(geocodePinBadge('point')).toBeNull();
    expect(geocodePinBadge('0.9')).toBeNull();
    expect(geocodePinBadge('1')).toBeNull();
  });

  it('marks a street-range match as approximate and a place match as low confidence', () => {
    expect(geocodePinBadge('interpolated:L')).toBe('Approximate pin');
    expect(geocodePinBadge('range_interpolation')).toBe('Approximate pin');
    expect(geocodePinBadge('street_center')).toBe('Approximate pin');
    expect(geocodePinBadge('0.7')).toBe('Approximate pin');
    expect(geocodePinBadge('place')).toBe('Low-confidence pin');
    expect(geocodePinBadge('county')).toBe('Low-confidence pin');
    expect(geocodePinBadge('0.4')).toBe('Low-confidence pin');
  });

  it('shows the missing-point message before match quality, and skips a precise point', () => {
    expect(
      geocodeNotice({
        reason: 'no_match',
        latitude: null,
        longitude: null,
        accuracy: 'place',
        addressParts: ['10 Main St'],
      }).badge,
    ).toBe("Couldn't locate this address");
    expect(
      geocodeNotice({
        reason: null,
        latitude: 35.2,
        longitude: -82.1,
        accuracy: null,
        addressParts: ['10 Main St'],
      }),
    ).toEqual({ badge: null, note: null });
    expect(
      geocodeNotice({
        reason: null,
        latitude: 35.2,
        longitude: -82.1,
        accuracy: 'interpolated:R',
        addressParts: ['10 Main St'],
      }).badge,
    ).toBe('Approximate pin');
  });
});

describe('reused pre-0160 miss', () => {
  it('stays failed with no coordinates when the address text is unchanged', async () => {
    const result = await resolveGeocodedPoint(
      { line1: '10 Main St', city: 'Sylva', state: 'NC', postalCode: '28779' },
      {
        line1: '10 Main St',
        city: 'Sylva',
        state: 'NC',
        postalCode: '28779',
        latitude: null,
        longitude: null,
        geocodeStatus: null,
        reason: 'no_match',
      },
    );
    expect(result.point).toBeNull();
    expect(result.status).toBe('failed');
    expect(result.reason).toBe('no_match');
    expect(result.reused).toBe(true);
    expect(propertyGeocodePatchFromResult(result, '2026-12-18T00:00:00.000Z')).toMatchObject({
      latitude: null,
      longitude: null,
      geocode_status: 'failed',
      geocode_reason: 'no_match',
    });
  });
});

describe('geocode metadata persistence', () => {
  it('stores source, accuracy, and timestamp with a fresh point', () => {
    const patch = addressGeocodeColumnsFromResult(
      {
        point: { lat: 35.6, lng: -82.55 },
        reason: null,
        status: 'ok',
        source: 'census',
        accuracy: 'address:L',
        reused: false,
      },
      '2026-12-18T00:00:00.000Z',
    );
    expect(patch).toMatchObject({
      latitude: 35.6,
      longitude: -82.55,
      geocode_status: 'ok',
      geocode_source: 'census',
      geocode_accuracy: 'address:L',
      geocode_reason: null,
      geocoded_at: '2026-12-18T00:00:00.000Z',
    });
    expect(homeGeocodeColumns(patch)).toMatchObject({
      home_latitude: 35.6,
      home_geocode_status: 'ok',
      home_geocode_source: 'census',
      home_geocode_accuracy: 'address:L',
      home_geocoded_at: '2026-12-18T00:00:00.000Z',
    });
  });

  it('keeps a legacy point reusable without inventing metadata', () => {
    const patch = addressGeocodeColumnsFromResult(
      {
        point: { lat: 35.1, lng: -82.2 },
        reason: null,
        status: 'ok',
        source: null,
        accuracy: null,
        reused: true,
      },
      '2026-12-18T00:00:00.000Z',
      {
        latitude: 35.1,
        longitude: -82.2,
        geocodeStatus: null,
        geocodeSource: null,
        geocodeAccuracy: null,
        geocodedAt: null,
        reason: null,
      },
    );
    expect(patch.geocode_status).toBe('ok');
    expect(patch.geocode_source).toBeNull();
    expect(patch.geocode_accuracy).toBeNull();
    expect(patch.geocoded_at).toBeNull();
    expect(geocodePinBadge(patch.geocode_accuracy)).toBeNull();
  });

  it('keeps a stored timestamp when the same address is saved again', () => {
    const patch = addressGeocodeColumnsFromResult(
      {
        point: { lat: 35.1, lng: -82.2 },
        reason: null,
        status: 'ok',
        source: 'geocodio',
        accuracy: 'rooftop',
        reused: true,
      },
      '2026-12-18T00:00:00.000Z',
      {
        latitude: 35.1,
        longitude: -82.2,
        geocodeSource: 'geocodio',
        geocodeAccuracy: 'rooftop',
        geocodedAt: '2026-01-02T00:00:00.000Z',
      },
    );
    expect(patch.geocoded_at).toBe('2026-01-02T00:00:00.000Z');
    expect(patch.geocode_source).toBe('geocodio');
  });
});

describe('geocode metadata validation', () => {
  it('drops a status, source, or reason the check constraint would reject', () => {
    expect(
      normalizeGeocodeMetadata({
        latitude: 1,
        longitude: 2,
        geocode_status: 'guessed' as 'ok',
        geocode_source: 'google' as 'census',
        geocode_reason: 'mapbox',
        geocode_accuracy: 'x'.repeat(120),
        geocoded_at: '2026-12-18T00:00:00.000Z',
      }),
    ).toEqual({
      latitude: 1,
      longitude: 2,
      geocode_status: null,
      geocode_source: null,
      geocode_reason: null,
      geocode_accuracy: 'x'.repeat(80),
      geocoded_at: '2026-12-18T00:00:00.000Z',
    });
  });

  it('strips only the new columns when the migration is not applied yet', () => {
    const select = 'latitude, longitude, geocode_reason, geocode_status, geocode_source';
    expect(selectWithoutColumns(select, ['geocode_status', 'geocode_source'])).toBe(
      'latitude, longitude, geocode_reason',
    );
    expect(
      errorMissesAnyColumn(
        { code: 'PGRST204', message: "Could not find the 'home_geocode_status' column" },
        HOME_GEOCODE_METADATA_COLUMNS,
      ),
    ).toBe(true);
    expect(
      omitColumns(
        { home_latitude: 1, home_geocode_status: 'ok', home_geocode_source: 'census' },
        HOME_GEOCODE_METADATA_COLUMNS,
      ),
    ).toEqual({ home_latitude: 1 });
  });
});
