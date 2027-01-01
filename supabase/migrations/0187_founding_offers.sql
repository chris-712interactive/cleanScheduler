-- =============================================================================
-- 0187_founding_offers.sql
-- =============================================================================
-- Founding-customer offer: one row per marked workspace, a cap of 5 enforced
-- under an advisory lock, and launch-program exclusion in both directions.
--
-- Existing billing, trials, launch awards, checkout, and purge keep working if
-- this file is applied before the app code, or if the app deploys first.
-- Founding mark, checkout, yes, reminders, and the 90-day retention fail closed
-- until this file is applied.
--
-- Apply this migration to hosted dev, then later to prod. It does not run on
-- deploy. Do not apply it from an agent.
--
-- Rollback:
--   drop trigger if exists launch_program_awards_block_founding on public.launch_program_awards;
--   drop function if exists public.launch_program_awards_block_founding();
--   drop table if exists public.founding_offer_email_deliveries;
--   drop function if exists public.release_founding_yes(uuid, text);
--   drop function if exists public.release_founding_checkout(uuid, text);
--   drop function if exists public.claim_founding_yes(uuid, text);
--   drop function if exists public.claim_founding_checkout(uuid, text, text, text);
--   drop function if exists public.unmark_founding_offer(uuid);
--   drop function if exists public.mark_founding_offer(uuid, uuid);
--   drop table if exists public.founding_offers;

create table public.founding_offers (
  tenant_id uuid primary key
    references public.tenants (id) on delete cascade,
  marked_by uuid not null,
  marked_at timestamptz not null default now(),
  plan text,
  choice text,
  choice_at timestamptz,
  free_ends_at timestamptz,
  offer_ends_at timestamptz,
  paid_started_at timestamptz,
  first_paid_at timestamptz,
  first_payment_pending_at timestamptz,
  prepaid_checkout_session_id text,
  prepaid_payment_intent_id text,
  checkout_session_id text,
  checkout_session_expires_at timestamptz,
  yes_checkout_session_id text,
  yes_checkout_session_expires_at timestamptz,
  stripe_subscription_id text,
  continue_subscription_id text,
  stripe_schedule_id text,
  stripe_payment_method_id text,
  checkout_claim_token text,
  checkout_claimed_at timestamptz,
  yes_claim_token text,
  yes_claimed_at timestamptz,
  extra_charge_alert_at timestamptz,
  extra_charge_alert_detail text,
  continue_yes_at timestamptz,
  continue_yes_by uuid,
  continue_yes_price_cents integer,
  continue_yes_shown_price text,
  reminder_21_sent_at timestamptz,
  reminder_3_sent_at timestamptz,
  reminder_21_error text,
  reminder_3_error text,
  lock_email_sent_at timestamptz,
  lock_email_error text,
  deletion_warning_sent_at timestamptz,
  deletion_warning_error text,
  status text not null default 'marked',
  refunded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint founding_offers_plan
    check (plan is null or plan in ('starter', 'business')),
  constraint founding_offers_choice
    check (choice is null or choice in ('monthly_half', 'prepaid')),
  constraint founding_offers_status
    check (status in ('marked', 'checkout_pending', 'paid', 'continued', 'locked', 'refunded')),
  constraint founding_offers_yes_price
    check (continue_yes_price_cents is null or continue_yes_price_cents > 0),
  constraint founding_offers_shown_price_len
    check (
      continue_yes_shown_price is null
      or char_length(continue_yes_shown_price) between 1 and 80
    )
);

comment on table public.founding_offers is
  'Hand-picked founding-customer offer. Cap of 5. No anon or tenant writes. Service role only after a platform-admin or billing check.';

create index founding_offers_status_offer_ends_idx
  on public.founding_offers (status, offer_ends_at);

create index founding_offers_prepaid_payment_idx
  on public.founding_offers (prepaid_payment_intent_id)
  where prepaid_payment_intent_id is not null;

