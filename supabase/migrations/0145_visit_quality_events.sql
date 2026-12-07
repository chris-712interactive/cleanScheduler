-- Complaints and re-cleans logged against a visit.
-- Apply by hand after 0143. Do not apply this file from an agent.
-- Refunds stay on tenant_stripe_refunds. This table is only the office log.
-- Owners and admins can read. Writes are service role after the role check.

create table if not exists public.tenant_visit_quality_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  visit_id uuid not null references public.tenant_scheduled_visits (id) on delete cascade,
  customer_id uuid not null references public.customers (id) on delete cascade,
  cleaner_user_id uuid,
  kind text not null,
  note text,
  occurred_at timestamptz not null default now(),
  created_by uuid,
  created_at timestamptz not null default now(),
  constraint tenant_visit_quality_events_kind_check
    check (kind in ('complaint', 'reclean')),
  constraint tenant_visit_quality_events_note_len
    check (note is null or char_length(note) <= 2000)
);

create index if not exists tenant_visit_quality_events_tenant_occurred_idx
  on public.tenant_visit_quality_events (tenant_id, occurred_at desc);

comment on table public.tenant_visit_quality_events is
  'Office log of a complaint or a re-clean for one visit. cleaner_user_id is who the office attributes it to.';

create or replace function public.is_tenant_office_member(p_tenant uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_tenant is not null
    and exists (
      select 1
      from public.tenant_memberships m
      where m.tenant_id = p_tenant
        and m.user_id = auth.uid()
        and m.is_active
        and m.role in ('owner', 'admin')
    );
$$;

comment on function public.is_tenant_office_member(uuid) is
  'True when auth.uid() is an active owner or admin of this workspace.';

revoke all on function public.is_tenant_office_member(uuid) from public;
revoke all on function public.is_tenant_office_member(uuid) from anon;
grant execute on function public.is_tenant_office_member(uuid) to authenticated;
grant execute on function public.is_tenant_office_member(uuid) to service_role;

alter table public.tenant_visit_quality_events enable row level security;
alter table public.tenant_visit_quality_events force row level security;

revoke all on table public.tenant_visit_quality_events from public, anon, authenticated, service_role;
grant select on table public.tenant_visit_quality_events to authenticated;
grant select, insert, update, delete on table public.tenant_visit_quality_events to service_role;

drop policy if exists tenant_visit_quality_events_office_read on public.tenant_visit_quality_events;
create policy tenant_visit_quality_events_office_read
  on public.tenant_visit_quality_events
  for select
  to authenticated
  using (
    public.is_tenant_office_member(tenant_id)
    or (public.is_platform_admin() and public.has_live_support_session(tenant_id))
  );
