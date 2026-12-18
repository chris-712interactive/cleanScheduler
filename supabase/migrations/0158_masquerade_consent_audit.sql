-- Do not apply this file from an agent
-- Support masquerade consent, revoke, and per-action audit.
-- Apply by hand after 0155_campaign_scheduled_status.sql.
-- Does not depend on 0156 or 0157.
--
-- An owner or admin grants a 1-hour, 4-hour, or 24-hour window. Platform staff
-- can start a session only while that grant is unrevoked and unexpired.
-- has_live_support_session keeps the one-hour session clock and also requires
-- the session's grant. Revoke ends every open session for that workspace and
-- withdraws the grant in one transaction.
--
-- Rollback:
--   drop function if exists public.revoke_tenant_support_access(uuid, uuid);
--   drop function if exists public.grant_tenant_support_access(uuid, uuid, integer);
--   drop policy if exists masquerade_session_actions_office_read on public.masquerade_session_actions;
--   drop policy if exists tenant_support_access_grants_office_read on public.tenant_support_access_grants;
--   drop policy if exists masquerade_sessions_office_read on public.masquerade_sessions;
--   drop policy if exists audit_log_entries_office_support_read on public.audit_log_entries;
--   alter table public.audit_log_entries drop column if exists masquerade_session_id;
--   alter table public.masquerade_sessions drop column if exists consent_grant_id;
--   drop table if exists public.masquerade_session_actions;
--   drop table if exists public.tenant_support_access_grants;
--   Then recreate has_live_support_session from 0126_support_session_tenant_rls.sql.

create table public.tenant_support_access_grants (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  granted_by_user_id uuid not null references auth.users (id) on delete restrict,
  duration_minutes smallint not null,
  granted_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  revoked_by_user_id uuid references auth.users (id) on delete set null,
  constraint tenant_support_access_grants_duration_check
    check (duration_minutes in (60, 240, 1440)),
  constraint tenant_support_access_grants_window_check
    check (
      expires_at > granted_at
      and expires_at <= granted_at + interval '24 hours'
    )
);

comment on table public.tenant_support_access_grants is
  'Time-bounded owner or admin consent for platform support to enter this workspace. One unrevoked row per tenant. Durations are 60, 240, or 1440 minutes.';

create unique index tenant_support_access_grants_one_open
  on public.tenant_support_access_grants (tenant_id)
  where revoked_at is null;

create index tenant_support_access_grants_tenant_granted_idx
  on public.tenant_support_access_grants (tenant_id, granted_at desc);

create table public.masquerade_session_actions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  masquerade_session_id uuid references public.masquerade_sessions (id) on delete cascade,
  actor_user_id uuid references auth.users (id) on delete set null,
  action text not null,
  detail text,
  created_at timestamptz not null default now(),
  constraint masquerade_session_actions_action_check
    check (
      action in (
        'consent.grant',
        'consent.revoke',
        'session.start',
        'session.handoff',
        'session.end',
        'session.revoke',
        'view'
      )
    ),
  constraint masquerade_session_actions_detail_len
    check (detail is null or char_length(detail) <= 500)
);

comment on table public.masquerade_session_actions is
  'Actions taken around a support session: consent, start, handoff, page views, end, and revoke. Owners and admins of that workspace can read these rows.';

create index masquerade_session_actions_tenant_created_idx
  on public.masquerade_session_actions (tenant_id, created_at desc);

create index masquerade_session_actions_session_created_idx
  on public.masquerade_session_actions (masquerade_session_id, created_at desc)
  where masquerade_session_id is not null;

alter table public.masquerade_sessions
  add column consent_grant_id uuid references public.tenant_support_access_grants (id) on delete set null;

comment on column public.masquerade_sessions.consent_grant_id is
  'Grant that allowed this support session to start. Null sessions are not live.';

create index masquerade_sessions_consent_grant_idx
  on public.masquerade_sessions (consent_grant_id)
  where consent_grant_id is not null;

alter table public.audit_log_entries
  add column masquerade_session_id uuid references public.masquerade_sessions (id) on delete set null;

create index audit_log_entries_masquerade_session_idx
  on public.audit_log_entries (masquerade_session_id)
  where masquerade_session_id is not null;

