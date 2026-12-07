const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

/**
 * The only custom-scheme redirect Clean Scheduler will register or send a
 * browser to. Cursor and Grok Bot register this next to their https and
 * loopback callbacks. Any other custom scheme is rejected.
 */
export const CURSOR_DESKTOP_REDIRECT_URI = 'cursor://anysphere.cursor-mcp/oauth/callback';

const ALLOWED_CUSTOM_SCHEME_URIS = new Set<string>([CURSOR_DESKTOP_REDIRECT_URI]);

/** Label shown on the consent screen. The raw cursor:// host is not a website. */
const CUSTOM_SCHEME_LABELS: Record<string, string> = {
  [CURSOR_DESKTOP_REDIRECT_URI]: 'Cursor / Grok Bot desktop app',
};

/** OAuth 2.1 redirect URI. https, http on loopback, or one allowlisted app callback. No fragments. */
export function redirectUriError(uri: string): string | null {
  if (uri.length < 8 || uri.length > 512) return 'Redirect URI length is not allowed.';
  if (ALLOWED_CUSTOM_SCHEME_URIS.has(uri)) return null;
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return 'Redirect URI must be an absolute URL.';
  }
  if (url.username || url.password) return 'Redirect URI cannot include a username or password.';
  if (url.hash) return 'Redirect URI cannot include a fragment.';
  const host = url.hostname.toLowerCase();
  if (url.protocol === 'https:') return null;
  if (url.protocol === 'http:' && LOOPBACK_HOSTS.has(host)) return null;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return 'Redirect URI must use https, http on localhost, or an allowed app callback.';
  }
  return 'Redirect URI must use https, or http on localhost.';
}

export function redirectUrisError(uris: string[]): string | null {
  if (uris.length < 1 || uris.length > 8) return 'Register between 1 and 8 redirect URIs.';
  const seen = new Set<string>();
  for (const uri of uris) {
    const error = redirectUriError(uri);
    if (error) return error;
    if (seen.has(uri)) return 'Redirect URIs must be unique.';
    seen.add(uri);
  }
  return null;
}

/** Host the browser is sent to after allow or deny. Null for a non-http(s) URI. */
export function redirectDestinationHost(uri: string): string | null {
  if (redirectUriError(uri) || ALLOWED_CUSTOM_SCHEME_URIS.has(uri)) return null;
  try {
    return new URL(uri).host;
  } catch {
    return null;
  }
}

/**
 * Consent-screen destination. Http(s) shows the host. The allowlisted desktop
 * callback shows a readable app name instead of the custom-scheme host.
 */
export function redirectDestinationLabel(uri: string): string | null {
  if (redirectUriError(uri)) return null;
  const custom = CUSTOM_SCHEME_LABELS[uri];
  if (custom) return custom;
  return redirectDestinationHost(uri);
}

/** Exact string match against a registered URI. No prefix or wildcard match. */
export function redirectUriIsRegistered(uri: string, registered: readonly string[]): boolean {
  if (redirectUriError(uri)) return false;
  return registered.some((item) => item === uri);
}
