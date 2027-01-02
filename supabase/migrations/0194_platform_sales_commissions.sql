-- =============================================================================
-- 0194_platform_sales_commissions.sql
-- =============================================================================
-- Platform sales commission ledger for the admin-site sales portal.
-- One locked attribution per workspace. Payments, append-only ledger rows,
-- and monthly statements. Amounts are integer cents.
--
-- RLS: platform staff may read. A sales rep sees only their own rows.
-- super_admin and admin see every row. Authenticated users cannot write.
-- App writes use the service role after the matching permission check.
--
-- Apply this migration to hosted dev, then later to prod. It does not run on
-- deploy. Do not apply it from an agent.
--
-- Rollback:
--   drop trigger if exists platform_sales_leads_lock_commission on public.platform_sales_leads;
--   drop function if exists public.platform_sales_leads_lock_commission();
--   drop function if exists public.lock_platform_commission_attribution(uuid, uuid, text);
--   drop table if exists public.platform_commission_ledger;
--   drop table if exists public.platform_commission_statements;
--   drop table if exists public.platform_commission_payments;
--   drop table if exists public.platform_commission_attributions;

create table if not exists public.platform_commission_attributions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid unique references public.tenants (id) on delete set null,
  lead_id uuid references public.platform_sales_leads (id) on delete set null,
  rep_user_id uuid not null references auth.users (id),
  year_one_rate_bps integer not null default 2500,
  residual_rate_bps integer not null default 1000,
  plan text,
  billing_interval text,
  list_monthly_cents integer,
  residual_basis_cents integer,
  founding_discount boolean not null default false,
  first_paid_at timestamptz,
  year_one_ends_at timestamptz,
  residual_ends_at timestamptz,
  stripe_customer_id text,
  stripe_subscription_id text,
  cancel_at_period_end boolean not null default false,
  paid_through_at timestamptz,
  canceled_at timestamptz,
  locked_at timestamptz not null default now(),
  lock_reason text not null default 'won',
  corrected_at timestamptz,
  correction_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint platform_commission_attributions_year_one_rate
    check (year_one_rate_bps >= 0 and year_one_rate_bps <= 10000),
  constraint platform_commission_attributions_residual_rate
    check (residual_rate_bps >= 0 and residual_rate_bps <= 10000),
  constraint platform_commission_attributions_plan
    check (plan is null or plan in ('starter', 'business', 'pro')),
  constraint platform_commission_attributions_interval
    check (billing_interval is null or billing_interval in ('month', 'year')),
  constraint platform_commission_attributions_lock_reason_len
    check (char_length(lock_reason) <= 200),
  constraint platform_commission_attributions_correction_reason_len
    check (correction_reason is null or char_length(correction_reason) <= 500)
);

create index if not exists platform_commission_attributions_rep_idx
  on public.platform_commission_attributions (rep_user_id, locked_at desc);

create table if not exists public.platform_commission_payments (
  id uuid primary key default gen_random_uuid(),
  attribution_id uuid not null references public.platform_commission_attributions (id),
  tenant_id uuid references public.tenants (id) on delete set null,
  payment_key text not null,
  stripe_invoice_id text,
  stripe_charge_id text,
  stripe_payment_intent_id text,
  amount_paid_cents integer not null,
  tax_cents integer not null default 0,
  paid_at timestamptz not null,
  payable_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint platform_commission_payments_amount
    check (amount_paid_cents > 0),
  constraint platform_commission_payments_tax
    check (tax_cents >= 0),
  constraint platform_commission_payments_key_len
    check (char_length(payment_key) <= 200)
);

create unique index if not exists platform_commission_payments_key_uidx
  on public.platform_commission_payments (payment_key);

create index if not exists platform_commission_payments_charge_idx
  on public.platform_commission_payments (stripe_charge_id)
  where stripe_charge_id is not null;

create index if not exists platform_commission_payments_pi_idx
  on public.platform_commission_payments (stripe_payment_intent_id)
  where stripe_payment_intent_id is not null;

