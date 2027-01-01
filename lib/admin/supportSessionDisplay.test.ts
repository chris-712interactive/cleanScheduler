import { describe, expect, it } from 'vitest';
import { supportSessionDisplayStatus } from '@/lib/admin/supportSessionDisplay';

const now = Date.parse('2027-01-01T12:00:00.000Z');
const liveGrant = {
  tenant_id: 'tenant-1',
  expires_at: '2027-01-01T16:00:00.000Z',
  revoked_at: null,
};

describe('supportSessionDisplayStatus', () => {
  it('shows Open only while the one-hour clock and consent are live', () => {
    expect(
      supportSessionDisplayStatus({
        startedAt: '2027-01-01T11:30:00.000Z',
        endedAt: null,
        tenantId: 'tenant-1',
        grant: liveGrant,
        nowMs: now,
      }),
    ).toBe('Open');
  });

  it('shows Expired when the hour has passed even if ended_at is empty', () => {
    expect(
      supportSessionDisplayStatus({
        startedAt: '2027-01-01T10:00:00.000Z',
        endedAt: null,
        tenantId: 'tenant-1',
        grant: liveGrant,
        nowMs: now,
      }),
    ).toBe('Expired');
  });

  it('shows Expired when consent is no longer live', () => {
    expect(
      supportSessionDisplayStatus({
        startedAt: '2027-01-01T11:30:00.000Z',
        endedAt: null,
        tenantId: 'tenant-1',
        grant: { ...liveGrant, expires_at: '2027-01-01T11:45:00.000Z' },
        nowMs: now,
      }),
    ).toBe('Expired');
  });

  it('shows Ended when the session has an end time', () => {
    expect(
      supportSessionDisplayStatus({
        startedAt: '2027-01-01T11:30:00.000Z',
        endedAt: '2027-01-01T11:50:00.000Z',
        tenantId: 'tenant-1',
        grant: liveGrant,
        nowMs: now,
      }),
    ).toBe('Ended');
  });
});
