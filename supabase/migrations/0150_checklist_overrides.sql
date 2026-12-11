-- Client and property checklist overrides.
-- Apply by hand after 0149. Do not apply this file from an agent.
--
-- One row per customer (property_id null) and one row per property.
-- mode add appends items. mode replace is the whole list at that level.
-- Owners and admins write. An active member reads a row when they can see a
-- visit for that customer (and that property, when the row is property-scoped),
-- or when they are an owner or admin. Nothing crosses tenants.
-- Each item is {id, label}. Ids are at most 80 characters. Labels are at most 120.

create or replace function public.checklist_override_items_valid(items jsonb)
returns boolean
language sql
immutable
set search_path = public
as $$
  select items is not null
    and jsonb_typeof(items) = 'array'
    and jsonb_array_length(items) <= 20
    and not exists (
      select 1
      from jsonb_array_elements(items) as elem
      where jsonb_typeof(elem) is distinct from 'object'
        or jsonb_typeof(elem -> 'id') is distinct from 'string'
        or jsonb_typeof(elem -> 'label') is distinct from 'string'
        or char_length(btrim(elem ->> 'id')) < 1
        or char_length(elem ->> 'id') > 80
        or char_length(btrim(elem ->> 'label')) < 1
        or char_length(elem ->> 'label') > 120
    );
$$;

comment on function public.checklist_override_items_valid(jsonb) is
  'True when a checklist override payload is an array of at most 20 {id, label} objects.';

revoke all on function public.checklist_override_items_valid(jsonb) from public;
revoke all on function public.checklist_override_items_valid(jsonb) from anon;
grant execute on function public.checklist_override_items_valid(jsonb) to authenticated;
grant execute on function public.checklist_override_items_valid(jsonb) to service_role;

-- Visits are not granted to authenticated in every database. A policy subquery
-- would raise 42501. This helper reads the visit as the owner and still
-- requires an active membership, so a direct call cannot see another tenant.
create or replace function public.checklist_override_has_visit(
  p_tenant uuid,
  p_customer uuid,
  p_property uuid
) returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.has_tenant_membership(p_tenant)
    and exists (
      select 1
      from public.tenant_scheduled_visits v
      where v.tenant_id = p_tenant
        and v.customer_id = p_customer
        and (
          p_property is null
          or v.property_id is not distinct from p_property
        )
    );
$$;

comment on function public.checklist_override_has_visit(uuid, uuid, uuid) is
  'True when the caller is an active member and a visit exists for this customer, and for this property when p_property is set.';

revoke all on function public.checklist_override_has_visit(uuid, uuid, uuid) from public;
revoke all on function public.checklist_override_has_visit(uuid, uuid, uuid) from anon;
grant execute on function public.checklist_override_has_visit(uuid, uuid, uuid) to authenticated;
grant execute on function public.checklist_override_has_visit(uuid, uuid, uuid) to service_role;

create table if not exists public.tenant_checklist_overrides (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  customer_id uuid not null references public.customers (id) on delete cascade,
  property_id uuid null references public.tenant_customer_properties (id) on delete cascade,
  mode text not null,
  items jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tenant_checklist_overrides_mode_check
    check (mode in ('add', 'replace')),
  constraint tenant_checklist_overrides_items_array
    check (public.checklist_override_items_valid(items)),
  constraint tenant_checklist_overrides_scope_unique
    unique nulls not distinct (tenant_id, customer_id, property_id)
);

create index if not exists tenant_checklist_overrides_customer_idx
  on public.tenant_checklist_overrides (customer_id);

create index if not exists tenant_checklist_overrides_property_idx
  on public.tenant_checklist_overrides (property_id)
  where property_id is not null;

comment on table public.tenant_checklist_overrides is
  'Checklist add or replace list for one customer, or for one of that customer''s properties. property_id null is the customer layer.';

comment on column public.tenant_checklist_overrides.mode is
  'add appends items onto the lists below. replace is the full list at this level.';

comment on column public.tenant_checklist_overrides.items is
  'Ordered checklist items [{id, label}]. Ids stay stable so visit photos can keep checklist_item_id.';

create or replace function public.enforce_checklist_override_scope()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if not exists (
    select 1
    from public.customers c
    where c.id = new.customer_id
      and c.tenant_id = new.tenant_id
  ) then
    raise exception 'tenant_checklist_overrides: customer must belong to the tenant';
  end if;

  if new.property_id is not null and not exists (
    select 1
    from public.tenant_customer_properties p
    where p.id = new.property_id
      and p.tenant_id = new.tenant_id
      and p.customer_id = new.customer_id
  ) then
    raise exception 'tenant_checklist_overrides: property must belong to the same tenant and customer';
  end if;

  return new;
end;
$$;

drop trigger if exists tenant_checklist_overrides_scope_enforced on public.tenant_checklist_overrides;
create trigger tenant_checklist_overrides_scope_enforced
before insert or update of tenant_id, customer_id, property_id
on public.tenant_checklist_overrides
for each row execute procedure public.enforce_checklist_override_scope();

alter table public.tenant_checklist_overrides enable row level security;
alter table public.tenant_checklist_overrides force row level security;

revoke all on table public.tenant_checklist_overrides from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.tenant_checklist_overrides to authenticated;
grant select, insert, update, delete on table public.tenant_checklist_overrides to service_role;

drop policy if exists tenant_checklist_overrides_select on public.tenant_checklist_overrides;
create policy tenant_checklist_overrides_select
  on public.tenant_checklist_overrides
  for select
  to authenticated
  using (
    (
      (select public.has_tenant_membership(tenant_id))
      and (
        (select public.is_tenant_office_member(tenant_id))
        or (select public.checklist_override_has_visit(tenant_id, customer_id, property_id))
      )
    )
    or (
      (select public.is_platform_admin())
      and (select public.has_live_support_session(tenant_id))
    )
  );

drop policy if exists tenant_checklist_overrides_write on public.tenant_checklist_overrides;
create policy tenant_checklist_overrides_write
  on public.tenant_checklist_overrides
  for all
  to authenticated
  using ((select public.is_tenant_office_member(tenant_id)))
  with check ((select public.is_tenant_office_member(tenant_id)));
