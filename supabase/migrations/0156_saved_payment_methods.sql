-- Saved cards for a cleaning customer on a connected Stripe account.
-- Apply by hand after 0152. Do not apply this file from an agent.
-- 0156 leaves 0153–0155 free for other work in flight.
--
-- Stores Stripe payment method ids and display fields only (brand, last4,
-- expiration, default). Card numbers and CVCs are not columns.
--
-- Rollback:
--   drop trigger if exists tenant_customer_payment_methods_scope_enforced on public.tenant_customer_payment_methods;
--   drop trigger if exists tenant_customer_payment_methods_set_updated_at on public.tenant_customer_payment_methods;
--   drop function if exists public.enforce_saved_payment_method_scope();
--   drop function if exists public.customer_owns_saved_payment_method(uuid, uuid);
--   drop function if exists public.enforce_invoice_card_attempt_scope();
--   drop table if exists public.tenant_invoice_card_attempts;
--   drop table if exists public.tenant_customer_payment_methods;
--   drop index if exists public.tenant_invoice_payments_stripe_pi_uidx;

alter type public.tenant_invoice_payment_recorded_via add value if not exists 'stripe_saved_card';

comment on column public.tenant_invoice_payments.recorded_via is
  'manual = staff entry; stripe_checkout = Connect Checkout; stripe_saved_card = a card saved in the product.';

create unique index if not exists tenant_invoice_payments_stripe_pi_uidx
  on public.tenant_invoice_payments (stripe_payment_intent_id)
  where stripe_payment_intent_id is not null;

create table if not exists public.tenant_customer_payment_methods (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  customer_id uuid not null references public.customers (id) on delete cascade,
  stripe_payment_method_id text not null,
  stripe_customer_id text not null,
  brand text not null,
  last4 text not null,
  exp_month smallint not null,
  exp_year smallint not null,
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tenant_customer_payment_methods_pm_check
    check (stripe_payment_method_id ~ '^pm_[A-Za-z0-9]+$'),
  constraint tenant_customer_payment_methods_customer_check
    check (stripe_customer_id ~ '^cus_[A-Za-z0-9]+$'),
  constraint tenant_customer_payment_methods_brand_check
    check (char_length(btrim(brand)) between 1 and 32),
  constraint tenant_customer_payment_methods_last4_check
    check (last4 ~ '^[0-9]{4}$'),
  constraint tenant_customer_payment_methods_exp_month_check
    check (exp_month between 1 and 12),
  constraint tenant_customer_payment_methods_exp_year_check
    check (exp_year between 2000 and 2100)
);

create unique index if not exists tenant_customer_payment_methods_pm_uidx
  on public.tenant_customer_payment_methods (stripe_payment_method_id);

create index if not exists tenant_customer_payment_methods_customer_idx
  on public.tenant_customer_payment_methods (tenant_id, customer_id);

create unique index if not exists tenant_customer_payment_methods_one_default_uidx
  on public.tenant_customer_payment_methods (tenant_id, customer_id)
  where is_default;

comment on table public.tenant_customer_payment_methods is
  'Card on file for one customer in one workspace. Display metadata only. The Stripe payment method lives on the connected account.';

create or replace function public.enforce_saved_payment_method_scope()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.tenant_id is distinct from old.tenant_id then
    raise exception 'tenant_customer_payment_methods: tenant cannot change';
  end if;
  if tg_op = 'UPDATE' and new.customer_id is distinct from old.customer_id then
    raise exception 'tenant_customer_payment_methods: customer cannot change';
  end if;
  if tg_op = 'UPDATE' and new.stripe_payment_method_id is distinct from old.stripe_payment_method_id then
    raise exception 'tenant_customer_payment_methods: stripe payment method cannot change';
  end if;

  if not exists (
    select 1
    from public.customers c
    where c.id = new.customer_id
      and c.tenant_id = new.tenant_id
  ) then
    raise exception 'tenant_customer_payment_methods: customer must belong to the tenant';
  end if;

  if not exists (
    select 1
    from public.tenant_customer_stripe_customers s
    where s.tenant_id = new.tenant_id
      and s.customer_id = new.customer_id
      and s.stripe_customer_id = new.stripe_customer_id
  ) then
    raise exception 'tenant_customer_payment_methods: stripe customer must match the linked customer';
  end if;

  return new;
end;
$$;

