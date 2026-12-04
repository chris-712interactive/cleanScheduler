-- One Sent delivery event updates one SMS row, and a webhook id is stored once.
-- Apply by hand after 0138. Do not apply this file from an agent.
--
-- provider_message_id was not unique. Failed sends leave it null. A retry can
-- insert the same sent.dm id again when the visit unique index does not apply,
-- and nothing stopped two tenants from storing the same string. This migration
-- keeps the earliest row for each non-null id (created_at, then id) and clears
-- the id on the other copies so the unique index can be created on existing
-- data. Those copies stay in the audit log. Later webhooks update the kept row.

update public.tenant_sms_messages
set provider_message_id = null
where provider_message_id is not null
  and btrim(provider_message_id) = '';

update public.tenant_sms_messages
set provider_message_id = btrim(provider_message_id)
where provider_message_id is not null
  and provider_message_id is distinct from btrim(provider_message_id);

with ranked as (
  select
    id,
    row_number() over (
      partition by provider_message_id
      order by created_at asc, id asc
    ) as n
  from public.tenant_sms_messages
  where provider_message_id is not null
)
update public.tenant_sms_messages as message
set provider_message_id = null
from ranked
where message.id = ranked.id
  and ranked.n > 1;

create unique index tenant_sms_messages_provider_message_id_uidx
  on public.tenant_sms_messages (provider_message_id)
  where provider_message_id is not null;

comment on index public.tenant_sms_messages_provider_message_id_uidx is
  'One non-null provider message id. Webhook delivery updates that single row by primary key.';

create table public.sent_webhook_events (
  webhook_id text primary key,
  created_at timestamptz not null default now(),
  constraint sent_webhook_events_webhook_id_not_blank check (char_length(btrim(webhook_id)) > 0)
);

comment on table public.sent_webhook_events is
  'Sent webhook ids already accepted. Service role only. created_at is for later cleanup.';

comment on column public.sent_webhook_events.webhook_id is
  'webhook-id or x-webhook-id from a verified Sent delivery. Primary key so insert-on-conflict is atomic.';

alter table public.sent_webhook_events enable row level security;
alter table public.sent_webhook_events force row level security;

revoke all on table public.sent_webhook_events from public, anon, authenticated, service_role;
grant select, insert, delete on table public.sent_webhook_events to service_role;

-- One statement. FOUND is false when ON CONFLICT DO NOTHING inserts nothing.
create or replace function public.claim_sent_webhook(p_webhook_id text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id text;
begin
  v_id := btrim(p_webhook_id);
  if v_id is null or v_id = '' then
    return false;
  end if;

  insert into public.sent_webhook_events (webhook_id)
  values (v_id)
  on conflict (webhook_id) do nothing;

  return found;
end;
$$;

revoke all on function public.claim_sent_webhook(text) from public, anon, authenticated;
grant execute on function public.claim_sent_webhook(text) to service_role;

comment on function public.claim_sent_webhook(text) is
  'Inserts a Sent webhook id. Returns true the first time and false when that id is already stored or blank. Does not update SMS rows.';
