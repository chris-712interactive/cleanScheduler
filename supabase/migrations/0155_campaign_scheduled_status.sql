-- Allow email campaigns to wait in status `scheduled` until scheduled_at.
-- `scheduled_at` already exists from 0033. This file does not depend on 0153 or 0154.
-- Apply by hand. Do not apply this file from an agent.
--
-- Rollback:
--   drop index if exists public.tenant_email_campaigns_scheduled_due_idx;
--   update public.tenant_email_campaigns
--     set status = 'draft'
--     where status = 'scheduled';
--   alter table public.tenant_email_campaigns
--     drop constraint if exists tenant_email_campaigns_status_check;
--   alter table public.tenant_email_campaigns
--     add constraint tenant_email_campaigns_status_check check (
--       status in ('draft', 'sending', 'sent', 'failed', 'cancelled')
--     );

alter table public.tenant_email_campaigns
  drop constraint if exists tenant_email_campaigns_status_check;

alter table public.tenant_email_campaigns
  add constraint tenant_email_campaigns_status_check check (
    status in ('draft', 'scheduled', 'sending', 'sent', 'failed', 'cancelled')
  );

create index if not exists tenant_email_campaigns_scheduled_due_idx
  on public.tenant_email_campaigns (scheduled_at)
  where status = 'scheduled';

comment on column public.tenant_email_campaigns.scheduled_at is
  'When status is scheduled, the UTC instant the cron may send this campaign.';
