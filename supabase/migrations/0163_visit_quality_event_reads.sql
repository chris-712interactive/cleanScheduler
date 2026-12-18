-- Field staff can read complaints for visits they work and for other visits
-- at a property they work. Owners and admins still read the whole workspace.
-- Authenticated still cannot insert, update, or delete.
-- Apply by hand after 0162. Do not apply this file from an agent.

create index if not exists tenant_visit_quality_events_customer_idx
  on public.tenant_visit_quality_events (tenant_id, customer_id, occurred_at desc);

create index if not exists tenant_visit_quality_events_visit_idx
  on public.tenant_visit_quality_events (tenant_id, visit_id);

create index if not exists tenant_scheduled_visits_tenant_property_idx
  on public.tenant_scheduled_visits (tenant_id, property_id)
  where property_id is not null;

create or replace function public.can_read_visit_quality_event(p_tenant uuid, p_visit uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_tenant is not null
    and p_visit is not null
    and exists (
      select 1
      from public.tenant_scheduled_visits event_visit
      where event_visit.id = p_visit
        and event_visit.tenant_id = p_tenant
        and (
          public.is_tenant_office_member(p_tenant)
          or exists (
            select 1
            from public.tenant_memberships m
            where m.tenant_id = p_tenant
              and m.user_id = (select auth.uid())
              and m.is_active
              and m.role = 'employee'
              and (
                exists (
                  select 1
                  from public.tenant_scheduled_visit_assignees assigned
                  where assigned.visit_id = event_visit.id
                    and assigned.user_id = (select auth.uid())
                )
                or (
                  event_visit.property_id is not null
                  and exists (
                    select 1
                    from public.tenant_scheduled_visits worked
                    join public.tenant_scheduled_visit_assignees assigned
                      on assigned.visit_id = worked.id
                     and assigned.user_id = (select auth.uid())
                    where worked.tenant_id = event_visit.tenant_id
                      and worked.property_id = event_visit.property_id
                  )
                )
              )
          )
        )
    );
$$;

comment on function public.can_read_visit_quality_event(uuid, uuid) is
  'Owners and admins read every quality event in the workspace. An employee reads an event when assigned to that visit, or when assigned to any visit at the same property.';

revoke all on function public.can_read_visit_quality_event(uuid, uuid) from public;
revoke all on function public.can_read_visit_quality_event(uuid, uuid) from anon;
grant execute on function public.can_read_visit_quality_event(uuid, uuid) to authenticated;
grant execute on function public.can_read_visit_quality_event(uuid, uuid) to service_role;

drop policy if exists tenant_visit_quality_events_office_read on public.tenant_visit_quality_events;
drop policy if exists tenant_visit_quality_events_read on public.tenant_visit_quality_events;
create policy tenant_visit_quality_events_read
  on public.tenant_visit_quality_events
  for select
  to authenticated
  using (
    (select public.can_read_visit_quality_event(tenant_id, visit_id))
    or (public.is_platform_admin() and public.has_live_support_session(tenant_id))
  );
