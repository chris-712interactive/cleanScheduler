-- Saved crews: a named group of workspace members copied onto a visit.
-- Apply by hand after 0150. Do not apply this file from an agent.
-- 0152 is reserved for QuickBooks and is not this migration.
--
-- A visit stores assignees, not a crew id. Changing a crew later does not
-- change visits that were already assigned.
--
-- Rollback:
--   drop trigger if exists tenant_crew_members_scope_enforced on public.tenant_crew_members;
--   drop trigger if exists tenant_crews_tenant_locked on public.tenant_crews;
--   drop trigger if exists tenant_crews_set_updated_at on public.tenant_crews;
--   drop function if exists public.enforce_saved_crew_member_scope();
--   drop function if exists public.enforce_saved_crew_tenant();
--   drop table if exists public.tenant_crew_members;
--   drop table if exists public.tenant_crews;

create table if not exists public.tenant_crews (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  name text not null,
  color text null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tenant_crews_name_check
    check (char_length(btrim(name)) between 1 and 80),
  constraint tenant_crews_color_check
    check (color is null or color in ('teal', 'amber', 'rose', 'indigo', 'green', 'slate'))
);

create index if not exists tenant_crews_tenant_idx
  on public.tenant_crews (tenant_id);

create unique index if not exists tenant_crews_active_name_uidx
  on public.tenant_crews (tenant_id, lower(btrim(name)))
  where is_active;

comment on table public.tenant_crews is
  'Named crew for one workspace. is_active false is archived. Visits copy members and do not store this id.';

comment on column public.tenant_crews.color is
  'Optional swatch key: teal, amber, rose, indigo, green, or slate.';

comment on column public.tenant_crews.is_active is
  'False when the office archives the crew. Archived crews are not offered on a visit.';

create or replace function public.enforce_saved_crew_tenant()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.tenant_id is distinct from old.tenant_id then
    raise exception 'tenant_crews: tenant cannot change';
  end if;
  return new;
end;
$$;

comment on function public.enforce_saved_crew_tenant() is
  'Stops a saved crew from moving to another workspace. Security definer with search_path pinned. Execute is limited to authenticated and service_role.';

revoke all on function public.enforce_saved_crew_tenant() from public;
revoke all on function public.enforce_saved_crew_tenant() from anon;
grant execute on function public.enforce_saved_crew_tenant() to authenticated;
grant execute on function public.enforce_saved_crew_tenant() to service_role;

drop trigger if exists tenant_crews_tenant_locked on public.tenant_crews;
create trigger tenant_crews_tenant_locked
before update of tenant_id on public.tenant_crews
for each row execute procedure public.enforce_saved_crew_tenant();

drop trigger if exists tenant_crews_set_updated_at on public.tenant_crews;
create trigger tenant_crews_set_updated_at
before update on public.tenant_crews
for each row execute procedure public.set_updated_at();

create table if not exists public.tenant_crew_members (
  crew_id uuid not null references public.tenant_crews (id) on delete cascade,
  membership_id uuid not null references public.tenant_memberships (id) on delete cascade,
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (crew_id, membership_id)
);

create index if not exists tenant_crew_members_tenant_idx
  on public.tenant_crew_members (tenant_id);

create index if not exists tenant_crew_members_membership_idx
  on public.tenant_crew_members (membership_id);

comment on table public.tenant_crew_members is
  'Memberships on a saved crew. The membership and the crew must share tenant_id.';

create or replace function public.enforce_saved_crew_member_scope()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1
    from public.tenant_crews c
    where c.id = new.crew_id
      and c.tenant_id = new.tenant_id
  ) then
    raise exception 'tenant_crew_members: crew must belong to the tenant';
  end if;

  if not exists (
    select 1
    from public.tenant_memberships m
    where m.id = new.membership_id
      and m.tenant_id = new.tenant_id
  ) then
    raise exception 'tenant_crew_members: membership must belong to the tenant';
  end if;

  return new;
end;
$$;

comment on function public.enforce_saved_crew_member_scope() is
  'Rejects a crew member whose crew or membership is in another workspace. Security definer so the check can read tenant_memberships, which authenticated cannot select, and tenant_crews under forced RLS. search_path is pinned to public.';

revoke all on function public.enforce_saved_crew_member_scope() from public;
revoke all on function public.enforce_saved_crew_member_scope() from anon;
grant execute on function public.enforce_saved_crew_member_scope() to authenticated;
grant execute on function public.enforce_saved_crew_member_scope() to service_role;

drop trigger if exists tenant_crew_members_scope_enforced on public.tenant_crew_members;
create trigger tenant_crew_members_scope_enforced
before insert or update of crew_id, membership_id, tenant_id
on public.tenant_crew_members
for each row execute procedure public.enforce_saved_crew_member_scope();

alter table public.tenant_crews enable row level security;
alter table public.tenant_crews force row level security;
alter table public.tenant_crew_members enable row level security;
alter table public.tenant_crew_members force row level security;

revoke all on table public.tenant_crews from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.tenant_crews to authenticated;
grant select, insert, update, delete on table public.tenant_crews to service_role;

revoke all on table public.tenant_crew_members from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.tenant_crew_members to authenticated;
grant select, insert, update, delete on table public.tenant_crew_members to service_role;

drop policy if exists tenant_crews_select on public.tenant_crews;
create policy tenant_crews_select
  on public.tenant_crews
  for select
  to authenticated
  using (
    (select public.has_tenant_membership(tenant_id))
    or (
      (select public.is_platform_admin())
      and (select public.has_live_support_session(tenant_id))
    )
  );

drop policy if exists tenant_crews_insert on public.tenant_crews;
create policy tenant_crews_insert
  on public.tenant_crews
  for insert
  to authenticated
  with check ((select public.is_tenant_office_member(tenant_id)));

drop policy if exists tenant_crews_update on public.tenant_crews;
create policy tenant_crews_update
  on public.tenant_crews
  for update
  to authenticated
  using ((select public.is_tenant_office_member(tenant_id)))
  with check ((select public.is_tenant_office_member(tenant_id)));

drop policy if exists tenant_crews_delete on public.tenant_crews;
create policy tenant_crews_delete
  on public.tenant_crews
  for delete
  to authenticated
  using ((select public.is_tenant_office_member(tenant_id)));

drop policy if exists tenant_crew_members_select on public.tenant_crew_members;
create policy tenant_crew_members_select
  on public.tenant_crew_members
  for select
  to authenticated
  using (
    (select public.has_tenant_membership(tenant_id))
    or (
      (select public.is_platform_admin())
      and (select public.has_live_support_session(tenant_id))
    )
  );

drop policy if exists tenant_crew_members_insert on public.tenant_crew_members;
create policy tenant_crew_members_insert
  on public.tenant_crew_members
  for insert
  to authenticated
  with check ((select public.is_tenant_office_member(tenant_id)));

drop policy if exists tenant_crew_members_update on public.tenant_crew_members;
create policy tenant_crew_members_update
  on public.tenant_crew_members
  for update
  to authenticated
  using ((select public.is_tenant_office_member(tenant_id)))
  with check ((select public.is_tenant_office_member(tenant_id)));

drop policy if exists tenant_crew_members_delete on public.tenant_crew_members;
create policy tenant_crew_members_delete
  on public.tenant_crew_members
  for delete
  to authenticated
  using ((select public.is_tenant_office_member(tenant_id)));
