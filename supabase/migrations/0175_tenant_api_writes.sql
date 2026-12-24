-- Tenant REST API write permission, idempotency, and audit.
-- Apply by hand after 0174. Do not apply this file from an agent.
-- Existing API keys stay read-only. The audit table is service-role only.

alter table public.tenant_api_keys
  add column if not exists allow_writes boolean not null default false;

comment on column public.tenant_api_keys.allow_writes is
  'When false, the key can only read /api/v1. New keys default to read-only.';

create table public.tenant_api_write_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  api_key_id uuid not null references public.tenant_api_keys (id) on delete cascade,
  action text not null,
  idempotency_key text not null,
  request_fingerprint text,
  target_id uuid,
  result jsonb not null default '{}'::jsonb,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint tenant_api_write_requests_action_check check (
    action in (
      'create_customer',
      'update_customer',
      'create_visit',
      'update_visit',
      'cancel_visit',
      'create_quote',
      'update_quote',
      'create_invoice',
      'update_invoice'
    )
  ),
  constraint tenant_api_write_requests_key_len check (char_length(idempotency_key) between 8 and 80),
  constraint tenant_api_write_requests_key_chars check (idempotency_key ~ '^[A-Za-z0-9_-]+$'),
  constraint tenant_api_write_requests_result_object check (jsonb_typeof(result) = 'object')
);

comment on table public.tenant_api_write_requests is
  'Idempotency and audit for tenant REST writes. result stores record ids only, not notes or phones.';

create unique index tenant_api_write_requests_idempotency_uidx
  on public.tenant_api_write_requests (tenant_id, api_key_id, action, idempotency_key);

create index tenant_api_write_requests_tenant_created_idx
  on public.tenant_api_write_requests (tenant_id, created_at desc);

alter table public.tenant_api_write_requests enable row level security;
alter table public.tenant_api_write_requests force row level security;

revoke all on table public.tenant_api_write_requests from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.tenant_api_write_requests to service_role;
