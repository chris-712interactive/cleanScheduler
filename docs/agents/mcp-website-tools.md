# MCP website tools

`get_website`, `update_website`, and `update_website_page` live on the existing connector (`lib/mcp/server.ts`). Reads use `lib/mcp/websiteData.ts`. Writes reuse `lib/tenantSite/websiteEditorInput.ts`, the same sanitizers as `/settings/website`.

## Tenant and scope

The workspace comes from the MCP token membership. A `tenant_id` argument is rejected. Page and settings queries filter `tenant_id` and drop a mismatched row. `mcp:read` can call `get_website` when the role has `settings.view`. Field employees stay on visits. `update_website` and `update_website_page` need `mcp:write` and an owner or admin role. A read token gets HTTP 403 `insufficient_scope`.

## Audit

Each successful website write inserts `mcp_write_requests`. `0162` checked tool names and did not include the website tools, so `0167_mcp_website_write_tools.sql` extends that check. Apply `0167` by hand. Do not apply it from an agent.

## Pitfalls

Website copy is plain text. HTML is stripped. Custom accents use `parseTenantSiteHexColor`. CTA hrefs reject `javascript:`, `data:`, and protocol-relative URLs. Publishing the site still publishes draft pages, matching the Website settings action.
