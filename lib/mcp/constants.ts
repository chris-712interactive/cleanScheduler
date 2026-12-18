/** MCP connector. Read is the default scope. Write is opt-in. Tokens are short-lived and results are capped. */

export const MCP_SCOPE = 'mcp:read';
export const MCP_PROTOCOL_RESOURCE_PATH = '/api/mcp';

export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30;
export const AUTH_CODE_TTL_SECONDS = 5 * 60;

export const VISIT_RESULT_LIMIT = 50;
export const CLIENT_RESULT_LIMIT = 25;
export const QUOTE_RESULT_LIMIT = 50;
export const INVOICE_RESULT_LIMIT = 50;
export const OUTSTANDING_SCAN_LIMIT = 1000;
export const VISIT_RANGE_MAX_MS = 90 * 24 * 60 * 60 * 1000;
export const VISIT_RANGE_DEFAULT_MS = 14 * 24 * 60 * 60 * 1000;

export const MCP_RATE_LIMITS = {
  http: { scope: 'mcp_http', limit: 120, windowSeconds: 60 },
  register: { scope: 'mcp_register', limit: 20, windowSeconds: 60 * 60 },
  token: { scope: 'mcp_token', limit: 60, windowSeconds: 10 * 60 },
  authorize: { scope: 'mcp_authorize', limit: 30, windowSeconds: 10 * 60 },
} as const;

export const QUOTE_STATUSES = ['draft', 'sent', 'accepted', 'declined', 'expired'] as const;
export const INVOICE_STATUSES = ['draft', 'open', 'paid', 'void'] as const;

export type QuoteStatusFilter = (typeof QUOTE_STATUSES)[number];
export type InvoiceStatusFilter = (typeof INVOICE_STATUSES)[number];
