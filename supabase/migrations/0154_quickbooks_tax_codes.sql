-- QuickBooks sales-tax codes chosen by the workspace owner.
-- Apply by hand after 0152_quickbooks_sync.sql. Does not depend on 0153.
-- Do not apply this file from an agent.
--
-- Rollback (the safe view selects these columns, so replace it before the drops):
--   drop view if exists public.tenant_quickbooks_connections_safe;
--   create view public.tenant_quickbooks_connections_safe
--   with (security_invoker = false, security_barrier = true) as
--   select
--     c.id, c.tenant_id, c.realm_id, c.environment, c.income_item_id, c.income_item_name,
--     c.company_name, c.service_items, c.connected_by_user_id, c.disconnected_at,
--     c.refresh_failed_at, c.access_token_expires_at, c.created_at, c.updated_at
--   from public.tenant_quickbooks_connections c
--   where public.can_read_quickbooks_sync(c.tenant_id);
--   grant select on public.tenant_quickbooks_connections_safe to authenticated;
--   grant select on public.tenant_quickbooks_connections_safe to service_role;
--   alter table public.tenant_quickbooks_connections
--     drop constraint if exists tenant_quickbooks_connections_nontaxable_code_check,
--     drop constraint if exists tenant_quickbooks_connections_taxable_code_check,
--     drop constraint if exists tenant_quickbooks_connections_tax_codes_array,
--     drop column if exists nontaxable_tax_code_name,
--     drop column if exists nontaxable_tax_code_id,
--     drop column if exists taxable_tax_code_name,
--     drop column if exists taxable_tax_code_id,
--     drop column if exists tax_codes;

alter table public.tenant_quickbooks_connections
  add column if not exists tax_codes jsonb not null default '[]'::jsonb,
  add column if not exists taxable_tax_code_id text,
  add column if not exists taxable_tax_code_name text,
  add column if not exists nontaxable_tax_code_id text,
  add column if not exists nontaxable_tax_code_name text;

alter table public.tenant_quickbooks_connections
  drop constraint if exists tenant_quickbooks_connections_tax_codes_array;
alter table public.tenant_quickbooks_connections
  add constraint tenant_quickbooks_connections_tax_codes_array
  check (jsonb_typeof(tax_codes) = 'array');

alter table public.tenant_quickbooks_connections
  drop constraint if exists tenant_quickbooks_connections_taxable_code_check;
alter table public.tenant_quickbooks_connections
  add constraint tenant_quickbooks_connections_taxable_code_check
  check (taxable_tax_code_id is null or taxable_tax_code_id ~ '^[A-Za-z0-9]{1,40}$');

alter table public.tenant_quickbooks_connections
  drop constraint if exists tenant_quickbooks_connections_nontaxable_code_check;
alter table public.tenant_quickbooks_connections
  add constraint tenant_quickbooks_connections_nontaxable_code_check
  check (nontaxable_tax_code_id is null or nontaxable_tax_code_id ~ '^[A-Za-z0-9]{1,40}$');

comment on column public.tenant_quickbooks_connections.tax_codes is
  'QuickBooks tax codes cached for the settings list. No tokens.';

comment on column public.tenant_quickbooks_connections.taxable_tax_code_id is
  'QuickBooks tax code applied to invoice lines that include sales tax.';

comment on column public.tenant_quickbooks_connections.nontaxable_tax_code_id is
  'QuickBooks tax code applied to invoice lines with no sales tax, so QuickBooks does not add tax.';

-- New columns are appended. CREATE OR REPLACE cannot reorder or drop columns.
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
  c.updated_at,
  c.tax_codes,
  c.taxable_tax_code_id,
  c.taxable_tax_code_name,
  c.nontaxable_tax_code_id,
  c.nontaxable_tax_code_name
from public.tenant_quickbooks_connections c
where public.can_read_quickbooks_sync(c.tenant_id);

comment on view public.tenant_quickbooks_connections_safe is
  'Owner and admin connection status, including the chosen sales tax codes. Access and refresh tokens are not columns of this view.';
