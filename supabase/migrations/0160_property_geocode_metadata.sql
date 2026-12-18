-- Apply by hand. Do not run this against a hosted Supabase project from CI or an agent.
-- Service locations already store geocode status, source, accuracy, and timestamp (0129).
-- This file gives the business address, cleaner home addresses, and named route places
-- the same metadata. Prefix 0159 is unused; this file stays 0160.
-- 0157_hiring_shadow_records.sql is the paid-shadow record.
-- 0158_masquerade_consent_audit.sql is support consent. Neither is this file.
-- Existing rows keep null metadata and still use latitude and longitude.
-- No new table, policy, or grant. Row policies already cover these columns.

alter table public.tenants
  add column if not exists geocode_status text,
  add column if not exists geocode_source text,
  add column if not exists geocode_accuracy text,
  add column if not exists geocoded_at timestamptz;

alter table public.tenants
  drop constraint if exists tenants_geocode_status;

alter table public.tenants
  add constraint tenants_geocode_status
  check (
    geocode_status is null
    or geocode_status in ('pending', 'ok', 'failed')
  );

alter table public.tenants
  drop constraint if exists tenants_geocode_source;

alter table public.tenants
  add constraint tenants_geocode_source
  check (
    geocode_source is null
    or geocode_source in ('census', 'geocodio')
  );

comment on column public.tenants.geocode_status is
  'pending while a lookup is in flight, ok when a point was stored, failed when the lookup finished without a point. Null on rows saved before 0160.';

comment on column public.tenants.geocode_source is
  'Which geocoder stored the business point: census or geocodio. Null on older points and on failures.';

comment on column public.tenants.geocode_accuracy is
  'Match quality from the geocoder, such as interpolated:L, rooftop, or place. Null when unknown.';

comment on column public.tenants.geocoded_at is
  'When the last finished lookup for this business address was stored.';

alter table public.tenant_member_scheduling_profiles
  add column if not exists home_geocode_status text,
  add column if not exists home_geocode_source text,
  add column if not exists home_geocode_accuracy text,
  add column if not exists home_geocoded_at timestamptz;

alter table public.tenant_member_scheduling_profiles
  drop constraint if exists tenant_member_scheduling_profiles_home_geocode_status;

alter table public.tenant_member_scheduling_profiles
  add constraint tenant_member_scheduling_profiles_home_geocode_status
  check (
    home_geocode_status is null
    or home_geocode_status in ('pending', 'ok', 'failed')
  );

alter table public.tenant_member_scheduling_profiles
  drop constraint if exists tenant_member_scheduling_profiles_home_geocode_source;

alter table public.tenant_member_scheduling_profiles
  add constraint tenant_member_scheduling_profiles_home_geocode_source
  check (
    home_geocode_source is null
    or home_geocode_source in ('census', 'geocodio')
  );

comment on column public.tenant_member_scheduling_profiles.home_geocode_status is
  'pending while a home lookup is in flight, ok when a point was stored, failed when the lookup finished without a point. Null on rows saved before 0160.';

comment on column public.tenant_member_scheduling_profiles.home_geocode_source is
  'Which geocoder stored the home point: census or geocodio. Null on older points and on failures.';

comment on column public.tenant_member_scheduling_profiles.home_geocode_accuracy is
  'Match quality for the home point, such as interpolated:L, rooftop, or place. Null when unknown.';

comment on column public.tenant_member_scheduling_profiles.home_geocoded_at is
  'When the last finished lookup for this home address was stored.';

alter table public.tenant_route_locations
  add column if not exists geocode_source text,
  add column if not exists geocode_accuracy text,
  add column if not exists geocoded_at timestamptz;

alter table public.tenant_route_locations
  drop constraint if exists tenant_route_locations_geocode_source;

alter table public.tenant_route_locations
  add constraint tenant_route_locations_geocode_source
  check (
    geocode_source is null
    or geocode_source in ('census', 'geocodio')
  );

comment on column public.tenant_route_locations.geocode_source is
  'Which geocoder stored this start place: census or geocodio. Null on older points and on failures.';

comment on column public.tenant_route_locations.geocode_accuracy is
  'Match quality for this start place. Null when unknown.';

comment on column public.tenant_route_locations.geocoded_at is
  'When the last finished lookup for this start place was stored.';

-- RLS is unchanged.
-- tenants: tenant member policies from 0001, revised later.
-- tenant_member_scheduling_profiles: member policies from the scheduling migrations.
-- tenant_route_locations: office policies from 0134.
-- New columns are covered by those row policies. service_role already has
-- select, insert, update, and delete. anon and authenticated receive no new grant.
