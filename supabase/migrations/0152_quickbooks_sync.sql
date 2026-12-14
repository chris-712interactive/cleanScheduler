-- QuickBooks Online one-way sync (cleanScheduler -> QBO).
-- Apply by hand after 0150. 0151 is reserved for saved crews and this file
-- does not depend on it. Do not apply this file from an agent.
--
-- Rollback (view and policies depend on can_read_quickbooks_sync, so they go first):
--   drop trigger if exists quickbooks_enqueue_invoice_ins on public.tenant_invoices;
--   drop trigger if exists quickbooks_enqueue_invoice_upd on public.tenant_invoices;
--   drop trigger if exists quickbooks_enqueue_payment_ins on public.tenant_invoice_payments;
--   drop trigger if exists quickbooks_enqueue_payment_upd on public.tenant_invoice_payments;
--   drop trigger if exists quickbooks_enqueue_customer_ins on public.customers;
--   drop trigger if exists quickbooks_enqueue_customer_upd on public.customers;
--   drop trigger if exists quickbooks_enqueue_identity_upd on public.customer_identities;
--   drop trigger if exists quickbooks_enqueue_profile_ins on public.tenant_customer_profiles;
--   drop trigger if exists quickbooks_enqueue_profile_upd on public.tenant_customer_profiles;
--   drop function if exists public.quickbooks_enqueue_invoice();
--   drop function if exists public.quickbooks_enqueue_payment();
--   drop function if exists public.quickbooks_enqueue_customer();
--   drop function if exists public.quickbooks_enqueue_identity();
--   drop function if exists public.quickbooks_enqueue_profile();
--   drop function if exists public.enqueue_quickbooks_backfill(uuid);
--   drop function if exists public.enqueue_quickbooks_record_link(uuid, text, uuid, integer);
--   drop view if exists public.tenant_quickbooks_connections_safe;
--   drop table if exists public.tenant_quickbooks_sync_log;
--   drop table if exists public.tenant_quickbooks_record_links;
--   drop table if exists public.tenant_quickbooks_oauth_states;
--   drop table if exists public.tenant_quickbooks_connections;
--   drop function if exists public.can_read_quickbooks_sync(uuid);
--
-- Tokens live only on tenant_quickbooks_connections. Authenticated has no
-- privilege on that table. Owners and admins read the safe view and the
-- mapping and log tables. Service role writes tokens and sync rows.
-- Triggers enqueue a mapping when a connected workspace changes a customer,
-- invoice, or payment. They do not write tokens.

create table if not exists public.tenant_quickbooks_connections (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null unique references public.tenants (id) on delete cascade,
  realm_id text not null,
  environment text not null,
  access_token_ciphertext text,
  refresh_token_ciphertext text,
  access_token_expires_at timestamptz,
  refresh_token_expires_at timestamptz,
  income_item_id text,
  income_item_name text,
  company_name text,
  service_items jsonb not null default '[]'::jsonb,
  connected_by_user_id uuid,
  disconnected_at timestamptz,
  refresh_failed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tenant_quickbooks_connections_environment_check
    check (environment in ('sandbox', 'production')),
  constraint tenant_quickbooks_connections_realm_check
    check (realm_id ~ '^[0-9]{1,32}$'),
  constraint tenant_quickbooks_connections_tokens_check
    check (
      disconnected_at is not null
      or (
        access_token_ciphertext is not null
        and refresh_token_ciphertext is not null
        and access_token_expires_at is not null
      )
    )
);

comment on table public.tenant_quickbooks_connections is
  'One QuickBooks company per workspace. Token ciphertext is service-role only.';

comment on column public.tenant_quickbooks_connections.access_token_ciphertext is
  'AES-256-GCM payload. Never grant this column to authenticated.';

comment on column public.tenant_quickbooks_connections.refresh_token_ciphertext is
  'AES-256-GCM payload. Never grant this column to authenticated.';

comment on column public.tenant_quickbooks_connections.refresh_failed_at is
  'Set when Intuit rejects the refresh token. Sync does not call Intuit again until the owner connects again.';

create table if not exists public.tenant_quickbooks_oauth_states (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  user_id uuid not null,
  state_hash text not null unique,
  return_slug text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint tenant_quickbooks_oauth_states_hash_check
    check (state_hash ~ '^[0-9a-f]{64}$'),
  constraint tenant_quickbooks_oauth_states_slug_check
    check (return_slug ~ '^[a-z0-9-]{1,63}$')
);

