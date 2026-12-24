-- Phone and free-text note column encryption support.
-- Ciphertext is written by the app with COLUMN_ENCRYPTION_KEY. This file does
-- not encrypt existing rows. Legacy plaintext stays readable (dual-read).
-- Apply by hand after 0173. Do not apply this file from an agent.
-- Addresses are not part of this change.

alter table public.customer_identities
  add column if not exists phone_lookup_hash text;

create index if not exists customer_identities_phone_lookup_hash_idx
  on public.customer_identities (phone_lookup_hash)
  where phone_lookup_hash is not null;

comment on column public.customer_identities.phone_lookup_hash is
  'Keyed hash of the canonical phone digits. Used for equality lookup after the phone column is encrypted. Null on legacy plaintext rows until the next phone write.';

alter table public.tenant_hiring_applications
  add column if not exists phone_lookup_hash text;

create index if not exists tenant_hiring_applications_phone_lookup_hash_idx
  on public.tenant_hiring_applications (opening_id, phone_lookup_hash)
  where phone_lookup_hash is not null;

alter table public.tenant_sms_conversations
  add column if not exists contact_phone_lookup_hash text;

alter table public.tenant_sms_conversations
  drop constraint if exists tenant_sms_conversations_contact_e164_check;

alter table public.tenant_sms_conversations
  add constraint tenant_sms_conversations_contact_e164_check
  check (
    contact_phone_e164 ~ '^\+[1-9][0-9]{7,14}$'
    or contact_phone_e164 like 'v1.%'
  );

create index if not exists tenant_sms_conversations_contact_phone_lookup_hash_idx
  on public.tenant_sms_conversations (tenant_id, tenant_number_e164, contact_phone_lookup_hash)
  where contact_phone_lookup_hash is not null;

alter table public.tenant_sms_opt_outs
  add column if not exists phone_lookup_hash text;

alter table public.tenant_sms_opt_outs
  drop constraint if exists tenant_sms_opt_outs_phone_e164_check;

alter table public.tenant_sms_opt_outs
  add constraint tenant_sms_opt_outs_phone_e164_check
  check (
    phone_e164 ~ '^\+[1-9][0-9]{7,14}$'
    or phone_e164 like 'v1.%'
  );

create index if not exists tenant_sms_opt_outs_phone_lookup_hash_idx
  on public.tenant_sms_opt_outs (tenant_id, phone_lookup_hash)
  where phone_lookup_hash is not null;

alter table public.tenant_sms_messages
  add column if not exists to_phone_lookup_hash text;

create index if not exists tenant_sms_messages_to_phone_lookup_hash_idx
  on public.tenant_sms_messages (tenant_id, to_phone_lookup_hash)
  where to_phone_lookup_hash is not null;

-- Ciphertext is longer than the plaintext these checks were written for.
alter table public.tenant_visit_quality_events
  drop constraint if exists tenant_visit_quality_events_note_check;

alter table public.tenant_visit_quality_events
  drop constraint if exists tenant_visit_quality_events_note_len;

alter table public.launch_program_scores
  drop constraint if exists launch_program_scores_notes_len;

alter table public.launch_program_scores
  add constraint launch_program_scores_notes_len
  check (notes is null or char_length(notes) <= 16000);

alter table public.launch_program_checkins
  drop constraint if exists launch_program_checkins_notes_len;

alter table public.launch_program_checkins
  add constraint launch_program_checkins_notes_len
  check (notes is null or char_length(notes) <= 16000);

alter table public.tenant_visit_quality_events
  add constraint tenant_visit_quality_events_note_len
  check (note is null or char_length(note) <= 16000);
