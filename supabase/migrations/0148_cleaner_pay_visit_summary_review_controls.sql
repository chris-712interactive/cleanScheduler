-- Cleaner pay, visit-summary email, and review-request controls.
-- Apply by hand after 0147. Do not apply this file from an agent.

alter table public.tenant_operational_settings
  add column if not exists email_notify_visit_summary boolean not null default false,
  add column if not exists review_request_delay_hours integer not null default 0,
  add column if not exists review_request_min_days_between integer not null default 30;

alter table public.tenant_operational_settings
  drop constraint if exists tenant_operational_settings_review_delay_check;

alter table public.tenant_operational_settings
  add constraint tenant_operational_settings_review_delay_check
  check (
    review_request_delay_hours >= 0
    and review_request_delay_hours <= 720
    and review_request_min_days_between >= 0
    and review_request_min_days_between <= 365
  );

comment on column public.tenant_operational_settings.email_notify_visit_summary is
  'When true, email the customer a checklist summary after a completed service visit.';

comment on column public.tenant_operational_settings.review_request_delay_hours is
  'Hours after completion before a review request sends. Zero sends during completion.';

comment on column public.tenant_operational_settings.review_request_min_days_between is
  'Skip a review request when this customer received one inside this many days.';

alter table public.tenant_customer_profiles
  add column if not exists review_requests_opt_out boolean not null default false;

comment on column public.tenant_customer_profiles.review_requests_opt_out is
  'When true, this customer is never sent a review-request email.';

alter type public.visit_customer_email_kind add value if not exists 'visit_summary';

alter table public.tenant_visit_proof_photos
  add column if not exists checklist_item_id text null,
  add column if not exists phase text null;

alter table public.tenant_visit_proof_photos
  drop constraint if exists tenant_visit_proof_photos_phase_check;

alter table public.tenant_visit_proof_photos
  add constraint tenant_visit_proof_photos_phase_check
  check (phase is null or phase in ('before', 'after'));

alter table public.tenant_visit_proof_photos
  drop constraint if exists tenant_visit_proof_photos_checklist_item_len;

alter table public.tenant_visit_proof_photos
  add constraint tenant_visit_proof_photos_checklist_item_len
  check (checklist_item_id is null or char_length(checklist_item_id) <= 80);

comment on column public.tenant_visit_proof_photos.checklist_item_id is
  'Optional visit checklist item this photo belongs to.';

comment on column public.tenant_visit_proof_photos.phase is
  'before or after, when the photo is tied to a checklist item.';

create index if not exists tenant_visit_proof_photos_checklist_item_idx
  on public.tenant_visit_proof_photos (visit_id, checklist_item_id)
  where checklist_item_id is not null;

-- Pay profiles. Owners and admins read and write. A cleaner can read their own row.

create table if not exists public.tenant_member_pay_profiles (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  pay_type text not null,
  hourly_rate_cents integer not null default 0,
  flat_per_job_cents integer not null default 0,
  commission_bps integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tenant_member_pay_profiles_tenant_user_unique unique (tenant_id, user_id),
  constraint tenant_member_pay_profiles_pay_type_check
    check (pay_type in ('hourly', 'per_job', 'commission')),
  constraint tenant_member_pay_profiles_amounts_check
    check (
      hourly_rate_cents >= 0
      and flat_per_job_cents >= 0
      and commission_bps >= 0
      and commission_bps <= 10000
    )
);

comment on table public.tenant_member_pay_profiles is
  'Per-member wage for the cleaner pay report. One row per workspace member.';

create table if not exists public.tenant_visit_tips (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  visit_id uuid not null references public.tenant_scheduled_visits (id) on delete cascade,
  amount_cents integer not null,
  source text not null default 'completion',
  collected_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint tenant_visit_tips_amount_check check (amount_cents >= 0),
  constraint tenant_visit_tips_source_len check (char_length(source) between 1 and 40)
);

create index if not exists tenant_visit_tips_tenant_visit_idx
  on public.tenant_visit_tips (tenant_id, visit_id);

comment on table public.tenant_visit_tips is
  'Cash or recorded tip collected on a visit. Split across assignees in the pay report.';

create table if not exists public.tenant_pay_periods (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  period_start date not null,
  period_end date not null,
  status text not null default 'open',
  approved_by uuid references auth.users (id) on delete set null,
  approved_at timestamptz,
  paid_at timestamptz,
  snapshot jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tenant_pay_periods_range_unique unique (tenant_id, period_start, period_end),
  constraint tenant_pay_periods_range_check check (period_end >= period_start),
  constraint tenant_pay_periods_status_check check (status in ('open', 'approved', 'paid'))
);