create index if not exists tenant_quickbooks_oauth_states_expires_idx
  on public.tenant_quickbooks_oauth_states (expires_at);

comment on table public.tenant_quickbooks_oauth_states is
  'One-time OAuth state hashes. The raw state is never stored. Service role only.';

create table if not exists public.tenant_quickbooks_record_links (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  local_type text not null,
  local_id uuid not null,
  qbo_type text not null,
  qbo_id text,
  sync_token text,
  external_key text not null,
  status text not null default 'pending',
  local_total_cents integer,
  qbo_total_cents integer,
  last_error text,
  attempt_count integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  sync_claimed_at timestamptz,
  dirty_at timestamptz,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tenant_quickbooks_record_links_type_check
    check (local_type in ('customer', 'invoice', 'payment')),
  constraint tenant_quickbooks_record_links_qbo_type_check
    check (qbo_type in ('Customer', 'Invoice', 'Payment', 'RefundReceipt')),
  constraint tenant_quickbooks_record_links_status_check
    check (status in ('pending', 'synced', 'failed', 'mismatch')),
  constraint tenant_quickbooks_record_links_key_check
    check (external_key ~ '^CS[CIP][0-9a-f]{17}$'),
  constraint tenant_quickbooks_record_links_attempt_check
    check (attempt_count >= 0),
  constraint tenant_quickbooks_record_links_unique_local
    unique (tenant_id, local_type, local_id),
  constraint tenant_quickbooks_record_links_unique_key
    unique (tenant_id, external_key)
);

create index if not exists tenant_quickbooks_record_links_due_idx
  on public.tenant_quickbooks_record_links (tenant_id, next_attempt_at)
  where status in ('pending', 'failed');

comment on table public.tenant_quickbooks_record_links is
  'Maps one cleanScheduler customer, invoice, or payment to one QuickBooks id. Status mismatch means the read-back total differs.';

create table if not exists public.tenant_quickbooks_sync_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  link_id uuid references public.tenant_quickbooks_record_links (id) on delete set null,
  local_type text not null,
  local_id uuid not null,
  action text not null,
  outcome text not null,
  error_message text,
  created_at timestamptz not null default now(),
  constraint tenant_quickbooks_sync_log_type_check
    check (local_type in ('customer', 'invoice', 'payment')),
  constraint tenant_quickbooks_sync_log_outcome_check
    check (outcome in ('success', 'failed', 'mismatch', 'waiting', 'skipped'))
);

create index if not exists tenant_quickbooks_sync_log_tenant_created_idx
  on public.tenant_quickbooks_sync_log (tenant_id, created_at desc);

comment on table public.tenant_quickbooks_sync_log is
  'Append-only QuickBooks sync attempts for the reconciliation page. No tokens.';

