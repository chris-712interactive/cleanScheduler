# QuickBooks Online sync (phase 1)

One-way sync from cleanScheduler to QuickBooks Online. QuickBooks does not write back into cleanScheduler. Expenses, payroll, QuickBooks Desktop, Xero, and tax-code mapping are out of scope.

Migration `0152_quickbooks_sync.sql` is not applied from an agent. `0151` is reserved for saved crews and this migration does not depend on it. Until `0152` is applied, the integrations page says the database update is required and does not call Intuit.

## Plan gate

No existing entitlement covered accounting sync. `quickbooksSync` is on for Business and Pro, and off for Starter and the free trial. A Stripe subscription whose raw status is `paused` is also blocked in the actions, the cron, and the integrations page, even when the mapped plan is still Business or Pro. `plaidReconciliation` does not use that pause check.

## What the owner sets up in Intuit

1. Create an app at [developer.intuit.com](https://developer.intuit.com).
2. Add the scope `com.intuit.quickbooks.accounting`.
3. Add these redirect URIs. The app builds the URI from the apex origin plus `/api/quickbooks/callback`. It is not an env var. Intuit matches it exactly.
   - Local: `http://lvh.me:3000/api/quickbooks/callback` (use the local `NEXT_PUBLIC_APP_DOMAIN`, including the port).
   - Dev: `https://dev.cleanscheduler.com/api/quickbooks/callback`
   - Prod: `https://cleanscheduler.com/api/quickbooks/callback`
4. Put the client id and secret only in the server environment. Never commit them.

| Name                       | Value                                                                         |
| -------------------------- | ----------------------------------------------------------------------------- |
| `QUICKBOOKS_CLIENT_ID`     | Intuit client id                                                              |
| `QUICKBOOKS_CLIENT_SECRET` | Intuit client secret                                                          |
| `QUICKBOOKS_ENVIRONMENT`   | `sandbox` on local and dev. `production` only when `NEXT_PUBLIC_APP_ENV=prod` |

`PROPERTY_ACCESS_CODE_KEY` (the existing 32-byte base64 key) encrypts the access and refresh tokens. A missing key refuses connect. `CRON_SECRET` already protects `GET /api/cron/quickbooks-sync` (every 15 minutes).

If the three QuickBooks variables are missing, the integrations page hides Connect and says Coming soon.

## Connect

Only the workspace owner can connect, disconnect, or choose the income item. Admins can open the reconciliation page and retry. The OAuth callback is on the apex because cookies stay on the host that set them. The tenant action stores a hash of the state, the browser is sent to the apex, and the apex sets an httpOnly cookie on `/api/quickbooks` with no `Domain`. The callback requires that cookie, the query state, and the unused unexpired hash. The raw state is not stored.

Tokens are AES-256-GCM. Authenticated has no privilege on `tenant_quickbooks_connections` or `tenant_quickbooks_oauth_states`. Owners and admins read `tenant_quickbooks_connections_safe`, which does not include the ciphertext columns. The view is `security_invoker = false` with `security_barrier` because an invoker view could not hide those columns and still be readable. `can_read_quickbooks_sync` allows an active owner or admin, or platform staff during a live support session.

The safe view is the read path for a member JWT. Server pages use the service role after `requireTenantPortalAccess` and select the public columns only. Token ciphertext is read in `lib/quickbooks/runner.ts` when a token must be refreshed.

## Sync

Customers, invoices, and payments each get one row in `tenant_quickbooks_record_links`. The external key is `CSC` / `CSI` / `CSP` plus the first 17 hex characters of the id (20 characters, under the QuickBooks DocNumber limit). Triggers enqueue a pending row when a connected workspace changes a customer name, an invoice total or status, or a payment, including a negative refund row and a bounced payment. Draft invoices are not queued until they leave draft. Connecting also runs `enqueue_quickbooks_backfill`.

The worker queries by that key before it creates. A later edit GETs the current SyncToken and POSTs an update with that token. A stale SyncToken (`5010`) is read again once. The QuickBooks id is kept after a failure so the next run cannot create a second record. A void invoice is voided in QuickBooks. A bounced payment is deleted there. A negative payment is a RefundReceipt. If that QuickBooks record is already gone, the next run keeps the saved id and does not create another one.

Invoices are one sales line for `amount_cents` on the item the owner picked (labeled Cleaning services in the UI). `TxnTaxDetail` is not sent. If QuickBooks adds tax on read-back, the row becomes **mismatch**. That tax mapping is the follow-up.

Statuses: `pending`, `synced`, `failed`, `mismatch`. Mismatch is not retried by cron until someone presses Retry. Failed and pending rows use a one-minute backoff that doubles up to six hours. A claim column stops two workers from pushing the same row.

An invoice or payment whose customer has no QuickBooks id yet pulls that customer into the same run, including when Retry selected only the invoice. A payment also pulls its invoice when that invoice has no QuickBooks id. `runQuickBooksBatch` still sends customers, then invoices, then payments. If the customer push fails, the invoice or payment is `failed` with `Customer could not be synced to QuickBooks:` plus the customer error, and QuickBooks is not called for the invoice. A customer that already has a QuickBooks id is left as it was. The same path runs from Retry and from `syncAllQuickBooksConnections`. A missing customer row is a failure, not a silent wait. A customer another worker already claimed stays pending so that claim can finish.

`OUTBOUND_SUPPRESSED=1` still blocks every Intuit call, including the cron, when `QUICKBOOKS_ENVIRONMENT` is `production` or unset, and disconnect then clears stored tokens without calling revoke. When that variable is `sandbox`, OAuth, token refresh, revoke, the sync worker, and `/api/cron/quickbooks-sync` may call Intuit only on the sandbox API host (`https://sandbox-quickbooks.api.intuit.com`) or the shared OAuth hosts, never `https://quickbooks.api.intuit.com`.

A failed token refresh sets `tenant_quickbooks_connections.refresh_failed_at` and the cron does not call Intuit for that workspace again. Connecting again clears the timestamp. A stored `environment` of `production` is not called unless `NEXT_PUBLIC_APP_ENV=prod`.

The header rollback drops the safe view and the mapping tables before `can_read_quickbooks_sync`. Those objects depend on the function, so dropping the function first fails.

## Where

- Settings: `app/tenant/settings/integrations/QuickBooksPanel.tsx`
- Reconciliation: `app/tenant/settings/integrations/quickbooks/page.tsx`
- OAuth: `app/api/quickbooks/start/route.ts`, `app/api/quickbooks/callback/route.ts`
- Cron: `app/api/cron/quickbooks-sync/route.ts`
- Library: `lib/quickbooks/`
