import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { FIELD_OFFLINE_DB_NAME } from '@/lib/schedule/fieldOfflineCache';

const require = createRequire(import.meta.url);
const shell = require('../../public/field-offline.js') as {
  DB_NAME: string;
  MUTATION_MESSAGE: string;
  renderFieldOfflinePage: (input: {
    snapshot: unknown;
    pathname: string;
    online: boolean;
    now: Date;
  }) => string;
};
const worker = require('../../public/field-schedule-sw.js') as {
  SHELL_CACHE: string;
  csFieldShouldHandleNavigation: (
    request: { method: string; mode: string; url: string },
    origin: string,
  ) => boolean;
  csFieldShouldServeShell: (
    request: { method: string; mode: string; url: string },
    origin: string,
    online: boolean,
  ) => boolean;
  csFieldIsShellAsset: (pathname: string) => boolean;
};

const ORIGIN = 'https://north.lvh.me';
const VISIT = '44444444-4444-4444-8444-444444444444';

function request(method: string, url: string, mode = 'navigate') {
  return { method, mode, url };
}

describe('field schedule service worker', () => {
  it('handles only same-origin field schedule navigations', () => {
    expect(
      worker.csFieldShouldHandleNavigation(
        request('GET', `${ORIGIN}/schedule?employee=me&view=today`),
        ORIGIN,
      ),
    ).toBe(true);
    expect(
      worker.csFieldShouldHandleNavigation(request('GET', `${ORIGIN}/schedule/${VISIT}`), ORIGIN),
    ).toBe(true);
    expect(
      worker.csFieldShouldHandleNavigation(request('POST', `${ORIGIN}/schedule`), ORIGIN),
    ).toBe(false);
    expect(
      worker.csFieldShouldHandleNavigation(
        request('GET', `${ORIGIN}/schedule`, 'same-origin'),
        ORIGIN,
      ),
    ).toBe(false);
    expect(
      worker.csFieldShouldHandleNavigation(request('GET', `${ORIGIN}/api/v1/visits`), ORIGIN),
    ).toBe(false);
    expect(
      worker.csFieldShouldHandleNavigation(request('GET', `${ORIGIN}/auth/callback`), ORIGIN),
    ).toBe(false);
    expect(worker.csFieldShouldHandleNavigation(request('GET', `${ORIGIN}/sign-in`), ORIGIN)).toBe(
      false,
    );
    expect(
      worker.csFieldShouldHandleNavigation(request('GET', `${ORIGIN}/schedule/map`), ORIGIN),
    ).toBe(false);
    expect(
      worker.csFieldShouldHandleNavigation(
        request('GET', `https://other.example/schedule`),
        ORIGIN,
      ),
    ).toBe(false);
    expect(
      worker.csFieldShouldServeShell(
        request('GET', `${ORIGIN}/schedule?employee=me&view=today`),
        ORIGIN,
        true,
      ),
    ).toBe(false);
    expect(
      worker.csFieldShouldServeShell(
        request('GET', `${ORIGIN}/schedule?employee=me&view=today`),
        ORIGIN,
        false,
      ),
    ).toBe(true);
    expect(worker.csFieldIsShellAsset('/field-offline.html')).toBe(true);
    expect(worker.SHELL_CACHE.startsWith('cs-field-')).toBe(true);
  });
});

describe('field offline page', () => {
  it('renders cached jobs, access notes, and a disabled checklist while offline', () => {
    const html = shell.renderFieldOfflinePage({
      online: false,
      now: new Date('2026-06-01T16:00:00.000Z'),
      pathname: '/schedule',
      snapshot: {
        tenantId: '11111111-1111-4111-8111-111111111111',
        userId: '22222222-2222-4222-8222-222222222222',
        timeZone: 'UTC',
        syncedAt: '2026-06-01T15:00:00.000Z',
        jobs: [
          {
            id: VISIT,
            startsAt: '2026-06-02T15:00:00.000Z',
            endsAt: '2026-06-02T17:00:00.000Z',
            customerName: 'Ada <script>',
            serviceLabel: 'Weekly clean',
            siteLine: '1 Main St',
            communityName: null,
            notes: 'Side door',
            customerFieldNotes: null,
            siteNotes: null,
            accessNotes: 'Gate code: 1234',
            customerPhone: null,
            checklist: [{ id: 'kitchen', label: 'Kitchen', done: true }],
          },
        ],
      },
    });

    expect(shell.DB_NAME).toBe(FIELD_OFFLINE_DB_NAME);
    expect(html).toContain('data-offline="true"');
    expect(html).toContain("You're offline");
    expect(html).toContain('photo uploads need a connection');
    expect(html).toContain('Ada &lt;script&gt;');
    expect(html).not.toContain('Ada <script>');
    expect(html).toContain('1 Main St');
    expect(html).toContain('Gate code: 1234');
    expect(html).toContain('disabled checked');
    expect(html).toContain(`/schedule/${VISIT}`);
  });

  it('shows one saved job and no action button on the visit path', () => {
    const html = shell.renderFieldOfflinePage({
      online: false,
      now: new Date('2026-06-01T16:00:00.000Z'),
      pathname: `/schedule/${VISIT}`,
      snapshot: {
        timeZone: 'UTC',
        syncedAt: '2026-06-01T15:00:00.000Z',
        jobs: [
          {
            id: VISIT,
            startsAt: '2026-06-02T15:00:00.000Z',
            customerName: 'Ada',
            serviceLabel: 'Weekly clean',
            siteLine: '1 Main St',
            accessNotes: 'Door code: 9',
            checklist: [],
          },
        ],
      },
    });
    expect(html).toContain('All jobs');
    expect(html).toContain('Door code: 9');
    expect(html).not.toContain('Check in');
    expect(html).toContain('photo uploads need a connection');
  });
});
