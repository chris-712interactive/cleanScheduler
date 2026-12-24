export const MCP_WRITE_TOOL_NAMES = [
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
] as const;

export type McpWriteToolName = (typeof MCP_WRITE_TOOL_NAMES)[number];
