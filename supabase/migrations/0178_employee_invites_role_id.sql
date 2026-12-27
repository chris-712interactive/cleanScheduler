-- =============================================================================
-- 0178_employee_invites_role_id.sql
-- =============================================================================
-- Employee invites can name a custom workspace role. `invited_role` stays the
-- base seat (admin / employee / viewer) for seat counting and JWT hints.
-- `role_id` points at `tenant_roles` so acceptance can attach the custom grant
-- set. ON DELETE SET NULL keeps a pending invite usable as the base role if
-- the custom role is removed first.
--
-- Also tightens tenant_roles / tenant_role_permissions writes: any member
-- could previously insert or update roles through PostgREST. Writes now
-- require owner, or an active member whose role grants team.manage_roles.
-- Reads stay membership-scoped. service_role still bypasses RLS.
--
-- Apply this migration to hosted dev, then later to prod. It does not run on
-- deploy. Do not apply it from an agent.

alter table public.employee_invites
  add column if not exists role_id uuid references public.tenant_roles(id) on delete set null;

create index if not exists employee_invites_role_id_idx
  on public.employee_invites (role_id);

comment on column public.employee_invites.role_id is
  'Optional tenant_roles row for a custom (or built-in) invite. Null uses invited_role.';

create or replace function public.can_manage_tenant_roles(target_tenant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.tenant_memberships tm
    where tm.tenant_id = target_tenant_id
      and tm.user_id = auth.uid()
      and tm.is_active = true
      and (
        tm.role = 'owner'::public.tenant_role
        or exists (
          select 1
          from public.tenant_role_permissions trp
          where trp.role_id = tm.role_id
            and trp.permission_key = 'team.manage_roles'
        )
      )
  );
$$;

comment on function public.can_manage_tenant_roles(uuid) is
  'True when auth.uid() is an active owner, or an active member whose role grants team.manage_roles. Security definer so RLS can read tenant_memberships without granting that table to authenticated.';

revoke all on function public.can_manage_tenant_roles(uuid) from public;
revoke all on function public.can_manage_tenant_roles(uuid) from anon;
grant execute on function public.can_manage_tenant_roles(uuid) to authenticated;
grant execute on function public.can_manage_tenant_roles(uuid) to service_role;

drop policy if exists "tenant_roles_admin_write" on public.tenant_roles;

create policy "tenant_roles_admin_write"
  on public.tenant_roles
  for all
  using (
    (public.is_platform_admin() and public.has_live_support_session(tenant_id))
    or (
      public.can_manage_tenant_roles(tenant_id)
      and slug <> 'owner'
      and base_role <> 'owner'::public.tenant_role
    )
  )
  with check (
    (public.is_platform_admin() and public.has_live_support_session(tenant_id))
    or (
      public.can_manage_tenant_roles(tenant_id)
      and slug <> 'owner'
      and base_role <> 'owner'::public.tenant_role
    )
  );

drop policy if exists "tenant_role_permissions_admin_write" on public.tenant_role_permissions;

create policy "tenant_role_permissions_admin_write"
  on public.tenant_role_permissions
  for all
  using (
    (
      public.is_platform_admin()
      and exists (
        select 1
        from public.tenant_roles staff_role
        where staff_role.id = role_id
          and public.has_live_support_session(staff_role.tenant_id)
      )
    )
    or exists (
      select 1
      from public.tenant_roles tr
      where tr.id = role_id
        and public.can_manage_tenant_roles(tr.tenant_id)
        and tr.slug <> 'owner'
        and tr.base_role <> 'owner'::public.tenant_role
    )
  )
  with check (
    (
      public.is_platform_admin()
      and exists (
        select 1
        from public.tenant_roles staff_role
        where staff_role.id = role_id
          and public.has_live_support_session(staff_role.tenant_id)
      )
    )
    or exists (
      select 1
      from public.tenant_roles tr
      where tr.id = role_id
        and public.can_manage_tenant_roles(tr.tenant_id)
        and tr.slug <> 'owner'
        and tr.base_role <> 'owner'::public.tenant_role
    )
  );