comment on function public.enforce_saved_payment_method_scope() is
  'Keeps a saved card on the customer and Stripe customer that belong to the same workspace. Security definer with search_path pinned. Execute is limited to authenticated and service_role.';

revoke all on function public.enforce_saved_payment_method_scope() from public;
revoke all on function public.enforce_saved_payment_method_scope() from anon;
grant execute on function public.enforce_saved_payment_method_scope() to authenticated;
grant execute on function public.enforce_saved_payment_method_scope() to service_role;

drop trigger if exists tenant_customer_payment_methods_scope_enforced
  on public.tenant_customer_payment_methods;
create trigger tenant_customer_payment_methods_scope_enforced
before insert or update of tenant_id, customer_id, stripe_customer_id, stripe_payment_method_id
on public.tenant_customer_payment_methods
for each row execute procedure public.enforce_saved_payment_method_scope();

drop trigger if exists tenant_customer_payment_methods_set_updated_at
  on public.tenant_customer_payment_methods;
create trigger tenant_customer_payment_methods_set_updated_at
before update on public.tenant_customer_payment_methods
for each row execute procedure public.set_updated_at();

create or replace function public.customer_owns_saved_payment_method(
  p_tenant uuid,
  p_customer uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_tenant is not null
    and p_customer is not null
    and exists (
      select 1
      from public.customers c
      join public.customer_identities ci on ci.id = c.customer_identity_id
      where c.id = p_customer
        and c.tenant_id = p_tenant
        and ci.auth_user_id = auth.uid()
    );
$$;

comment on function public.customer_owns_saved_payment_method(uuid, uuid) is
  'True when auth.uid() is the customer identity for this customer in this workspace. Security definer so the check can read customers under forced RLS. search_path is pinned to public.';

revoke all on function public.customer_owns_saved_payment_method(uuid, uuid) from public;
revoke all on function public.customer_owns_saved_payment_method(uuid, uuid) from anon;
grant execute on function public.customer_owns_saved_payment_method(uuid, uuid) to authenticated;
grant execute on function public.customer_owns_saved_payment_method(uuid, uuid) to service_role;

alter table public.tenant_customer_payment_methods enable row level security;
alter table public.tenant_customer_payment_methods force row level security;

revoke all on table public.tenant_customer_payment_methods from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.tenant_customer_payment_methods to authenticated;
grant select, insert, update, delete on table public.tenant_customer_payment_methods to service_role;

drop policy if exists tenant_customer_payment_methods_select
  on public.tenant_customer_payment_methods;
create policy tenant_customer_payment_methods_select
  on public.tenant_customer_payment_methods
  for select
  to authenticated
  using (
    (select public.is_tenant_office_member(tenant_id))
    or (
      (select public.is_platform_admin())
      and (select public.has_live_support_session(tenant_id))
    )
    or (select public.customer_owns_saved_payment_method(tenant_id, customer_id))
  );

drop policy if exists tenant_customer_payment_methods_insert
  on public.tenant_customer_payment_methods;
create policy tenant_customer_payment_methods_insert
  on public.tenant_customer_payment_methods
  for insert
  to authenticated
  with check ((select public.is_tenant_office_member(tenant_id)));

drop policy if exists tenant_customer_payment_methods_update
  on public.tenant_customer_payment_methods;
create policy tenant_customer_payment_methods_update
  on public.tenant_customer_payment_methods
  for update
  to authenticated
  using ((select public.is_tenant_office_member(tenant_id)))
  with check ((select public.is_tenant_office_member(tenant_id)));

drop policy if exists tenant_customer_payment_methods_delete
  on public.tenant_customer_payment_methods;
create policy tenant_customer_payment_methods_delete
  on public.tenant_customer_payment_methods
  for delete
  to authenticated
  using ((select public.is_tenant_office_member(tenant_id)));

-- One in-flight card payment per invoice. A new attempt gets a new idempotency
-- key. A duplicate click reuses the open attempt. Failed and expired attempts
-- do not block the next try.
create table if not exists public.tenant_invoice_card_attempts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  invoice_id uuid not null references public.tenant_invoices (id) on delete cascade,
  customer_id uuid not null references public.customers (id) on delete cascade,
  kind text not null,
  status text not null,
  amount_cents integer not null,
  currency text not null,
  saved_card_id uuid null references public.tenant_customer_payment_methods (id) on delete set null,
  stripe_payment_method_id text null,
  customer_present boolean null,
  idempotency_key text not null,
  stripe_payment_intent_id text null,
  stripe_checkout_session_id text null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tenant_invoice_card_attempts_kind_check
    check (kind in ('saved_card', 'checkout')),
  constraint tenant_invoice_card_attempts_status_check
    check (status in ('open', 'succeeded', 'failed', 'expired')),
  constraint tenant_invoice_card_attempts_amount_check
    check (amount_cents > 0),
  constraint tenant_invoice_card_attempts_currency_check
    check (char_length(btrim(currency)) between 3 and 3),
  constraint tenant_invoice_card_attempts_idempotency_key_check
    check (char_length(btrim(idempotency_key)) between 8 and 120)
);

