import {
  FIELD_OFFLINE_ACTIVE_KEY,
  FIELD_OFFLINE_CACHE_PREFIX,
  FIELD_OFFLINE_DB_NAME,
  FIELD_OFFLINE_SHELL_ASSETS,
  FIELD_OFFLINE_SHELL_CACHE,
  accessDeniedClearsFieldOffline,
  FIELD_OFFLINE_META_STORE,
  FIELD_OFFLINE_SNAPSHOT_STORE,
  clearFieldOfflineCaches,
  clearFieldOfflineStore,
  isFieldOfflineSnapshot,
  persistFieldOfflineSnapshot,
  retainFieldOfflineSession,
  type FieldOfflineActive,
  type FieldOfflineSnapshot,
  type FieldOfflineStore,
} from '@/lib/schedule/fieldOfflineCache';

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function openFieldOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(FIELD_OFFLINE_DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(FIELD_OFFLINE_SNAPSHOT_STORE)) {
        db.createObjectStore(FIELD_OFFLINE_SNAPSHOT_STORE);
      }
      if (!db.objectStoreNames.contains(FIELD_OFFLINE_META_STORE)) {
        db.createObjectStore(FIELD_OFFLINE_META_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore<T>(
  name: string,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openFieldOfflineDb();
  try {
    return await requestToPromise(run(db.transaction(name, mode).objectStore(name)));
  } finally {
    db.close();
  }
}

export function createIdbFieldOfflineStore(): FieldOfflineStore {
  return {
    async readSnapshot(key) {
      const value = await withStore(FIELD_OFFLINE_SNAPSHOT_STORE, 'readonly', (store) =>
        store.get(key),
      );
      return isFieldOfflineSnapshot(value) ? value : null;
    },
    async writeSnapshot(snapshot) {
      await withStore(FIELD_OFFLINE_SNAPSHOT_STORE, 'readwrite', (store) =>
        store.put(snapshot, `${snapshot.tenantId}:${snapshot.userId}`),
      );
    },
    async listSnapshotKeys() {
      const keys = await withStore(FIELD_OFFLINE_SNAPSHOT_STORE, 'readonly', (store) =>
        store.getAllKeys(),
      );
      return keys.map((key) => String(key));
    },
    async deleteSnapshot(key) {
      await withStore(FIELD_OFFLINE_SNAPSHOT_STORE, 'readwrite', (store) => store.delete(key));
    },
    async readActive() {
      const value = await withStore(FIELD_OFFLINE_META_STORE, 'readonly', (store) =>
        store.get(FIELD_OFFLINE_ACTIVE_KEY),
      );
      if (!value || typeof value !== 'object') return null;
      const active = value as FieldOfflineActive;
      if (typeof active.tenantId !== 'string' || typeof active.userId !== 'string') return null;
      return { tenantId: active.tenantId, userId: active.userId };
    },
    async writeActive(active) {
      await withStore(FIELD_OFFLINE_META_STORE, 'readwrite', (store) =>
        store.put(active, FIELD_OFFLINE_ACTIVE_KEY),
      );
    },
    async clear() {
      const db = await openFieldOfflineDb();
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(
            [FIELD_OFFLINE_SNAPSHOT_STORE, FIELD_OFFLINE_META_STORE],
            'readwrite',
          );
          tx.objectStore(FIELD_OFFLINE_SNAPSHOT_STORE).clear();
          tx.objectStore(FIELD_OFFLINE_META_STORE).clear();
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    },
  };
}

async function browserStore(): Promise<FieldOfflineStore> {
  if (typeof indexedDB === 'undefined') {
    return {
      async readSnapshot() {
        return null;
      },
      async writeSnapshot() {},
      async listSnapshotKeys() {
        return [];
      },
      async deleteSnapshot() {},
      async readActive() {
        return null;
      },
      async writeActive() {},
      async clear() {},
    };
  }
  return createIdbFieldOfflineStore();
}

export async function retainBrowserFieldOfflineSession(
  tenantId: string,
  userId: string,
): Promise<void> {
  await retainFieldOfflineSession(await browserStore(), tenantId, userId);
}

export async function persistBrowserFieldOfflineSnapshot(
  snapshot: FieldOfflineSnapshot,
): Promise<boolean> {
  return persistFieldOfflineSnapshot(await browserStore(), snapshot);
}

async function unregisterFieldServiceWorkers(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  const registrations = await navigator.serviceWorker.getRegistrations();
  await Promise.all(
    registrations
      .filter((registration) => {
        const script =
          registration.active?.scriptURL ??
          registration.waiting?.scriptURL ??
          registration.installing?.scriptURL ??
          '';
        return script.includes('field-schedule-sw.js');
      })
      .map((registration) => registration.unregister()),
  );
}

/** Drop the saved schedule, the shell cache, and the field service worker. */
export async function clearBrowserFieldOfflineSession(deps?: {
  store?: FieldOfflineStore;
  listCacheNames?: () => Promise<string[]>;
  deleteCache?: (name: string) => Promise<void>;
  unregisterServiceWorkers?: () => Promise<void>;
}): Promise<void> {
  await clearFieldOfflineStore(deps?.store ?? (await browserStore()));
  if (deps?.listCacheNames && deps.deleteCache) {
    await clearFieldOfflineCaches({
      listCacheNames: deps.listCacheNames,
      deleteCache: deps.deleteCache,
    });
  } else if (!deps && typeof caches !== 'undefined') {
    await clearFieldOfflineCaches({
      listCacheNames: () => caches.keys(),
      deleteCache: (name) => caches.delete(name).then(() => undefined),
    });
  }
  if (deps?.unregisterServiceWorkers) {
    await deps.unregisterServiceWorkers();
  } else if (!deps) {
    await unregisterFieldServiceWorkers();
  }
}

type FieldOfflineShellCache = {
  addAll: (urls: readonly string[]) => Promise<void>;
};

/**
 * `install` does not run again when the support-push script is unchanged.
 * Sign-out deletes this cache, so the next online registration has to refill it.
 */
export async function ensureFieldOfflineShellCached(input: {
  openCache: (name: string) => Promise<FieldOfflineShellCache>;
}): Promise<void> {
  const cache = await input.openCache(FIELD_OFFLINE_SHELL_CACHE);
  await cache.addAll(FIELD_OFFLINE_SHELL_ASSETS);
}

export async function clearFieldOfflineAfterAccessDenied(
  tenantSlug: string | null | undefined,
  clear: () => Promise<void> = () => clearBrowserFieldOfflineSession(),
): Promise<boolean> {
  if (!accessDeniedClearsFieldOffline(tenantSlug)) return false;
  await clear();
  return true;
}

export async function registerFieldScheduleServiceWorker(deps?: {
  register?: (scriptUrl: string, options: { scope: string }) => Promise<unknown>;
  online?: boolean;
  openCache?: (name: string) => Promise<FieldOfflineShellCache>;
}): Promise<void> {
  const register =
    deps?.register ??
    (async (scriptUrl: string, options: { scope: string }) => {
      if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
      // Same script as support push. Registering a different worker at "/" would replace it.
      await navigator.serviceWorker.register(scriptUrl, options);
    });
  await register('/support-push-sw.js', { scope: '/' });
  const online = deps?.online ?? (typeof navigator === 'undefined' ? true : navigator.onLine);
  if (!online) return;
  await ensureFieldOfflineShellCached({
    openCache:
      deps?.openCache ??
      (async (name: string) => {
        if (typeof caches === 'undefined') {
          return { async addAll() {} };
        }
        const cache = await caches.open(name);
        return { addAll: (urls) => cache.addAll([...urls]) };
      }),
  });
}

export const fieldOfflineCachePrefix = FIELD_OFFLINE_CACHE_PREFIX;