-- The one-hour TTL and 60-second future skew stay. A session is live only when
-- its consent grant is for the same tenant, not revoked, and not expired.
create or replace function public.has_live_support_session(p_tenant uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_tenant is not null
    and exists (
      select 1
      from public.masquerade_sessions s
      join public.tenant_support_access_grants g on g.id = s.consent_grant_id
      where s.admin_user_id = auth.uid()
        and s.target_tenant_id = p_tenant
        and g.tenant_id = p_tenant
        and s.ended_at is null
        and g.revoked_at is null
        and g.expires_at > now()
        and s.started_at <= now() + interval '60 seconds'
        and s.started_at >= now() - interval '1 hour'
    );
$$;

comment on function public.has_live_support_session(uuid) is
  'True when auth.uid() has an open masquerade_sessions row for this tenant inside the one-hour TTL, started_at is not more than 60 seconds in the future, and that row''s consent grant is unrevoked and unexpired.';

revoke all on function public.has_live_support_session(uuid) from public;
revoke all on function public.has_live_support_session(uuid) from anon;
grant execute on function public.has_live_support_session(uuid) to authenticated;
grant execute on function public.has_live_support_session(uuid) to service_role;

create or replace function public.grant_tenant_support_access(
  p_tenant uuid,
  p_actor uuid,
  p_minutes integer
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  new_id uuid;
  opened_at timestamptz := now();
begin
  if auth.uid() is not null and auth.uid() is distinct from p_actor then
    raise exception 'support consent actor does not match the signed-in user';
  end if;

  if p_minutes not in (60, 240, 1440) then
    raise exception 'support consent duration must be 60, 240, or 1440 minutes';
  end if;

  if p_tenant is null or not exists (
    select 1
    from public.tenant_memberships m
    where m.tenant_id = p_tenant
      and m.user_id = p_actor
      and m.is_active
      and m.role in ('owner', 'admin')
  ) then
    raise exception 'support consent requires an owner or admin';
  end if;

  update public.tenant_support_access_grants
  set revoked_at = opened_at,
      revoked_by_user_id = p_actor
  where tenant_id = p_tenant
    and revoked_at is null
    and expires_at <= opened_at;

  if exists (
    select 1
    from public.tenant_support_access_grants g
    where g.tenant_id = p_tenant
      and g.revoked_at is null
      and g.expires_at > opened_at
  ) then
    raise exception 'support consent is already active';
  end if;

  insert into public.tenant_support_access_grants (
    tenant_id,
    granted_by_user_id,
    duration_minutes,
    granted_at,
    expires_at
  ) values (
    p_tenant,
    p_actor,
    p_minutes,
    opened_at,
    opened_at + make_interval(mins => p_minutes)
  )
  returning id into new_id;

  insert into public.masquerade_session_actions (
    tenant_id,
    masquerade_session_id,
    actor_user_id,
    action,
    detail
  ) values (
    p_tenant,
    null,
    p_actor,
    'consent.grant',
    case p_minutes
      when 60 then 'Support may enter for 1 hour.'
      when 240 then 'Support may enter for 4 hours.'
      else 'Support may enter for 24 hours.'
    end
  );

  insert into public.audit_log_entries (
    actor_user_id,
    action,
    target_tenant_id,
    payload
  ) values (
    p_actor,
    'support.consent.grant',
    p_tenant,
    jsonb_build_object('grant_id', new_id, 'duration_minutes', p_minutes)
  );

  return new_id;
end;
$$;

comment on function public.grant_tenant_support_access(uuid, uuid, integer) is
  'Owner or admin consent for support entry. Closes an already expired open grant, then inserts one new window. Execute is service_role only.';

revoke all on function public.grant_tenant_support_access(uuid, uuid, integer) from public;
revoke all on function public.grant_tenant_support_access(uuid, uuid, integer) from anon;
revoke all on function public.grant_tenant_support_access(uuid, uuid, integer) from authenticated;
grant execute on function public.grant_tenant_support_access(uuid, uuid, integer) to service_role;

create or replace function public.revoke_tenant_support_access(
  p_tenant uuid,
  p_actor uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  closed_at timestamptz := now();
  ended jsonb := '[]'::jsonb;
begin
  if auth.uid() is not null and auth.uid() is distinct from p_actor then
    raise exception 'support revoke actor does not match the signed-in user';
  end if;

  if p_tenant is null or not exists (
    select 1
    from public.tenant_memberships m
    where m.tenant_id = p_tenant
      and m.user_id = p_actor
      and m.is_active
      and m.role in ('owner', 'admin')
  ) then
    raise exception 'support revoke requires an owner or admin';
  end if;

  update public.tenant_support_access_grants
  set revoked_at = closed_at,
      revoked_by_user_id = p_actor
  where tenant_id = p_tenant
    and revoked_at is null;

  with closed as (
    update public.masquerade_sessions
    set ended_at = closed_at
    where target_tenant_id = p_tenant
      and ended_at is null
    returning id, admin_user_id
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object('session_id', closed.id, 'admin_user_id', closed.admin_user_id)
    ),
    '[]'::jsonb
  )
  into ended
  from closed;

  insert into public.masquerade_session_actions (
    tenant_id,
    masquerade_session_id,
    actor_user_id,
    action,
    detail
  )
  select
    p_tenant,
    (item->>'session_id')::uuid,
    p_actor,
    'session.revoke',
    'The workspace ended support access.'
  from jsonb_array_elements(ended) as item;

  insert into public.masquerade_session_actions (
    tenant_id,
    masquerade_session_id,
    actor_user_id,
    action,
    detail
  ) values (
    p_tenant,
    null,
    p_actor,
    'consent.revoke',
    'Pending and active support access was withdrawn.'
  );

  insert into public.audit_log_entries (
    actor_user_id,
    action,
    target_tenant_id,
    payload
  ) values (
    p_actor,
    'support.consent.revoke',
    p_tenant,
    jsonb_build_object('ended', ended)
  );

  return jsonb_build_object('ended', ended);
end;
$$;

comment on function public.revoke_tenant_support_access(uuid, uuid) is
  'Ends every open support session for the workspace and revokes every open consent grant. Execute is service_role only.';

revoke all on function public.revoke_tenant_support_access(uuid, uuid) from public;
revoke all on function public.revoke_tenant_support_access(uuid, uuid) from anon;
revoke all on function public.revoke_tenant_support_access(uuid, uuid) from authenticated;
grant execute on function public.revoke_tenant_support_access(uuid, uuid) to service_role;

alter table public.tenant_support_access_grants enable row level security;
alter table public.tenant_support_access_grants force row level security;
alter table public.masquerade_session_actions enable row level security;
alter table public.masquerade_session_actions force row level security;

revoke all on table public.tenant_support_access_grants from public, anon, authenticated, service_role;
grant select on table public.tenant_support_access_grants to authenticated;
grant select, insert, update, delete on table public.tenant_support_access_grants to service_role;

revoke all on table public.masquerade_session_actions from public, anon, authenticated, service_role;
grant select on table public.masquerade_session_actions to authenticated;
grant select, insert, update, delete on table public.masquerade_session_actions to service_role;

revoke all on table public.masquerade_sessions from anon;
revoke all on table public.audit_log_entries from anon;
grant select on table public.masquerade_sessions to authenticated;
grant select on table public.audit_log_entries to authenticated;

drop policy if exists tenant_support_access_grants_office_read on public.tenant_support_access_grants;
create policy tenant_support_access_grants_office_read
  on public.tenant_support_access_grants
  for select
  to authenticated
  using (
    (select public.is_tenant_office_member(tenant_id))
    or (select public.is_platform_admin())
  );

drop policy if exists masquerade_session_actions_office_read on public.masquerade_session_actions;
create policy masquerade_session_actions_office_read
  on public.masquerade_session_actions
  for select
  to authenticated
  using (
    (select public.is_tenant_office_member(tenant_id))
    or (select public.is_platform_admin())
  );

drop policy if exists masquerade_sessions_office_read on public.masquerade_sessions;
create policy masquerade_sessions_office_read
  on public.masquerade_sessions
  for select
  to authenticated
  using ((select public.is_tenant_office_member(target_tenant_id)));

drop policy if exists audit_log_entries_office_support_read on public.audit_log_entries;
create policy audit_log_entries_office_support_read
  on public.audit_log_entries
  for select
  to authenticated
  using (
    (select public.is_tenant_office_member(target_tenant_id))
    and action in (
      'masquerade.start',
      'masquerade.handoff',
      'masquerade.end',
      'support.consent.grant',
      'support.consent.revoke'
    )
  );

do $$
declare
  helper_src text;
begin
  if not exists (
    select 1
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'tenant_support_access_grants'
      and c.relrowsecurity
      and c.relforcerowsecurity
  ) then
    raise exception 'tenant_support_access_grants must enable and force row level security';
  end if;

  if not exists (
    select 1
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'masquerade_session_actions'
      and c.relrowsecurity
      and c.relforcerowsecurity
  ) then
    raise exception 'masquerade_session_actions must enable and force row level security';
  end if;

  if has_table_privilege('anon', 'public.tenant_support_access_grants', 'SELECT')
     or has_table_privilege('anon', 'public.masquerade_session_actions', 'SELECT')
     or has_table_privilege('public', 'public.tenant_support_access_grants', 'SELECT') then
    raise exception 'anon or public can read support consent tables';
  end if;

  if has_table_privilege('authenticated', 'public.tenant_support_access_grants', 'INSERT')
     or has_table_privilege('authenticated', 'public.masquerade_session_actions', 'INSERT')
     or has_table_privilege('authenticated', 'public.masquerade_session_actions', 'UPDATE') then
    raise exception 'authenticated can write support consent or session actions';
  end if;

  if has_function_privilege(
    'anon',
    'public.grant_tenant_support_access(uuid, uuid, integer)',
    'execute'
  ) or has_function_privilege(
    'authenticated',
    'public.grant_tenant_support_access(uuid, uuid, integer)',
    'execute'
  ) or has_function_privilege(
    'anon',
    'public.revoke_tenant_support_access(uuid, uuid)',
    'execute'
  ) or has_function_privilege(
    'authenticated',
    'public.revoke_tenant_support_access(uuid, uuid)',
    'execute'
  ) then
    raise exception 'anon or authenticated can execute support consent functions';
  end if;

  if not has_function_privilege(
    'service_role',
    'public.revoke_tenant_support_access(uuid, uuid)',
    'execute'
  ) then
    raise exception 'service_role cannot execute revoke_tenant_support_access';
  end if;

  select pg_get_functiondef('public.has_live_support_session(uuid)'::regprocedure)
    into helper_src;
  if helper_src is null
     or position('tenant_support_access_grants' in helper_src) = 0
     or position('interval ''1 hour''' in helper_src) = 0
     or position('interval ''60 seconds''' in helper_src) = 0 then
    raise exception 'has_live_support_session must keep the one-hour TTL and require a consent grant';
  end if;
end $$;
