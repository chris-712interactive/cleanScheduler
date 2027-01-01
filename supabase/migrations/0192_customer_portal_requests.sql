-- =============================================================================
-- 0192_customer_portal_requests.sql
-- =============================================================================
-- Customer portal requests for a cleaning, a contact or property change, or a
-- visit cancellation. The office sees each request as a Messages thread. The
-- row keeps the structured details.
--
-- Customers read and insert only their own rows. Workspace members read only
-- their own workspace. Authenticated users cannot update or delete. App writes
-- use the service role after the portal checks the signed-in customer's linked
-- records.
--
-- Apply this migration to hosted dev, then later to prod. It does not run on
-- deploy. Do not apply it from an agent.
--
-- Rollback:
--   drop trigger if exists customer_portal_requests_guard on public.customer_portal_requests;
--   drop function if exists public.customer_portal_requests_guard();
--   drop table if exists public.customer_portal_requests;

create table if not exists public.customer_portal_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  customer_id uuid not null references public.customers (id) on delete cascade,
  property_id uuid references public.tenant_customer_properties (id) on delete set null,
  visit_id uuid references public.tenant_scheduled_visits (id) on delete set null,
  thread_id uuid references public.customer_support_threads (id) on delete set null,
  kind text not null,
  change_field text,
  service_label text,
  preferred_dates text,
  details text not null default '',
  status text not null default 'new',
  created_by_user_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  handled_at timestamptz,
  constraint customer_portal_requests_kind_check
    check (kind in ('cleaning', 'profile_change', 'property_change', 'cancel')),
  constraint customer_portal_requests_status_check
    check (status in ('new', 'handled', 'declined')),
  constraint customer_portal_requests_details_len
    check (char_length(details) <= 4000),
  constraint customer_portal_requests_service_len
    check (service_label is null or char_length(service_label) <= 200),
  constraint customer_portal_requests_dates_len
    check (preferred_dates is null or char_length(preferred_dates) <= 500),
  constraint customer_portal_requests_change_field_check
    check (
      change_field is null
      or change_field in ('name', 'email', 'phone', 'address', 'other')
    )
);

alter table public.customer_portal_requests
  drop constraint if exists customer_portal_requests_cancel_visit;
alter table public.customer_portal_requests
  drop constraint if exists customer_portal_requests_property_change;

create index if not exists customer_portal_requests_tenant_created_idx
  on public.customer_portal_requests (tenant_id, created_at desc);

create index if not exists customer_portal_requests_customer_created_idx
  on public.customer_portal_requests (customer_id, created_at desc);

create unique index if not exists customer_portal_requests_thread_unique
  on public.customer_portal_requests (thread_id)
  where thread_id is not null;

comment on table public.customer_portal_requests is
  'Portal request for a cleaning, a contact or property change, or a visit cancellation. The office inbox thread holds the same details.';

create or replace function public.customer_portal_requests_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  customer_tenant uuid;
begin
  select c.tenant_id into customer_tenant
  from public.customers c
  where c.id = new.customer_id;

  if customer_tenant is null or customer_tenant is distinct from new.tenant_id then
    raise exception 'customer_portal_requests customer must belong to the tenant';
  end if;

  if tg_op = 'INSERT' and new.kind = 'cancel' and new.visit_id is null then
    raise exception 'customer_portal_requests cancel requires a visit';
  end if;

  if tg_op = 'INSERT' and new.kind = 'property_change' and new.property_id is null then
    raise exception 'customer_portal_requests property change requires a property';
  end if;

  if new.property_id is not null and not exists (
    select 1
    from public.tenant_customer_properties p
    where p.id = new.property_id
      and p.customer_id = new.customer_id
      and p.tenant_id = new.tenant_id
  ) then
    raise exception 'customer_portal_requests property must belong to the customer';
  end if;

  if new.visit_id is not null and not exists (
    select 1
    from public.tenant_scheduled_visits v
    where v.id = new.visit_id
      and v.customer_id = new.customer_id
      and v.tenant_id = new.tenant_id
  ) then
    raise exception 'customer_portal_requests visit must belong to the customer';
  end if;

  if new.thread_id is not null and not exists (
    select 1
    from public.customer_support_threads t
    where t.id = new.thread_id
      and t.customer_id = new.customer_id
      and t.tenant_id = new.tenant_id
  ) then
    raise exception 'customer_portal_requests thread must belong to the customer';
  end if;

  new.updated_at = now();
  return new;
end;
$$;

revoke all on function public.customer_portal_requests_guard() from public;
revoke all on function public.customer_portal_requests_guard() from anon;
revoke all on function public.customer_portal_requests_guard() from authenticated;
grant execute on function public.customer_portal_requests_guard() to service_role;

drop trigger if exists customer_portal_requests_guard on public.customer_portal_requests;
create trigger customer_portal_requests_guard
before insert or update on public.customer_portal_requests
for each row execute procedure public.customer_portal_requests_guard();

alter table public.customer_portal_requests enable row level security;
alter table public.customer_portal_requests force row level security;

revoke all on table public.customer_portal_requests from public, anon, authenticated, service_role;

grant select, insert on table public.customer_portal_requests to authenticated;
grant select, insert, update, delete on table public.customer_portal_requests to service_role;

drop policy if exists customer_portal_requests_customer_read on public.customer_portal_requests;
create policy customer_portal_requests_customer_read
  on public.customer_portal_requests
  for select
  to authenticated
  using (public.auth_owns_customer(customer_id));

drop policy if exists customer_portal_requests_customer_insert on public.customer_portal_requests;
create policy customer_portal_requests_customer_insert
  on public.customer_portal_requests
  for insert
  to authenticated
  with check (
    public.auth_owns_customer(customer_id)
    and status = 'new'
    and handled_at is null
  );

drop policy if exists customer_portal_requests_member_read on public.customer_portal_requests;
create policy customer_portal_requests_member_read
  on public.customer_portal_requests
  for select
  to authenticated
  using (
    public.has_tenant_membership(tenant_id)
    or (public.is_platform_admin() and public.has_live_support_session(tenant_id))
  );
