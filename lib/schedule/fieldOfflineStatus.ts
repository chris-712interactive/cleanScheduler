import { FIELD_OFFLINE_STALE_MS } from '@/lib/schedule/fieldOfflineCache';

export const FIELD_OFFLINE_MUTATION_MESSAGE =
  "You're offline. Check-in, completion, checklist changes, and photo uploads need a connection. You can still read this saved schedule.";

export type FieldOfflineTone = 'offline' | 'saved' | 'stale' | 'unsaved';

export type FieldOfflineStatus = {
  tone: FieldOfflineTone;
  title: string;
  detail: string;
  mutationsBlocked: boolean;
};

export function formatFieldOfflineSyncedAt(
  iso: string,
  timeZone: string,
  now: Date = new Date(),
): { clock: string; stale: boolean } | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  let zone = timeZone.trim() || 'UTC';
  try {
    Intl.DateTimeFormat(undefined, { timeZone: zone });
  } catch {
    zone = 'UTC';
  }
  const clock = new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: zone,
  }).format(at);
  return { clock, stale: now.getTime() - at.getTime() > FIELD_OFFLINE_STALE_MS };
}

/** Banner copy for the field schedule. Offline blocks mutations. */
export function fieldOfflineStatus(input: {
  online: boolean;
  syncedAt: string | null;
  timeZone?: string | null;
  now?: Date;
}): FieldOfflineStatus {
  const now = input.now ?? new Date();
  const formatted = input.syncedAt
    ? formatFieldOfflineSyncedAt(input.syncedAt, input.timeZone?.trim() || 'UTC', now)
    : null;

  if (!input.online && !formatted) {
    return {
      tone: 'unsaved',
      title: "You're offline",
      detail:
        'This schedule has not been saved on this device yet. Connect once to keep jobs, addresses, access notes, and checklists here.',
      mutationsBlocked: true,
    };
  }

  if (!input.online && formatted) {
    const stale = formatted.stale ? ' This copy is more than 12 hours old.' : '';
    return {
      tone: 'offline',
      title: "You're offline",
      detail: `Showing the schedule saved ${formatted.clock}.${stale} ${FIELD_OFFLINE_MUTATION_MESSAGE}`,
      mutationsBlocked: true,
    };
  }

  if (!formatted) {
    return {
      tone: 'unsaved',
      title: 'Not saved for offline yet',
      detail:
        'This page saves your upcoming jobs, addresses, access notes, and checklists on this device while you are online.',
      mutationsBlocked: false,
    };
  }

  if (formatted.stale) {
    return {
      tone: 'stale',
      title: 'Saved schedule is out of date',
      detail: `Last synced ${formatted.clock}. This copy is more than 12 hours old. Refresh while you are online.`,
      mutationsBlocked: false,
    };
  }

  return {
    tone: 'saved',
    title: 'Saved for offline',
    detail: `Last synced ${formatted.clock}.`,
    mutationsBlocked: false,
  };
}