create table if not exists public.platform_commission_statements (
  id uuid primary key default gen_random_uuid(),
  rep_user_id uuid not null references auth.users (id),
  period_year integer not null,
  period_month integer not null,
  status text not null default 'owed',
  total_cents integer not null default 0,
  approved_at timestamptz,
  approved_by_user_id uuid references auth.users (id) on delete set null,
  paid_at timestamptz,
  paid_by_user_id uuid references auth.users (id) on delete set null,
  payment_reference text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint platform_commission_statements_month
    check (period_month >= 1 and period_month <= 12),
  constraint platform_commission_statements_year
    check (period_year >= 2026 and period_year <= 2100),
  constraint platform_commission_statements_status
    check (status in ('owed', 'approved', 'paid')),
  constraint platform_commission_statements_reference_len
    check (payment_reference is null or char_length(payment_reference) <= 200)
);

create unique index if not exists platform_commission_statements_rep_period_uidx
  on public.platform_commission_statements (rep_user_id, period_year, period_month);

create table if not exists public.platform_commission_ledger (
  id uuid primary key default gen_random_uuid(),
  attribution_id uuid not null references public.platform_commission_attributions (id),
  payment_id uuid references public.platform_commission_payments (id),
  statement_id uuid references public.platform_commission_statements (id) on delete set null,
  rep_user_id uuid not null references auth.users (id),
  kind text not null,
  unique_key text not null,
  amount_cents integer not null,
  rate_bps integer,
  basis_cents integer,
  company_name text,
  earned_at timestamptz not null,
  payable_at timestamptz not null,
  reverses_entry_id uuid references public.platform_commission_ledger (id),
  reason text,
  created_at timestamptz not null default now(),
  constraint platform_commission_ledger_kind
    check (kind in ('year_one', 'residual', 'reversal', 'restoration', 'adjustment')),
  constraint platform_commission_ledger_unique_key_len
    check (char_length(unique_key) <= 240),
  constraint platform_commission_ledger_reason_len
    check (reason is null or char_length(reason) <= 500)
);

create unique index if not exists platform_commission_ledger_unique_key_uidx
  on public.platform_commission_ledger (unique_key);

create index if not exists platform_commission_ledger_rep_payable_idx
  on public.platform_commission_ledger (rep_user_id, payable_at);

create index if not exists platform_commission_ledger_statement_idx
  on public.platform_commission_ledger (statement_id);

comment on table public.platform_commission_attributions is
  'Locked sales credit for one workspace. Later lead edits do not change the rep or rates.';
comment on table public.platform_commission_payments is
  'Collected platform subscription payments used for commission. Cleaning-company customer charges are excluded.';
comment on table public.platform_commission_ledger is
  'Append-only year-one, residual, reversal, restoration, and adjustment rows.';
comment on table public.platform_commission_statements is
  'One Eastern-time calendar-month statement per sales rep. Payouts are manual.';

