-- =============================================================================
-- 0193_platform_sales_invites.sql
-- =============================================================================
-- Pending platform sales invites. The raw token is never stored; only a
-- SHA-256 hex digest. Platform admins can read invite metadata. Sales users
-- cannot. App writes use the service role after the founder-admin check.
--
-- Apply this migration to hosted dev, then later to prod. It does not run on
-- deploy. Do not apply it from an agent.
--
-- Rollback:
--   drop table if exists public.platform_sales_invites;

create table if not exists public.platform_sales_invites (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  email_normalized text not null,
  display_name text not null,
  token_hash text not null,
  invited_user_id uuid references auth.users (id) on delete set null,
  invited_by_user_id uuid references auth.users (id) on delete set null,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint platform_sales_invites_email_len
    check (char_length(email_normalized) between 3 and 320),
  constraint platform_sales_invites_name_len
    check (char_length(display_name) between 1 and 120),
  constraint platform_sales_invites_token_hash_len
    check (char_length(token_hash) = 64)
);

create unique index if not exists platform_sales_invites_token_hash_uidx
  on public.platform_sales_invites (token_hash);

create unique index if not exists platform_sales_invites_pending_email_uidx
  on public.platform_sales_invites (email_normalized)
  where accepted_at is null and revoked_at is null;

create index if not exists platform_sales_invites_pending_created_idx
  on public.platform_sales_invites (created_at desc)
  where accepted_at is null and revoked_at is null;

comment on table public.platform_sales_invites is
  'Single-use platform sales invite. token_hash is SHA-256 of the URL token.';

alter table public.platform_sales_invites enable row level security;
alter table public.platform_sales_invites force row level security;

revoke all on table public.platform_sales_invites from public, anon, authenticated, service_role;

grant select (
  id,
  email,
  email_normalized,
  display_name,
  invited_user_id,
  invited_by_user_id,
  expires_at,
  accepted_at,
  revoked_at,
  created_at,
  updated_at
) on table public.platform_sales_invites to authenticated;
grant select, insert, update, delete on table public.platform_sales_invites to service_role;

drop policy if exists platform_sales_invites_admin_read on public.platform_sales_invites;
create policy platform_sales_invites_admin_read
  on public.platform_sales_invites
  for select
  to authenticated
  using (public.is_platform_admin());