create or replace function public.can_read_quickbooks_sync(p_tenant uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_tenant is not null
    and (
      (select public.is_tenant_office_member(p_tenant))
      or (
        (select public.is_platform_admin())
        and (select public.has_live_support_session(p_tenant))
      )
    );
$$;

comment on function public.can_read_quickbooks_sync(uuid) is
  'True for an active owner or admin, or for platform staff during a live support session. Does not grant token access.';

revoke all on function public.can_read_quickbooks_sync(uuid) from public;
revoke all on function public.can_read_quickbooks_sync(uuid) from anon;
grant execute on function public.can_read_quickbooks_sync(uuid) to authenticated;
grant execute on function public.can_read_quickbooks_sync(uuid) to service_role;

-- security_invoker is false on purpose. Authenticated has no privilege on the
-- base table, so an invoker view could not hide the token columns and still
-- be readable. security_barrier keeps the tenant predicate from being leaked.
create or replace view public.tenant_quickbooks_connections_safe
with (security_invoker = false, security_barrier = true) as
select
  c.id,
  c.tenant_id,
  c.realm_id,
  c.environment,
  c.income_item_id,
  c.income_item_name,
  c.company_name,
  c.service_items,
  c.connected_by_user_id,
  c.disconnected_at,
  c.refresh_failed_at,
  c.access_token_expires_at,
  c.created_at,
  c.updated_at
from public.tenant_quickbooks_connections c
where public.can_read_quickbooks_sync(c.tenant_id);

comment on view public.tenant_quickbooks_connections_safe is
  'Owner and admin connection status. Access and refresh tokens are not columns of this view.';

revoke all on table public.tenant_quickbooks_connections from public, anon, authenticated;
grant select, insert, update, delete on table public.tenant_quickbooks_connections to service_role;

revoke all on table public.tenant_quickbooks_oauth_states from public, anon, authenticated;
grant select, insert, update, delete on table public.tenant_quickbooks_oauth_states to service_role;

revoke all on public.tenant_quickbooks_connections_safe from public, anon;
grant select on public.tenant_quickbooks_connections_safe to authenticated;
grant select on public.tenant_quickbooks_connections_safe to service_role;

alter table public.tenant_quickbooks_connections enable row level security;
alter table public.tenant_quickbooks_connections force row level security;
alter table public.tenant_quickbooks_oauth_states enable row level security;
alter table public.tenant_quickbooks_oauth_states force row level security;

alter table public.tenant_quickbooks_record_links enable row level security;
alter table public.tenant_quickbooks_record_links force row level security;
alter table public.tenant_quickbooks_sync_log enable row level security;
alter table public.tenant_quickbooks_sync_log force row level security;

revoke all on table public.tenant_quickbooks_record_links from public, anon, authenticated;
grant select on table public.tenant_quickbooks_record_links to authenticated;
grant select, insert, update, delete on table public.tenant_quickbooks_record_links to service_role;

revoke all on table public.tenant_quickbooks_sync_log from public, anon, authenticated;
grant select on table public.tenant_quickbooks_sync_log to authenticated;
grant select, insert, update, delete on table public.tenant_quickbooks_sync_log to service_role;

drop policy if exists tenant_quickbooks_record_links_select on public.tenant_quickbooks_record_links;
create policy tenant_quickbooks_record_links_select
  on public.tenant_quickbooks_record_links
  for select
  to authenticated
  using ((select public.can_read_quickbooks_sync(tenant_id)));

drop policy if exists tenant_quickbooks_sync_log_select on public.tenant_quickbooks_sync_log;
create policy tenant_quickbooks_sync_log_select
  on public.tenant_quickbooks_sync_log
  for select
  to authenticated
  using ((select public.can_read_quickbooks_sync(tenant_id)));

-- No insert, update, or delete policies. Authenticated cannot write mappings,
-- logs, tokens, or OAuth state. Service role bypasses RLS.

create or replace function public.enqueue_quickbooks_record_link(
  p_tenant_id uuid,
  p_local_type text,
  p_local_id uuid,
  p_total_cents integer
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key text;
  v_qbo_type text;
begin
  if p_local_type not in ('customer', 'invoice', 'payment') then
    return;
  end if;
  if not exists (
    select 1
    from public.tenant_quickbooks_connections c
    where c.tenant_id = p_tenant_id
      and c.disconnected_at is null
  ) then
    return;
  end if;

  v_key := case p_local_type
    when 'customer' then 'CSC'
    when 'invoice' then 'CSI'
    else 'CSP'
  end || substr(replace(p_local_id::text, '-', ''), 1, 17);

  v_qbo_type := case
    when p_local_type = 'customer' then 'Customer'
    when p_local_type = 'invoice' then 'Invoice'
    when p_total_cents is not null and p_total_cents < 0 then 'RefundReceipt'
    else 'Payment'
  end;

  insert into public.tenant_quickbooks_record_links (
    tenant_id,
    local_type,
    local_id,
    qbo_type,
    external_key,
    status,
    local_total_cents,
    dirty_at,
    next_attempt_at,
    attempt_count,
    sync_claimed_at,
    last_error
  ) values (
    p_tenant_id,
    p_local_type,
    p_local_id,
    v_qbo_type,
    v_key,
    'pending',
    p_total_cents,
    now(),
    now(),
    0,
    null,
    null
  )
  on conflict (tenant_id, local_type, local_id) do update
    set
      status = 'pending',
      local_total_cents = excluded.local_total_cents,
      qbo_type = case
        when tenant_quickbooks_record_links.qbo_id is null then excluded.qbo_type
        else tenant_quickbooks_record_links.qbo_type
      end,
      dirty_at = now(),
      next_attempt_at = now(),
      attempt_count = 0,
      sync_claimed_at = null,
      last_error = null,
      updated_at = now();
end;
$$;

comment on function public.enqueue_quickbooks_record_link(uuid, text, uuid, integer) is
  'Marks one mapped record pending when the workspace has a live QuickBooks connection. Does not write tokens. Not granted to authenticated.';

revoke all on function public.enqueue_quickbooks_record_link(uuid, text, uuid, integer) from public;
revoke all on function public.enqueue_quickbooks_record_link(uuid, text, uuid, integer) from anon;
revoke all on function public.enqueue_quickbooks_record_link(uuid, text, uuid, integer) from authenticated;
grant execute on function public.enqueue_quickbooks_record_link(uuid, text, uuid, integer) to service_role;

create or replace function public.enqueue_quickbooks_backfill(p_tenant uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  inserted integer := 0;
  batch integer := 0;
begin
  if p_tenant is null or not exists (
    select 1
    from public.tenant_quickbooks_connections c
    where c.tenant_id = p_tenant
      and c.disconnected_at is null
  ) then
    return 0;
  end if;

  insert into public.tenant_quickbooks_record_links (
    tenant_id, local_type, local_id, qbo_type, external_key, status,
    local_total_cents, dirty_at, next_attempt_at, attempt_count
  )
  select
    c.tenant_id,
    'customer',
    c.id,
    'Customer',
    'CSC' || substr(replace(c.id::text, '-', ''), 1, 17),
    'pending',
    null,
    now(),
    now(),
    0
  from public.customers c
  where c.tenant_id = p_tenant
  on conflict (tenant_id, local_type, local_id) do update
    set status = 'pending',
        dirty_at = now(),
        next_attempt_at = now(),
        attempt_count = 0,
        sync_claimed_at = null,
        last_error = null,
        updated_at = now();
  get diagnostics batch = row_count;
  inserted := batch;

  insert into public.tenant_quickbooks_record_links (
    tenant_id, local_type, local_id, qbo_type, external_key, status,
    local_total_cents, dirty_at, next_attempt_at, attempt_count
  )
  select
    i.tenant_id,
    'invoice',
    i.id,
    'Invoice',
    'CSI' || substr(replace(i.id::text, '-', ''), 1, 17),
    'pending',
    case when i.status = 'void' then 0 else i.amount_cents end,
    now(),
    now(),
    0
  from public.tenant_invoices i
  where i.tenant_id = p_tenant
    and i.status <> 'draft'
  on conflict (tenant_id, local_type, local_id) do update
    set status = 'pending',
        local_total_cents = excluded.local_total_cents,
        dirty_at = now(),
        next_attempt_at = now(),
        attempt_count = 0,
        sync_claimed_at = null,
        last_error = null,
        updated_at = now();
  get diagnostics batch = row_count;
  inserted := inserted + batch;

  insert into public.tenant_quickbooks_record_links (
    tenant_id, local_type, local_id, qbo_type, external_key, status,
    local_total_cents, dirty_at, next_attempt_at, attempt_count
  )
  select
    p.tenant_id,
    'payment',
    p.id,
    case when p.bounced_at is null and p.amount_cents < 0 then 'RefundReceipt' else 'Payment' end,
    'CSP' || substr(replace(p.id::text, '-', ''), 1, 17),
    'pending',
    case when p.bounced_at is not null then 0 else p.amount_cents end,
    now(),
    now(),
    0
  from public.tenant_invoice_payments p
  where p.tenant_id = p_tenant
  on conflict (tenant_id, local_type, local_id) do update
    set status = 'pending',
        local_total_cents = excluded.local_total_cents,
        qbo_type = case
          when tenant_quickbooks_record_links.qbo_id is null then excluded.qbo_type
          else tenant_quickbooks_record_links.qbo_type
        end,
        dirty_at = now(),
        next_attempt_at = now(),
        attempt_count = 0,
        sync_claimed_at = null,
        last_error = null,
        updated_at = now();
  get diagnostics batch = row_count;
  inserted := inserted + batch;

  return inserted;
end;
$$;

comment on function public.enqueue_quickbooks_backfill(uuid) is
  'Queues current customers, non-draft invoices, and payments after QuickBooks is connected. Service role only. Does not clear an existing QuickBooks id.';

revoke all on function public.enqueue_quickbooks_backfill(uuid) from public;
revoke all on function public.enqueue_quickbooks_backfill(uuid) from anon;
revoke all on function public.enqueue_quickbooks_backfill(uuid) from authenticated;
grant execute on function public.enqueue_quickbooks_backfill(uuid) to service_role;

create or replace function public.quickbooks_enqueue_invoice()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  cents integer;
begin
  if new.status = 'draft' and not exists (
    select 1
    from public.tenant_quickbooks_record_links l
    where l.tenant_id = new.tenant_id
      and l.local_type = 'invoice'
      and l.local_id = new.id
  ) then
    return new;
  end if;
  cents := case when new.status = 'void' then 0 else new.amount_cents end;
  perform public.enqueue_quickbooks_record_link(new.tenant_id, 'invoice', new.id, cents);
  return new;
end;
$$;

create or replace function public.quickbooks_enqueue_payment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  cents integer;
begin
  cents := case when new.bounced_at is not null then 0 else new.amount_cents end;
  perform public.enqueue_quickbooks_record_link(new.tenant_id, 'payment', new.id, cents);
  return new;
end;
$$;

create or replace function public.quickbooks_enqueue_customer()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.enqueue_quickbooks_record_link(new.tenant_id, 'customer', new.id, null);
  return new;
end;
$$;

create or replace function public.quickbooks_enqueue_identity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  row record;
begin
  if new.first_name is not distinct from old.first_name
    and new.last_name is not distinct from old.last_name
    and new.full_name is not distinct from old.full_name
    and new.email is not distinct from old.email
    and new.phone is not distinct from old.phone
  then
    return new;
  end if;
  for row in
    select c.tenant_id, c.id
    from public.customers c
    where c.customer_identity_id = new.id
  loop
    perform public.enqueue_quickbooks_record_link(row.tenant_id, 'customer', row.id, null);
  end loop;
  return new;
end;
$$;

create or replace function public.quickbooks_enqueue_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.company_name is not distinct from old.company_name then
    return new;
  end if;
  perform public.enqueue_quickbooks_record_link(new.tenant_id, 'customer', new.customer_id, null);
  return new;
end;
$$;

revoke all on function public.quickbooks_enqueue_invoice() from public;
revoke all on function public.quickbooks_enqueue_payment() from public;
revoke all on function public.quickbooks_enqueue_customer() from public;
revoke all on function public.quickbooks_enqueue_identity() from public;
revoke all on function public.quickbooks_enqueue_profile() from public;
grant execute on function public.quickbooks_enqueue_invoice() to authenticated, service_role;
grant execute on function public.quickbooks_enqueue_payment() to authenticated, service_role;
grant execute on function public.quickbooks_enqueue_customer() to authenticated, service_role;
grant execute on function public.quickbooks_enqueue_identity() to authenticated, service_role;
grant execute on function public.quickbooks_enqueue_profile() to authenticated, service_role;

drop trigger if exists quickbooks_enqueue_invoice_ins on public.tenant_invoices;
create trigger quickbooks_enqueue_invoice_ins
after insert on public.tenant_invoices
for each row execute procedure public.quickbooks_enqueue_invoice();

drop trigger if exists quickbooks_enqueue_invoice_upd on public.tenant_invoices;
create trigger quickbooks_enqueue_invoice_upd
after update of amount_cents, amount_paid_cents, status, title, notes, customer_id, currency
on public.tenant_invoices
for each row execute procedure public.quickbooks_enqueue_invoice();

drop trigger if exists quickbooks_enqueue_payment_ins on public.tenant_invoice_payments;
create trigger quickbooks_enqueue_payment_ins
after insert on public.tenant_invoice_payments
for each row execute procedure public.quickbooks_enqueue_payment();

drop trigger if exists quickbooks_enqueue_payment_upd on public.tenant_invoice_payments;
create trigger quickbooks_enqueue_payment_upd
after update of amount_cents, notes, bounced_at, method
on public.tenant_invoice_payments
for each row execute procedure public.quickbooks_enqueue_payment();

drop trigger if exists quickbooks_enqueue_customer_ins on public.customers;
create trigger quickbooks_enqueue_customer_ins
after insert on public.customers
for each row execute procedure public.quickbooks_enqueue_customer();

drop trigger if exists quickbooks_enqueue_customer_upd on public.customers;
create trigger quickbooks_enqueue_customer_upd
after update of status
on public.customers
for each row execute procedure public.quickbooks_enqueue_customer();

drop trigger if exists quickbooks_enqueue_identity_upd on public.customer_identities;
create trigger quickbooks_enqueue_identity_upd
after update of first_name, last_name, full_name, email, phone
on public.customer_identities
for each row execute procedure public.quickbooks_enqueue_identity();

drop trigger if exists quickbooks_enqueue_profile_ins on public.tenant_customer_profiles;
create trigger quickbooks_enqueue_profile_ins
after insert on public.tenant_customer_profiles
for each row execute procedure public.quickbooks_enqueue_profile();

drop trigger if exists quickbooks_enqueue_profile_upd on public.tenant_customer_profiles;
create trigger quickbooks_enqueue_profile_upd
after update of company_name
on public.tenant_customer_profiles
for each row execute procedure public.quickbooks_enqueue_profile();
