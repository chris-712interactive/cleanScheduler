-- =============================================================================
-- 0188_founding_card_safeguards.sql
-- =============================================================================
-- Founding free-month card limits, failure counts, invoice-burst alerts, and
-- pause/restore. Counting is atomic under a workspace row lock.
--
-- Existing Connect charges keep working if this file is applied before the app
-- code, or if the app deploys first. Founding card enable, reserve, pause, and
-- restore fail closed until this file is applied. Booking hold and capture
-- still need the app gate even before this file is applied.
--
-- Apply this migration to hosted dev, then later to prod. It does not run on
-- deploy. Do not apply it from an agent. Agents must not apply it without
-- approval.
--
-- Rollback:
--   drop trigger if exists tenant_invoices_founding_card_burst on public.tenant_invoices;
--   drop function if exists public.tenant_invoices_founding_card_burst();
--   drop function if exists public.founding_card_claim_alerts(integer);
--   drop function if exists public.restore_founding_card_payments(uuid, uuid);
--   drop function if exists public.pause_founding_card_payments(uuid, text, boolean);
--   drop function if exists public.record_founding_card_failure(uuid, text, uuid, text, boolean);
--   drop function if exists public.complete_founding_card_reservation(uuid, text, text);
--   drop function if exists public.release_founding_card_reservation(uuid, text);
--   drop function if exists public.reserve_founding_card_payment(uuid, text, integer, uuid, text, boolean, text, text);
--   drop function if exists public.set_founding_card_verification(uuid, uuid, text, text);
--   drop function if exists public.set_founding_card_switch(uuid, uuid, boolean);
--   drop function if exists public.ensure_founding_card_controls(uuid);
--   drop table if exists public.founding_card_alerts;
--   drop table if exists public.founding_card_events;
--   drop table if exists public.founding_card_controls;

create table public.founding_card_controls (
  tenant_id uuid primary key
    references public.tenants (id) on delete cascade,
  state text not null default 'off',
  pause_reason text,
  paused_at timestamptz,
  restored_at timestamptz,
  converted_at timestamptz,
  verified_at timestamptz,
  verified_by uuid,
  verification_items text,
  verification_note text,
  failure_reset_at timestamptz,
  month_cap_cents integer not null default 150000,
  shutdown_pending boolean not null default false,
  shutdown_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint founding_card_controls_state
    check (state in ('off', 'enabled', 'paused', 'converted')),
  constraint founding_card_controls_pause_reason_len
    check (pause_reason is null or char_length(pause_reason) between 1 and 200),
  constraint founding_card_controls_verification_items_len
    check (verification_items is null or char_length(verification_items) between 1 and 500),
  constraint founding_card_controls_verification_note_len
    check (verification_note is null or char_length(verification_note) between 1 and 500),
  constraint founding_card_controls_month_cap
    check (month_cap_cents > 0),
  constraint founding_card_controls_shutdown_error_len
    check (shutdown_error is null or char_length(shutdown_error) between 1 and 500)
);

comment on table public.founding_card_controls is
  'Per-workspace founding card switch. Default off. Platform admin only. Service role after an admin check.';

alter table public.founding_card_controls enable row level security;
alter table public.founding_card_controls force row level security;
revoke all on table public.founding_card_controls from public, anon, authenticated;
grant select, insert, update, delete on table public.founding_card_controls to service_role;

create table public.founding_card_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null
    references public.tenants (id) on delete cascade,
  kind text not null,
  status text not null,
  attempt_key text not null,
  stripe_id text,
  invoice_id uuid,
  amount_cents integer not null default 0,
  ip_hash text,
  office_started boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint founding_card_events_kind
    check (kind in ('reservation', 'success', 'failure', 'setup')),
  constraint founding_card_events_status
    check (status in ('open', 'succeeded', 'released', 'failed')),
  constraint founding_card_events_attempt_key_len
    check (char_length(attempt_key) between 1 and 200),
  constraint founding_card_events_amount
    check (amount_cents >= 0),
  constraint founding_card_events_ip_hash_len
    check (ip_hash is null or char_length(ip_hash) between 16 and 128),
  constraint founding_card_events_attempt_unique unique (attempt_key)
);

