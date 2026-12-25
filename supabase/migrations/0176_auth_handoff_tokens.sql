-- =============================================================================
-- 0176_auth_handoff_tokens.sql
-- =============================================================================
-- One-time cross-host sign-in handoff. Auth cookies stay host-only. A user who
-- finishes password, Google, passkey, or MFA on the marketing apex is sent to
-- <slug>.<apex>, my.<apex>, or admin.<apex> with a 60-second token. Only the
-- SHA-256 hex of that token is stored.
--
-- Completely separate from masquerade_handoff_tokens. Service role only.
-- RLS is enabled with no anon or authenticated policies.
--
-- mfa_verified records that the source session had already completed an
-- authenticator challenge. generateLink magiclink + verifyOtp opens an aal1
-- session, so the redeem route copies that fact onto user_authenticator_sessions
-- the same way a passkey handoff copies user_passkey_sessions. MFA is not
-- skipped on the apex, and the target host does not ask again.
--
-- Apply this migration to hosted dev, then later to prod. It does not run on
-- deploy. Do not apply it from an agent.

create table public.auth_handoff_tokens (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  user_id uuid not null references auth.users (id) on delete cascade,
  target_origin text not null,
  next_path text not null default '/',
  used_passkey boolean not null default false,
  mfa_verified boolean not null default false,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint auth_handoff_tokens_hash_sha256 check (token_hash ~ '^[0-9a-f]{64}$')
);

comment on table public.auth_handoff_tokens is
  'Single-use cross-host sign-in handoff. Store only the SHA-256 hex of the URL token. The app sets expires_at at most 60 seconds ahead.';

create index auth_handoff_tokens_expires_at_idx
  on public.auth_handoff_tokens (expires_at);

create index auth_handoff_tokens_user_id_idx
  on public.auth_handoff_tokens (user_id);

alter table public.auth_handoff_tokens enable row level security;

revoke all on table public.auth_handoff_tokens from public;
revoke all on table public.auth_handoff_tokens from anon;
revoke all on table public.auth_handoff_tokens from authenticated;
grant select, insert, update, delete on table public.auth_handoff_tokens to service_role;

-- Sessions opened after a handoff whose source session had already verified TOTP.
-- Magic-link sessions are aal1, so this marker is how the target host sees MFA.
create table public.user_authenticator_sessions (
  session_id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

comment on table public.user_authenticator_sessions is
  'Supabase sessions that inherited a completed authenticator challenge from a cross-host sign-in handoff.';

alter table public.user_authenticator_sessions enable row level security;

revoke all on table public.user_authenticator_sessions from public;
revoke all on table public.user_authenticator_sessions from anon;
revoke all on table public.user_authenticator_sessions from authenticated;
grant select, insert, update, delete on table public.user_authenticator_sessions to service_role;
