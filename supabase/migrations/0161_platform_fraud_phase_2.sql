-- Platform fraud phase 2: high-risk flag, scored signals, and incident playbook runs.
-- This file does not depend on 0156–0160. Those numbers are not used here.
-- Apply by hand. Do not apply this file from an agent.
--
-- Reads are platform-admin only (JWT app_metadata.app_role via is_platform_admin()).
-- Tenant membership does not grant access. Writes are service_role after the app
-- checks the platform admin. search_path on the helper is pinned to public.
--
-- Rollback:
--   drop table if exists public.platform_fraud_playbook_runs;
--   drop table if exists public.platform_fraud_signals;
--   drop function if exists public.platform_fraud_staff_can_read();
--   alter table public.tenants
--     drop column if exists fraud_high_risk_at,
--     drop column if exists fraud_high_risk_reason,
--     drop column if exists connect_enforcement_status,
--     drop column if exists connect_enforcement_at,
--     drop column if exists connect_enforcement_error;

alter table public.tenants
  add column if not exists fraud_high_risk_at timestamptz,
  add column if not exists fraud_high_risk_reason text,
  add column if not exists connect_enforcement_status text not null default 'none',
  add column if not exists connect_enforcement_at timestamptz,
  add column if not exists connect_enforcement_error text;

alter table public.tenants
  drop constraint if exists tenants_connect_enforcement_status_check;

alter table public.tenants
  add constraint tenants_connect_enforcement_status_check check (
    connect_enforcement_status in ('none', 'restricted', 'rejected')
  );

comment on column public.tenants.fraud_high_risk_at is
  'When set by a platform admin, Connect velocity uses the tighter high-risk caps even after the new-account window.';

comment on column public.tenants.fraud_high_risk_reason is
  'Reason stored with the high-risk flag. Cleared with the flag.';

comment on column public.tenants.connect_enforcement_status is
  'Last Stripe Express enforcement recorded locally: none, restricted (payouts paused), or rejected.';

comment on column public.tenants.connect_enforcement_error is
  'Short safe-fail note when Stripe was suppressed, unconfigured, or returned an error. Not a secret.';

create table if not exists public.platform_fraud_signals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  signal_key text not null,
  window_start date not null,
  score integer not null,
  severity text not null,
  title text not null,
  detail text not null,
  evidence jsonb not null default '{}'::jsonb,
  status text not null default 'open',
  detected_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by_user_id uuid references auth.users (id) on delete set null,
  review_note text,
  constraint platform_fraud_signals_key_check check (
    signal_key in (
      'dispute_count',
      'velocity_blocks',
      'checkout_burst',
      'card_payment_burst',
      'checkout_anomaly'
    )
  ),
  constraint platform_fraud_signals_score_check check (score between 0 and 100),
  constraint platform_fraud_signals_severity_check check (severity in ('watch', 'high')),
  constraint platform_fraud_signals_status_check check (status in ('open', 'dismissed', 'confirmed')),
  constraint platform_fraud_signals_title_len check (char_length(title) between 1 and 160),
  constraint platform_fraud_signals_detail_len check (char_length(detail) between 1 and 500)
);

comment on table public.platform_fraud_signals is
  'Platform-admin fraud signals. One row per tenant, signal, and UTC window. Tenant members cannot read these rows.';

create unique index if not exists platform_fraud_signals_tenant_key_window_uidx
  on public.platform_fraud_signals (tenant_id, signal_key, window_start);

create index if not exists platform_fraud_signals_open_idx
  on public.platform_fraud_signals (status, score desc, detected_at desc);

create table if not exists public.platform_fraud_playbook_runs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  actor_user_id uuid references auth.users (id) on delete set null,
  reason text not null,
  stripe_action text not null,
  block_owner_email boolean not null default false,
  outcome text not null,
  steps jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  constraint platform_fraud_playbook_runs_reason_len check (char_length(reason) between 1 and 500),
  constraint platform_fraud_playbook_runs_stripe_action_check check (
    stripe_action in ('none', 'restrict', 'reject')
  ),
  constraint platform_fraud_playbook_runs_outcome_check check (
    outcome in ('applied', 'partial', 'failed')
  )
);

comment on table public.platform_fraud_playbook_runs is
  'One-click incident playbook results. Each step is in steps, including Stripe safe-fails.';

create index if not exists platform_fraud_playbook_runs_tenant_idx
  on public.platform_fraud_playbook_runs (tenant_id, created_at desc);

create or replace function public.platform_fraud_staff_can_read()
returns boolean
language sql
stable
security invoker
set search_path = public
as $$
  select public.is_platform_admin();
$$;

comment on function public.platform_fraud_staff_can_read() is
  'True only when the JWT app_metadata.app_role is platform admin. Tenant membership is not enough. search_path is pinned to public.';

revoke all on function public.platform_fraud_staff_can_read() from public;
revoke all on function public.platform_fraud_staff_can_read() from anon;
grant execute on function public.platform_fraud_staff_can_read() to authenticated;
grant execute on function public.platform_fraud_staff_can_read() to service_role;

alter table public.platform_fraud_signals enable row level security;
alter table public.platform_fraud_signals force row level security;
alter table public.platform_fraud_playbook_runs enable row level security;
alter table public.platform_fraud_playbook_runs force row level security;

revoke all on table public.platform_fraud_signals from public, anon, authenticated;
revoke all on table public.platform_fraud_playbook_runs from public, anon, authenticated;

grant select on table public.platform_fraud_signals to authenticated;
grant select on table public.platform_fraud_playbook_runs to authenticated;
grant select, insert, update, delete on table public.platform_fraud_signals to service_role;
grant select, insert, update, delete on table public.platform_fraud_playbook_runs to service_role;

drop policy if exists platform_fraud_signals_staff_read on public.platform_fraud_signals;
create policy platform_fraud_signals_staff_read
  on public.platform_fraud_signals
  for select
  to authenticated
  using (public.platform_fraud_staff_can_read());

drop policy if exists platform_fraud_playbook_runs_staff_read on public.platform_fraud_playbook_runs;
create policy platform_fraud_playbook_runs_staff_read
  on public.platform_fraud_playbook_runs
  for select
  to authenticated
  using (public.platform_fraud_staff_can_read());
