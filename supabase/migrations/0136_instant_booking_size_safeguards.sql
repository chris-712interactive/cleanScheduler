-- Instant booking safeguards: property-record cache, size mismatch, price terms,
-- card authorization, arrival corrections, and optional photo / approval gates.
-- Apply by hand after 0135. Does not call RentCast or Stripe. Safe to run again.

alter table public.tenant_operational_settings
  add column if not exists instant_booking_price_terms text,
  add column if not exists instant_booking_price_terms_version integer not null default 1,
  add column if not exists instant_booking_authorize_quote boolean not null default false,
  add column if not exists instant_booking_require_photos boolean not null default false,
  add column if not exists instant_booking_min_photos integer not null default 3,
  add column if not exists instant_booking_approve_large_first_homes boolean not null default false,
  add column if not exists instant_booking_approval_sqft integer;

alter table public.tenant_operational_settings
  drop constraint if exists tenant_op_instant_terms_version_pos,
  drop constraint if exists tenant_op_instant_min_photos_range,
  drop constraint if exists tenant_op_instant_approval_sqft_pos;

alter table public.tenant_operational_settings
  add constraint tenant_op_instant_terms_version_pos
    check (instant_booking_price_terms_version >= 1),
  add constraint tenant_op_instant_min_photos_range
    check (instant_booking_min_photos between 1 and 6),
  add constraint tenant_op_instant_approval_sqft_pos
    check (instant_booking_approval_sqft is null or instant_booking_approval_sqft > 0);

comment on column public.tenant_operational_settings.instant_booking_price_terms is
  'Price-adjustment terms shown on instant booking. Null uses the application default.';

comment on column public.tenant_operational_settings.instant_booking_authorize_quote is
  'When true, instant booking authorizes the quoted price (manual capture) instead of charging a deposit.';

comment on column public.tenant_operational_settings.instant_booking_require_photos is
  'Off by default. When true, public booking must include instant_booking_min_photos images.';

comment on column public.tenant_operational_settings.instant_booking_approve_large_first_homes is
  'Off by default. First-time homes at or above instant_booking_approval_sqft stay pending until the office approves.';

alter table public.tenant_instant_bookings
  add column if not exists customer_bedrooms smallint,
  add column if not exists customer_bathrooms numeric(4, 1),
  add column if not exists customer_sqft integer,
  add column if not exists record_bedrooms smallint,
  add column if not exists record_bathrooms numeric(4, 1),
  add column if not exists record_sqft integer,
  add column if not exists record_fetched_at timestamptz,
  add column if not exists size_mismatch boolean not null default false,
  add column if not exists size_mismatch_reasons text[] not null default '{}',
  add column if not exists size_mismatch_resolved_at timestamptz,
  add column if not exists size_mismatch_resolved_by uuid,
  add column if not exists arrival_bedrooms smallint,
  add column if not exists arrival_bathrooms numeric(4, 1),
  add column if not exists arrival_sqft integer,
  add column if not exists arrival_checked_at timestamptz,
  add column if not exists arrival_checked_by uuid,
  add column if not exists quoted_amount_cents integer,
  add column if not exists adjusted_amount_cents integer,
  add column if not exists price_terms_text text,
  add column if not exists price_terms_version integer,
  add column if not exists price_terms_accepted_at timestamptz,
  add column if not exists authorization_state text not null default 'none',
  add column if not exists authorization_amount_cents integer,
  add column if not exists authorization_expires_at timestamptz,
  add column if not exists stripe_setup_intent_id text,
  add column if not exists stripe_payment_method_id text,
  add column if not exists stripe_customer_id text,
  add column if not exists extra_payment_intent_id text,
  add column if not exists balance_due_cents integer not null default 0,
  add column if not exists review_status text not null default 'none';

alter table public.tenant_instant_bookings
  drop constraint if exists tenant_instant_bookings_size_nonneg,
  drop constraint if exists tenant_instant_bookings_authorization_state_check,
  drop constraint if exists tenant_instant_bookings_review_status_check,
  drop constraint if exists tenant_instant_bookings_balance_due_nonneg;

alter table public.tenant_instant_bookings
  add constraint tenant_instant_bookings_size_nonneg
    check (
      (customer_bedrooms is null or customer_bedrooms >= 0)
      and (customer_bathrooms is null or customer_bathrooms >= 0)
      and (customer_sqft is null or customer_sqft >= 0)
      and (record_bedrooms is null or record_bedrooms >= 0)
      and (record_bathrooms is null or record_bathrooms >= 0)
      and (record_sqft is null or record_sqft >= 0)
      and (arrival_bedrooms is null or arrival_bedrooms >= 0)
      and (arrival_bathrooms is null or arrival_bathrooms >= 0)
      and (arrival_sqft is null or arrival_sqft >= 0)
      and (quoted_amount_cents is null or quoted_amount_cents >= 0)
      and (adjusted_amount_cents is null or adjusted_amount_cents >= 0)
      and (authorization_amount_cents is null or authorization_amount_cents >= 0)
    ),
  add constraint tenant_instant_bookings_authorization_state_check
    check (
      authorization_state in (
        'none',
        'pending_auth',
        'pending_setup',
        'authorized',
        'setup_saved',
        'captured',
        'captured_extra_due',
        'cancelled'
      )
    ),
  add constraint tenant_instant_bookings_review_status_check
    check (review_status in ('none', 'pending_approval', 'approved', 'declined')),
  add constraint tenant_instant_bookings_balance_due_nonneg
    check (balance_due_cents >= 0);

comment on column public.tenant_instant_bookings.authorization_state is
  'none keeps the deposit or saved-card checkout. authorize_quote uses pending_auth (manual capture) or pending_setup (card saved, authorize within 6 days of the visit).';

