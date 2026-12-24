# Tenant REST writes

`/api/v1` writes live next to the existing GET routes. Auth is still `authenticateTenantApiRequest`. A key with `allow_writes` false gets HTTP 403 on POST and PATCH.

## Decisions

- REST writes reuse office helpers (customer cap, quote create RPC, visit time apply, cancel notices, `visit.scheduled`) rather than calling MCP write tools. MCP stays on its own actor, grant audit, and tool parsers. Changing those tools was out of scope.
- Customer REST updates may change email. MCP `update_client` still cannot.
- Cancel sets `status` to `cancelled` and calls `notifyVisitCancelled`. The office delete path is a delete and is out of scope for this API.
- Repeating visits are refused. Series edits stay on the schedule dialog.
- Creates require `Idempotency-Key`. Updates and cancel accept it. Same key and body replay. Same key and different body is 409.
- `tenant_api_write_requests` is the audit table. It is service-role only with RLS forced, like `mcp_write_requests`. `result` stores record ids and status fields only. Phones, notes, emails, and names stay out of that row.
- Phone and note writes go through `createAdminClient()`, which wraps column encryption. Customer phone writes also set `phone_lookup_hash`.

## Pitfalls

- Apply `0175_tenant_api_writes.sql` by hand. Until then, reads still work and writes fail closed.
- Do not take `tenant_id` from the body.
- Do not send a quote or invoice, charge a saved method, or delete a row from these routes.
- Quote create encrypts notes through the wrapped `rpc` path (`p_notes`, `p_internal_notes`).
- Customer create rolls back the identity, customer, link, and profile when the primary service location insert fails.
