import { describe, expect, it } from 'vitest';
import { buildSecurityHeaders, HSTS_HEADER } from './responseHeaders';

describe('buildSecurityHeaders', () => {
  it('always sets nosniff, referrer policy, and same-origin framing', () => {
    const headers = buildSecurityHeaders({ appEnv: 'local' });
    expect(headers).toEqual([
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
    ]);
    expect(headers.some((header) => header.key === 'Content-Security-Policy')).toBe(false);
  });

  it('adds HSTS on production and leaves local HTTP without it', () => {
    expect(buildSecurityHeaders({ appEnv: 'prod' })).toContainEqual(HSTS_HEADER);
    expect(buildSecurityHeaders({ vercelEnv: 'production' })).toContainEqual(HSTS_HEADER);
    expect(buildSecurityHeaders({ appEnv: 'dev', vercelEnv: 'preview' })).not.toContainEqual(
      HSTS_HEADER,
    );
    expect(buildSecurityHeaders({ appEnv: 'local' })).not.toContainEqual(HSTS_HEADER);
  });
});
