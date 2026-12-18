import { describe, expect, it } from 'vitest';
import {
  FIELD_OFFLINE_CACHE_PREFIX,
  FIELD_OFFLINE_DB_NAME,
  FIELD_OFFLINE_SNAPSHOT_VERSION,
  clearFieldOfflineCaches,
  clearFieldOfflineStore,
  isFieldOfflineSnapshot,
  persistFieldOfflineSnapshot,
  retainFieldOfflineSession,
  type FieldOfflineActive,
  type FieldOfflineSnapshot,
  type FieldOfflineStore,
} from '@/lib/schedule/fieldOfflineCache';
import { clearBrowserFieldOfflineSession } from '@/lib/schedule/fieldOfflineDb';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_A = '22222222-2222-4222-8222-222222222222';
const USER_B = '33333333-3333-4333-8333-333333333333';
const VISIT = '44444444-4444-4444-8444-444444444444';

function snapshot(tenantId: string, userId: string): FieldOfflineSnapshot {
  return {
    version: FIELD_OFFLINE_SNAPSHOT_VERSION,
    tenantId,
    userId,
    timeZone: 'UTC',
    syncedAt: '2026-06-01T15:00:00.000Z',
    jobs: [
      {
        id: VISIT,
        startsAt: '2026-06-02T15:00:00.000Z',
        endsAt: '2026-06-02T17:00:00.000Z',
        status: 'scheduled',
        checkedInAt: null,
        customerName: 'Ada <script>',
        serviceLabel: 'Weekly clean',
        siteLine: '1 Main St',
        communityName: null,
        notes: 'Use the side door',
        customerFieldNotes: null,
        siteNotes: 'Alarm is off',
        accessNotes: 'Gate code: 1234',
        customerPhone: '555-0100',
        checklist: [{ id: 'kitchen', label: 'Kitchen', done: false }],
      },
    ],
  };
}

function memoryStore(): FieldOfflineStore & { active: FieldOfflineActive | null } {
  const snapshots = new Map<string, FieldOfflineSnapshot>();
  const box: { active: FieldOfflineActive | null } = { active: null };
  return {
    get active() {
      return box.active;
    },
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
      return box.active;
    },
    async writeActive(active) {
      box.active = active;
    },
    async clear() {
      snapshots.clear();
      box.active = null;
    },
  };
}

describe('field offline cache', () => {
  it('keeps one tenant and user, and drops the other member on session switch', async () => {
    const store = memoryStore();
    await retainFieldOfflineSession(store, TENANT_A, USER_A);
    expect(await persistFieldOfflineSnapshot(store, snapshot(TENANT_A, USER_A))).toBe(true);
    await retainFieldOfflineSession(store, TENANT_A, USER_B);
    expect(await persistFieldOfflineSnapshot(store, snapshot(TENANT_A, USER_B))).toBe(true);

    expect(await store.readSnapshot(`${TENANT_A}:${USER_A}`)).toBeNull();
    expect(await store.readSnapshot(`${TENANT_A}:${USER_B}`)).toMatchObject({
      userId: USER_B,
      jobs: [expect.objectContaining({ accessNotes: 'Gate code: 1234' })],
    });
    expect(await persistFieldOfflineSnapshot(store, snapshot(TENANT_B, USER_A))).toBe(false);
    expect(await store.listSnapshotKeys()).toEqual([`${TENANT_A}:${USER_B}`]);
  });

  it('clears the saved schedule, field caches, and service worker on sign-out', async () => {
    const store = memoryStore();
    await retainFieldOfflineSession(store, TENANT_A, USER_A);
    await persistFieldOfflineSnapshot(store, snapshot(TENANT_A, USER_A));
    const deleted: string[] = [];
    let unregistered = false;

    await clearBrowserFieldOfflineSession({
      store,
      listCacheNames: async () => ['cs-field-shell-v1', 'other-app-cache', 'cs-field-user'],
      deleteCache: async (name) => {
        deleted.push(name);
      },
      unregisterServiceWorkers: async () => {
        unregistered = true;
      },
    });

    expect(await store.listSnapshotKeys()).toEqual([]);
    expect(await store.readActive()).toBeNull();
    expect(deleted.sort()).toEqual(['cs-field-shell-v1', 'cs-field-user']);
    expect(unregistered).toBe(true);
    expect(await persistFieldOfflineSnapshot(store, snapshot(TENANT_A, USER_A))).toBe(false);
  });

  it('rejects a snapshot that is not this version', () => {
    expect(isFieldOfflineSnapshot({ version: 2, tenantId: TENANT_A, userId: USER_A })).toBe(false);
  });

  it('deletes only field cache names', async () => {
    const deleted: string[] = [];
    await clearFieldOfflineCaches({
      listCacheNames: async () => ['cs-field-shell-v1', 'images'],
      deleteCache: async (name) => {
        deleted.push(name);
      },
    });
    expect(deleted).toEqual(['cs-field-shell-v1']);
    expect(FIELD_OFFLINE_CACHE_PREFIX).toBe('cs-field-');
    expect(FIELD_OFFLINE_DB_NAME).toBe('cs-field-schedule');
  });

  it('close flag from a store clear blocks a later write', async () => {
    const store = memoryStore();
    await retainFieldOfflineSession(store, TENANT_A, USER_A);
    await clearFieldOfflineStore(store);
    await store.writeActive({ tenantId: TENANT_A, userId: USER_A });
    expect(await persistFieldOfflineSnapshot(store, snapshot(TENANT_A, USER_A))).toBe(false);
  });
});
