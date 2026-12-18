-- MCP write scope and the idempotency audit for connector writes.
-- Do not apply this file from an agent.
-- mcp:read stays valid. mcp:write is stored only as "mcp:read mcp:write".
-- The audit table is service-role only. The app filters every row by tenant_id.

create or replace function public.mcp_oauth_scope_allowed(p_scope text)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select p_scope in ('mcp:read', 'mcp:read mcp:write');
$$;

comment on function public.mcp_oauth_scope_allowed(text) is
  'True for a read grant and for a read grant that also opted into write.';

revoke all on function public.mcp_oauth_scope_allowed(text) from public, anon, authenticated;
grant execute on function public.mcp_oauth_scope_allowed(text) to service_role;

alter table public.mcp_oauth_authorization_codes
  drop constraint mcp_oauth_codes_scope_check;

alter table public.mcp_oauth_authorization_codes
  add constraint mcp_oauth_codes_scope_check
  check (public.mcp_oauth_scope_allowed(scope));

alter table public.mcp_oauth_grants
  drop constraint mcp_oauth_grants_scope_check;

alter table public.mcp_oauth_grants
  add constraint mcp_oauth_grants_scope_check
  check (public.mcp_oauth_scope_allowed(scope));

create table public.mcp_write_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  grant_id uuid not null references public.mcp_oauth_grants (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  tool text not null,
  idempotency_key text not null,
  target_id uuid,
  result jsonb not null default '{}'::jsonb,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint mcp_write_requests_tool_check check (
    tool in (
      'create_client',
      'update_client',
      'create_visit',
      'update_visit',
      'create_quote',
      'update_quote'
    )
  ),
  constraint mcp_write_requests_key_len check (char_length(idempotency_key) between 8 and 80),
  constraint mcp_write_requests_key_chars check (idempotency_key ~ '^[A-Za-z0-9_-]+$'),
  constraint mcp_write_requests_result_object check (jsonb_typeof(result) = 'object')
);

comment on table public.mcp_write_requests is
  'Idempotency and audit for MCP write tools. result stores record ids only, not notes or payment data.';

create unique index mcp_write_requests_idempotency_uidx
  on public.mcp_write_requests (tenant_id, grant_id, tool, idempotency_key);

create index mcp_write_requests_tenant_created_idx
  on public.mcp_write_requests (tenant_id, created_at desc);

alter table public.mcp_write_requests enable row level security;
alter table public.mcp_write_requests force row level security;

revoke all on table public.mcp_write_requests from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.mcp_write_requests to service_role;
