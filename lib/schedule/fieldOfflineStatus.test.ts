import { describe, expect, it } from 'vitest';
import {
  FIELD_OFFLINE_MUTATION_MESSAGE,
  fieldOfflineStatus,
} from '@/lib/schedule/fieldOfflineStatus';

const SYNCED = '2026-06-01T15:00:00.000Z';
const NOW = new Date('2026-06-01T16:00:00.000Z');
const LATER = new Date('2026-06-02T16:00:00.000Z');

describe('field offline status', () => {
  it('explains a missing cache while offline and blocks mutations', () => {
    const status = fieldOfflineStatus({ online: false, syncedAt: null, timeZone: 'UTC', now: NOW });
    expect(status.tone).toBe('unsaved');
    expect(status.title).toBe("You're offline");
    expect(status.mutationsBlocked).toBe(true);
    expect(status.detail).toContain('not been saved');
  });

  it('shows the last synced time and blocks check-in while offline', () => {
    const status = fieldOfflineStatus({
      online: false,
      syncedAt: SYNCED,
      timeZone: 'UTC',
      now: NOW,
    });
    expect(status.tone).toBe('offline');
    expect(status.mutationsBlocked).toBe(true);
    expect(status.detail).toContain('Jun 1, 2026, 3:00 PM');
    expect(status.detail).toContain(FIELD_OFFLINE_MUTATION_MESSAGE);
    expect(FIELD_OFFLINE_MUTATION_MESSAGE).toContain('Check-in');
    expect(FIELD_OFFLINE_MUTATION_MESSAGE).toContain('photo uploads');
  });

  it('marks a saved schedule stale after 12 hours', () => {
    const status = fieldOfflineStatus({
      online: true,
      syncedAt: SYNCED,
      timeZone: 'UTC',
      now: LATER,
    });
    expect(status.tone).toBe('stale');
    expect(status.mutationsBlocked).toBe(false);
    expect(status.detail).toContain('more than 12 hours old');
    expect(status.detail).toContain('Last synced');
  });

  it('shows a fresh saved time while online', () => {
    const status = fieldOfflineStatus({
      online: true,
      syncedAt: SYNCED,
      timeZone: 'UTC',
      now: NOW,
    });
    expect(status).toMatchObject({
      tone: 'saved',
      title: 'Saved for offline',
      mutationsBlocked: false,
    });
    expect(status.detail).toContain('Last synced Jun 1, 2026, 3:00 PM');
  });
});
