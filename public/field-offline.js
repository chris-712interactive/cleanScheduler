/* global indexedDB, document, window, navigator, module */
/**
 * Static offline schedule. Reads the same IndexedDB records as
 * lib/schedule/fieldOfflineCache.ts. No user data is baked into this file.
 */
const DB_NAME = 'cs-field-schedule';
const SNAPSHOT_STORE = 'snapshots';
const META_STORE = 'meta';
const ACTIVE_KEY = 'active';
const STALE_MS = 12 * 60 * 60 * 1000;
const MUTATION_MESSAGE =
  "You're offline. Check-in, completion, checklist changes, and photo uploads need a connection. You can still read this saved schedule.";

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatSynced(iso, timeZone, now) {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return { clock: 'earlier', stale: false };
  let zone = timeZone || 'UTC';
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
  return { clock, stale: now.getTime() - at.getTime() > STALE_MS };
}

function bannerHtml(snapshot, online, now) {
  const synced = snapshot ? formatSynced(snapshot.syncedAt, snapshot.timeZone, now) : null;
  if (!online && !synced) {
    return `<p class="banner" data-offline="true" data-tone="unsaved" role="status"><strong>You're offline</strong> This schedule has not been saved on this device yet.</p>`;
  }
  if (!online && synced) {
    const stale = synced.stale ? ' This copy is more than 12 hours old.' : '';
    return `<p class="banner" data-offline="true" data-tone="offline" role="status"><strong>You're offline</strong> Showing the schedule saved <time datetime="${escapeHtml(snapshot.syncedAt)}">${escapeHtml(synced.clock)}</time>.${escapeHtml(stale)} ${escapeHtml(MUTATION_MESSAGE)}</p>`;
  }
  if (!synced) {
    return `<p class="banner" data-offline="false" data-tone="unsaved" role="status"><strong>Not saved for offline yet</strong></p>`;
  }
  const tone = synced.stale ? 'stale' : 'saved';
  const extra = synced.stale ? ' This copy is more than 12 hours old.' : '';
  return `<p class="banner" data-offline="false" data-tone="${tone}" role="status"><strong>${synced.stale ? 'Saved schedule is out of date' : 'Saved for offline'}</strong> Last synced <time datetime="${escapeHtml(snapshot.syncedAt)}">${escapeHtml(synced.clock)}</time>.${escapeHtml(extra)}</p>`;
}

function notesBlock(job) {
  const blocks = [
    job.notes ? `<p class="notes">${escapeHtml(job.notes)}</p>` : '',
    job.customerFieldNotes ? `<p class="notes">${escapeHtml(job.customerFieldNotes)}</p>` : '',
    job.siteNotes ? `<p class="notes">${escapeHtml(job.siteNotes)}</p>` : '',
  ].join('');
  return blocks;
}

function checklistBlock(job) {
  if (!Array.isArray(job.checklist) || job.checklist.length === 0) return '';
  const items = job.checklist
    .map(
      (item) =>
        `<li><label><input type="checkbox" disabled ${item.done ? 'checked' : ''} /> ${escapeHtml(item.label)}</label></li>`,
    )
    .join('');
  return `<ul class="checklist">${items}</ul>`;
}

function jobCard(job, timeZone, linked) {
  const when = new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
  }).format(new Date(job.startsAt));
  const title = linked
    ? `<a href="/schedule/${escapeHtml(job.id)}">${escapeHtml(job.customerName)}</a>`
    : escapeHtml(job.customerName);
  const access = job.accessNotes
    ? `<p class="notes"><strong>Access notes</strong><br />${escapeHtml(job.accessNotes)}</p>`
    : '';
  return `<article class="card" data-visit-id="${escapeHtml(job.id)}"><p class="meta">${escapeHtml(when)} · ${escapeHtml(job.serviceLabel || 'Cleaning visit')}</p><h2>${title}</h2>${job.siteLine ? `<p class="address">${escapeHtml(job.siteLine)}</p>` : ''}${job.communityName ? `<p class="meta">${escapeHtml(job.communityName)}</p>` : ''}${notesBlock(job)}${access}${checklistBlock(job)}</article>`;
}

function renderFieldOfflinePage(input) {
  const snapshot = input.snapshot;
  const now = input.now instanceof Date ? input.now : new Date();
  const online = input.online === true;
  const pathname = typeof input.pathname === 'string' ? input.pathname : '/schedule';
  const banner = bannerHtml(snapshot, online, now);
  if (!snapshot || !Array.isArray(snapshot.jobs)) {
    return `${banner}<p class="empty">Open the schedule once while you are online to save it on this device.</p>`;
  }
  const visitMatch = /^\/schedule\/([0-9a-f-]{36})$/i.exec(pathname);
  if (visitMatch) {
    const job = snapshot.jobs.find((item) => item.id === visitMatch[1]);
    if (!job) {
      return `${banner}<p><a class="back" href="/schedule?employee=me&view=today">All jobs</a></p><p class="empty">That job is not in the saved schedule.</p>`;
    }
    return `${banner}<p><a class="back" href="/schedule?employee=me&view=today">All jobs</a></p>${jobCard(job, snapshot.timeZone, false)}`;
  }
  if (snapshot.jobs.length === 0) {
    return `${banner}<p class="empty">No upcoming jobs are saved on this device.</p>`;
  }
  const groups = new Map();
  for (const job of snapshot.jobs) {
    const day = new Intl.DateTimeFormat('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      timeZone: snapshot.timeZone,
    }).format(new Date(job.startsAt));
    const list = groups.get(day) ?? [];
    list.push(job);
    groups.set(day, list);
  }
  const sections = [...groups.entries()]
    .map(
      ([day, jobs]) =>
        `<section><h2 class="day">${escapeHtml(day)}</h2>${jobs.map((job) => jobCard(job, snapshot.timeZone, true)).join('')}</section>`,
    )
    .join('');
  return `${banner}${sections}`;
}

function idbRequest(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(request.error);
  });
}

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) db.createObjectStore(SNAPSHOT_STORE);
      if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readActiveSnapshot() {
  const db = await openDb();
  try {
    const active = await idbRequest(
      db.transaction(META_STORE, 'readonly').objectStore(META_STORE).get(ACTIVE_KEY),
    );
    if (!active || !active.tenantId || !active.userId) return null;
    const snapshot = await idbRequest(
      db
        .transaction(SNAPSHOT_STORE, 'readonly')
        .objectStore(SNAPSHOT_STORE)
        .get(`${active.tenantId}:${active.userId}`),
    );
    if (!snapshot || snapshot.tenantId !== active.tenantId || snapshot.userId !== active.userId) {
      return null;
    }
    return snapshot;
  } finally {
    db.close();
  }
}

async function bootFieldOfflinePage() {
  const root = document.getElementById('field-offline-root');
  if (!root) return;
  let snapshot = null;
  try {
    snapshot = await readActiveSnapshot();
  } catch {
    snapshot = null;
  }
  root.innerHTML = renderFieldOfflinePage({
    snapshot,
    pathname: window.location.pathname,
    online: navigator.onLine,
    now: new Date(),
  });
}

if (typeof document !== 'undefined' && document.getElementById('field-offline-root')) {
  void bootFieldOfflinePage();
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    DB_NAME,
    SNAPSHOT_STORE,
    META_STORE,
    ACTIVE_KEY,
    MUTATION_MESSAGE,
    renderFieldOfflinePage,
    escapeHtml,
  };
}
