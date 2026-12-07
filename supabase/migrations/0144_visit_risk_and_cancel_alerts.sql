-- Visit payment risk and in-app cancellation alerts.
-- Apply by hand after 0143. Do not apply this file from an agent.
--
-- schedule_risk stays null until a card hold fails. The visit status is unchanged,
-- so the job remains on the schedule.
-- tenant_visit_alerts is the in-app notice for the office (user_id null, owner or
-- admin) or one assigned cleaner (user_id set). Writes are service role only.

alter table public.tenant_scheduled_visits
  add column if not exists schedule_risk text;

alter table public.tenant_scheduled_visits
  drop constraint if exists tenant_scheduled_visits_schedule_risk_check;

alter table public.tenant_scheduled_visits
  add constraint tenant_scheduled_visits_schedule_risk_check
  check (schedule_risk is null or schedule_risk = 'payment_failed');

comment on column public.tenant_scheduled_visits.schedule_risk is
  'payment_failed: a card hold or authorization failed. The visit stays scheduled.';

create table if not exists public.tenant_visit_alerts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  visit_id uuid,
  kind text not null,
  user_id uuid,
  title text not null,
  body text not null,
  created_at timestamptz not null default now(),
  constraint tenant_visit_alerts_kind_check
    check (kind in ('visit_cancelled', 'payment_failed'))
);

create unique index if not exists tenant_visit_alerts_office_uidx
  on public.tenant_visit_alerts (tenant_id, visit_id, kind)
  where user_id is null and visit_id is not null;

create unique index if not exists tenant_visit_alerts_user_uidx
  on public.tenant_visit_alerts (tenant_id, visit_id, kind, user_id)
  where user_id is not null and visit_id is not null;

create index if not exists tenant_visit_alerts_tenant_created_idx
  on public.tenant_visit_alerts (tenant_id, created_at desc);

comment on table public.tenant_visit_alerts is
  'In-app notice when a visit is cancelled or a card hold fails. user_id null is the office. A set user_id is that cleaner.';

create or replace function public.can_read_visit_alert(p_tenant uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_tenant is not null
    and public.has_tenant_membership(p_tenant)
    and (
      (p_user is not null and p_user = auth.uid())
      or (
        p_user is null
        and exists (
          select 1
          from public.tenant_memberships m
          where m.tenant_id = p_tenant
            and m.user_id = auth.uid()
            and m.is_active
            and m.role in ('owner', 'admin')
        )
      )
    );
$$;

comment on function public.can_read_visit_alert(uuid, uuid) is
  'Office alerts (null user) are for owner and admin members. A cleaner alert is for that user only.';

revoke all on function public.can_read_visit_alert(uuid, uuid) from public;
revoke all on function public.can_read_visit_alert(uuid, uuid) from anon;
grant execute on function public.can_read_visit_alert(uuid, uuid) to authenticated;
grant execute on function public.can_read_visit_alert(uuid, uuid) to service_role;

alter table public.tenant_visit_alerts enable row level security;
alter table public.tenant_visit_alerts force row level security;

revoke all on table public.tenant_visit_alerts from public, anon, authenticated, service_role;
grant select on table public.tenant_visit_alerts to authenticated;
grant select, insert, update, delete on table public.tenant_visit_alerts to service_role;

drop policy if exists tenant_visit_alerts_read on public.tenant_visit_alerts;
create policy tenant_visit_alerts_read
  on public.tenant_visit_alerts
  for select
  to authenticated
  using (
    public.can_read_visit_alert(tenant_id, user_id)
    or (public.is_platform_admin() and public.has_live_support_session(tenant_id))
  );
