-- =============================================================================
-- 0191_office_staff_role.sql
-- =============================================================================
-- Adds the built-in Office staff role (slug office-staff) for every workspace
-- and the invoices.manage permission key.
--
-- Office staff uses base_role viewer so role-only admin checks stay closed and
-- the login uses an office seat. Grants: schedule, customers, quotes, invoice
-- view plus invoices.manage, messages view and reply, and team.view. No plan,
-- payment setup, team management, settings, or reports.
--
-- invoices.manage covers creating, sending, and recording payment on customer
-- invoices. Owner and Admin also receive invoices.manage. billing.manage stays
-- on payment setup, Connect, refunds, bank links, and the subscription.
--
-- Existing memberships keep their current roles. Quote, invoice, and payment
-- writes stay limited to owners and admins at the database (0186). App writes
-- already use the service role after the permission check.
--
-- Apply this migration to hosted dev, then later to prod. It does not run on
-- deploy. Do not apply it from an agent.
--
-- Rollback:
--   -- restore seed_tenant_system_roles_for_tenant from 0118, then:
--   delete from public.tenant_role_permissions
--     where permission_key = 'invoices.manage';
--   delete from public.tenant_roles
--     where is_system = true and slug = 'office-staff';

-- invoices.manage on built-in Owner and Admin
insert into public.tenant_role_permissions (role_id, permission_key)
select tr.id, 'invoices.manage'
from public.tenant_roles tr
where tr.is_system = true
  and tr.slug in ('owner', 'admin')
on conflict do nothing;

-- Seed Office staff for existing workspaces
insert into public.tenant_roles (tenant_id, name, slug, description, base_role, is_system)
select
  t.id,
  'Office staff',
  'office-staff',
  'Day-to-day schedule, customers, quotes, invoices, messages, and leads. No plan, payments setup, team, or settings.',
  'viewer'::public.tenant_role,
  true
from public.tenants t
on conflict (tenant_id, slug) do nothing;

insert into public.tenant_role_permissions (role_id, permission_key)
select tr.id, p.permission_key
from public.tenant_roles tr
cross join (
  values
    ('schedule.view'),
    ('schedule.manage'),
    ('customers.view'),
    ('customers.manage'),
    ('quotes.view'),
    ('quotes.manage'),
    ('billing.view'),
    ('invoices.manage'),
    ('messages.view'),
    ('messages.reply'),
    ('team.view')
) as p(permission_key)
where tr.is_system = true
  and tr.slug = 'office-staff'
on conflict do nothing;

create or replace function public.seed_tenant_system_roles_for_tenant()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  role_rec record;
  role_id uuid;
begin
  for role_rec in
    select *
    from (
      values
        ('Owner', 'owner', 'Full workspace control including billing and team management.', 'owner'::public.tenant_role),
        ('Admin', 'admin', 'Day-to-day workspace administration without ownership transfer.', 'admin'::public.tenant_role),
        ('Field employee', 'employee', 'Mobile-first access for crew — assigned jobs and proof photos.', 'employee'::public.tenant_role),
        ('Viewer', 'viewer', 'Read-only access for stakeholders who need visibility without changes.', 'viewer'::public.tenant_role),
        ('Office staff', 'office-staff', 'Day-to-day schedule, customers, quotes, invoices, messages, and leads. No plan, payments setup, team, or settings.', 'viewer'::public.tenant_role)
    ) as defs(name, slug, description, base_role)
  loop
    insert into public.tenant_roles (tenant_id, name, slug, description, base_role, is_system)
    values (new.id, role_rec.name, role_rec.slug, role_rec.description, role_rec.base_role, true)
    returning id into role_id;

    if role_rec.slug in ('owner', 'admin') then
      insert into public.tenant_role_permissions (role_id, permission_key)
      select role_id, p.key
      from (
        values
          ('quotes.view'),
          ('quotes.manage'),
          ('billing.view'),
          ('billing.manage'),
          ('invoices.manage'),
          ('team.view'),
          ('team.invite'),
          ('team.manage_roles'),
          ('team.manage_members'),
          ('settings.view'),
          ('settings.operations'),
          ('settings.business'),
          ('messages.view'),
          ('messages.reply'),
          ('schedule.view'),
          ('schedule.manage'),
          ('customers.view'),
          ('customers.manage'),
          ('reports.view'),
          ('reports.export'),
          ('campaigns.view'),
          ('campaigns.manage'),
          ('hiring.view'),
          ('hiring.manage'),
          ('mileage.log'),
          ('mileage.review'),
          ('mileage.manage_settings')
      ) as p(key);
    elsif role_rec.slug = 'employee' then
      insert into public.tenant_role_permissions (role_id, permission_key)
      values
        (role_id, 'schedule.view'),
        (role_id, 'settings.view'),
        (role_id, 'mileage.log');
    elsif role_rec.slug = 'viewer' then
      insert into public.tenant_role_permissions (role_id, permission_key)
      values
        (role_id, 'quotes.view'),
        (role_id, 'customers.view'),
        (role_id, 'schedule.view'),
        (role_id, 'team.view'),
        (role_id, 'messages.view'),
        (role_id, 'settings.view');
    elsif role_rec.slug = 'office-staff' then
      insert into public.tenant_role_permissions (role_id, permission_key)
      values
        (role_id, 'schedule.view'),
        (role_id, 'schedule.manage'),
        (role_id, 'customers.view'),
        (role_id, 'customers.manage'),
        (role_id, 'quotes.view'),
        (role_id, 'quotes.manage'),
        (role_id, 'billing.view'),
        (role_id, 'invoices.manage'),
        (role_id, 'messages.view'),
        (role_id, 'messages.reply'),
        (role_id, 'team.view');
    end if;
  end loop;

  return new;
end;
$$;

comment on function public.seed_tenant_system_roles_for_tenant() is
  'Seeds Owner, Admin, Field employee, Viewer, and Office staff for a new workspace.';