create unique index if not exists tenant_invoice_card_attempts_idempotency_uidx
  on public.tenant_invoice_card_attempts (idempotency_key);

create unique index if not exists tenant_invoice_card_attempts_one_open_uidx
  on public.tenant_invoice_card_attempts (tenant_id, invoice_id)
  where status = 'open';

create unique index if not exists tenant_invoice_card_attempts_pi_uidx
  on public.tenant_invoice_card_attempts (stripe_payment_intent_id)
  where stripe_payment_intent_id is not null;

create index if not exists tenant_invoice_card_attempts_invoice_idx
  on public.tenant_invoice_card_attempts (tenant_id, invoice_id, created_at desc);

comment on table public.tenant_invoice_card_attempts is
  'In-flight Checkout or saved-card charge for one invoice. status open is the lock. idempotency_key is sent to Stripe for that attempt only.';

create or replace function public.enforce_invoice_card_attempt_scope()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.tenant_id is distinct from old.tenant_id then
    raise exception 'tenant_invoice_card_attempts: tenant cannot change';
  end if;
  if tg_op = 'UPDATE' and new.invoice_id is distinct from old.invoice_id then
    raise exception 'tenant_invoice_card_attempts: invoice cannot change';
  end if;
  if not exists (
    select 1
    from public.tenant_invoices i
    where i.id = new.invoice_id
      and i.tenant_id = new.tenant_id
      and i.customer_id = new.customer_id
  ) then
    raise exception 'tenant_invoice_card_attempts: invoice must belong to the tenant and customer';
  end if;
  return new;
end;
$$;

comment on function public.enforce_invoice_card_attempt_scope() is
  'Keeps a card payment attempt on the invoice that belongs to the same workspace and customer. Security definer with search_path pinned.';

revoke all on function public.enforce_invoice_card_attempt_scope() from public;
revoke all on function public.enforce_invoice_card_attempt_scope() from anon;
grant execute on function public.enforce_invoice_card_attempt_scope() to authenticated;
grant execute on function public.enforce_invoice_card_attempt_scope() to service_role;

drop trigger if exists tenant_invoice_card_attempts_scope_enforced
  on public.tenant_invoice_card_attempts;
create trigger tenant_invoice_card_attempts_scope_enforced
before insert or update of tenant_id, invoice_id, customer_id
on public.tenant_invoice_card_attempts
for each row execute procedure public.enforce_invoice_card_attempt_scope();

drop trigger if exists tenant_invoice_card_attempts_set_updated_at
  on public.tenant_invoice_card_attempts;
create trigger tenant_invoice_card_attempts_set_updated_at
before update on public.tenant_invoice_card_attempts
for each row execute procedure public.set_updated_at();

alter table public.tenant_invoice_card_attempts enable row level security;
alter table public.tenant_invoice_card_attempts force row level security;

revoke all on table public.tenant_invoice_card_attempts from public, anon, authenticated, service_role;
grant select on table public.tenant_invoice_card_attempts to authenticated;
grant select, insert, update, delete on table public.tenant_invoice_card_attempts to service_role;

drop policy if exists tenant_invoice_card_attempts_select
  on public.tenant_invoice_card_attempts;
create policy tenant_invoice_card_attempts_select
  on public.tenant_invoice_card_attempts
  for select
  to authenticated
  using (
    (select public.is_tenant_office_member(tenant_id))
    or (
      (select public.is_platform_admin())
      and (select public.has_live_support_session(tenant_id))
    )
    or (select public.customer_owns_saved_payment_method(tenant_id, customer_id))
  );
