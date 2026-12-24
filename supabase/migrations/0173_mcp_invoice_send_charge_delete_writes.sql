-- Allow MCP invoice send, message send, saved-method charge, and delete tools
-- in the existing 0162 audit table, and store a request fingerprint so a reused
-- idempotency key with different input is rejected.
-- Apply by hand after 0172. Do not apply this file from an agent.
-- No new tables. mcp_write_requests already enables and forces row level security,
-- grants service_role only, and stores tenant_id on every row.
-- request_fingerprint is nullable so rows written before this file stay valid.

alter table public.mcp_write_requests
  add column if not exists request_fingerprint text;

comment on column public.mcp_write_requests.request_fingerprint is
  'SHA-256 of the canonical tool arguments. Null on rows written before this column.';

alter table public.mcp_write_requests
  drop constraint if exists mcp_write_requests_tool_check;

alter table public.mcp_write_requests
  add constraint mcp_write_requests_tool_check check (
    tool in (
      'create_client',
      'update_client',
      'create_visit',
      'update_visit',
      'create_quote',
      'update_quote',
      'update_website',
      'update_website_page',
      'create_invoice',
      'update_invoice',
      'record_payment',
      'create_message',
      'send_invoice',
      'send_message',
      'charge_saved_payment_method',
      'delete_visit',
      'delete_invoice'
    )
  );

comment on constraint mcp_write_requests_tool_check on public.mcp_write_requests is
  'Write-tool names that may be stored for idempotency and audit.';
