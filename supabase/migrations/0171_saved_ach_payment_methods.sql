-- Saved US bank accounts (ACH) alongside cards on tenant_customer_payment_methods.
-- Apply by hand after 0168. Do not apply this file from an agent.
--
-- Display fields only: bank name, last4, account type. Account and routing
-- numbers are not columns. Card rows keep brand and expiration. Bank rows
-- leave expiration null.
--
-- Rollback:
--   alter table public.tenant_customer_payment_methods
--     drop constraint if exists tenant_customer_payment_methods_kind_fields_check;
--   alter table public.tenant_customer_payment_methods
--     drop constraint if exists tenant_customer_payment_methods_account_type_check;
--   alter table public.tenant_customer_payment_methods
--     drop constraint if exists tenant_customer_payment_methods_method_type_check;
--   alter table public.tenant_customer_payment_methods drop column if exists account_type;
--   alter table public.tenant_customer_payment_methods drop column if exists bank_name;
--   alter table public.tenant_customer_payment_methods drop column if exists method_type;
--   alter table public.tenant_customer_payment_methods
--     alter column exp_month set not null;
--   alter table public.tenant_customer_payment_methods
--     alter column exp_year set not null;

alter type public.tenant_invoice_payment_recorded_via add value if not exists 'stripe_saved_ach';

comment on column public.tenant_invoice_payments.recorded_via is
  'manual = staff entry; stripe_checkout = Connect Checkout; stripe_saved_card = a card saved in the product; stripe_saved_ach = a US bank account saved in the product.';

alter table public.tenant_customer_payment_methods
  add column if not exists method_type text not null default 'card';

alter table public.tenant_customer_payment_methods
  add column if not exists bank_name text null;

alter table public.tenant_customer_payment_methods
  add column if not exists account_type text null;

alter table public.tenant_customer_payment_methods
  alter column exp_month drop not null;

alter table public.tenant_customer_payment_methods
  alter column exp_year drop not null;

alter table public.tenant_customer_payment_methods
  drop constraint if exists tenant_customer_payment_methods_exp_month_check;

alter table public.tenant_customer_payment_methods
  drop constraint if exists tenant_customer_payment_methods_exp_year_check;

alter table public.tenant_customer_payment_methods
  add constraint tenant_customer_payment_methods_exp_month_check
    check (exp_month is null or exp_month between 1 and 12);

alter table public.tenant_customer_payment_methods
  add constraint tenant_customer_payment_methods_exp_year_check
    check (exp_year is null or exp_year between 2000 and 2100);

alter table public.tenant_customer_payment_methods
  drop constraint if exists tenant_customer_payment_methods_method_type_check;

alter table public.tenant_customer_payment_methods
  add constraint tenant_customer_payment_methods_method_type_check
    check (method_type in ('card', 'us_bank_account'));

alter table public.tenant_customer_payment_methods
  drop constraint if exists tenant_customer_payment_methods_account_type_check;

alter table public.tenant_customer_payment_methods
  add constraint tenant_customer_payment_methods_account_type_check
    check (
      account_type is null
      or account_type in ('checking', 'savings')
    );

alter table public.tenant_customer_payment_methods
  drop constraint if exists tenant_customer_payment_methods_kind_fields_check;

alter table public.tenant_customer_payment_methods
  add constraint tenant_customer_payment_methods_kind_fields_check
    check (
      (
        method_type = 'card'
        and exp_month is not null
        and exp_year is not null
        and bank_name is null
        and account_type is null
      )
      or (
        method_type = 'us_bank_account'
        and exp_month is null
        and exp_year is null
        and bank_name is not null
        and char_length(btrim(bank_name)) between 1 and 80
      )
    );

comment on column public.tenant_customer_payment_methods.method_type is
  'card or us_bank_account. Existing rows stay card.';

comment on column public.tenant_customer_payment_methods.bank_name is
  'Display name from Stripe for a saved US bank account. Null on a card.';

comment on column public.tenant_customer_payment_methods.account_type is
  'checking or savings for a saved US bank account. Null on a card.';

comment on table public.tenant_customer_payment_methods is
  'Card or US bank account on file for one customer in one workspace. Display metadata only. The Stripe payment method lives on the connected account.';
