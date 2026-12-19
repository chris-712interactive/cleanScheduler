-- Applied extra services and the payment reference recorded at visit completion.
-- Apply by hand after 0164. Do not apply this file from an agent.

alter table public.tenant_scheduled_visits
  add column if not exists completion_applied_extras jsonb;

alter table public.tenant_scheduled_visits
  add column if not exists completion_payment_reference text;

alter table public.tenant_invoices
  add column if not exists line_items jsonb;

alter table public.tenant_scheduled_visits
  drop constraint if exists tenant_scheduled_visits_completion_payment_reference_len;

alter table public.tenant_scheduled_visits
  add constraint tenant_scheduled_visits_completion_payment_reference_len
  check (
    completion_payment_reference is null
    or char_length(completion_payment_reference) <= 200
  );

comment on column public.tenant_scheduled_visits.completion_applied_extras is
  'Snapshot of quote extra services applied when the visit was completed. Does not change the quote.';

comment on column public.tenant_scheduled_visits.completion_payment_reference is
  'Check number, confirmation, or note collected with on-site payment at job completion.';

comment on column public.tenant_invoices.line_items is
  'Line items billed for this invoice, including only extra services applied at visit completion.';
