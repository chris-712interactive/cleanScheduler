-- =============================================================================
-- 0181_schedule_csv_import.sql
-- =============================================================================
-- Marks visits and recurring series created by a tenant schedule CSV import,
-- stores the source job or visit id, and remembers whether imported rows
-- should receive visit reminders.
--
-- Existing visits and series keep reminders on (visit_reminders_enabled
-- defaults true). Import writes the flag from the office checkbox, which
-- defaults off. The nightly materializer copies imported_at, import_notes,
-- and visit_reminders_enabled onto later visits it generates for an imported
-- series.
--
-- Apply this migration to hosted dev, then later to prod. It does not run on
-- deploy. Do not apply it from an agent.
--
-- Rollback:
--   drop index if exists public.tenant_scheduled_visits_tenant_external_ref_idx;
--   drop index if exists public.recurring_appointment_rules_tenant_external_ref_idx;
--   alter table public.tenant_scheduled_visits
--     drop column if exists visit_reminders_enabled,
--     drop column if exists imported_at,
--     drop column if exists external_ref;
--   alter table public.recurring_appointment_rules
--     drop column if exists import_notes,
--     drop column if exists visit_reminders_enabled,
--     drop column if exists imported_at,
--     drop column if exists external_ref;

alter table public.tenant_scheduled_visits
  add column if not exists external_ref text;

alter table public.tenant_scheduled_visits
  add column if not exists imported_at timestamptz;

alter table public.tenant_scheduled_visits
  add column if not exists visit_reminders_enabled boolean not null default true;

alter table public.recurring_appointment_rules
  add column if not exists external_ref text;

alter table public.recurring_appointment_rules
  add column if not exists imported_at timestamptz;

alter table public.recurring_appointment_rules
  add column if not exists visit_reminders_enabled boolean not null default true;

alter table public.recurring_appointment_rules
  add column if not exists import_notes text;

comment on column public.tenant_scheduled_visits.external_ref is
  'Source job or visit id from a schedule CSV import. Null for visits created any other way.';

comment on column public.tenant_scheduled_visits.imported_at is
  'When this visit was created by a tenant schedule CSV import, including visits generated from an imported series. Null otherwise.';

comment on column public.tenant_scheduled_visits.visit_reminders_enabled is
  'When false, visit reminder email and SMS skip this visit. Import defaults this off unless the office turns reminders on.';

comment on column public.recurring_appointment_rules.external_ref is
  'Source job id from a schedule CSV import. Null for series created any other way.';

comment on column public.recurring_appointment_rules.imported_at is
  'When this series was created by a tenant schedule CSV import. Null otherwise.';

comment on column public.recurring_appointment_rules.visit_reminders_enabled is
  'Copied onto visits the materializer generates for this series. Import defaults this off unless the office turns reminders on.';

comment on column public.recurring_appointment_rules.import_notes is
  'Cleaner names and other import notes copied onto visits generated for an imported series.';

create index if not exists tenant_scheduled_visits_tenant_external_ref_idx
  on public.tenant_scheduled_visits (tenant_id, external_ref)
  where external_ref is not null;

create index if not exists recurring_appointment_rules_tenant_external_ref_idx
  on public.recurring_appointment_rules (tenant_id, external_ref)
  where external_ref is not null;
