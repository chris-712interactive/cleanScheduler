-- Do not apply this file from an agent.
-- Paid-shadow record (hiring desk phase 2).
-- Apply by hand after 0115. 0156 is reserved and is not this migration.
--
-- One row per application. The applicant is not a visit assignee, not a
-- membership, and not a payroll line. Shadow pay stays on this row.
--
-- Rollback:
--   alter table public.tenant_hiring_events drop constraint if exists tenant_hiring_events_type_check;
--   alter table public.tenant_hiring_events add constraint tenant_hiring_events_type_check check (
--     event_type in (
--       'applied', 'screened_out', 'offered', 'confirmed', 'expired', 'declined',
--       'reminded', 'showed', 'no_show', 'rejected', 'hired', 'withdrawn', 'deleted',
--       'mail_failed', 'canceled', 'override', 'csv_downloaded', 'link_sent', 'office_waiting'
--     )
--   );
--   drop trigger if exists tenant_hiring_shadows_scope_enforced on public.tenant_hiring_shadows;
--   drop trigger if exists tenant_hiring_shadows_set_updated_at on public.tenant_hiring_shadows;
--   drop function if exists public.enforce_hiring_shadow_scope();
--   drop table if exists public.tenant_hiring_shadows;

create table if not exists public.tenant_hiring_shadows (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  application_id uuid not null references public.tenant_hiring_applications (id) on delete cascade,
  slot_id uuid not null references public.tenant_hiring_slots (id) on delete restrict,
  visit_id uuid null references public.tenant_scheduled_visits (id) on delete set null,
  accompanied_by_user_id uuid null,
  meeting_text text not null default '',
  customer_site boolean not null default false,
  background_check_attested_at timestamptz null,
  background_check_attested_by uuid null,
  agreed_duration_minutes integer null,
  agreed_pay_cents integer null,
  outcome text not null default 'pending',
  outcome_recorded_at timestamptz null,
  outcome_recorded_by uuid null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tenant_hiring_shadows_application_uidx unique (application_id),
  constraint tenant_hiring_shadows_meeting_text_check
    check (char_length(meeting_text) <= 500),
  constraint tenant_hiring_shadows_duration_check
    check (agreed_duration_minutes is null or agreed_duration_minutes between 15 and 480),
  constraint tenant_hiring_shadows_pay_check
    check (agreed_pay_cents is null or agreed_pay_cents between 0 and 1000000),
  constraint tenant_hiring_shadows_outcome_check
    check (outcome in ('pending', 'completed', 'applicant_no_show', 'company_canceled')),
  constraint tenant_hiring_shadows_outcome_record_check check (
    (
      outcome = 'pending'
      and outcome_recorded_at is null
      and outcome_recorded_by is null
    )
    or (
      outcome <> 'pending'
      and outcome_recorded_at is not null
      and outcome_recorded_by is not null
    )
  ),
  constraint tenant_hiring_shadows_attestation_pair_check check (
    (
      background_check_attested_at is null
      and background_check_attested_by is null
    )
    or (
      background_check_attested_at is not null
      and background_check_attested_by is not null
    )
  ),
  constraint tenant_hiring_shadows_customer_site_check check (
    customer_site = false
    or (
      background_check_attested_at is not null
      and background_check_attested_by is not null
      and accompanied_by_user_id is not null
    )
  )
);

create index if not exists tenant_hiring_shadows_tenant_idx
  on public.tenant_hiring_shadows (tenant_id);

create index if not exists tenant_hiring_shadows_slot_idx
  on public.tenant_hiring_shadows (slot_id);

create index if not exists tenant_hiring_shadows_visit_idx
  on public.tenant_hiring_shadows (visit_id)
  where visit_id is not null;

comment on table public.tenant_hiring_shadows is
  'Paid shadow for one applicant. Not a visit assignee and not a payroll line. The office pays agreed_pay_cents outside the product.';

comment on column public.tenant_hiring_shadows.visit_id is
  'Optional visit in the same workspace. The applicant is never inserted into tenant_scheduled_visit_assignees.';

comment on column public.tenant_hiring_shadows.accompanied_by_user_id is
  'Active workspace member who accompanies the applicant. Required before customer_site can be true.';

comment on column public.tenant_hiring_shadows.meeting_text is
  'Office-written meeting point. Never copied from the customer property address.';

comment on column public.tenant_hiring_shadows.customer_site is
  'True only when a member attested that a background check was started and an accompanying member is set.';

comment on column public.tenant_hiring_shadows.background_check_attested_at is
  'When an office member attested that a background check was started. The product does not store a consumer report.';

comment on column public.tenant_hiring_shadows.agreed_pay_cents is
  'Pay the company agreed for this shadow, in cents. Excluded from payroll export.';

comment on column public.tenant_hiring_shadows.outcome is
  'pending, completed, applicant_no_show, or company_canceled. A recorded outcome cannot return to pending.';

create or replace function public.enforce_hiring_shadow_scope()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  app_tenant uuid;
  app_opening uuid;
  slot_tenant uuid;
  slot_opening uuid;
  open_kind text;
  open_interview text;
  visit_tenant uuid;
  property_id uuid;
  property_address text;
  meeting_norm text;
  address_norm text;
