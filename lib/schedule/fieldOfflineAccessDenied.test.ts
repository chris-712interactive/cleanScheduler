import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  FIELD_OFFLINE_SHELL_ASSETS,
  FIELD_OFFLINE_SHELL_CACHE,
  FIELD_OFFLINE_SNAPSHOT_VERSION,
  accessDeniedClearsFieldOffline,
  type FieldOfflineSnapshot,
  type FieldOfflineStore,
} from '@/lib/schedule/fieldOfflineCache';
import {
  clearBrowserFieldOfflineSession,
  clearFieldOfflineAfterAccessDenied,
  registerFieldScheduleServiceWorker,
} from '@/lib/schedule/fieldOfflineDb';

const TENANT = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const VISIT = '44444444-4444-4444-8444-444444444444';

function snapshot(): FieldOfflineSnapshot {
  return {
    version: FIELD_OFFLINE_SNAPSHOT_VERSION,
    tenantId: TENANT,
    userId: USER,
    timeZone: 'UTC',
    syncedAt: '2026-06-01T15:00:00.000Z',
    jobs: [
      {
        id: VISIT,
        startsAt: '2026-06-02T15:00:00.000Z',
        endsAt: '2026-06-02T17:00:00.000Z',
        status: 'scheduled',
        checkedInAt: null,
        customerName: 'Ada',
        serviceLabel: 'Weekly clean',
        siteLine: '1 Main St',
        communityName: null,
        notes: null,
        customerFieldNotes: null,
        siteNotes: null,
        accessNotes: 'Gate code: 1234',
        customerPhone: '555-0100',
        checklist: [],
      },
    ],
  };
}

function memoryStore(): FieldOfflineStore {
  const snapshots = new Map<string, FieldOfflineSnapshot>();
  let active: { tenantId: string; userId: string } | null = {
    tenantId: TENANT,
    userId: USER,
  };
  snapshots.set(`${TENANT}:${USER}`, snapshot());
  return {
    async readSnapshot(key) {
      return snapshots.get(key) ?? null;
    },
    async writeSnapshot(value) {
      snapshots.set(`${value.tenantId}:${value.userId}`, value);
    },
    async listSnapshotKeys() {
      return [...snapshots.keys()];
    },
    async deleteSnapshot(key) {
      snapshots.delete(key);
    },
    async readActive() {
      return active;
    },
    async writeActive(next) {
      active = next;
    },
    async clear() {
      snapshots.clear();
      active = null;
    },
  };
}

describe('access denied clears the field schedule', () => {
  it('drops the saved customer copy on a tenant host and leaves the marketing host alone', async () => {
    const store = memoryStore();
    expect(accessDeniedClearsFieldOffline('north-clean')).toBe(true);
    expect(accessDeniedClearsFieldOffline(null)).toBe(false);
    expect(accessDeniedClearsFieldOffline('  ')).toBe(false);

    expect(
      await clearFieldOfflineAfterAccessDenied(null, async () => {
        throw new Error('marketing host must not clear');
      }),
    ).toBe(false);
    expect(await store.readSnapshot(`${TENANT}:${USER}`)).not.toBeNull();

    expect(
      await clearFieldOfflineAfterAccessDenied('north-clean', () =>
        clearBrowserFieldOfflineSession({
          store,
          listCacheNames: async () => ['cs-field-shell-v1'],
          deleteCache: async () => {},
          unregisterServiceWorkers: async () => {},
        }),
      ),
    ).toBe(true);
    expect(await store.listSnapshotKeys()).toEqual([]);
    expect(await store.readActive()).toBeNull();
  });

  it('mounts the cleanup on the tenant host and signs out through SignOutButton', () => {
    const page = readFileSync('app/marketing/access-denied/page.tsx', 'utf8');
    const button = readFileSync('components/auth/SignOutButton.tsx', 'utf8');
    const cleanup = readFileSync('components/schedule/FieldOfflineAccessDeniedCleanup.tsx', 'utf8');
    expect(page).toContain('FieldOfflineAccessDeniedCleanup');
    expect(page).toContain('tenantSlug ?');
    expect(page).toContain('<SignOutButton');
    expect(page).not.toContain('action={signOut}');
    expect(button).toContain('clearBrowserFieldOfflineSession');
    expect(button).not.toContain('support-push-sw.js');
    expect(cleanup).toContain('clearFieldOfflineAfterAccessDenied');
  });
});

describe('field shell cache after sign-out', () => {
  it('refills cs-field-shell-v1 on the next online support-push registration', async () => {
    const buckets = new Map<string, string[]>();
    const deleted: string[] = [];
    await clearBrowserFieldOfflineSession({
      store: memoryStore(),
      listCacheNames: async () => [FIELD_OFFLINE_SHELL_CACHE, 'support-push'],
      deleteCache: async (name) => {
        deleted.push(name);
        buckets.delete(name);
      },
      unregisterServiceWorkers: async () => {},
    });
    expect(deleted).toEqual([FIELD_OFFLINE_SHELL_CACHE]);

    let registered = '';
    await registerFieldScheduleServiceWorker({
      online: true,
      register: async (scriptUrl, options) => {
        registered = `${scriptUrl} ${options.scope}`;
      },
      openCache: async (name) => ({
        addAll: async (urls) => {
          buckets.set(name, [...urls]);
        },
      }),
    });

    expect(registered).toBe('/support-push-sw.js /');
    expect(buckets.get(FIELD_OFFLINE_SHELL_CACHE)).toEqual([...FIELD_OFFLINE_SHELL_ASSETS]);
  });

  it('does not fetch the shell while offline', async () => {
    let opened = false;
    await registerFieldScheduleServiceWorker({
      online: false,
      register: async () => {},
      openCache: async () => {
        opened = true;
        return { addAll: async () => {} };
      },
    });
    expect(opened).toBe(false);
  });
});
