export type ResponseHeader = {
  key: string;
  value: string;
};

export type SecurityHeaderEnv = {
  appEnv?: string;
  vercelEnv?: string;
};

const BASE_SECURITY_HEADERS: ResponseHeader[] = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
];

/** Two years. Production HTTPS only — local `lvh.me` stays HTTP. */
export const HSTS_HEADER: ResponseHeader = {
  key: 'Strict-Transport-Security',
  value: 'max-age=63072000; includeSubDomains',
};

export function shouldSendHsts(env: SecurityHeaderEnv = {}): boolean {
  return env.appEnv === 'prod' || env.vercelEnv === 'production';
}

/**
 * Standard response headers for every route.
 * No Content-Security-Policy: Stripe, Turnstile, Plaid, Sentry, MapLibre,
 * and Next.js inline scripts are not covered by a tested CSP builder here.
 */
export function buildSecurityHeaders(env: SecurityHeaderEnv = {}): ResponseHeader[] {
  if (!shouldSendHsts(env)) return [...BASE_SECURITY_HEADERS];
  return [...BASE_SECURITY_HEADERS, HSTS_HEADER];
}
