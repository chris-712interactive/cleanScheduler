/** OAuth scopes for the connector. Write is additive and never replaces read. */

export const MCP_READ_SCOPE = 'mcp:read';
export const MCP_WRITE_SCOPE = 'mcp:write';
export const MCP_READ_WRITE_SCOPE = 'mcp:read mcp:write';

export const MCP_SCOPE_TOKENS = [MCP_READ_SCOPE, MCP_WRITE_SCOPE] as const;

export type McpGrantScope = typeof MCP_READ_SCOPE | typeof MCP_READ_WRITE_SCOPE;

const READ_WRITE = new Set([MCP_READ_SCOPE, MCP_WRITE_SCOPE]);

export function parseRequestedScope(
  raw: string,
): { ok: true; scope: McpGrantScope } | { ok: false; description: string } {
  const tokens = raw
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0);
  if (tokens.length === 0) return { ok: true, scope: MCP_READ_SCOPE };
  const unique = new Set(tokens);
  if (unique.size !== tokens.length || [...unique].some((token) => !READ_WRITE.has(token))) {
    return {
      ok: false,
      description: 'Scopes are mcp:read and, when changes are needed, mcp:read mcp:write.',
    };
  }
  if (!unique.has(MCP_READ_SCOPE)) {
    return {
      ok: false,
      description: 'mcp:write is added to mcp:read. Request mcp:read mcp:write.',
    };
  }
  return { ok: true, scope: unique.has(MCP_WRITE_SCOPE) ? MCP_READ_WRITE_SCOPE : MCP_READ_SCOPE };
}

export function scopeIncludesWrite(scope: string | null | undefined): boolean {
  return scope === MCP_READ_WRITE_SCOPE;
}

/** The consent checkbox is the only way a requested write scope is stored. */
export function grantScope(input: {
  requested: McpGrantScope;
  allowWrite: boolean;
}): McpGrantScope {
  if (input.requested === MCP_READ_WRITE_SCOPE && input.allowWrite) return MCP_READ_WRITE_SCOPE;
  return MCP_READ_SCOPE;
}

export function storedGrantScope(value: unknown): McpGrantScope | null {
  if (value === MCP_READ_SCOPE || value === MCP_READ_WRITE_SCOPE) return value;
  return null;
}

export function scopeLabel(scope: string | null | undefined): string {
  return scopeIncludesWrite(scope) ? 'Read and write' : 'Read';
}
