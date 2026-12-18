import { describe, expect, it } from 'vitest';
import {
  describeSupportAccess,
  endedSupportSessionsFromRevoke,
  parseSupportConsentDuration,
  sanitizeSupportAuditPath,
  shouldRecordSupportPageView,
  supportAuditActionLabel,
  supportConsentGrantIsLive,
  supportSessionClockOpen,
} from '@/lib/auth/supportConsent';

const NOW = Date.parse('2026-06-01T15:00:00.000Z');
const TENANT = 'tenant-a';

function grant(
  overrides: Partial<{ expires_at: string; revoked_at: string | null; tenant_id: string }> = {},
) {
  return {
    tenant_id: TENANT,
    expires_at: new Date(NOW + 60 * 60 * 1000).toISOString(),
    revoked_at: null,
    ...overrides,
  };
}

describe('support consent', () => {
  it('accepts only the three owner windows', () => {
    expect(parseSupportConsentDuration('60')).toBe(60);
    expect(parseSupportConsentDuration('240')).toBe(240);
    expect(parseSupportConsentDuration('1440')).toBe(1440);
    expect(parseSupportConsentDuration('1441')).toBeNull();
    expect(parseSupportConsentDuration('0')).toBeNull();
    expect(parseSupportConsentDuration('')).toBeNull();
  });

  it('treats a grant as live only for its tenant before expiry and revoke', () => {
    expect(supportConsentGrantIsLive(grant(), { tenantId: TENANT, nowMs: NOW })).toBe(true);
    expect(supportConsentGrantIsLive(grant(), { tenantId: 'other', nowMs: NOW })).toBe(false);
    expect(
      supportConsentGrantIsLive(grant({ revoked_at: new Date(NOW).toISOString() }), {
        tenantId: TENANT,
        nowMs: NOW,
      }),
    ).toBe(false);
    expect(
      supportConsentGrantIsLive(grant({ expires_at: new Date(NOW).toISOString() }), {
        tenantId: TENANT,
        nowMs: NOW,
      }),
    ).toBe(false);
    expect(supportConsentGrantIsLive(null, { tenantId: TENANT, nowMs: NOW })).toBe(false);
  });

  it('keeps the one-hour session clock', () => {
    expect(
      supportSessionClockOpen(
        { started_at: new Date(NOW - 30 * 60 * 1000).toISOString(), ended_at: null },
        NOW,
      ),
    ).toBe(true);
    expect(
      supportSessionClockOpen(
        { started_at: new Date(NOW - 60 * 60 * 1000 - 1000).toISOString(), ended_at: null },
        NOW,
      ),
    ).toBe(false);
    expect(
      supportSessionClockOpen(
        { started_at: new Date(NOW).toISOString(), ended_at: new Date(NOW).toISOString() },
        NOW,
      ),
    ).toBe(false);
  });

  it('describes consent and an open session for the status screen', () => {
    expect(
      describeSupportAccess({ grant: null, sessionOpen: false, tenantId: TENANT, nowMs: NOW }),
    ).toBe('none');
    expect(
      describeSupportAccess({
        grant: grant(),
        sessionOpen: false,
        tenantId: TENANT,
        nowMs: NOW,
      }),
    ).toBe('active');
    expect(
      describeSupportAccess({ grant: grant(), sessionOpen: true, tenantId: TENANT, nowMs: NOW }),
    ).toBe('in_session');
    expect(
      describeSupportAccess({
        grant: grant({ revoked_at: new Date(NOW).toISOString() }),
        sessionOpen: false,
        tenantId: TENANT,
        nowMs: NOW,
      }),
    ).toBe('revoked');
    expect(
      describeSupportAccess({
        grant: grant({ expires_at: new Date(NOW - 1000).toISOString() }),
        sessionOpen: false,
        tenantId: TENANT,
        nowMs: NOW,
      }),
    ).toBe('expired');
  });

  it('reads ended sessions from the revoke payload and ignores junk', () => {
    expect(
      endedSupportSessionsFromRevoke({
        ended: [{ session_id: 's1', admin_user_id: 'a1' }, { session_id: 1 }],
      }),
    ).toEqual([{ sessionId: 's1', adminUserId: 'a1' }]);
    expect(endedSupportSessionsFromRevoke(null)).toEqual([]);
    expect(endedSupportSessionsFromRevoke({ ended: 'nope' })).toEqual([]);
  });

  it('keeps audit paths to a short workspace route', () => {
    expect(sanitizeSupportAuditPath('/settings/support?ticket=1')).toBe('/settings/support');
    expect(sanitizeSupportAuditPath('https://evil.example/settings')).toBeNull();
    expect(sanitizeSupportAuditPath('/customers/../secrets')).toBeNull();
    expect(sanitizeSupportAuditPath(`/${'a'.repeat(130)}`)).toBeNull();
  });

  it('skips a repeated page view inside two minutes', () => {
    const latest = {
      action: 'view',
      detail: '/schedule',
      created_at: new Date(NOW - 30_000).toISOString(),
    };
    expect(shouldRecordSupportPageView(latest, '/schedule', NOW)).toBe(false);
    expect(shouldRecordSupportPageView(latest, '/customers', NOW)).toBe(true);
    expect(shouldRecordSupportPageView(latest, '/schedule', NOW + 3 * 60 * 1000)).toBe(true);
    expect(supportAuditActionLabel('session.revoke')).toBe(
      'Support session ended by the workspace',
    );
  });
});
