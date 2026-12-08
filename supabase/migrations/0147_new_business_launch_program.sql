-- New Business Launch Program.
-- Creates:
--   public.launch_program_applications
--     one row per application, monthly cycle, private proof path, status
--   public.launch_program_scores
--     need, plan quality, and local impact (1–5) plus notes
--   public.launch_program_awards
--     one award per application and per workspace, coupon, start and end dates
--   public.launch_program_checkins
--     admin-entered 6-month and 12-month survey (jobs, customers, active, subscribed)
--   storage bucket launch_program_proofs (private, 5 MB, pdf/jpeg/png)
--   indexes for cycle lookup, one open application per email, one open
--     application per registration number, and one winner per cycle
-- RLS is enabled and forced. anon and authenticated have no privileges.
-- Server routes use the service role after a platform-admin check.
-- Apply by hand. Do not apply this file from an agent.

create table public.launch_program_applications (
  id uuid primary key default gen_random_uuid(),
  cycle_month date not null,
  business_legal_name text not null,
  state_code text not null,
  formed_on date not null,
  registration_number text not null,
  registration_key text not null,
  ein text,
  owner_name text not null,
  email text not null,
  phone text not null,
  city text not null,
  services text not null,
  plans_and_impact text not null,
  proof_storage_path text not null,
  proof_mime text not null,
  proof_byte_size integer not null,
  status text not null default 'submitted',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint launch_program_applications_cycle_first
    check (extract(day from cycle_month) = 1),
  constraint launch_program_applications_state
    check (char_length(state_code) = 2),
  constraint launch_program_applications_status
    check (status in ('submitted', 'verified', 'rejected', 'winner', 'alternate')),
  constraint launch_program_applications_proof_size
    check (proof_byte_size > 0 and proof_byte_size <= 5242880),
  constraint launch_program_applications_proof_mime
    check (proof_mime in ('application/pdf', 'image/jpeg', 'image/png')),
  constraint launch_program_applications_plans_len
    check (char_length(plans_and_impact) between 20 and 2000),
  constraint launch_program_applications_ein
    check (ein is null or ein ~ '^[0-9]{9}$')
);

comment on table public.launch_program_applications is
  'Monthly New Business Launch Program applications. Proof bytes live in a private bucket. No anon or tenant access.';

create index launch_program_applications_cycle_created_idx
  on public.launch_program_applications (cycle_month, created_at desc);

create unique index launch_program_applications_cycle_email_open_idx
  on public.launch_program_applications (cycle_month, email)
  where status <> 'rejected';

create unique index launch_program_applications_cycle_registration_open_idx
  on public.launch_program_applications (cycle_month, registration_key)
  where status <> 'rejected';

create unique index launch_program_applications_one_winner_idx
  on public.launch_program_applications (cycle_month)
  where status = 'winner';

create table public.launch_program_scores (
  application_id uuid primary key
    references public.launch_program_applications (id) on delete cascade,
  need smallint not null,
  plan_quality smallint not null,
  local_impact smallint not null,
  notes text,
  scored_by uuid,
  scored_at timestamptz not null default now(),
  constraint launch_program_scores_need check (need between 1 and 5),
  constraint launch_program_scores_plan check (plan_quality between 1 and 5),
  constraint launch_program_scores_impact check (local_impact between 1 and 5),
  constraint launch_program_scores_notes_len
    check (notes is null or char_length(notes) <= 2000)
);

comment on table public.launch_program_scores is
  'Merit rubric for one application: need, plan quality, and local impact, each 1 to 5.';

create table public.launch_program_awards (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null unique
    references public.launch_program_applications (id) on delete restrict,
  tenant_id uuid not null unique
    references public.tenants (id) on delete restrict,
  coupon_id text not null,
  promotion_code_id text,
  promotion_code text,
  stripe_subscription_id text,
  applied_via text not null,
  starts_on date not null,
  ends_on date not null,
  created_at timestamptz not null default now(),
  constraint launch_program_awards_via
    check (applied_via in ('pending', 'subscription', 'promotion_code')),
  constraint launch_program_awards_period check (ends_on > starts_on),
  constraint launch_program_awards_via_fields check (
    applied_via = 'pending'
    or (applied_via = 'subscription' and stripe_subscription_id is not null)
    or (
      applied_via = 'promotion_code'
      and promotion_code_id is not null
      and promotion_code is not null
    )
  )
);

comment on table public.launch_program_awards is
  'One six-month Starter award per winning application and per workspace. applied_via pending is the claim taken before Stripe is called.';

create index launch_program_awards_starts_idx
  on public.launch_program_awards (starts_on);

create table public.launch_program_checkins (
  id uuid primary key default gen_random_uuid(),
  award_id uuid not null
    references public.launch_program_awards (id) on delete cascade,
  months_after smallint not null,
  jobs_added integer,
  customers_served integer,
  still_active boolean not null,
  still_subscribed boolean not null,
  notes text,
  recorded_at timestamptz not null default now(),
  constraint launch_program_checkins_month check (months_after in (6, 12)),
  constraint launch_program_checkins_jobs
    check (jobs_added is null or jobs_added >= 0),
  constraint launch_program_checkins_customers
    check (customers_served is null or customers_served >= 0),
  constraint launch_program_checkins_notes_len
    check (notes is null or char_length(notes) <= 2000),
  unique (award_id, months_after)
);

comment on table public.launch_program_checkins is
  'Admin-entered 6- and 12-month check-in: jobs added, customers served, and whether the workspace was active and subscribed.';

alter table public.launch_program_applications enable row level security;
alter table public.launch_program_applications force row level security;
alter table public.launch_program_scores enable row level security;
alter table public.launch_program_scores force row level security;
alter table public.launch_program_awards enable row level security;
alter table public.launch_program_awards force row level security;
alter table public.launch_program_checkins enable row level security;
alter table public.launch_program_checkins force row level security;

revoke all on table public.launch_program_applications from public, anon, authenticated;
revoke all on table public.launch_program_scores from public, anon, authenticated;
revoke all on table public.launch_program_awards from public, anon, authenticated;
revoke all on table public.launch_program_checkins from public, anon, authenticated;

grant select, insert, update, delete on table public.launch_program_applications to service_role;
grant select, insert, update, delete on table public.launch_program_scores to service_role;
grant select, insert, update, delete on table public.launch_program_awards to service_role;
grant select, insert, update, delete on table public.launch_program_checkins to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'launch_program_proofs',
  'launch_program_proofs',
  false,
  5242880,
  array['application/pdf', 'image/jpeg', 'image/png']
)
on conflict (id) do update
set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- No storage.objects policy for this bucket. Signed URLs are created with the service role.
-- anon and authenticated cannot select the objects.
