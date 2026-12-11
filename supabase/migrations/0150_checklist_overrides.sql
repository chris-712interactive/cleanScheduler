-- Client and property checklist overrides.
-- Apply by hand after 0149. Do not apply this file from an agent.
--
-- One row per customer (property_id null) and one row per property.
-- mode add appends items. mode replace is the whole list at that level.
-- Owners and admins write. An active member reads a row when they can see a
-- visit for that customer (and that property, when the row is property-scoped),
-- or when they are an owner or admin. Nothing crosses tenants.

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
    check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 20),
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
        or exists (
          select 1
          from public.tenant_scheduled_visits v
          where v.tenant_id = tenant_checklist_overrides.tenant_id
            and v.customer_id = tenant_checklist_overrides.customer_id
            and (
              tenant_checklist_overrides.property_id is null
              or v.property_id is not distinct from tenant_checklist_overrides.property_id
            )
        )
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
