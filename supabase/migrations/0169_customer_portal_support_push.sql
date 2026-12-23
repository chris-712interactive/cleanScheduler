-- Customer portal closed-tab support push.
-- Apply by hand after 0168. Do not apply this file from an agent.
-- Extends 0159_support_push_subscriptions. Customers store audience
-- customer_portal. A null tenant_id is the shared my.<apex> portal. A set
-- tenant_id is a white-label customer host for that workspace.
--
-- Rollback:
--   drop policy if exists support_push_subscriptions_insert on public.support_push_subscriptions;
--   drop policy if exists support_push_subscriptions_update on public.support_push_subscriptions;
--   -- restore the 0159 policies, audience check, and scope check by re-applying 0159
--   drop function if exists public.auth_customer_linked_to_tenant(uuid);
--   drop function if exists public.auth_has_customer_portal_identity();

alter table public.support_push_subscriptions
  drop constraint if exists support_push_subscriptions_audience_check;

alter table public.support_push_subscriptions
  add constraint support_push_subscriptions_audience_check
  check (audience in ('tenant_office', 'platform_admin', 'customer_portal'));

alter table public.support_push_subscriptions
  drop constraint if exists support_push_subscriptions_scope_check;

alter table public.support_push_subscriptions
  add constraint support_push_subscriptions_scope_check
  check (
    (audience = 'tenant_office' and tenant_id is not null)
    or (audience = 'platform_admin' and tenant_id is null)
    or (audience = 'customer_portal')
  );

create index if not exists support_push_subscriptions_customer_idx
  on public.support_push_subscriptions (user_id)
  where audience = 'customer_portal';

comment on table public.support_push_subscriptions is
  'Browser Web Push subscription for closed-tab support alerts. tenant_office is an owner or admin of tenant_id. platform_admin has a null tenant_id. customer_portal is a signed-in customer identity; tenant_id is null on the shared customer host and set on a white-label customer host.';

create or replace function public.auth_has_customer_portal_identity()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.customer_identities ci
    where ci.auth_user_id = auth.uid()
  );
$$;

comment on function public.auth_has_customer_portal_identity() is
  'True when auth.uid() owns a customer identity. Security definer with search_path pinned to public.';

revoke all on function public.auth_has_customer_portal_identity() from public;
revoke all on function public.auth_has_customer_portal_identity() from anon;
grant execute on function public.auth_has_customer_portal_identity() to authenticated;
grant execute on function public.auth_has_customer_portal_identity() to service_role;

create or replace function public.auth_customer_linked_to_tenant(p_tenant uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_tenant is not null
    and exists (
      select 1
      from public.customer_identities ci
      where ci.auth_user_id = auth.uid()
        and (
          exists (
            select 1
            from public.customer_tenant_links ctl
            where ctl.customer_identity_id = ci.id
              and ctl.tenant_id = p_tenant
          )
          or exists (
            select 1
            from public.customers c
            where c.customer_identity_id = ci.id
              and c.tenant_id = p_tenant
          )
        )
    );
$$;

comment on function public.auth_customer_linked_to_tenant(uuid) is
  'True when auth.uid() is a customer of this workspace. Security definer with search_path pinned to public.';

revoke all on function public.auth_customer_linked_to_tenant(uuid) from public;
revoke all on function public.auth_customer_linked_to_tenant(uuid) from anon;
grant execute on function public.auth_customer_linked_to_tenant(uuid) to authenticated;
grant execute on function public.auth_customer_linked_to_tenant(uuid) to service_role;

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

  if new.audience not in ('tenant_office', 'platform_admin', 'customer_portal') then
    raise exception 'support_push_subscriptions: audience is not allowed';
  end if;

  return new;
end;
$$;

comment on function public.enforce_support_push_subscription_scope() is
  'Keeps a push subscription on its user and on one audience. Security definer with search_path pinned to public. Execute is limited to authenticated and service_role so the trigger can run.';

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
      or (
        audience = 'customer_portal'
        and (select public.auth_has_customer_portal_identity())
        and (
          tenant_id is null
          or (select public.auth_customer_linked_to_tenant(tenant_id))
        )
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
      or (
        audience = 'customer_portal'
        and (select public.auth_has_customer_portal_identity())
        and (
          tenant_id is null
          or (select public.auth_customer_linked_to_tenant(tenant_id))
        )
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
      or (
        audience = 'customer_portal'
        and (select public.auth_has_customer_portal_identity())
        and (
          tenant_id is null
          or (select public.auth_customer_linked_to_tenant(tenant_id))
        )
      )
    )
  );
