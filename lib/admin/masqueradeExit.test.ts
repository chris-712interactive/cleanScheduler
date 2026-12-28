import { describe, expect, it } from 'vitest';
import {
  formatMasqueradeRemaining,
  masqueradeAdminReturnPath,
  masqueradeAdminReturnUrl,
  masqueradeAllowanceEndsAt,
} from '@/lib/admin/masqueradeExit';
import { MASQUERADE_MAX_DURATION_MS } from '@/lib/auth/masqueradeSession';

describe('masqueradeAdminReturnUrl', () => {
  it('returns to the tenant detail page when the slug is known', () => {
    expect(masqueradeAdminReturnPath('acme-clean')).toBe('/tenants/acme-clean');
    expect(masqueradeAdminReturnUrl('https://admin.example.test', 'acme-clean')).toBe(
      'https://admin.example.test/tenants/acme-clean',
    );
  });

  it('falls back to the tenant list when the slug is missing or unsafe', () => {
    expect(masqueradeAdminReturnPath(null)).toBe('/tenants');
    expect(masqueradeAdminReturnUrl('https://admin.example.test/', '../etc')).toBe(
      'https://admin.example.test/tenants',
    );
  });
});

describe('masqueradeAllowanceEndsAt', () => {
  it('uses the earlier of the one-hour session clock and the consent grant', () => {
    expect(
      masqueradeAllowanceEndsAt({
        startedAt: '2026-12-28T12:00:00.000Z',
        grantExpiresAt: '2026-12-28T12:20:00.000Z',
        maxDurationMs: MASQUERADE_MAX_DURATION_MS,
      }),
    ).toBe('2026-12-28T12:20:00.000Z');
  });
});

describe('formatMasqueradeRemaining', () => {
  it('labels remaining allowance minutes', () => {
    expect(
      formatMasqueradeRemaining('2026-12-28T12:10:00.000Z', Date.parse('2026-12-28T12:00:00.000Z')),
    ).toBe('10 minutes left');
  });
});
