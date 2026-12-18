-- Closed-tab support push subscriptions for office operators and platform admins.
-- Apply by hand after 0156. Do not apply this file from an agent.
-- 0157 and 0158 are not this migration. This file does not depend on them.
--
-- A row is one browser Push API subscription. The endpoint and keys are
-- secrets for that browser. Customers do not get rows.
--
-- Rollback:
--   drop trigger if exists support_push_subscriptions_scope_enforced on public.support_push_subscriptions;
--   drop trigger if exists support_push_subscriptions_set_updated_at on public.support_push_subscriptions;
--   drop function if exists public.enforce_support_push_subscription_scope();
--   drop table if exists public.support_push_subscriptions;

create table if not exists public.support_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  audience text not null,
  tenant_id uuid references public.tenants (id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth_key text not null,
  expiration_time timestamptz,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint support_push_subscriptions_audience_check
    check (audience in ('tenant_office', 'platform_admin')),
  constraint support_push_subscriptions_scope_check
    check (
      (audience = 'tenant_office' and tenant_id is not null)
      or (audience = 'platform_admin' and tenant_id is null)
    ),
  constraint support_push_subscriptions_endpoint_check
    check (
      char_length(endpoint) between 12 and 2000
      and endpoint like 'https://%'
    ),
  constraint support_push_subscriptions_keys_check
    check (
      char_length(p256dh) between 16 and 200
      and char_length(auth_key) between 16 and 200
      and p256dh ~ '^[A-Za-z0-9_-]+$'
      and auth_key ~ '^[A-Za-z0-9_-]+$'
    ),
  constraint support_push_subscriptions_user_agent_check
    check (user_agent is null or char_length(user_agent) <= 300)
);

create unique index if not exists support_push_subscriptions_user_endpoint_uidx
  on public.support_push_subscriptions (user_id, endpoint);

create index if not exists support_push_subscriptions_tenant_idx
  on public.support_push_subscriptions (tenant_id)
  where audience = 'tenant_office';

create index if not exists support_push_subscriptions_platform_idx
  on public.support_push_subscriptions (user_id)
  where audience = 'platform_admin';

comment on table public.support_push_subscriptions is
  'Browser Web Push subscription for closed-tab support alerts. tenant_office is an owner or admin of tenant_id. platform_admin has a null tenant_id. Customers have no rows.';

comment on column public.support_push_subscriptions.endpoint is
  'Push service URL from PushSubscription.endpoint. Treat it as a secret.';

comment on column public.support_push_subscriptions.auth_key is
  'PushSubscription key named auth. It is not a Supabase session.';

create or replace function public.enforce_support_push_subscription_scope()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.user_id is distinct from old.user_id then
    raise exception 'support_push_subscriptions: user cannot change';
  end if;

  if new.audience = 'tenant_office' and new.tenant_id is null then
    raise exception 'support_push_subscriptions: office subscription needs a workspace';
  end if;

  if new.audience = 'platform_admin' and new.tenant_id is not null then
    raise exception 'support_push_subscriptions: platform subscription has no workspace';
  end if;

  if new.audience not in ('tenant_office', 'platform_admin') then
    raise exception 'support_push_subscriptions: audience is not allowed';
  end if;

  return new;
end;
$$;

comment on function public.enforce_support_push_subscription_scope() is
  'Keeps a push subscription on its user and on one audience. Security definer with search_path pinned to public. Execute is limited to authenticated and service_role so the trigger can run.';

revoke all on function public.enforce_support_push_subscription_scope() from public;
revoke all on function public.enforce_support_push_subscription_scope() from anon;
grant execute on function public.enforce_support_push_subscription_scope() to authenticated;
grant execute on function public.enforce_support_push_subscription_scope() to service_role;

drop trigger if exists support_push_subscriptions_scope_enforced on public.support_push_subscriptions;
create trigger support_push_subscriptions_scope_enforced
before insert or update on public.support_push_subscriptions
for each row execute procedure public.enforce_support_push_subscription_scope();

drop trigger if exists support_push_subscriptions_set_updated_at on public.support_push_subscriptions;
create trigger support_push_subscriptions_set_updated_at
before update on public.support_push_subscriptions
for each row execute procedure public.set_updated_at();

alter table public.support_push_subscriptions enable row level security;
alter table public.support_push_subscriptions force row level security;

revoke all on table public.support_push_subscriptions from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.support_push_subscriptions to authenticated;
grant select, insert, update, delete on table public.support_push_subscriptions to service_role;

drop policy if exists support_push_subscriptions_select on public.support_push_subscriptions;
create policy support_push_subscriptions_select
  on public.support_push_subscriptions
  for select
  to authenticated
  using (user_id = (select auth.uid()));

comment on policy support_push_subscriptions_select on public.support_push_subscriptions is
  'A user can read only their own subscription. Postgres also applies this policy to DELETE statements that filter on columns, so a demoted user must be able to see their row in order to remove it. Insert and update stay limited to an active office or platform-admin role.';

drop policy if exists support_push_subscriptions_insert on public.support_push_subscriptions;
create policy support_push_subscriptions_insert
  on public.support_push_subscriptions
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and (
      (
        audience = 'tenant_office'
        and (select public.is_tenant_office_member(tenant_id))
      )
      or (
        audience = 'platform_admin'
        and tenant_id is null
        and (select public.is_platform_admin())
      )
    )
  );

drop policy if exists support_push_subscriptions_update on public.support_push_subscriptions;
create policy support_push_subscriptions_update
  on public.support_push_subscriptions
  for update
  to authenticated
  using (
    user_id = (select auth.uid())
    and (
      (
        audience = 'tenant_office'
        and (select public.is_tenant_office_member(tenant_id))
      )
      or (
        audience = 'platform_admin'
        and tenant_id is null
        and (select public.is_platform_admin())
      )
    )
  )
  with check (
    user_id = (select auth.uid())
    and (
      (
        audience = 'tenant_office'
        and (select public.is_tenant_office_member(tenant_id))
      )
      or (
        audience = 'platform_admin'
        and tenant_id is null
        and (select public.is_platform_admin())
      )
    )
  );

drop policy if exists support_push_subscriptions_delete on public.support_push_subscriptions;
create policy support_push_subscriptions_delete
  on public.support_push_subscriptions
  for delete
  to authenticated
  using (user_id = (select auth.uid()));

comment on policy support_push_subscriptions_delete on public.support_push_subscriptions is
  'The signed-in user can delete their own row after a demotion. Select, insert, and update still require an active office or platform-admin role.';