create or replace function public.lock_platform_commission_attribution(
  p_tenant_id uuid,
  p_lead_id uuid,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  lead_row public.platform_sales_leads%rowtype;
  assignee_role text;
  existing_id uuid;
  inserted_id uuid;
begin
  if p_tenant_id is null then
    return null;
  end if;

  select id into existing_id
  from public.platform_commission_attributions
  where tenant_id = p_tenant_id;
  if existing_id is not null then
    return existing_id;
  end if;

  if p_lead_id is not null then
    select * into lead_row from public.platform_sales_leads where id = p_lead_id;
  else
    select * into lead_row from public.platform_sales_leads where tenant_id = p_tenant_id;
  end if;

  if lead_row.id is null or lead_row.assigned_to_user_id is null then
    return null;
  end if;

  select app_role::text into assignee_role
  from public.user_profiles
  where user_id = lead_row.assigned_to_user_id;

  if assignee_role is distinct from 'sales' then
    return null;
  end if;

  insert into public.platform_commission_attributions (
    tenant_id,
    lead_id,
    rep_user_id,
    lock_reason
  ) values (
    p_tenant_id,
    lead_row.id,
    lead_row.assigned_to_user_id,
    left(coalesce(nullif(trim(p_reason), ''), 'won'), 200)
  )
  on conflict (tenant_id) do nothing
  returning id into inserted_id;

  if inserted_id is null then
    select id into inserted_id
    from public.platform_commission_attributions
    where tenant_id = p_tenant_id;
  end if;

  return inserted_id;
end;
$$;

revoke all on function public.lock_platform_commission_attribution(uuid, uuid, text) from public;
revoke all on function public.lock_platform_commission_attribution(uuid, uuid, text) from anon;
revoke all on function public.lock_platform_commission_attribution(uuid, uuid, text) from authenticated;
grant execute on function public.lock_platform_commission_attribution(uuid, uuid, text) to service_role;

create or replace function public.platform_sales_leads_lock_commission()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.stage = 'won' and new.tenant_id is not null then
    perform public.lock_platform_commission_attribution(new.tenant_id, new.id, 'won');
  end if;
  return new;
end;
$$;

revoke all on function public.platform_sales_leads_lock_commission() from public;
revoke all on function public.platform_sales_leads_lock_commission() from anon;
revoke all on function public.platform_sales_leads_lock_commission() from authenticated;

drop trigger if exists platform_sales_leads_lock_commission on public.platform_sales_leads;
create trigger platform_sales_leads_lock_commission
after insert or update of stage, tenant_id, assigned_to_user_id
on public.platform_sales_leads
for each row
execute procedure public.platform_sales_leads_lock_commission();

drop trigger if exists platform_commission_attributions_set_updated_at
  on public.platform_commission_attributions;
create trigger platform_commission_attributions_set_updated_at
before update on public.platform_commission_attributions
for each row execute procedure public.set_updated_at();

drop trigger if exists platform_commission_statements_set_updated_at
  on public.platform_commission_statements;
create trigger platform_commission_statements_set_updated_at
before update on public.platform_commission_statements
for each row execute procedure public.set_updated_at();

alter table public.platform_commission_attributions enable row level security;
alter table public.platform_commission_attributions force row level security;
alter table public.platform_commission_payments enable row level security;
alter table public.platform_commission_payments force row level security;
alter table public.platform_commission_ledger enable row level security;
alter table public.platform_commission_ledger force row level security;
alter table public.platform_commission_statements enable row level security;
alter table public.platform_commission_statements force row level security;

revoke all on table public.platform_commission_attributions from public, anon, authenticated, service_role;
revoke all on table public.platform_commission_payments from public, anon, authenticated, service_role;
revoke all on table public.platform_commission_ledger from public, anon, authenticated, service_role;
revoke all on table public.platform_commission_statements from public, anon, authenticated, service_role;

grant select on table public.platform_commission_attributions to authenticated;
grant select on table public.platform_commission_payments to authenticated;
grant select on table public.platform_commission_ledger to authenticated;
grant select on table public.platform_commission_statements to authenticated;

grant select, insert, update, delete on table public.platform_commission_attributions to service_role;
grant select, insert, update, delete on table public.platform_commission_payments to service_role;
grant select, insert, update, delete on table public.platform_commission_ledger to service_role;
grant select, insert, update, delete on table public.platform_commission_statements to service_role;

drop policy if exists platform_commission_attributions_staff_read
  on public.platform_commission_attributions;
create policy platform_commission_attributions_staff_read
  on public.platform_commission_attributions
  for select
  to authenticated
  using (
    public.is_platform_staff()
    and (public.is_platform_admin() or rep_user_id = auth.uid())
  );

drop policy if exists platform_commission_payments_staff_read
  on public.platform_commission_payments;
create policy platform_commission_payments_staff_read
  on public.platform_commission_payments
  for select
  to authenticated
  using (
    public.is_platform_staff()
    and (
      public.is_platform_admin()
      or exists (
        select 1
        from public.platform_commission_attributions a
        where a.id = attribution_id
          and a.rep_user_id = auth.uid()
      )
    )
  );

drop policy if exists platform_commission_ledger_staff_read
  on public.platform_commission_ledger;
create policy platform_commission_ledger_staff_read
  on public.platform_commission_ledger
  for select
  to authenticated
  using (
    public.is_platform_staff()
    and (public.is_platform_admin() or rep_user_id = auth.uid())
  );

drop policy if exists platform_commission_statements_staff_read
  on public.platform_commission_statements;
create policy platform_commission_statements_staff_read
  on public.platform_commission_statements
  for select
  to authenticated
  using (
    public.is_platform_staff()
    and (public.is_platform_admin() or rep_user_id = auth.uid())
  );
