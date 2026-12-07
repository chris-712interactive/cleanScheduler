import { createHash, timingSafeEqual } from 'node:crypto';

/** SHA-256 of an OAuth secret, hex. The plain value is never stored. */
export function hashOauthSecret(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** RFC 7636 S256 challenge: base64url(sha256(verifier)) without padding. */
export function pkceS256Challenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

export function secretsMatch(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length === 0 || a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function pkceVerifierMatches(verifier: string, challenge: string): boolean {
  if (verifier.length < 43 || verifier.length > 128) return false;
  if (!/^[A-Za-z0-9._~-]+$/.test(verifier)) return false;
  return secretsMatch(pkceS256Challenge(verifier), challenge);
}
