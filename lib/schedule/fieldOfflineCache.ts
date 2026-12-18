/**
 * Tenant- and user-scoped cache for the cleaner's read-only field schedule.
 * The browser copy lives in IndexedDB. Sign-out and a different signed-in
 * member delete every other snapshot. The service worker does not store this
 * payload.
 */

export const FIELD_OFFLINE_SNAPSHOT_VERSION = 1 as const;
export const FIELD_OFFLINE_HORIZON_DAYS = 14;
export const FIELD_OFFLINE_DB_NAME = 'cs-field-schedule';
export const FIELD_OFFLINE_SNAPSHOT_STORE = 'snapshots';
export const FIELD_OFFLINE_META_STORE = 'meta';
export const FIELD_OFFLINE_ACTIVE_KEY = 'active';
export const FIELD_OFFLINE_CACHE_PREFIX = 'cs-field-';
export const FIELD_OFFLINE_SHELL_CACHE = 'cs-field-shell-v1';
export const FIELD_OFFLINE_SHELL_ASSETS = [
  '/field-offline.html',
  '/field-offline.css',
  '/field-offline.js',
] as const;

/** Tenant-host access denied still has a slug. The marketing apex does not. */
export function accessDeniedClearsFieldOffline(tenantSlug: string | null | undefined): boolean {
  return Boolean(tenantSlug?.trim());
}
export const FIELD_OFFLINE_STALE_MS = 12 * 60 * 60 * 1000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type FieldOfflineChecklistItem = {
  id: string;
  label: string;
  done: boolean;
};

export type FieldOfflineJob = {
  id: string;
  startsAt: string;
  endsAt: string;
  status: 'scheduled' | 'completed' | 'cancelled';
  checkedInAt: string | null;
  customerName: string;
  serviceLabel: string;
  siteLine: string;
  communityName: string | null;
  notes: string | null;
  customerFieldNotes: string | null;
  siteNotes: string | null;
  accessNotes: string | null;
  customerPhone: string | null;
  checklist: FieldOfflineChecklistItem[];
};

export type FieldOfflineSnapshot = {
  version: typeof FIELD_OFFLINE_SNAPSHOT_VERSION;
  tenantId: string;
  userId: string;
  timeZone: string;
  syncedAt: string;
  jobs: FieldOfflineJob[];
};

export type FieldOfflineActive = {
  tenantId: string;
  userId: string;
};

export type FieldOfflineStore = {
  readSnapshot(key: string): Promise<FieldOfflineSnapshot | null>;
  writeSnapshot(snapshot: FieldOfflineSnapshot): Promise<void>;
  listSnapshotKeys(): Promise<string[]>;
  deleteSnapshot(key: string): Promise<void>;
  readActive(): Promise<FieldOfflineActive | null>;
  writeActive(active: FieldOfflineActive): Promise<void>;
  clear(): Promise<void>;
};

let sessionOpen = true;

export function fieldOfflineSnapshotKey(tenantId: string, userId: string): string {
  return `${tenantId}:${userId}`;
}

function clip(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, max);
}

function optionalClip(value: unknown, max: number): string | null {
  const text = clip(value, max);
  return text ? text : null;
}

function isJob(value: unknown): value is FieldOfflineJob {
  if (!value || typeof value !== 'object') return false;
  const job = value as FieldOfflineJob;
  if (!UUID_RE.test(job.id)) return false;
  if (job.status !== 'scheduled' && job.status !== 'completed' && job.status !== 'cancelled') {
    return false;
  }
  if (typeof job.startsAt !== 'string' || typeof job.endsAt !== 'string') return false;
  if (!Array.isArray(job.checklist)) return false;
  return true;
}

export function isFieldOfflineSnapshot(value: unknown): value is FieldOfflineSnapshot {
  if (!value || typeof value !== 'object') return false;
  const snapshot = value as FieldOfflineSnapshot;
  if (snapshot.version !== FIELD_OFFLINE_SNAPSHOT_VERSION) return false;
  if (!UUID_RE.test(snapshot.tenantId) || !UUID_RE.test(snapshot.userId)) return false;
  if (typeof snapshot.timeZone !== 'string' || !snapshot.timeZone.trim()) return false;
  if (typeof snapshot.syncedAt !== 'string' || Number.isNaN(Date.parse(snapshot.syncedAt))) {
    return false;
  }
  if (!Array.isArray(snapshot.jobs) || snapshot.jobs.length > 80) return false;
  return snapshot.jobs.every(isJob);
}

export function normalizeFieldOfflineJob(job: FieldOfflineJob): FieldOfflineJob {
  return {
    id: job.id,
    startsAt: job.startsAt,
    endsAt: job.endsAt,
    status: job.status,
    checkedInAt: optionalClip(job.checkedInAt, 40),
    customerName: clip(job.customerName, 160) || 'Customer',
    serviceLabel: clip(job.serviceLabel, 160) || 'Cleaning visit',
    siteLine: clip(job.siteLine, 300),
    communityName: optionalClip(job.communityName, 160),
    notes: optionalClip(job.notes, 2000),
    customerFieldNotes: optionalClip(job.customerFieldNotes, 2000),
    siteNotes: optionalClip(job.siteNotes, 2000),
    accessNotes: optionalClip(job.accessNotes, 500),
    customerPhone: optionalClip(job.customerPhone, 40),
    checklist: job.checklist.slice(0, 60).flatMap((item) => {
      const id = clip(item.id, 80);
      const label = clip(item.label, 120);
      if (!id || !label) return [];
      return [{ id, label, done: item.done === true }];
    }),
  };
}

/** Keep this member's snapshot and point the offline shell at them. */
export async function retainFieldOfflineSession(
  store: FieldOfflineStore,
  tenantId: string,
  userId: string,
): Promise<void> {
  sessionOpen = true;
  await store.writeActive({ tenantId, userId });
  const keep = fieldOfflineSnapshotKey(tenantId, userId);
  const keys = await store.listSnapshotKeys();
  await Promise.all(keys.filter((key) => key !== keep).map((key) => store.deleteSnapshot(key)));
}

/**
 * Write only when this member is the active session. A sign-out or a switch
 * that lands first leaves the previous snapshot deleted.
 */
export async function persistFieldOfflineSnapshot(
  store: FieldOfflineStore,
  snapshot: FieldOfflineSnapshot,
): Promise<boolean> {
  if (!sessionOpen || !isFieldOfflineSnapshot(snapshot)) return false;
  const active = await store.readActive();
  if (!sessionOpen) return false;
  if (!active || active.tenantId !== snapshot.tenantId || active.userId !== snapshot.userId) {
    return false;
  }
  const key = fieldOfflineSnapshotKey(snapshot.tenantId, snapshot.userId);
  await store.writeSnapshot({
    ...snapshot,
    jobs: snapshot.jobs.map(normalizeFieldOfflineJob),
  });
  if (!sessionOpen) {
    await store.deleteSnapshot(key);
    return false;
  }
  return true;
}

export async function clearFieldOfflineStore(store: FieldOfflineStore): Promise<void> {
  sessionOpen = false;
  await store.clear();
}

export async function clearFieldOfflineCaches(input: {
  listCacheNames: () => Promise<string[]>;
  deleteCache: (name: string) => Promise<void>;
}): Promise<void> {
  const names = await input.listCacheNames();
  await Promise.all(
    names
      .filter((name) => name.startsWith(FIELD_OFFLINE_CACHE_PREFIX))
      .map((name) => input.deleteCache(name)),
  );
}