comment on table public.founding_card_events is
  'Founding card reservations, successes, and failures. Unique by attempt key. IP is a keyed hash.';

create index founding_card_events_tenant_created_idx
  on public.founding_card_events (tenant_id, created_at desc);

create index founding_card_events_invoice_idx
  on public.founding_card_events (tenant_id, invoice_id, created_at desc)
  where invoice_id is not null;

create index founding_card_events_ip_idx
  on public.founding_card_events (ip_hash, created_at desc)
  where ip_hash is not null;

alter table public.founding_card_events enable row level security;
alter table public.founding_card_events force row level security;
revoke all on table public.founding_card_events from public, anon, authenticated;
grant select, insert, update, delete on table public.founding_card_events to service_role;

create table public.founding_card_alerts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null
    references public.tenants (id) on delete cascade,
  kind text not null,
  detail text not null,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  last_error text,
  constraint founding_card_alerts_kind
    check (kind in (
      'invoice_burst_hour',
      'invoice_burst_day',
      'invoice_burst_pause',
      'invoice_import_batch',
      'paused',
      'dispute',
      'early_fraud_warning',
      'limit',
      'shutdown_failed',
      'in_flight'
    )),
  constraint founding_card_alerts_detail_len
    check (char_length(detail) between 1 and 500)
);

comment on table public.founding_card_alerts is
  'Queued founding card alerts. The five-minute webhook cron sends unsent rows.';

create unique index founding_card_alerts_open_kind_idx
  on public.founding_card_alerts (tenant_id, kind)
  where sent_at is null;

alter table public.founding_card_alerts enable row level security;
alter table public.founding_card_alerts force row level security;
revoke all on table public.founding_card_alerts from public, anon, authenticated;
grant select, insert, update, delete on table public.founding_card_alerts to service_role;

create or replace function public.ensure_founding_card_controls(p_tenant uuid)
returns public.founding_card_controls
language plpgsql
security definer
set search_path = public
as $$
declare
  row public.founding_card_controls%rowtype;
begin
  if p_tenant is null then
    raise exception 'missing_tenant';
  end if;
  insert into public.founding_card_controls (tenant_id)
  values (p_tenant)
  on conflict (tenant_id) do nothing;
  select * into row
  from public.founding_card_controls
  where tenant_id = p_tenant
  for update;
  return row;
end;
$$;