create index if not exists tenant_pay_periods_tenant_status_idx
  on public.tenant_pay_periods (tenant_id, status);

comment on table public.tenant_pay_periods is
  'Payroll period for the cleaner pay report. Approved and paid periods keep their snapshot.';

create or replace function public.tenant_pay_periods_guard()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'UPDATE' then
    if old.status in ('approved', 'paid') then
      if new.period_start is distinct from old.period_start
        or new.period_end is distinct from old.period_end
        or new.snapshot is distinct from old.snapshot
        or new.tenant_id is distinct from old.tenant_id
      then
        raise exception 'pay period is locked';
      end if;
    end if;
    if old.status = 'paid' and new.status is distinct from 'paid' then
      raise exception 'paid period cannot change status';
    end if;
    if old.status = 'approved' and new.status not in ('approved', 'paid') then
      raise exception 'approved period can only be marked paid';
    end if;
    if old.status = 'open' and new.status = 'paid' then
      raise exception 'open period must be approved before it is paid';
    end if;
  end if;
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists tenant_pay_periods_guard on public.tenant_pay_periods;
create trigger tenant_pay_periods_guard
before update on public.tenant_pay_periods
for each row execute procedure public.tenant_pay_periods_guard();

alter table public.tenant_member_pay_profiles enable row level security;
alter table public.tenant_member_pay_profiles force row level security;
alter table public.tenant_visit_tips enable row level security;
alter table public.tenant_visit_tips force row level security;
alter table public.tenant_pay_periods enable row level security;
alter table public.tenant_pay_periods force row level security;

revoke all on table public.tenant_member_pay_profiles from public, anon, authenticated, service_role;
revoke all on table public.tenant_visit_tips from public, anon, authenticated, service_role;
revoke all on table public.tenant_pay_periods from public, anon, authenticated, service_role;

grant select, insert, update, delete on table public.tenant_member_pay_profiles to authenticated;
grant select, insert, update, delete on table public.tenant_member_pay_profiles to service_role;
grant select, insert, update, delete on table public.tenant_visit_tips to authenticated;
grant select, insert, update, delete on table public.tenant_visit_tips to service_role;
grant select, insert, update, delete on table public.tenant_pay_periods to authenticated;
grant select, insert, update, delete on table public.tenant_pay_periods to service_role;

drop policy if exists tenant_member_pay_profiles_select on public.tenant_member_pay_profiles;
create policy tenant_member_pay_profiles_select
  on public.tenant_member_pay_profiles
  for select
  to authenticated
  using (
    public.is_tenant_office_member(tenant_id)
    or (
      user_id = auth.uid()
      and public.has_tenant_membership(tenant_id)
    )
    or (public.is_platform_admin() and public.has_live_support_session(tenant_id))
  );

drop policy if exists tenant_member_pay_profiles_write on public.tenant_member_pay_profiles;
create policy tenant_member_pay_profiles_write
  on public.tenant_member_pay_profiles
  for all
  to authenticated
  using (public.is_tenant_office_member(tenant_id))
  with check (public.is_tenant_office_member(tenant_id));

drop policy if exists tenant_visit_tips_select on public.tenant_visit_tips;
create policy tenant_visit_tips_select
  on public.tenant_visit_tips
  for select
  to authenticated
  using (
    public.has_tenant_membership(tenant_id)
    or (public.is_platform_admin() and public.has_live_support_session(tenant_id))
  );

drop policy if exists tenant_visit_tips_write on public.tenant_visit_tips;
create policy tenant_visit_tips_write
  on public.tenant_visit_tips
  for all
  to authenticated
  using (public.is_tenant_office_member(tenant_id))
  with check (public.is_tenant_office_member(tenant_id));

drop policy if exists tenant_pay_periods_select on public.tenant_pay_periods;
create policy tenant_pay_periods_select
  on public.tenant_pay_periods
  for select
  to authenticated
  using (
    public.is_tenant_office_member(tenant_id)
    or (public.is_platform_admin() and public.has_live_support_session(tenant_id))
  );

drop policy if exists tenant_pay_periods_write on public.tenant_pay_periods;
create policy tenant_pay_periods_write
  on public.tenant_pay_periods
  for all
  to authenticated
  using (public.is_tenant_office_member(tenant_id))
  with check (public.is_tenant_office_member(tenant_id));