alter table public.founding_offers enable row level security;
alter table public.founding_offers force row level security;

revoke all on table public.founding_offers from public, anon, authenticated;
grant select, insert, update, delete on table public.founding_offers to service_role;

create table public.founding_offer_email_deliveries (
  tenant_id uuid not null
    references public.founding_offers (tenant_id) on delete cascade,
  kind text not null,
  recipient text not null,
  sent_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, kind, recipient),
  constraint founding_offer_email_deliveries_kind
    check (kind in ('reminder_21', 'reminder_3', 'locked', 'deletion_warning')),
  constraint founding_offer_email_deliveries_recipient_len
    check (char_length(recipient) between 3 and 320)
);

comment on table public.founding_offer_email_deliveries is
  'Per-recipient founding email state. One successful send does not hide another recipient failure.';

alter table public.founding_offer_email_deliveries enable row level security;
alter table public.founding_offer_email_deliveries force row level security;
revoke all on table public.founding_offer_email_deliveries from public, anon, authenticated;
grant select, insert, update, delete on table public.founding_offer_email_deliveries to service_role;

create or replace function public.mark_founding_offer(p_tenant uuid, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  existing public.founding_offers%rowtype;
  slot_count integer;
begin
  if p_tenant is null or p_actor is null then
    return jsonb_build_object('ok', false, 'error', 'missing_args');
  end if;

  perform pg_advisory_xact_lock(87187001);

  if not exists (select 1 from public.tenants t where t.id = p_tenant) then
    return jsonb_build_object('ok', false, 'error', 'tenant_missing');
  end if;

  if exists (
    select 1 from public.launch_program_awards a where a.tenant_id = p_tenant
  ) then
    return jsonb_build_object('ok', false, 'error', 'launch_award');
  end if;

  select * into existing from public.founding_offers where tenant_id = p_tenant;
  if found then
    return jsonb_build_object('ok', true, 'idempotent', true, 'tenant_id', p_tenant);
  end if;

  select count(*) into slot_count from public.founding_offers;
  if slot_count >= 5 then
    return jsonb_build_object('ok', false, 'error', 'cap');
  end if;

  insert into public.founding_offers (tenant_id, marked_by, status)
  values (p_tenant, p_actor, 'marked');

  return jsonb_build_object('ok', true, 'idempotent', false, 'tenant_id', p_tenant);
end;
$$;

comment on function public.mark_founding_offer(uuid, uuid) is
  'Marks a workspace as a founding customer. Advisory lock keeps the cap at 5. Service role only.';

create or replace function public.unmark_founding_offer(p_tenant uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  existing public.founding_offers%rowtype;
begin
  if p_tenant is null then
    return jsonb_build_object('ok', false, 'error', 'missing_args');
  end if;

  perform pg_advisory_xact_lock(87187001);

  select * into existing from public.founding_offers where tenant_id = p_tenant;
  if not found then
    return jsonb_build_object('ok', true, 'idempotent', true);
  end if;

  if existing.paid_started_at is not null
     or existing.first_paid_at is not null
     or existing.prepaid_payment_intent_id is not null
     or existing.stripe_subscription_id is not null
     or existing.stripe_schedule_id is not null
     or existing.status in ('paid', 'continued', 'locked', 'refunded') then
    return jsonb_build_object('ok', false, 'error', 'already_paid');
  end if;

  if existing.status = 'checkout_pending'
     or existing.checkout_session_id is not null
     or existing.prepaid_checkout_session_id is not null
     or existing.yes_checkout_session_id is not null then
    return jsonb_build_object('ok', false, 'error', 'checkout_pending');
  end if;

  delete from public.founding_offers where tenant_id = p_tenant;
  return jsonb_build_object('ok', true, 'idempotent', false);
end;
$$;

comment on function public.unmark_founding_offer(uuid) is
  'Removes a founding mark only before any founding payment. Frees one slot. Service role only.';

create or replace function public.claim_founding_checkout(
  p_tenant uuid,
  p_token text,
  p_choice text,
  p_plan text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  existing public.founding_offers%rowtype;
  stale_before timestamptz := now() - interval '24 hours';
begin
  if p_tenant is null or p_token is null or length(trim(p_token)) < 8 then
    return jsonb_build_object('ok', false, 'error', 'missing_args');
  end if;
  if p_choice not in ('monthly_half', 'prepaid') then
    return jsonb_build_object('ok', false, 'error', 'choice');
  end if;
  if p_plan not in ('starter', 'business') then
    return jsonb_build_object('ok', false, 'error', 'plan');
  end if;

  perform pg_advisory_xact_lock(87187001);

  select * into existing from public.founding_offers where tenant_id = p_tenant for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  if existing.paid_started_at is not null
     or existing.first_paid_at is not null
     or existing.stripe_schedule_id is not null
     or existing.status in ('paid', 'continued', 'locked', 'refunded') then
    return jsonb_build_object('ok', false, 'error', 'already_paid');
  end if;

  if existing.checkout_claim_token is not null
     and existing.checkout_claim_token <> p_token
     and (
       (existing.checkout_session_expires_at is not null and existing.checkout_session_expires_at > now())
       or (
         existing.checkout_session_expires_at is null
         and existing.checkout_claimed_at is not null
         and existing.checkout_claimed_at > stale_before
       )
     ) then
    return jsonb_build_object(
      'ok', false,
      'error', 'in_progress',
      'checkout_session_id', existing.checkout_session_id
    );
  end if;

  update public.founding_offers
  set
    choice = p_choice,
    plan = p_plan,
    choice_at = coalesce(choice_at, now()),
    checkout_claim_token = p_token,
    checkout_claimed_at = now(),
    status = 'checkout_pending',
    updated_at = now()
  where tenant_id = p_tenant;

  return jsonb_build_object('ok', true, 'tenant_id', p_tenant);
end;
$$;

comment on function public.claim_founding_checkout(uuid, text, text, text) is
  'Claims founding checkout so two tabs cannot start two payments. Service role only.';

create or replace function public.claim_founding_yes(p_tenant uuid, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  existing public.founding_offers%rowtype;
  stale_before timestamptz := now() - interval '24 hours';
begin
  if p_tenant is null or p_token is null or length(trim(p_token)) < 8 then
    return jsonb_build_object('ok', false, 'error', 'missing_args');
  end if;

  perform pg_advisory_xact_lock(87187001);

  select * into existing from public.founding_offers where tenant_id = p_tenant for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  if existing.continue_yes_at is not null or existing.status = 'continued' then
    return jsonb_build_object('ok', false, 'error', 'already_yes');
  end if;

  if existing.first_paid_at is null and existing.paid_started_at is null then
    return jsonb_build_object('ok', false, 'error', 'not_paid');
  end if;

  if existing.yes_claim_token is not null
     and existing.yes_claim_token <> p_token
     and (
       (existing.yes_checkout_session_expires_at is not null and existing.yes_checkout_session_expires_at > now())
       or (
         existing.yes_checkout_session_expires_at is null
         and existing.yes_claimed_at is not null
         and existing.yes_claimed_at > stale_before
       )
     ) then
    return jsonb_build_object(
      'ok', false,
      'error', 'in_progress',
      'checkout_session_id', existing.yes_checkout_session_id
    );
  end if;

  update public.founding_offers
  set
    yes_claim_token = p_token,
    yes_claimed_at = now(),
    updated_at = now()
  where tenant_id = p_tenant;

  return jsonb_build_object('ok', true, 'tenant_id', p_tenant);
end;
$$;

comment on function public.claim_founding_yes(uuid, text) is
  'Claims the founding continue-yes so two tabs cannot create two subscriptions. Service role only.';

create or replace function public.release_founding_checkout(p_tenant uuid, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  existing public.founding_offers%rowtype;
begin
  if p_tenant is null or p_token is null then
    return jsonb_build_object('ok', false, 'error', 'missing_args');
  end if;

  perform pg_advisory_xact_lock(87187001);

  select * into existing from public.founding_offers where tenant_id = p_tenant for update;
  if not found then
    return jsonb_build_object('ok', true, 'idempotent', true);
  end if;

  if existing.paid_started_at is not null then
    return jsonb_build_object('ok', true, 'idempotent', true);
  end if;

  if existing.checkout_claim_token is not null and existing.checkout_claim_token <> p_token then
    return jsonb_build_object('ok', false, 'error', 'in_progress');
  end if;

  update public.founding_offers
  set
    checkout_claim_token = null,
    checkout_claimed_at = null,
    checkout_session_id = null,
    checkout_session_expires_at = null,
    status = case when status = 'checkout_pending' then 'marked' else status end,
    updated_at = now()
  where tenant_id = p_tenant;

  return jsonb_build_object('ok', true, 'idempotent', false);
end;
$$;

comment on function public.release_founding_checkout(uuid, text) is
  'Releases a founding checkout claim after a Stripe failure, before payment. Service role only.';

create or replace function public.release_founding_yes(p_tenant uuid, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  existing public.founding_offers%rowtype;
begin
  if p_tenant is null or p_token is null then
    return jsonb_build_object('ok', false, 'error', 'missing_args');
  end if;

  perform pg_advisory_xact_lock(87187001);

  select * into existing from public.founding_offers where tenant_id = p_tenant for update;
  if not found then
    return jsonb_build_object('ok', true, 'idempotent', true);
  end if;

  if existing.continue_yes_at is not null then
    return jsonb_build_object('ok', true, 'idempotent', true);
  end if;

  if existing.yes_claim_token is not null and existing.yes_claim_token <> p_token then
    return jsonb_build_object('ok', false, 'error', 'in_progress');
  end if;

  update public.founding_offers
  set
    yes_claim_token = null,
    yes_claimed_at = null,
    yes_checkout_session_id = null,
    yes_checkout_session_expires_at = null,
    updated_at = now()
  where tenant_id = p_tenant;

  return jsonb_build_object('ok', true, 'idempotent', false);
end;
$$;

comment on function public.release_founding_yes(uuid, text) is
  'Releases a founding continue-yes claim after a Stripe failure. Service role only.';

create or replace function public.launch_program_awards_block_founding()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform pg_advisory_xact_lock(87187001);
  if exists (
    select 1 from public.founding_offers f where f.tenant_id = new.tenant_id
  ) then
    raise exception 'founding_offer_blocks_launch_award'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

comment on function public.launch_program_awards_block_founding() is
  'Refuses a launch-program award when the workspace already holds a founding offer.';

drop trigger if exists launch_program_awards_block_founding on public.launch_program_awards;
create trigger launch_program_awards_block_founding
  before insert on public.launch_program_awards
  for each row
  execute function public.launch_program_awards_block_founding();

revoke all on function public.mark_founding_offer(uuid, uuid) from public, anon, authenticated;
revoke all on function public.unmark_founding_offer(uuid) from public, anon, authenticated;
revoke all on function public.claim_founding_checkout(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.claim_founding_yes(uuid, text) from public, anon, authenticated;
revoke all on function public.release_founding_checkout(uuid, text) from public, anon, authenticated;
revoke all on function public.release_founding_yes(uuid, text) from public, anon, authenticated;
revoke all on function public.launch_program_awards_block_founding() from public, anon, authenticated;

grant execute on function public.mark_founding_offer(uuid, uuid) to service_role;
grant execute on function public.unmark_founding_offer(uuid) to service_role;
grant execute on function public.claim_founding_checkout(uuid, text, text, text) to service_role;
grant execute on function public.claim_founding_yes(uuid, text) to service_role;
grant execute on function public.release_founding_checkout(uuid, text) to service_role;
grant execute on function public.release_founding_yes(uuid, text) to service_role;
