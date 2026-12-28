-- =============================================================================
-- 0179_quickbooks_connections_safe_invoker.sql
-- =============================================================================
-- Convert tenant_quickbooks_connections_safe from a security-definer view to
-- security_invoker so it no longer trips the Supabase security_definer_view
-- advisor. Authenticated still cannot read OAuth token columns.
--
-- 0152 revoked every privilege on tenant_quickbooks_connections from
-- authenticated, so an invoker view could not read the base table. This file
-- grants SELECT only on the safe (non-token) columns, adds an RLS SELECT
-- policy gated by can_read_quickbooks_sync, and recreates the view with
-- security_invoker = true. Token ciphertext and refresh_token_expires_at stay
-- revoked from authenticated and anon.
--
-- App and lib callers already read connection metadata with the service role
-- after an authorization check. The safe view remains the PostgREST path for
-- an authenticated owner or admin JWT.
--
-- Apply this migration to hosted dev, then later to prod. It does not run on
-- deploy. Do not apply it from an agent.
--
-- Rollback:
--   drop policy if exists tenant_quickbooks_connections_select
--     on public.tenant_quickbooks_connections;
--   revoke select (
--     id, tenant_id, realm_id, environment, income_item_id, income_item_name,
--     company_name, service_items, connected_by_user_id, disconnected_at,
--     refresh_failed_at, access_token_expires_at, created_at, updated_at,
--     tax_codes, taxable_tax_code_id, taxable_tax_code_name,
--     nontaxable_tax_code_id, nontaxable_tax_code_name
--   ) on table public.tenant_quickbooks_connections from authenticated;
--   create or replace view public.tenant_quickbooks_connections_safe
--   with (security_invoker = false, security_barrier = true) as
--   select
--     c.id, c.tenant_id, c.realm_id, c.environment, c.income_item_id,
--     c.income_item_name, c.company_name, c.service_items, c.connected_by_user_id,
--     c.disconnected_at, c.refresh_failed_at, c.access_token_expires_at,
--     c.created_at, c.updated_at, c.tax_codes, c.taxable_tax_code_id,
--     c.taxable_tax_code_name, c.nontaxable_tax_code_id, c.nontaxable_tax_code_name
--   from public.tenant_quickbooks_connections c
--   where public.can_read_quickbooks_sync(c.tenant_id);
--   grant select on public.tenant_quickbooks_connections_safe to authenticated;
--   grant select on public.tenant_quickbooks_connections_safe to service_role;

revoke all on table public.tenant_quickbooks_connections from public, anon, authenticated;

grant select (
  id,
  tenant_id,
  realm_id,
  environment,
  income_item_id,
  income_item_name,
  company_name,
  service_items,
  connected_by_user_id,
  disconnected_at,
  refresh_failed_at,
  access_token_expires_at,
  created_at,
  updated_at,
  tax_codes,
  taxable_tax_code_id,
  taxable_tax_code_name,
  nontaxable_tax_code_id,
  nontaxable_tax_code_name
) on table public.tenant_quickbooks_connections to authenticated;

revoke select (
  access_token_ciphertext,
  refresh_token_ciphertext,
  refresh_token_expires_at
) on table public.tenant_quickbooks_connections from public, anon, authenticated;

grant select, insert, update, delete on table public.tenant_quickbooks_connections to service_role;

drop policy if exists tenant_quickbooks_connections_select
  on public.tenant_quickbooks_connections;
create policy tenant_quickbooks_connections_select
  on public.tenant_quickbooks_connections
  for select
  to authenticated
  using ((select public.can_read_quickbooks_sync(tenant_id)));

-- No insert, update, or delete policies. Authenticated cannot write tokens.
-- Service role bypasses RLS.

create or replace view public.tenant_quickbooks_connections_safe
with (security_invoker = true, security_barrier = true) as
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

alter view public.tenant_quickbooks_connections_safe
  set (security_invoker = true, security_barrier = true);

comment on view public.tenant_quickbooks_connections_safe is
  'Owner and admin connection status, including the chosen sales tax codes. security_invoker is true. Access and refresh tokens are not columns of this view.';

revoke all on public.tenant_quickbooks_connections_safe from public, anon;
grant select on public.tenant_quickbooks_connections_safe to authenticated;
grant select on public.tenant_quickbooks_connections_safe to service_role;
