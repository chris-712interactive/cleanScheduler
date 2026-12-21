export const MCP_WRITE_TOOL_NAMES = [
  'create_client',
  'update_client',
  'create_visit',
  'update_visit',
  'create_quote',
  'update_quote',
  'update_website',
  'update_website_page',
] as const;

export type McpWriteToolName = (typeof MCP_WRITE_TOOL_NAMES)[number];
