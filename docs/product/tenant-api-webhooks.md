# Tenant API & Outbound Webhooks (Pro)

Pro workspaces get a REST API and outbound webhooks for automation (Zapier, custom backends). Reads are available on every API key. Writes stay off until the workspace turns them on for that key.

## Entitlements

| Capability        | Gate                                                                                                        |
| ----------------- | ----------------------------------------------------------------------------------------------------------- |
| REST API          | `fullApiWebhooks` + paid subscription (`active` or `past_due`)                                              |
| Outbound webhooks | Same                                                                                                        |
| Connection limit  | `includedIntegrations` (Starter 1, Business 5, Pro 20) — counts active API keys + enabled webhook endpoints |

**Not available during free trial**, same as SMS.

Implementation: `lib/integrations/integrationLimits.ts`, `lib/integrations/authenticateTenantApiRequest.ts`.

## Settings UI

**Settings → Integrations** (`app/tenant/settings/integrations/`)

- Create / revoke API keys (plain key shown once)
- Leave **Allow writes** off (the default) for a read-only key, or turn it on when creating the key
- Change write access on an existing key
- Add / enable / disable / delete webhook endpoints (signing secret shown once)
- Send test webhook (`quote.sent` payload with `test: true`)

## REST API (v1)

Base URL: `https://<apex>/api/v1` (local: `http://lvh.me:3000/api/v1`)

Auth header:

```http
Authorization: Bearer cs_live_…
```

The workspace always comes from the API key. A `tenant_id` in the JSON body is rejected.

### Reads

| Method | Path         | Query params                              |
| ------ | ------------ | ----------------------------------------- |
| GET    | `/customers` | `limit`, `offset`, `status`               |
| GET    | `/quotes`    | `limit`, `offset`, `status`               |
| GET    | `/visits`    | `limit`, `offset`, `status`, `from`, `to` |
| GET    | `/invoices`  | `limit`, `offset`, `status`               |

Responses: `{ data: [...], pagination: { limit, offset, total } }`

### Writes

A read-only key that calls a write path gets HTTP 403. Writes need migration `0175_tenant_api_writes.sql` applied by hand.

Creates require an `Idempotency-Key` header (8 to 80 letters, numbers, `_` or `-`). The same key with the same body returns the first result and sets `replayed: true`. The same key with a different body is HTTP 409 and does not repeat or replace the first write. Updates and cancel accept the header and use the same replay rules when it is present. Without the header, each update or cancel runs once and is still audited.

| Method | Path                  | What it does                                                                      |
| ------ | --------------------- | --------------------------------------------------------------------------------- |
| POST   | `/customers`          | Create a customer (`first_name` required; `last_name`, `email`, `phone`, `notes`) |
| PATCH  | `/customers/{id}`     | Update name, email, phone, or notes                                               |
| POST   | `/visits`             | Create a one-off scheduled visit                                                  |
| PATCH  | `/visits/{id}`        | Update title, notes, or start and end on a scheduled visit that is not checked in |
| POST   | `/visits/{id}/cancel` | Cancel a scheduled visit and send the office customer cancellation notice         |
| POST   | `/quotes`             | Create a draft quote (`customer_id`, `title`, `lines`)                            |
| PATCH  | `/quotes/{id}`        | Update title or notes on an unlocked draft                                        |
| POST   | `/invoices`           | Create a draft invoice (`customer_id`, `amount_cents`)                            |
| PATCH  | `/invoices/{id}`      | Update title, notes, or due date on a draft                                       |

Customer create uses the same active-customer plan cap as the office. Phone numbers and notes are stored through the encrypted server client. Visit create emits `visit.scheduled` and the office customer-created email. Repeating visits are edited and cancelled in the schedule. Quote and invoice writes stay on drafts: they do not send, open, or charge.

Deletes, sending quotes or invoices, payments, and saved-method charges stay out of this API.

## Outbound webhooks

Event envelope:

```json
{
  "id": "uuid",
  "type": "quote.sent",
  "created_at": "ISO-8601",
  "data": { "quote_id": "…", "customer_id": "…", "title": "…", "status": "sent" }
}
```

Signature header: `X-CleanScheduler-Signature: t=<unix>,v1=<hmac-sha256-hex>`

HMAC is computed over `{timestamp}.{raw_json_body}` using the endpoint signing secret.

### Event types

| Type              | Emitted today                             |
| ----------------- | ----------------------------------------- |
| `quote.sent`      | Yes — tenant marks quote sent             |
| `quote.accepted`  | Yes — customer accepts                    |
| `quote.declined`  | Yes — customer declines                   |
| `invoice.paid`    | Yes — payment records + Stripe Checkout   |
| `visit.scheduled` | Yes — manual visit create, including REST |
| `visit.completed` | Yes — field visit completion              |

Delivery: immediate attempt + cron retry (`/api/cron/deliver-tenant-webhooks`, every 5 min, max 5 attempts with exponential backoff).

## Schema

Migration `0040_tenant_api_webhooks.sql`:

- `tenant_api_keys` — hashed keys, prefix for display
- `tenant_webhook_endpoints` — URL, event filter, signing secret (service role only)
- `tenant_webhook_deliveries` — audit + retry queue

Migration `0175_tenant_api_writes.sql` (apply by hand; do not apply from an agent):

- `tenant_api_keys.allow_writes` — default false
- `tenant_api_write_requests` — idempotency and audit, service role only, RLS forced

## Library map

| Module                                             | Role                                |
| -------------------------------------------------- | ----------------------------------- |
| `lib/integrations/integrationSecrets.ts`           | Key/secret generation, HMAC signing |
| `lib/integrations/authenticateTenantApiRequest.ts` | Bearer API key auth                 |
| `lib/integrations/integrationLimits.ts`            | Pro + paid + connection cap         |
| `lib/integrations/emitTenantWebhook.ts`            | Enqueue + deliver + cron processor  |
| `lib/integrations/emitQuoteWebhook.ts`             | Quote lifecycle hooks               |
| `lib/integrations/tenantPublicApi.ts`              | Shared list-route helpers           |
| `lib/integrations/tenantApiWrites.ts`              | REST create, update, and cancel     |
