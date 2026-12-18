# Clean Scheduler MCP plugin

This folder packages Clean Scheduler's hosted MCP connector for Cursor and Grok Bot. It is not a separate service. The app is the connector at `https://cleanscheduler.com/api/mcp`. This package asks for read access.

## MCP server

```json
{
  "mcpServers": {
    "cleanscheduler": {
      "type": "http",
      "url": "https://cleanscheduler.com/api/mcp"
    }
  }
}
```

Cursor and Grok Bot handle OAuth during installation. Sign in with a workspace account, choose one workspace, and allow read access.

## What the tools can read

`list_upcoming_visits`, `get_visit`, `search_clients`, `get_client`, `list_quotes`, and `list_invoices`.

This package does not request `mcp:write`. It does not create or change records, send email or text messages, or take payment. Entry codes, payment methods, and card or bank details are not included. Write tools exist only when a member opts in on the consent screen.

An employee only sees visits assigned to them, without dollar amounts. Other members see a tool only when their role includes the matching view permission (schedule, customers, quotes, or billing).

## Revoke

An owner or admin opens the workspace, then **Settings**, then **Connected AI apps**, and chooses **Revoke**.

## Privacy, terms, and support

- Guide: https://cleanscheduler.com/help/developers
- Privacy: https://cleanscheduler.com/privacy
- Terms: https://cleanscheduler.com/terms
- Support: support@cleanscheduler.com

The third party's own terms and privacy policy apply to what the AI app does with data it receives.

## Local install

Copy this folder into Cursor's local plugin directory (the folder that contains `.cursor-plugin/`), then reload Cursor and install **Clean Scheduler**.

The plugin manifest is `.cursor-plugin/plugin.json`. `mcpServers` points at `./mcp.json`.
