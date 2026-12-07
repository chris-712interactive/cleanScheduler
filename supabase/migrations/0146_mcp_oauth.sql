-- Read-only MCP connector: OAuth clients, authorization codes, grants, and tokens.
-- Needs Gronk's ok before an agent applies this file.
-- Do not apply this file from an agent.
-- Plain tokens are never stored. Access, refresh, and authorization codes are SHA-256 hashes.
-- A grant is one user, one workspace, and one registered AI app. Revoking the grant
-- rejects every token that belongs to it. Platform staff are blocked in the app, not here.

create table public.mcp_oauth_clients (
  id uuid primary key default gen_random_uuid(),
  client_id text not null unique,
  client_secret_hash text,
  client_name text not null,
  redirect_uris text[] not null,
  token_endpoint_auth_method text not null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  constraint mcp_oauth_clients_name_len check (char_length(client_name) between 1 and 120),
  constraint mcp_oauth_clients_id_len check (char_length(client_id) between 8 and 120),
  constraint mcp_oauth_clients_redirects_len check (
    cardinality(redirect_uris) between 1 and 8
  ),
  constraint mcp_oauth_clients_auth_method_check check (
    token_endpoint_auth_method in ('none', 'client_secret_post', 'client_secret_basic')
  )
);

comment on table public.mcp_oauth_clients is
  'Dynamically registered MCP apps. client_secret_hash is null for public clients.';

create table public.mcp_oauth_authorization_codes (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique,
  client_id text not null references public.mcp_oauth_clients (client_id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  redirect_uri text not null,
  code_challenge text not null,
  code_challenge_method text not null default 'S256',
  resource text not null,
  scope text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  constraint mcp_oauth_codes_method_check check (code_challenge_method = 'S256'),
  constraint mcp_oauth_codes_scope_check check (scope = 'mcp:read'),
  constraint mcp_oauth_codes_challenge_len check (char_length(code_challenge) between 43 and 128)
);

comment on table public.mcp_oauth_authorization_codes is
  'Single-use PKCE authorization codes. code_hash is SHA-256 of the code.';

create index mcp_oauth_codes_expires_idx
  on public.mcp_oauth_authorization_codes (expires_at);

create table public.mcp_oauth_grants (
  id uuid primary key default gen_random_uuid(),
  client_row_id uuid not null references public.mcp_oauth_clients (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  scope text not null,
  resource text not null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  last_used_at timestamptz,
  constraint mcp_oauth_grants_scope_check check (scope = 'mcp:read')
);

comment on table public.mcp_oauth_grants is
  'One connected AI app for one user in one workspace. Owners and admins can read their workspace rows.';

create unique index mcp_oauth_grants_active_unique
  on public.mcp_oauth_grants (client_row_id, user_id, tenant_id)
  where revoked_at is null;

create index mcp_oauth_grants_tenant_active_idx
  on public.mcp_oauth_grants (tenant_id, created_at desc)
  where revoked_at is null;

create table public.mcp_oauth_tokens (
  id uuid primary key default gen_random_uuid(),
  grant_id uuid not null references public.mcp_oauth_grants (id) on delete cascade,
  access_token_hash text not null unique,
  refresh_token_hash text unique,
  access_expires_at timestamptz not null,
  refresh_expires_at timestamptz,
  revoked_at timestamptz,
  rotated_at timestamptz,
  created_at timestamptz not null default now()
);

comment on table public.mcp_oauth_tokens is
  'Hashed access and refresh tokens. Refresh reuse sets rotated_at and the app revokes the grant.';

create index mcp_oauth_tokens_grant_idx
  on public.mcp_oauth_tokens (grant_id);

alter table public.mcp_oauth_clients enable row level security;
alter table public.mcp_oauth_clients force row level security;
alter table public.mcp_oauth_authorization_codes enable row level security;
alter table public.mcp_oauth_authorization_codes force row level security;
alter table public.mcp_oauth_grants enable row level security;
alter table public.mcp_oauth_grants force row level security;
alter table public.mcp_oauth_tokens enable row level security;
alter table public.mcp_oauth_tokens force row level security;

revoke all on table public.mcp_oauth_clients from public, anon, authenticated, service_role;
revoke all on table public.mcp_oauth_authorization_codes from public, anon, authenticated, service_role;
revoke all on table public.mcp_oauth_grants from public, anon, authenticated, service_role;
revoke all on table public.mcp_oauth_tokens from public, anon, authenticated, service_role;

grant select, insert, update, delete on table public.mcp_oauth_clients to service_role;
grant select, insert, update, delete on table public.mcp_oauth_authorization_codes to service_role;
grant select, insert, update, delete on table public.mcp_oauth_tokens to service_role;

grant select on table public.mcp_oauth_grants to authenticated;
grant select, insert, update, delete on table public.mcp_oauth_grants to service_role;

drop policy if exists mcp_oauth_grants_office_read on public.mcp_oauth_grants;
create policy mcp_oauth_grants_office_read
  on public.mcp_oauth_grants
  for select
  to authenticated
  using (public.is_tenant_office_member(tenant_id));
