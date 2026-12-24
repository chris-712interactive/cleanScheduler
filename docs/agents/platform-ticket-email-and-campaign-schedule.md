# Founder ticket email and scheduled campaigns

## Founder email

New platform tickets are still inserted in `app/tenant/settings/support/actions.ts` before any mail. `lib/admin/notifyPlatformSupportTicket.ts` then emails `PLATFORM_SUPPORT_NOTIFY_EMAIL` through `sendTransactionalEmail`, which already returns when `OUTBOUND_SUPPRESSED` is on. The helper catches mailer throws. Unset address skips the email. A later tenant reply uses the same helper and address. The new-ticket idempotency key is `platform-support-ticket-<ticket id>`. A reply key is `platform-support-ticket-reply-<message id>`.

## Scheduled campaigns

`tenant_email_campaigns.scheduled_at` already existed. Status `scheduled` is new in `0155_campaign_scheduled_status.sql`. Apply that file by hand. Do not apply it from an agent. Until it is applied, scheduling fails the status check.

The compose form sends the workspace-local `datetime-local` value. `resolveCampaignScheduleIso` uses `tenants.timezone` and rejects times under one minute away or more than a year out. Cancel sets the row back to `draft` and clears `scheduled_at`. Editing a scheduled campaign keeps the status.

`sendEmailCampaignNow` accepts `draft` or `scheduled` and claims the row by updating only those statuses to `sending`, so two cron ticks cannot both send it. Saved audiences and the rebooking segment are `docs/agents/campaign-audience-segments.md`. `app/api/cron/send-scheduled-campaigns` runs every five minutes with `CRON_SECRET`. Suppression leaves due rows `scheduled`. A send error on one campaign does not stop the rest of that batch. The batch size is 3.
