# Sent webhook v2 signatures

Sent turns off version 1 webhooks on 6 Dec 2026. `lib/sms/verifySentWebhook.ts` still verifies version 1 and also version 2.

Both versions use the same secret (`SENT_WEBHOOK_SECRET`), the same signed content `{id}.{timestamp}.{rawBody}`, HMAC-SHA256, and a `v1,` base64 signature. Strip a `whsec_` prefix and base64-decode the rest before the HMAC. Version 2 header names are `webhook-id`, `webhook-timestamp`, and `webhook-signature`. Version 1 names stay `x-webhook-*`. `webhook-signature` may list several space-separated signatures while a secret rotates; one constant-time match is enough. The timestamp window is still 300 seconds. A bad or missing set is still 401. There is still no webhook-id store: a repeated event updates `tenant_sms_messages.delivery_status` by `provider_message_id`.

Scheme: [Sent webhook signature verification](https://docs.sent.dm/start/webhooks/signature-verification). The Express sample shows the multi-signature compare: [Sending messages from Express](https://docs.sent.dm/sdks/typescript/integrations/express).

The dashboard secret for the version 2 endpoint replaces the version 1 secret in `SENT_WEBHOOK_SECRET` only after a signed test delivery returns 2xx. Each endpoint has its own secret.
