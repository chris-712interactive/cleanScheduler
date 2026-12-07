const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

/** OAuth 2.1 redirect URI. https, or http on loopback only. No fragments. */
export function redirectUriError(uri: string): string | null {
  if (uri.length < 8 || uri.length > 512) return 'Redirect URI length is not allowed.';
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

/** Host the browser is sent to after allow or deny. Null when the URI is not http(s). */
export function redirectDestinationHost(uri: string): string | null {
  if (redirectUriError(uri)) return null;
  try {
    return new URL(uri).host;
  } catch {
    return null;
  }
}

/** Exact string match against a registered URI. No prefix or wildcard match. */
export function redirectUriIsRegistered(uri: string, registered: readonly string[]): boolean {
  if (redirectUriError(uri)) return false;
  return registered.some((item) => item === uri);
}
