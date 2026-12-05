-- Two-way SMS: tenant receiving number, conversations, and per-phone opt-out.
-- Apply by hand after 0141. Do not apply this file from an agent.
--
-- Sent's message.received payload names the contact as inbound_number and the
-- provisioned business number as outbound_number. contact.opt_in / contact.opt_out
-- name those same parties from and to. sms_inbound_e164 is that business number.
-- One number belongs to one workspace. A contact who texts it is stored on that
-- workspace only, matched to a customer when exactly one identity phone matches.

alter table public.tenant_operational_settings
  add column if not exists sms_inbound_e164 text null;

alter table public.tenant_operational_settings
  drop constraint if exists tenant_operational_settings_sms_inbound_e164_check;

alter table public.tenant_operational_settings
  add constraint tenant_operational_settings_sms_inbound_e164_check
  check (
    sms_inbound_e164 is null
    or sms_inbound_e164 ~ '^\+[1-9][0-9]{7,14}$'
  );

create unique index if not exists tenant_operational_settings_sms_inbound_e164_uidx
  on public.tenant_operational_settings (sms_inbound_e164)
  where sms_inbound_e164 is not null;

comment on column public.tenant_operational_settings.sms_inbound_e164 is
  'E.164 number Sent provisioned for this workspace. Inbound message.received uses it as payload.outbound_number. Contact consent events use it as payload.to.';

create table public.tenant_sms_conversations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  customer_id uuid null references public.customers (id) on delete set null,
  contact_phone_e164 text not null,
  tenant_number_e164 text not null,
  unmatched boolean not null default true,
  last_message_at timestamptz not null default now(),
  last_message_preview text not null default '',
  unread_count integer not null default 0 check (unread_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tenant_sms_conversations_contact_e164_check
    check (contact_phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  constraint tenant_sms_conversations_tenant_number_e164_check
    check (tenant_number_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  unique (tenant_id, tenant_number_e164, contact_phone_e164)
);

create index tenant_sms_conversations_tenant_recent_idx
  on public.tenant_sms_conversations (tenant_id, last_message_at desc);

comment on table public.tenant_sms_conversations is
  'One SMS thread per workspace, business number, and contact number. Unmatched threads have no customer_id.';

create table public.tenant_sms_conversation_messages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  conversation_id uuid not null references public.tenant_sms_conversations (id) on delete cascade,
  direction text not null check (direction in ('inbound', 'outbound')),
  body text not null default '',
  provider_message_id text null,
  channel text not null check (channel in ('sms', 'mms', 'whatsapp', 'rcs')),
  keyword_action text null check (
    keyword_action is null or keyword_action in ('opt_out', 'opt_in', 'help')
  ),
  occurred_at timestamptz not null,
  read_at timestamptz null,
  created_at timestamptz not null default now(),
  constraint tenant_sms_conversation_messages_body_len_check
    check (char_length(body) <= 2000),
  constraint tenant_sms_conversation_messages_provider_id_check
    check (provider_message_id is null or char_length(btrim(provider_message_id)) > 0)
);

create unique index tenant_sms_conversation_messages_provider_id_uidx
  on public.tenant_sms_conversation_messages (provider_message_id)
  where provider_message_id is not null;

create index tenant_sms_conversation_messages_thread_idx
  on public.tenant_sms_conversation_messages (conversation_id, occurred_at);

create index tenant_sms_conversation_messages_unread_idx
  on public.tenant_sms_conversation_messages (conversation_id)
  where direction = 'inbound' and read_at is null;

comment on table public.tenant_sms_conversation_messages is
  'Inbound Sent messages for a workspace thread. provider_message_id is payload.message_id and is unique so a redelivery does not insert twice.';

create table public.tenant_sms_opt_outs (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  phone_e164 text not null,
  opted_out boolean not null,
  event_at timestamptz not null,
  source text not null check (source in ('inbound_keyword', 'contact_event')),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, phone_e164),
  constraint tenant_sms_opt_outs_phone_e164_check
    check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$')
);

comment on table public.tenant_sms_opt_outs is
  'Per-workspace phone opt-out mirrored from Sent STOP/START keywords and contact.opt_out / contact.opt_in. A newer envelope timestamp replaces an older one. The same timestamp does not.';

alter table public.tenant_sms_conversations enable row level security;
alter table public.tenant_sms_conversations force row level security;
alter table public.tenant_sms_conversation_messages enable row level security;
alter table public.tenant_sms_conversation_messages force row level security;
alter table public.tenant_sms_opt_outs enable row level security;
alter table public.tenant_sms_opt_outs force row level security;

revoke all on table public.tenant_sms_conversations from public, anon, authenticated, service_role;
revoke all on table public.tenant_sms_conversation_messages from public, anon, authenticated, service_role;
revoke all on table public.tenant_sms_opt_outs from public, anon, authenticated, service_role;

grant select on table public.tenant_sms_conversations to authenticated;
grant select on table public.tenant_sms_conversation_messages to authenticated;
grant select on table public.tenant_sms_opt_outs to authenticated;

grant select, insert, update, delete on table public.tenant_sms_conversations to service_role;
grant select, insert, update, delete on table public.tenant_sms_conversation_messages to service_role;
grant select, insert, update, delete on table public.tenant_sms_opt_outs to service_role;

create policy tenant_sms_conversations_member_read
  on public.tenant_sms_conversations
  for select
  to authenticated
  using (
    public.has_tenant_membership(tenant_id)
    or (public.is_platform_admin() and public.has_live_support_session(tenant_id))
  );

create policy tenant_sms_conversation_messages_member_read
  on public.tenant_sms_conversation_messages
  for select
  to authenticated
  using (
    public.has_tenant_membership(tenant_id)
    or (public.is_platform_admin() and public.has_live_support_session(tenant_id))
  );

create policy tenant_sms_opt_outs_member_read
  on public.tenant_sms_opt_outs
  for select
  to authenticated
  using (
    public.has_tenant_membership(tenant_id)
    or (public.is_platform_admin() and public.has_live_support_session(tenant_id))
  );