begin
  if tg_op = 'UPDATE' then
    if new.tenant_id is distinct from old.tenant_id then
      raise exception 'tenant_hiring_shadows: tenant cannot change';
    end if;
    if new.application_id is distinct from old.application_id then
      raise exception 'tenant_hiring_shadows: application cannot change';
    end if;
    if old.outcome is distinct from 'pending' and new.outcome = 'pending' then
      raise exception 'tenant_hiring_shadows: recorded outcome cannot return to pending';
    end if;
  end if;

  select a.tenant_id, a.opening_id
    into app_tenant, app_opening
  from public.tenant_hiring_applications a
  where a.id = new.application_id;

  if app_tenant is null or app_tenant is distinct from new.tenant_id then
    raise exception 'tenant_hiring_shadows: application must belong to the tenant';
  end if;

  select s.tenant_id, s.opening_id
    into slot_tenant, slot_opening
  from public.tenant_hiring_slots s
  where s.id = new.slot_id;

  if slot_tenant is null
     or slot_tenant is distinct from new.tenant_id
     or slot_opening is distinct from app_opening then
    raise exception 'tenant_hiring_shadows: slot must belong to the tenant and opening';
  end if;

  select o.kind, o.interview_kind
    into open_kind, open_interview
  from public.tenant_hiring_openings o
  where o.id = app_opening
    and o.tenant_id = new.tenant_id;

  if open_kind is distinct from 'field' or open_interview is distinct from 'paid_shadow' then
    raise exception 'tenant_hiring_shadows: only a field paid-shadow opening can record a shadow';
  end if;

  if new.visit_id is not null then
    select v.tenant_id, v.property_id
      into visit_tenant, property_id
    from public.tenant_scheduled_visits v
    where v.id = new.visit_id;

    if visit_tenant is null or visit_tenant is distinct from new.tenant_id then
      raise exception 'tenant_hiring_shadows: visit must belong to the tenant';
    end if;

    if property_id is not null then
      select p.address_line1
        into property_address
      from public.tenant_customer_properties p
      where p.id = property_id
        and p.tenant_id = new.tenant_id;

      meeting_norm := lower(regexp_replace(btrim(new.meeting_text), '\s+', ' ', 'g'));
      address_norm := lower(regexp_replace(btrim(coalesce(property_address, '')), '\s+', ' ', 'g'));
      if char_length(address_norm) >= 6 and meeting_norm = address_norm then
        raise exception 'tenant_hiring_shadows: meeting point must not copy the customer address';
      end if;
    end if;
  end if;

  if new.accompanied_by_user_id is not null
     and not exists (
       select 1
       from public.tenant_memberships m
       where m.tenant_id = new.tenant_id
         and m.user_id = new.accompanied_by_user_id
         and m.is_active
     ) then
    raise exception 'tenant_hiring_shadows: accompanying member must belong to the tenant';
  end if;

  if new.background_check_attested_by is not null
     and not exists (
       select 1
       from public.tenant_memberships m
       where m.tenant_id = new.tenant_id
         and m.user_id = new.background_check_attested_by
         and m.is_active
     ) then
    raise exception 'tenant_hiring_shadows: attestation must be an active member of the tenant';
  end if;

  if new.outcome_recorded_by is not null
     and not exists (
       select 1
       from public.tenant_memberships m
       where m.tenant_id = new.tenant_id
         and m.user_id = new.outcome_recorded_by
         and m.is_active
     ) then
    raise exception 'tenant_hiring_shadows: outcome must be recorded by an active member of the tenant';
  end if;

  return new;
end;
$$;

comment on function public.enforce_hiring_shadow_scope() is
  'Rejects a shadow whose visit, slot, application, or member is in another workspace, a non-shadow opening, a copied customer address, or a return to pending. Security definer so the check can read tenant_memberships, which authenticated cannot select. search_path is pinned to public.';

revoke all on function public.enforce_hiring_shadow_scope() from public;
revoke all on function public.enforce_hiring_shadow_scope() from anon;
grant execute on function public.enforce_hiring_shadow_scope() to authenticated;
grant execute on function public.enforce_hiring_shadow_scope() to service_role;

drop trigger if exists tenant_hiring_shadows_scope_enforced on public.tenant_hiring_shadows;
create trigger tenant_hiring_shadows_scope_enforced
before insert or update on public.tenant_hiring_shadows
for each row execute procedure public.enforce_hiring_shadow_scope();

drop trigger if exists tenant_hiring_shadows_set_updated_at on public.tenant_hiring_shadows;
create trigger tenant_hiring_shadows_set_updated_at
before update on public.tenant_hiring_shadows
for each row execute procedure public.set_updated_at();

alter table public.tenant_hiring_shadows enable row level security;
alter table public.tenant_hiring_shadows force row level security;

revoke all on table public.tenant_hiring_shadows from public, anon, authenticated, service_role;
grant select on table public.tenant_hiring_shadows to authenticated;
grant select, insert, update, delete on table public.tenant_hiring_shadows to service_role;

drop policy if exists tenant_hiring_shadows_member_read on public.tenant_hiring_shadows;
create policy tenant_hiring_shadows_member_read
  on public.tenant_hiring_shadows
  for select
  to authenticated
  using (public.can_read_hiring_desk(tenant_id));

alter table public.tenant_hiring_events
  drop constraint if exists tenant_hiring_events_type_check;

alter table public.tenant_hiring_events
  add constraint tenant_hiring_events_type_check check (
    event_type in (
      'applied',
      'screened_out',
      'offered',
      'confirmed',
      'expired',
      'declined',
      'reminded',
      'showed',
      'no_show',
      'rejected',
      'hired',
      'withdrawn',
      'deleted',
      'mail_failed',
      'canceled',
      'override',
      'csv_downloaded',
      'link_sent',
      'office_waiting',
      'shadow_saved',
      'shadow_outcome'
    )
  );
