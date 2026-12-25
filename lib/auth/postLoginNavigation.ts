/**
 * Password sign-in runs on the marketing sign-in route. The proxy rewrote
 * `/sign-in` to that route, so a client navigation to `/` can reuse the
 * marketing homepage until a full reload. A document load lets the proxy
 * rewrite `/` to the signed-in portal. Deeper paths such as `/tenants` already
 * fetch a different route and do not need that reload.
 *
 * `/mcp/authorize` is the exception: a client push after the session cookie is
 * set reuses a signed-out render and bounces back to sign-in. That return is a
 * full document load, and only when the URL is the allowed origin plus exactly
 * `/mcp/authorize` and its query.
 */
export function postLoginUsesDocumentNavigation(url: string): boolean {
  try {
    const pathname = new URL(url).pathname;
    return pathname === '/' || pathname === '/auth/handoff';
  } catch {
    return false;
  }
}

/** Relative consent path only. Rejects protocol-relative and nested paths. */
export function isRelativeMcpAuthorizePath(path: string): boolean {
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return false;
  const pathname = path.split('?')[0]?.split('#')[0] ?? '';
  return pathname === '/mcp/authorize';
}

export function mcpAuthorizeDocumentReturn(url: string, allowedOrigin: string): boolean {
  let target: URL;
  let allowed: URL;
  try {
    target = new URL(url);
    allowed = new URL(allowedOrigin);
  } catch {
    return false;
  }
  if (target.origin !== allowed.origin) return false;
  if (target.username || target.password) return false;
  if (target.pathname !== '/mcp/authorize') return false;
  if (target.protocol !== 'http:' && target.protocol !== 'https:') return false;
  return true;
}
