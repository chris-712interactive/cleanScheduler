-- Allow MCP website write tools in the existing 0162 audit table.
-- Apply by hand after 0166. Do not apply this file from an agent.
-- Website rows stay on tenant_marketing_site_settings and tenant_marketing_pages.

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
      'update_website_page'
    )
  );

comment on constraint mcp_write_requests_tool_check on public.mcp_write_requests is
  'Write-tool names that may be stored for idempotency and audit.';
