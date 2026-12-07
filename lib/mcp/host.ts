import { MCP_PROTOCOL_RESOURCE_PATH } from '@/lib/mcp/constants';
import { normalizeExactHost } from '@/lib/portal/customerPortalHostname';
import { getPublicOrigin } from '@/lib/portal/publicOrigin';

/** Public apex origin from NEXT_PUBLIC_APP_DOMAIN. Not taken from the request host. */
export function apexOrigin(): string {
  return getPublicOrigin(null);
}

export function mcpResourceUrl(origin: string = apexOrigin()): string {
  return `${origin.replace(/\/$/, '')}${MCP_PROTOCOL_RESOURCE_PATH}`;
}

/**
 * True when the Host header is exactly the configured apex, including the port
 * when the apex has one. A client-supplied X-Forwarded-Host is ignored so a
 * tenant host cannot claim to be the apex.
 */
export function isApexHostHeader(hostHeader: string | null | undefined, apex: string): boolean {
  const host = hostHeader?.trim().toLowerCase().replace(/\.$/, '') ?? '';
  const expected = apex.trim().toLowerCase();
  if (!host || !expected) return false;
  if (host === expected) return true;
  const hostName = normalizeExactHost(host);
  const apexName = normalizeExactHost(expected);
  const apexHasPort = expected.includes(':');
  const hostHasPort = host.includes(':');
  return hostName === apexName && !apexHasPort && !hostHasPort;
}

export function requestIsApex(request: Request, apexHost: string): boolean {
  return isApexHostHeader(request.headers.get('host'), apexHost);
}

/** Sign-in on the apex, then return to the consent screen on that same host. */
export function authorizeSignInPath(query: string): string {
  const next = `/mcp/authorize${query ? `?${query}` : ''}`;
  return `${apexOrigin()}/sign-in?next=${encodeURIComponent(next)}`;
}
