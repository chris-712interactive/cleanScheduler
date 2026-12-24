-- Allow MCP invoice, payment, and message write tools in the existing 0162 audit table.
-- Apply by hand after 0168. Do not apply this file from an agent.
-- No new tables. mcp_write_requests already enables and forces row level security,
-- grants service_role only, and stores tenant_id on every row.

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
      'create_message'
    )
  );

comment on constraint mcp_write_requests_tool_check on public.mcp_write_requests is
  'Write-tool names that may be stored for idempotency and audit.';
