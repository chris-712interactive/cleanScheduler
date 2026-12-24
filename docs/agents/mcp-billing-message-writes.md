# MCP invoice, payment, and message writes

`create_invoice`, `update_invoice`, `record_payment`, and `create_message` live on the existing connector (`lib/mcp/server.ts`). Parsers are `lib/mcp/billingWriteInput.ts` and `lib/mcp/messageWriteInput.ts`. Writes are `lib/mcp/billingWrites.ts` and `lib/mcp/messageWrites.ts`.

## Tenant and scope

The workspace comes from the MCP token membership. A `tenant_id` argument is rejected. Invoice, payment, and thread queries filter `tenant_id` and drop a mismatched row. Support messages have no `tenant_id`; the thread is loaded with the grant tenant first.

These tools need `mcp:write`. Invoice and payment writes need `billing.manage`. Message writes need `messages.reply`. Field employees and viewers do not get them. A read token gets HTTP 403 `insufficient_scope`.

## What they will not do

- `create_invoice` stores a **draft**. It does not open, email, or charge. Use `send_invoice` to email.
- `update_invoice` edits title, notes, or due date on a draft only. Amount and status stay in Billing.
- `record_payment` records cash, check, Zelle, ACH, or other on an **open** invoice, capped at the remaining balance, with `recorded_via = manual`. Card, saved payment methods, and Stripe ids are rejected. It reuses the office payment audit, paid-invoice webhook enqueue, and coverage grant helpers. It does not create a Checkout Session or PaymentIntent. Use `charge_saved_payment_method` to charge a saved card or bank account.
- `create_message` inserts a staff reply on an open support thread. It does not call `sendStaffSupportReplyNotification` or SMS. Use `send_message` to notify the customer.

Creates require `idempotency_key`. The same key with the same input returns the first result and sets `replayed`. The same key with different input is rejected.

## Audit

Each successful write inserts `mcp_write_requests`. `0167` listed website tools only, so `0169_mcp_invoice_message_payment_writes.sql` extends that check. Apply `0169` by hand. Do not apply it from an agent. The table stays service-role only with RLS forced.

## Pitfalls

Recording a payment on a draft would let `apply_tenant_invoice_payment` flip the invoice to `open` or `paid`. The tool refuses any status other than `open`. Do not send mail from `create_message`. Invoice send, notified replies, saved-method charges, and deletes are `docs/agents/mcp-send-charge-delete-writes.md`.
