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
  'send_invoice',
  'send_message',
  'charge_saved_payment_method',
  'delete_visit',
  'delete_invoice',
] as const;

export type McpWriteToolName = (typeof MCP_WRITE_TOOL_NAMES)[number];
