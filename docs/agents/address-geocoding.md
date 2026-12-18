# Address geocoding (T1)

Session notes for the service-location geocode foundation. Product behavior is in `docs/product/address-geocoding.md`.

## Decisions

- Job locations are `tenant_customer_properties`. Latitude and longitude were already there (`0101`) with `geocode_reason` (`0109`). Migration `0129` adds `geocode_status`, `geocode_source`, `geocode_accuracy`, and `geocoded_at` on that table.
- Migration `0160_property_geocode_metadata.sql` adds the same four columns on `tenants` (the business address), `tenant_member_scheduling_profiles` (prefixed `home_`), and `tenant_route_locations` (source, accuracy, and timestamp; status and reason already exist from `0134`). `0157_hiring_shadow_records.sql` is the paid-shadow record, `0158_masquerade_consent_audit.sql` is support consent, and `0159_support_push_subscriptions.sql` is closed-tab support push. None of those is this file. Do not apply `0160` from an agent. A null on an existing row is an older point: keep the coordinates, do not invent a timestamp, and do not show a quality badge.
- Match quality stays in `geocode_accuracy` (`address` / `interpolated`, Geocodio `accuracy_type`, or a 0–1 score). There is no separate viewport or normalized-address column. `normalizeGeocodeMetadata` drops a status, source, or reason outside the check constraints and clips accuracy to 80 characters.
- Writes that hit a missing column (`42703` or `PGRST204`) retry without the new columns so an address save still stores the point before `0160` is applied.
- Do not apply `0129` from an agent or from CI. The owner applies SQL by hand.
- Provider interface is `GeocodeProvider` in `lib/geo/geocodeProvider.ts`. `lookupUsAddress` calls Census, then Geocodio only when `GEOCODIO_API_KEY` is non-blank and Census did not match. Google's client remains as a response parser in `lib/geo/googleGeocode.ts` and is not called. Do not store Google or Mapbox results.
- Saves write the address (status `pending` when there is text) before `savePropertyGeocode`. That helper never throws. The address match on the update keeps a slow lookup from writing a point onto an address that has since changed.
- Unchanged text with a point, or with a terminal miss (`no_match`, `incomplete`, `outside_us`, and older Google reasons), does not call the network. `lookup_failed` is stored as `geocode_status=pending` and is tried again after `GEOCODE_OUTAGE_RETRY_MS` (60 seconds) on save, Fill schedule (`ensurePropertyGeocoded`), and the default backfill. `--retry-failed` is only for a terminal miss.
- `savePropertyGeocode` returns the column patch only when the update reports a row. A write error or zero rows leaves the card on the values already stored.
- Backfill lives in `lib/geo/backfillPropertyGeocodes.ts` and `scripts/backfill-property-geocodes.mts`. It requires `--tenant`. Default interval is 1100 ms and is clamped to 200–10000. The script's runtime imports use a `.ts` suffix so Node can load them without a bundler.
- The office badge uses "Couldn't locate this address" for `no_match` only. An outage uses "Lookup will retry".
- `CENSUS_GEOCODE_URL` is honored only for `http` on `127.0.0.1`, `localhost`, or `::1`. Anything else, including a hosted URL, keeps the Census host. The local-stack job sets it to the stub in `scripts/local-stack/geocode-stub.mjs`. Do not set `GEOCODIO_API_KEY` in that job.
- The disposable local-stack database applies every file in `supabase/migrations`, including `0129`. That is not a hosted project. Do not apply `0129` to dev or prod from CI or an agent.

## Tests

`lib/geo/geocodeProviders.test.ts` uses `lib/geo/fixtures/*.json`. No live geocoder calls. `lib/geo/backfillPropertyGeocodes.test.ts` covers a second run that does not call the provider.

## Not done here

- Stop ordering, multi-cleaner dispatch, and entitlements (T3–T6). The office day map is Schedule → Day map (`docs/product/day-map.md`).
- Manual pin placement.
- A live backfill of home and business points. The next save of that address stores the metadata.
- Hosted-dev browser pass. CI does not run Playwright or a production build.