create or replace function public.set_founding_card_verification(
  p_tenant uuid,
  p_actor uuid,
  p_items text,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  controls public.founding_card_controls%rowtype;
begin
  if p_tenant is null or p_actor is null then
    return jsonb_build_object('ok', false, 'error', 'missing_args');
  end if;
  if not exists (select 1 from public.founding_offers where tenant_id = p_tenant) then
    return jsonb_build_object('ok', false, 'error', 'not_founding');
  end if;
  controls := public.ensure_founding_card_controls(p_tenant);
  update public.founding_card_controls
  set
    verified_at = now(),
    verified_by = p_actor,
    verification_items = nullif(btrim(coalesce(p_items, '')), ''),
    verification_note = nullif(btrim(coalesce(p_note, '')), ''),
    updated_at = now()
  where tenant_id = p_tenant;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.set_founding_card_switch(
  p_tenant uuid,
  p_actor uuid,
  p_enabled boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  controls public.founding_card_controls%rowtype;
  offer public.founding_offers%rowtype;
begin
  if p_tenant is null or p_actor is null or p_enabled is null then
    return jsonb_build_object('ok', false, 'error', 'missing_args');
  end if;
  select * into offer from public.founding_offers where tenant_id = p_tenant;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_founding');
  end if;
  controls := public.ensure_founding_card_controls(p_tenant);
  if p_enabled then
    if controls.verified_at is null then
      return jsonb_build_object('ok', false, 'error', 'unverified');
    end if;
    if controls.state = 'paused' then
      return jsonb_build_object('ok', false, 'error', 'paused');
    end if;
    if offer.first_paid_at is not null then
      update public.founding_card_controls
      set state = 'converted', converted_at = coalesce(converted_at, now()), updated_at = now()
      where tenant_id = p_tenant;
    else
      update public.founding_card_controls
      set state = 'enabled', updated_at = now()
      where tenant_id = p_tenant;
    end if;
  else
    update public.founding_card_controls
    set state = 'off', updated_at = now()
    where tenant_id = p_tenant
      and state <> 'paused';
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.reserve_founding_card_payment(
  p_tenant uuid,
  p_attempt_key text,
  p_amount_cents integer,
  p_invoice uuid,
  p_ip_hash text,
  p_office_started boolean,
  p_kind text,
  p_reuse_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  controls public.founding_card_controls%rowtype;
  existing public.founding_card_events%rowtype;
  reused public.founding_card_events%rowtype;
  window_start timestamptz := now() - interval '24 hours';
  month_start timestamptz := now() - interval '30 days';
  day_count integer;
  day_cents integer;
  month_count integer;
  month_cents integer;
  session_count integer;
  invoice_failures integer;
  ip_failures integer;
  workspace_failures integer;
  failure_since timestamptz;
  charge_amount integer := coalesce(p_amount_cents, 0);
begin
  if p_tenant is null or p_attempt_key is null or length(btrim(p_attempt_key)) = 0 then
    return jsonb_build_object('ok', false, 'error', 'missing_args');
  end if;

  controls := public.ensure_founding_card_controls(p_tenant);

  select * into existing
  from public.founding_card_events
  where attempt_key = p_attempt_key;
  if found then
    if existing.tenant_id <> p_tenant then
      return jsonb_build_object('ok', false, 'error', 'conflict');
    end if;
    if existing.status in ('open', 'succeeded') then
      return jsonb_build_object('ok', true, 'reused', true, 'event_id', existing.id);
    end if;
    return jsonb_build_object('ok', false, 'error', 'released');
  end if;

  if p_reuse_key is not null then
    select * into reused
    from public.founding_card_events
    where attempt_key = p_reuse_key
      and tenant_id = p_tenant
      and status in ('open', 'succeeded');
    if found then
      return jsonb_build_object('ok', true, 'reused', true, 'event_id', reused.id);
    end if;
  end if;

  if controls.state = 'paused' then
    return jsonb_build_object('ok', false, 'error', 'paused');
  end if;
  if controls.state = 'off' then
    return jsonb_build_object('ok', false, 'error', 'off');
  end if;
  if controls.verified_at is null then
    return jsonb_build_object('ok', false, 'error', 'unverified');
  end if;
  if controls.state = 'converted' then
    return jsonb_build_object('ok', true, 'converted', true);
  end if;
  if controls.state <> 'enabled' then
    return jsonb_build_object('ok', false, 'error', 'off');
  end if;

  if p_kind is distinct from 'setup' then
    if charge_amount < 2000 then
      return jsonb_build_object('ok', false, 'error', 'amount_low');
    end if;
    if charge_amount > 50000 then
      return jsonb_build_object('ok', false, 'error', 'amount_high');
    end if;
  end if;

  if p_invoice is not null then
    select count(*) into invoice_failures
    from public.founding_card_events
    where tenant_id = p_tenant
      and invoice_id = p_invoice
      and kind = 'failure'
      and created_at >= window_start
      and (controls.failure_reset_at is null or created_at >= controls.failure_reset_at);
    if invoice_failures >= 3 then
      return jsonb_build_object('ok', false, 'error', 'invoice_locked');
    end if;
  end if;

  if p_ip_hash is not null and coalesce(p_office_started, false) = false then
    select count(*) into ip_failures
    from public.founding_card_events e
    join public.founding_card_controls c on c.tenant_id = e.tenant_id
    where e.ip_hash = p_ip_hash
      and e.kind = 'failure'
      and e.office_started = false
      and e.created_at >= window_start
      and (c.failure_reset_at is null or e.created_at >= c.failure_reset_at);
    if ip_failures >= 4 then
      return jsonb_build_object('ok', false, 'error', 'ip_blocked');
    end if;
  end if;

  failure_since := window_start;
  if controls.failure_reset_at is not null and controls.failure_reset_at > failure_since then
    failure_since := controls.failure_reset_at;
  end if;
  select count(*) into workspace_failures
  from public.founding_card_events
  where tenant_id = p_tenant
    and kind = 'failure'
    and created_at >= failure_since;
  if workspace_failures >= 5 then
    update public.founding_card_controls
    set
      state = 'paused',
      pause_reason = 'failed_cards',
      paused_at = now(),
      shutdown_pending = true,
      updated_at = now()
    where tenant_id = p_tenant;
    insert into public.founding_card_alerts (tenant_id, kind, detail)
    values (p_tenant, 'paused', 'Five failed cards in 24 hours.')
    on conflict (tenant_id, kind) where sent_at is null do nothing;
    return jsonb_build_object('ok', false, 'error', 'workspace_paused');
  end if;

  select count(*) into session_count
  from public.founding_card_events
  where tenant_id = p_tenant
    and kind in ('reservation', 'setup')
    and created_at >= window_start
    and status <> 'released';
  if session_count >= 20 then
    return jsonb_build_object('ok', false, 'error', 'session_cap');
  end if;

  if p_kind is distinct from 'setup' then
    select
      count(*) filter (where created_at >= window_start),
      coalesce(sum(amount_cents) filter (where created_at >= window_start), 0),
      count(*),
      coalesce(sum(amount_cents), 0)
    into day_count, day_cents, month_count, month_cents
    from public.founding_card_events
    where tenant_id = p_tenant
      and kind = 'reservation'
      and status in ('open', 'succeeded')
      and created_at >= month_start;

    if day_count >= 6 or day_cents + charge_amount > 100000 then
      return jsonb_build_object('ok', false, 'error', 'daily_cap');
    end if;
    if month_count >= 24 or month_cents + charge_amount > controls.month_cap_cents then
      update public.founding_card_controls
      set
        state = 'paused',
        pause_reason = 'month_cap',
        paused_at = now(),
        shutdown_pending = true,
        updated_at = now()
      where tenant_id = p_tenant;
      insert into public.founding_card_alerts (tenant_id, kind, detail)
      values (p_tenant, 'paused', 'Founding free-month card cap reached.')
      on conflict (tenant_id, kind) where sent_at is null do nothing;
      return jsonb_build_object('ok', false, 'error', 'month_cap');
    end if;
  end if;

  insert into public.founding_card_events (
    tenant_id, kind, status, attempt_key, invoice_id, amount_cents, ip_hash, office_started
  ) values (
    p_tenant,
    case when p_kind = 'setup' then 'setup' else 'reservation' end,
    'open',
    p_attempt_key,
    p_invoice,
    case when p_kind = 'setup' then 0 else charge_amount end,
    p_ip_hash,
    coalesce(p_office_started, false)
  );

  return jsonb_build_object('ok', true, 'reused', false);
end;
$$;

create or replace function public.release_founding_card_reservation(
  p_tenant uuid,
  p_attempt_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_tenant is null or p_attempt_key is null then
    return jsonb_build_object('ok', false, 'error', 'missing_args');
  end if;
  perform public.ensure_founding_card_controls(p_tenant);
  update public.founding_card_events
  set status = 'released', updated_at = now()
  where tenant_id = p_tenant
    and attempt_key = p_attempt_key
    and status = 'open';
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.complete_founding_card_reservation(
  p_tenant uuid,
  p_attempt_key text,
  p_stripe_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  existing public.founding_card_events%rowtype;
begin
  if p_tenant is null or p_attempt_key is null then
    return jsonb_build_object('ok', false, 'error', 'missing_args');
  end if;
  perform public.ensure_founding_card_controls(p_tenant);
  select * into existing
  from public.founding_card_events
  where tenant_id = p_tenant
    and attempt_key = p_attempt_key;
  if not found then
    insert into public.founding_card_events (
      tenant_id, kind, status, attempt_key, stripe_id, amount_cents
    ) values (
      p_tenant, 'reservation', 'succeeded', p_attempt_key, p_stripe_id, 0
    );
    insert into public.founding_card_alerts (tenant_id, kind, detail)
    values (p_tenant, 'in_flight', 'A payment finished after no reservation was stored.')
    on conflict (tenant_id, kind) where sent_at is null do nothing;
    return jsonb_build_object('ok', true, 'late', true);
  end if;
  update public.founding_card_events
  set
    status = 'succeeded',
    stripe_id = coalesce(p_stripe_id, stripe_id),
    updated_at = now()
  where id = existing.id
    and status in ('open', 'succeeded');
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.record_founding_card_failure(
  p_tenant uuid,
  p_attempt_key text,
  p_invoice uuid,
  p_ip_hash text,
  p_office_started boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  controls public.founding_card_controls%rowtype;
  window_start timestamptz := now() - interval '24 hours';
  invoice_failures integer;
  ip_failures integer;
  workspace_failures integer;
  failure_since timestamptz;
begin
  if p_tenant is null or p_attempt_key is null then
    return jsonb_build_object('ok', false, 'error', 'missing_args');
  end if;
  controls := public.ensure_founding_card_controls(p_tenant);

  insert into public.founding_card_events (
    tenant_id, kind, status, attempt_key, invoice_id, ip_hash, office_started
  ) values (
    p_tenant, 'failure', 'failed', p_attempt_key, p_invoice, p_ip_hash, coalesce(p_office_started, false)
  )
  on conflict (attempt_key) do nothing;

  if not found then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;

  failure_since := window_start;
  if controls.failure_reset_at is not null and controls.failure_reset_at > failure_since then
    failure_since := controls.failure_reset_at;
  end if;

  if p_invoice is not null then
    select count(*) into invoice_failures
    from public.founding_card_events
    where tenant_id = p_tenant
      and invoice_id = p_invoice
      and kind = 'failure'
      and created_at >= failure_since;
  else
    invoice_failures := 0;
  end if;

  if p_ip_hash is not null and coalesce(p_office_started, false) = false then
    select count(*) into ip_failures
    from public.founding_card_events e
    join public.founding_card_controls c on c.tenant_id = e.tenant_id
    where e.ip_hash = p_ip_hash
      and e.kind = 'failure'
      and e.office_started = false
      and e.created_at >= window_start
      and (c.failure_reset_at is null or e.created_at >= c.failure_reset_at);
  else
    ip_failures := 0;
  end if;

  select count(*) into workspace_failures
  from public.founding_card_events
  where tenant_id = p_tenant
    and kind = 'failure'
    and created_at >= failure_since;

  if workspace_failures >= 5 and controls.state = 'enabled' then
    update public.founding_card_controls
    set
      state = 'paused',
      pause_reason = 'failed_cards',
      paused_at = now(),
      shutdown_pending = true,
      updated_at = now()
    where tenant_id = p_tenant;
    insert into public.founding_card_alerts (tenant_id, kind, detail)
    values (p_tenant, 'paused', 'Five failed cards in 24 hours.')
    on conflict (tenant_id, kind) where sent_at is null do nothing;
  end if;

  return jsonb_build_object(
    'ok', true,
    'invoice_failures', invoice_failures,
    'ip_failures', ip_failures,
    'workspace_failures', workspace_failures,
    'invoice_locked', invoice_failures >= 3,
    'ip_blocked', ip_failures >= 4,
    'workspace_paused', workspace_failures >= 5
  );
end;
$$;

create or replace function public.pause_founding_card_payments(
  p_tenant uuid,
  p_reason text,
  p_fraud boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  controls public.founding_card_controls%rowtype;
  reason text := left(coalesce(nullif(btrim(p_reason), ''), 'paused'), 200);
begin
  if p_tenant is null then
    return jsonb_build_object('ok', false, 'error', 'missing_args');
  end if;
  controls := public.ensure_founding_card_controls(p_tenant);
  update public.founding_card_controls
  set
    state = 'paused',
    pause_reason = reason,
    paused_at = coalesce(paused_at, now()),
    shutdown_pending = true,
    updated_at = now()
  where tenant_id = p_tenant;
  insert into public.founding_card_alerts (tenant_id, kind, detail)
  values (
    p_tenant,
    case
      when reason = 'dispute' then 'dispute'
      when reason = 'early_fraud_warning' then 'early_fraud_warning'
      else 'paused'
    end,
    reason
  )
  on conflict (tenant_id, kind) where sent_at is null do nothing;
  return jsonb_build_object('ok', true, 'fraud', coalesce(p_fraud, false), 'was', controls.state);
end;
$$;

create or replace function public.restore_founding_card_payments(
  p_tenant uuid,
  p_actor uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  controls public.founding_card_controls%rowtype;
  offer public.founding_offers%rowtype;
  month_cents integer;
  month_count integer;
begin
  if p_tenant is null or p_actor is null then
    return jsonb_build_object('ok', false, 'error', 'missing_args');
  end if;
  controls := public.ensure_founding_card_controls(p_tenant);
  if controls.verified_at is null then
    return jsonb_build_object('ok', false, 'error', 'unverified');
  end if;
  select * into offer from public.founding_offers where tenant_id = p_tenant;
  select coalesce(sum(amount_cents), 0), count(*)
    into month_cents, month_count
  from public.founding_card_events
  where tenant_id = p_tenant
    and kind = 'reservation'
    and status in ('open', 'succeeded')
    and created_at >= now() - interval '30 days';
  if offer.first_paid_at is null
     and (month_cents >= controls.month_cap_cents or month_count >= 24) then
    return jsonb_build_object('ok', false, 'error', 'month_cap');
  end if;
  update public.founding_card_controls
  set
    state = case when offer.first_paid_at is not null then 'converted' else 'enabled' end,
    pause_reason = null,
    restored_at = now(),
    failure_reset_at = now(),
    shutdown_pending = false,
    shutdown_error = null,
    converted_at = case
      when offer.first_paid_at is not null then coalesce(converted_at, now())
      else converted_at
    end,
    updated_at = now()
  where tenant_id = p_tenant;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.founding_card_claim_alerts(p_limit integer)
returns setof public.founding_card_alerts
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with picked as (
    select id
    from public.founding_card_alerts
    where sent_at is null
    order by created_at
    limit greatest(coalesce(p_limit, 20), 1)
    for update skip locked
  )
  update public.founding_card_alerts a
  set last_error = coalesce(a.last_error, 'sending')
  from picked
  where a.id = picked.id
  returning a.*;
end;
$$;

create or replace function public.tenant_invoices_founding_card_burst()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  controls public.founding_card_controls%rowtype;
  hour_count integer;
  day_count integer;
  imported boolean;
begin
  select * into controls
  from public.founding_card_controls
  where tenant_id = new.tenant_id;
  if not found then
    return new;
  end if;
  if controls.state not in ('enabled', 'paused', 'converted') then
    return new;
  end if;
  if controls.state = 'converted'
     and (controls.converted_at is null or controls.converted_at < now() - interval '14 days') then
    return new;
  end if;

  imported := new.imported_at is not null or new.imported_invoice_id is not null;
  if imported then
    insert into public.founding_card_alerts (tenant_id, kind, detail)
    values (new.tenant_id, 'invoice_import_batch', 'Imported invoices were added in one batch.')
    on conflict (tenant_id, kind) where sent_at is null do nothing;
    return new;
  end if;

  select count(*) into hour_count
  from public.tenant_invoices
  where tenant_id = new.tenant_id
    and created_at >= now() - interval '1 hour'
    and imported_at is null
    and imported_invoice_id is null;

  select count(*) into day_count
  from public.tenant_invoices
  where tenant_id = new.tenant_id
    and created_at >= now() - interval '24 hours'
    and imported_at is null
    and imported_invoice_id is null;

  if hour_count >= 10 then
    insert into public.founding_card_alerts (tenant_id, kind, detail)
    values (new.tenant_id, 'invoice_burst_hour', 'Ten invoices were created in one hour.')
    on conflict (tenant_id, kind) where sent_at is null do nothing;
  end if;
  if day_count >= 20 then
    insert into public.founding_card_alerts (tenant_id, kind, detail)
    values (new.tenant_id, 'invoice_burst_day', 'Twenty invoices were created in 24 hours.')
    on conflict (tenant_id, kind) where sent_at is null do nothing;
  end if;
  if day_count >= 40 and controls.state = 'enabled' then
    update public.founding_card_controls
    set
      state = 'paused',
      pause_reason = 'invoice_burst',
      paused_at = now(),
      shutdown_pending = true,
      updated_at = now()
    where tenant_id = new.tenant_id;
    insert into public.founding_card_alerts (tenant_id, kind, detail)
    values (new.tenant_id, 'invoice_burst_pause', 'Forty invoices in 24 hours paused card payments.')
    on conflict (tenant_id, kind) where sent_at is null do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists tenant_invoices_founding_card_burst on public.tenant_invoices;
create trigger tenant_invoices_founding_card_burst
  after insert on public.tenant_invoices
  for each row
  execute function public.tenant_invoices_founding_card_burst();

revoke all on function public.ensure_founding_card_controls(uuid) from public, anon, authenticated;
revoke all on function public.set_founding_card_verification(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.set_founding_card_switch(uuid, uuid, boolean) from public, anon, authenticated;
revoke all on function public.reserve_founding_card_payment(uuid, text, integer, uuid, text, boolean, text, text) from public, anon, authenticated;
revoke all on function public.release_founding_card_reservation(uuid, text) from public, anon, authenticated;
revoke all on function public.complete_founding_card_reservation(uuid, text, text) from public, anon, authenticated;
revoke all on function public.record_founding_card_failure(uuid, text, uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.pause_founding_card_payments(uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.restore_founding_card_payments(uuid, uuid) from public, anon, authenticated;
revoke all on function public.founding_card_claim_alerts(integer) from public, anon, authenticated;
revoke all on function public.tenant_invoices_founding_card_burst() from public, anon, authenticated;

grant execute on function public.ensure_founding_card_controls(uuid) to service_role;
grant execute on function public.set_founding_card_verification(uuid, uuid, text, text) to service_role;
grant execute on function public.set_founding_card_switch(uuid, uuid, boolean) to service_role;
grant execute on function public.reserve_founding_card_payment(uuid, text, integer, uuid, text, boolean, text, text) to service_role;
grant execute on function public.release_founding_card_reservation(uuid, text) to service_role;
grant execute on function public.complete_founding_card_reservation(uuid, text, text) to service_role;
grant execute on function public.record_founding_card_failure(uuid, text, uuid, text, boolean) to service_role;
grant execute on function public.pause_founding_card_payments(uuid, text, boolean) to service_role;
grant execute on function public.restore_founding_card_payments(uuid, uuid) to service_role;
grant execute on function public.founding_card_claim_alerts(integer) to service_role;
