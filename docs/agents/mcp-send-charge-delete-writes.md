# MCP invoice send, message send, saved-method charge, and deletes

`send_invoice`, `send_message`, `charge_saved_payment_method`, `delete_visit`, and `delete_invoice` live on the existing connector (`lib/mcp/server.ts`). Parsers are `lib/mcp/sendWriteInput.ts`, `lib/mcp/chargeWriteInput.ts`, and `lib/mcp/deleteWriteInput.ts`. Writes are `lib/mcp/sendWrites.ts`, `lib/mcp/chargeWrites.ts`, and `lib/mcp/deleteWrites.ts`.

## Tenant and scope

The workspace comes from the MCP token membership. A `tenant_id` argument is rejected. Invoice, thread, and visit queries filter `tenant_id` and drop a mismatched row.

These tools need `mcp:write`. Invoice send, saved-method charge, and invoice delete need `billing.manage`. Message send needs `messages.reply`. Visit delete needs `schedule.manage` and an owner or admin role, matching `deleteScheduledVisit`. Field employees and viewers do not get them. A read token gets HTTP 403 `insufficient_scope`.

## What they do

- `send_invoice` calls `sendTenantInvoiceEmailForInvoice`, the same helper as the office **Send invoice email** action. Status stays as stored. Draft, open, and paid invoices may be sent. A void invoice is refused, matching the office page that hides the send form. A missing customer email, missing Resend config, or `OUTBOUND_SUPPRESSED` fails the same way as the office path. The same `idempotency_key` does not send twice.
- `send_message` stores a staff reply, then calls `sendStaffSupportReplyNotification` and `notifyCustomerOfStaffSupportReply`. Those helpers now return sent, skipped, or failed. `emailed` is true only when the customer email was sent. A skip, suppression, failure, or unknown outcome does not claim email. The office reply action still ignores the returned outcome. SMS is not used. `create_message` still stores a reply without notifying.
- `charge_saved_payment_method` charges an **open** invoice with a saved card or saved US bank account through `chargeInvoiceWithSavedCard`. That path keeps Connect account scoping, the in-flight lock, duplicate PaymentIntent recording, and ACH `processing`. The office charge is not customer-present, so a method that needs the customer is refused. Card numbers, CVCs, and bank or routing numbers are rejected. The result stores ids only.
- `delete_visit` deletes one visit after `confirm: true`. A covered property needs `coverage_party` `company` or `customer`. A series occurrence records a skip. The customer cancel or skip email uses the same helpers as the schedule delete.
- `delete_invoice` always refuses. The office has no invoice delete. A paid invoice returns that it cannot be deleted.

Creates and these sends, charges, and deletes require `idempotency_key`. The same key with the same input returns the first result and sets `replayed`. The same key with different input returns an error and does not repeat or replace the first write.

## What they will not delete

The office has no delete for a client, a quote, or a note. Notes are fields on a client, visit, or draft quote. Those deletes are not tools. Tenants, users, memberships, payments, and audit rows stay out of the connector.

## Audit

Each successful write inserts `mcp_write_requests`. `0169` listed the earlier invoice, payment, and message tools, so `0173_mcp_invoice_send_charge_delete_writes.sql` extends that check and adds nullable `request_fingerprint`. Existing rows keep a null fingerprint. Apply `0173` by hand. Do not apply it from an agent. The table stays service-role only with RLS forced.

## Pitfalls

Do not open a draft invoice from `send_invoice`. The office send helper does not change status. Do not charge a draft. Do not return a Stripe client secret from the connector. Do not log a card number or a saved-method processor id.