comment on column public.tenant_instant_bookings.review_status is
  'pending_approval holds the slot without creating a visit until the office approves a first large home.';

create index if not exists tenant_instant_bookings_size_review_idx
  on public.tenant_instant_bookings (tenant_id, created_at desc)
  where size_mismatch = true and size_mismatch_resolved_at is null;

create index if not exists tenant_instant_bookings_pending_approval_idx
  on public.tenant_instant_bookings (tenant_id, created_at desc)
  where review_status = 'pending_approval';

create table if not exists public.tenant_property_record_cache (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  address_key text not null,
  display_address text not null,
  bedrooms smallint,
  bathrooms numeric(4, 1),
  sqft integer,
  fetched_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tenant_property_record_cache_address_key_nonempty
    check (length(trim(address_key)) > 0),
  constraint tenant_property_record_cache_size_nonneg
    check (
      (bedrooms is null or bedrooms >= 0)
      and (bathrooms is null or bathrooms >= 0)
      and (sqft is null or sqft >= 0)
    ),
  unique (tenant_id, address_key)
);

create index if not exists tenant_property_record_cache_tenant_idx
  on public.tenant_property_record_cache (tenant_id, fetched_at desc);

drop trigger if exists tenant_property_record_cache_set_updated_at
  on public.tenant_property_record_cache;

create trigger tenant_property_record_cache_set_updated_at
before update on public.tenant_property_record_cache
for each row execute procedure public.set_updated_at();

comment on table public.tenant_property_record_cache is
  'RentCast property facts for one tenant and normalized address. Public booking reads this instead of calling RentCast again.';

create table if not exists public.tenant_property_record_lookup_usage (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  period_start date not null,
  remote_calls integer not null default 0,
  primary key (tenant_id, period_start),
  constraint tenant_property_record_lookup_usage_calls_nonneg
    check (remote_calls >= 0)
);

comment on table public.tenant_property_record_lookup_usage is
  'Remote RentCast calls per tenant per UTC month. Cache hits are not counted. Cap is 50.';

create table if not exists public.tenant_instant_booking_photos (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  booking_id uuid not null references public.tenant_instant_bookings (id) on delete cascade,
  storage_path text not null,
  public_url text not null,
  created_at timestamptz not null default now(),
  constraint tenant_instant_booking_photos_path_nonempty
    check (length(trim(storage_path)) > 0)
);

create index if not exists tenant_instant_booking_photos_booking_idx
  on public.tenant_instant_booking_photos (tenant_id, booking_id);

comment on table public.tenant_instant_booking_photos is
  'Optional photos required at instant booking. Files live in the visit_proof_photos bucket under booking/.';

alter table public.tenant_property_record_cache enable row level security;
alter table public.tenant_property_record_lookup_usage enable row level security;
alter table public.tenant_instant_booking_photos enable row level security;

drop policy if exists "tenant_property_record_cache_member_read"
  on public.tenant_property_record_cache;
create policy "tenant_property_record_cache_member_read"
  on public.tenant_property_record_cache
  for select
  using (
    (public.is_platform_admin() and public.has_live_support_session(tenant_id))
    or public.has_tenant_membership(tenant_id)
  );

drop policy if exists "tenant_property_record_lookup_usage_member_read"
  on public.tenant_property_record_lookup_usage;
create policy "tenant_property_record_lookup_usage_member_read"
  on public.tenant_property_record_lookup_usage
  for select
  using (
    (public.is_platform_admin() and public.has_live_support_session(tenant_id))
    or public.has_tenant_membership(tenant_id)
  );

drop policy if exists "tenant_instant_booking_photos_member_read"
  on public.tenant_instant_booking_photos;
create policy "tenant_instant_booking_photos_member_read"
  on public.tenant_instant_booking_photos
  for select
  using (
    (public.is_platform_admin() and public.has_live_support_session(tenant_id))
    or public.has_tenant_membership(tenant_id)
  );

revoke all on table public.tenant_property_record_cache from anon, authenticated;
revoke all on table public.tenant_property_record_lookup_usage from anon, authenticated;
revoke all on table public.tenant_instant_booking_photos from anon, authenticated;

grant select on table public.tenant_property_record_cache to authenticated;
grant select on table public.tenant_property_record_lookup_usage to authenticated;
grant select on table public.tenant_instant_booking_photos to authenticated;

grant select, insert, update, delete on table public.tenant_property_record_cache to service_role;
grant select, insert, update, delete on table public.tenant_property_record_lookup_usage to service_role;
grant select, insert, update, delete on table public.tenant_instant_booking_photos to service_role;

-- One row lock per tenant-month. Concurrent lookups cannot pass the cap.
create or replace function public.reserve_property_record_lookup(
  p_tenant_id uuid,
  p_period_start date,
  p_limit integer
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_calls integer;
begin
  if p_limit < 1 then
    return null;
  end if;

  insert into public.tenant_property_record_lookup_usage (tenant_id, period_start, remote_calls)
  values (p_tenant_id, p_period_start, 1)
  on conflict (tenant_id, period_start)
  do update
    set remote_calls = public.tenant_property_record_lookup_usage.remote_calls + 1
    where public.tenant_property_record_lookup_usage.remote_calls < p_limit
  returning remote_calls into v_calls;

  return v_calls;
end;
$$;

revoke all on function public.reserve_property_record_lookup(uuid, date, integer)
  from public, anon, authenticated;
grant execute on function public.reserve_property_record_lookup(uuid, date, integer) to service_role;

comment on function public.reserve_property_record_lookup(uuid, date, integer) is
  'Increments the RentCast call count when it is still under p_limit. Returns null when the cap is already reached.';
