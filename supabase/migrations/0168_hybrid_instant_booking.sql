-- Hybrid public booking and a per-customer instant-booking permission.
-- Apply by hand after 0167. Do not apply this file from an agent.
-- Existing tenants keep off / request / instant. The new flag defaults off.

alter type public.public_booking_mode add value if not exists 'hybrid';

alter table public.tenant_customer_profiles
  add column if not exists instant_booking_allowed boolean not null default false;

comment on column public.tenant_customer_profiles.instant_booking_allowed is
  'When the workspace booking mode is hybrid, only a signed-in customer of this tenant with this flag may use instant booking. Owners and admins set it. Default false.';

comment on column public.tenant_operational_settings.public_booking_mode is
  'off hides /book. request keeps the lead form. instant lets visitors book a real visit. hybrid keeps the lead form for everyone except signed-in customers of this tenant who are allowed to instant book.';

create or replace function public.protect_tenant_customer_instant_booking_allowed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  jwt_role text := coalesce(auth.jwt() ->> 'role', '');
begin
  if tg_op = 'UPDATE'
     and new.instant_booking_allowed is not distinct from old.instant_booking_allowed then
    return new;
  end if;

  if tg_op = 'INSERT' and coalesce(new.instant_booking_allowed, false) = false then
    new.instant_booking_allowed := false;
    return new;
  end if;

  -- Service role writes only after a server action has checked owner or admin.
  -- The table owner is the migration and seed role, not an API caller.
  if jwt_role = 'service_role'
     or current_user in ('service_role', 'postgres', 'supabase_admin') then
    return new;
  end if;

  if public.is_tenant_office_member(new.tenant_id) then
    return new;
  end if;

  raise exception 'instant booking permission can only be changed by an owner or admin'
    using errcode = '42501';
end;
$$;

comment on function public.protect_tenant_customer_instant_booking_allowed() is
  'Blocks customers, cleaners, and other non-office roles from changing instant_booking_allowed.';

revoke all on function public.protect_tenant_customer_instant_booking_allowed() from public;
revoke all on function public.protect_tenant_customer_instant_booking_allowed() from anon;
revoke all on function public.protect_tenant_customer_instant_booking_allowed() from authenticated;

drop trigger if exists tenant_customer_profiles_protect_instant_booking
  on public.tenant_customer_profiles;

create trigger tenant_customer_profiles_protect_instant_booking
before insert or update of instant_booking_allowed
on public.tenant_customer_profiles
for each row
execute procedure public.protect_tenant_customer_instant_booking_allowed();

-- Table-level UPDATE still allows every column. When a role already has that
-- grant, drop it and give UPDATE back on every column except the flag.
do $$
declare
  role_name text;
  cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position)
    into cols
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'tenant_customer_profiles'
    and column_name <> 'instant_booking_allowed';

  foreach role_name in array array['anon', 'authenticated']
  loop
    if has_table_privilege(role_name, 'public.tenant_customer_profiles', 'UPDATE') then
      execute format('revoke update on table public.tenant_customer_profiles from %I', role_name);
      execute format(
        'grant update (%s) on table public.tenant_customer_profiles to %I',
        cols,
        role_name
      );
    else
      execute format(
        'revoke update (instant_booking_allowed) on table public.tenant_customer_profiles from %I',
        role_name
      );
    end if;
  end loop;
end;
$$;

revoke update (instant_booking_allowed) on table public.tenant_customer_profiles from public;
