# Sent webhook v2 signatures

Sent turns off version 1 webhooks on 6 Dec 2026. `lib/sms/verifySentWebhook.ts` still verifies version 1 and also version 2.

Both versions use the same secret (`SENT_WEBHOOK_SECRET`), the same signed content `{id}.{timestamp}.{rawBody}`, HMAC-SHA256, and a `v1,` base64 signature. Strip a `whsec_` prefix and base64-decode the rest before the HMAC. Version 2 header names are `webhook-id`, `webhook-timestamp`, and `webhook-signature`. Version 1 names stay `x-webhook-*`. `webhook-signature` may list several space-separated signatures while a secret rotates; one constant-time match is enough. The timestamp window is still 300 seconds. A bad or missing set is still 401.

`claim_sent_webhook` (`supabase/migrations/0139_sent_webhook_replay_guard.sql`) inserts the verified `webhook-id` or `x-webhook-id` into `sent_webhook_events` with `ON CONFLICT DO NOTHING`. The first delivery returns true and is processed. A repeat returns false and the route responds 200 without another status write. The table is service-role only: RLS is forced, there are no policies, and `anon` / `authenticated` have no grants. `created_at` is there so a later cleanup can delete old ids. If the status write throws, the handler deletes that id so Sent’s retry is not treated as a duplicate.

`provider_message_id` was not unique, so one event could update every tenant that had stored that string. The same migration trims the column, drops blank values, and clears the id on every copy except the earliest row (`created_at`, then `id`). Those extra rows stay in the audit log without a provider id. A partial unique index then allows only one non-null id. The handler still loads that one row and updates it by primary key, so a database that has not applied `0139` yet cannot fan the update out. The `claim_sent_webhook` row in `lib/supabase/database.types.ts` is hand-written until `npm run db:types` runs after the migration is applied. Do not apply `0139` from an agent.

Scheme: [Sent webhook signature verification](https://docs.sent.dm/start/webhooks/signature-verification). The Express sample shows the multi-signature compare: [Sending messages from Express](https://docs.sent.dm/sdks/typescript/integrations/express).

The dashboard secret for the version 2 endpoint replaces the version 1 secret in `SENT_WEBHOOK_SECRET` only after a signed test delivery returns 2xx. Each endpoint has its own secret.
